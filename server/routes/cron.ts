/**
 * server/routes/cron.ts
 *
 * Tâches périodiques : import Google, rappels et récapitulatifs aux heures choisies, paiements à
 * rattraper, purges. startCrons() les lance une fois au démarrage, depuis registerRoutes ; le
 * serveur en déclenche aussi une partie de l'extérieur (`POST /api/internal/run-crons`).
 */

import { storage } from "../storage";
import { isGoogleConfigured } from "../google";
import { importFromGoogleForUser } from "./helpers/google-sync";
import { reconcilierPaiementsStripe } from "./helpers/stripe-booking";
import { purgeInactiveFreeAccounts } from "./helpers/purge";
import { superPdpConfig } from "../einvoicing/superpdp";
import { syncAllStatuses } from "../einvoicing/service";
import { sendBookingExpiredEmail } from "./helpers/email-sending";
import { zonedParts, zonedTimeToUtc } from "../timezone";
import { sendSmsRemindersForUser } from "./integrations";
import { refreshBdpmIfStale } from "../bdpm";
import { errorSummary } from "../errors";
import { PENDING_BOOKING_TTL_MS } from "@shared/booking";
import { hasFullAccess } from "@shared/plan-access";
import {
  sendRemindersForUser, sendDailyRecapForUser, sendReviewRequestsForUser,
  sendFollowupsForUser, getLocalHour, getLocalDayKey, CATCH_UP_HOURS, TZ,
} from "./helpers/reminders";

// Ce qui a déjà tourné aujourd'hui, par tâche et par praticienne. En mémoire : c'est le marqueur en
// base de chaque envoi (reminderSent, recapSentAt…) qui empêche les doublons après un redémarrage.
const runs = new Map<string, { day: string; tries: number; done: boolean }>();

/** Une adresse invalide échoue à chaque fois : inutile d'insister toute la journée. */
const MAX_TRIES = 4;

/**
 * Lance la tâche du jour d'une praticienne si son heure est venue. Un arrêt du serveur ou un envoi
 * refusé est rattrapé aux passages suivants. Exporté pour les tests.
 */
export async function runDaily(
  label: string,
  userId: number,
  dueHour: number,
  task: () => Promise<{ sent?: number; errors: number }>,
  { hour = getLocalHour(), day = getLocalDayKey(), lastHour = 23 } = {},
): Promise<void> {
  if (hour < dueHour || hour > Math.min(dueHour + CATCH_UP_HOURS, Math.max(lastHour, dueHour))) return;
  const key = `${label}:${userId}`;
  const seen = runs.get(key);
  const run = seen?.day === day ? seen : { day, tries: 0, done: false };
  if (run.done || run.tries >= MAX_TRIES) return;
  run.tries++;
  runs.set(key, run);
  try {
    const r = await task();
    run.done = r.errors === 0;
    if (r.sent || r.errors) console.log(`[${label}] user=${userId} envois=${r.sent ?? 0} échecs=${r.errors} essai=${run.tries}`);
  } catch (e) {
    console.error(`[${label}] user=${userId} :`, errorSummary(e));
  }
}

/** Au-delà, un passage est tenu pour bloqué (service externe muet) et le suivant repart. */
const STUCK_AFTER_MS = 60 * 60 * 1000;

let emailPass: { startedAt: number; done: Promise<void> } | null = null;

/**
 * Rappels, récapitulatifs, relances, demandes d'avis et SMS du moment. Un second appel pendant un
 * passage attend celui en cours : deux déclencheurs ne doublent aucun envoi.
 */
export function runEmailCrons(): Promise<void> {
  if (emailPass && Date.now() - emailPass.startedAt < STUCK_AFTER_MS) return emailPass.done;
  const pass = { startedAt: Date.now(), done: emailCronPass().finally(() => { if (emailPass === pass) emailPass = null; }) };
  emailPass = pass;
  return pass.done;
}

async function emailCronPass(): Promise<void> {
  for (const u of await storage.listUsersWithEmailConfig()) {
    const recapHour = u.recapHourLocal ?? 10;
    await runDaily("reminder-cron", u.id, u.reminderHourLocal ?? 10, () => sendRemindersForUser(u));
    if (u.dailyRecapEnabled) {
      await runDaily("recap-cron", u.id, recapHour, async () => {
        const r = await sendDailyRecapForUser(u);
        return { sent: r.ok ? 1 : 0, errors: r.ok || r.reason === "already-sent-today" ? 0 : 1 };
      });
    }
    await runDaily("relance-cron", u.id, recapHour, () => sendFollowupsForUser(u));
    if (u.reviewRequestEnabled) await runDaily("review-cron", u.id, recapHour, () => sendReviewRequestsForUser(u));
  }
  // SMS : à l'heure des rappels, indépendants de la configuration e-mail, jamais tard le soir.
  for (const u of (await storage.listUsersWithSmsReminders()).filter((u) => hasFullAccess(u))) {
    await runDaily("sms-cron", u.id, u.reminderHourLocal ?? 10, () => sendSmsRemindersForUser(u), { lastHour: 20 });
  }
}

/** Reprend l'agenda Google de chaque praticienne connectée. Une panne chez l'une n'arrête pas les autres. */
export async function importGoogleForAll(): Promise<{ practitioners: number; changes: number; failures: number }> {
  const users = (await storage.listUsersWithGoogleToken()).filter((u) => hasFullAccess(u));
  let changes = 0;
  let failures = 0;
  for (const u of users) {
    try {
      const stats = await importFromGoogleForUser(u.id);
      if (stats.created || stats.updated || stats.deleted) {
        changes += stats.created + stats.updated + stats.deleted;
        console.log(`[google-poll] user=${u.id} created=${stats.created} updated=${stats.updated} deleted=${stats.deleted} total=${stats.total}`);
      }
    } catch (e) {
      failures++;
      console.error(`[google-poll] user=${u.id} failed:`, errorSummary(e));
    }
  }
  return { practitioners: users.length, changes, failures };
}

/** Expire les demandes trop anciennes (ou dont le créneau est passé). Exporté pour les tests. */
export async function expirePendingBookings(now = Date.now()): Promise<number> {
  let n = 0;
  try {
    for (const a of await storage.listPendingAppointments()) {
      if (now - a.createdAt < PENDING_BOOKING_TTL_MS && a.startAt > now) continue;
      // Acceptée entre la lecture et l'écriture : elle reste acceptée, et la cliente ne reçoit rien.
      if (!(await storage.expirePendingAppointment(a.id))) continue;
      n++;
      const user = await storage.getUserById(a.userId);
      const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
      if (user) await sendBookingExpiredEmail(user, a, cat).catch((e) => console.error("[booking-expire]", errorSummary(e)));
    }
    if (n) console.log(`[booking-expire] ${n} demande(s) expirée(s)`);
  } catch (e: any) {
    console.error("[booking-expire]", errorSummary(e));
  }
  return n;
}

/**
 * Lot 2b — un devis envoyé est valable jusqu'au jour inclus de sa date de validité
 * (heure de Paris) : passé ce jour, il devient « expiré ». Exporté pour les tests.
 */
export async function expireQuotes(now = Date.now()): Promise<number> {
  const p = zonedParts(now);
  const debutDuJour = zonedTimeToUtc(p.year, p.month, p.day, 0, 0);
  const n = await storage.expireSentQuotes(debutDuJour - 1);
  if (n) console.log(`[devis] ${n} devis expiré(s)`);
  return n;
}

const timers: NodeJS.Timeout[] = [];
const passes = new Set<Promise<void>>();

/** Lance `task` toutes les `ms`, sans superposer deux passages. Exporté pour les tests. */
export function every(ms: number, label: string, task: () => Promise<unknown>, { atStart = false } = {}): void {
  let startedAt = 0;
  const run = async () => {
    if (startedAt && Date.now() - startedAt < STUCK_AFTER_MS) return;
    startedAt = Date.now();
    const pass = task().then(() => {}, (e) => console.error(`[${label}]`, errorSummary(e)));
    passes.add(pass);
    await pass;
    passes.delete(pass);
    startedAt = 0;
  };
  timers.push(setInterval(run, ms));
  if (atStart) void run();
}

/** Arrête les tâches et attend la fin de celles en cours : un rappel parti est un rappel noté. */
export async function stopCrons(): Promise<void> {
  timers.splice(0).forEach(clearInterval);
  await Promise.all([...Array.from(passes), emailPass?.done.catch(() => {})]);
}

export function startCrons(): void {
  const isProd = process.env.NODE_ENV === "production";

  // ─── Import Google Agenda toutes les 15 minutes ─────────────────────────────
  // En développement, seulement sur demande : inutile de solliciter l'API pendant qu'on code.
  const cronEnabled = isProd || process.env.ENABLE_GOOGLE_POLL === "1";
  if (cronEnabled && isGoogleConfigured()) {
    const POLL_MS = 15 * 60 * 1000;
    every(POLL_MS, "google-poll", importGoogleForAll);
    console.log(`[google-poll] enabled, every ${POLL_MS / 60000} min`);
  }

  // ─── Facture électronique : statuts du cycle de vie (Super PDP) ─────────────
  // Super PDP n'envoie pas de webhook : on relève les nouveaux événements par
  // curseur (invoice_events.starting_after_id) pour chaque praticienne connectée.
  const EINVOICING_SYNC_MS = 30 * 60 * 1000;
  if ((isProd || process.env.ENABLE_EINVOICING_SYNC === "1") && superPdpConfig()) {
    every(EINVOICING_SYNC_MS, "einvoicing", syncAllStatuses);
    console.log(`[einvoicing] synchronisation des statuts toutes les ${EINVOICING_SYNC_MS / 60000} min`);
  }

  // ─── Demandes de rendez-vous non validées : expirées au bout de 48 h ───────
  // (ou dès que l'heure du rendez-vous est passée) ; la cliente est prévenue.
  const PENDING_MS = 30 * 60 * 1000;
  if (isProd || process.env.ENABLE_EMAIL_CRON === "1") {
    every(PENDING_MS, "booking-expire", expirePendingBookings);
    // Devis dont la validité est dépassée (même cadence, idempotent).
    every(PENDING_MS, "devis", expireQuotes);
  }

  // ─── Purge quotidienne des sessions expirées ───────────────────────────────
  // Une session n'était supprimée que si son propriétaire repassait avec ce jeton :
  // la table grossissait indéfiniment, et attachUser la lit à CHAQUE requête.
  const PURGE_MS = 24 * 3600 * 1000;
  const purger = async () => {
    try {
      const n = await storage.purgeExpiredSessions();
      if (n) console.log(`[sessions] ${n} session(s) expirée(s) purgée(s)`);
    } catch (e: any) {
      console.error("[sessions]", errorSummary(e));
    }
    // Base publique des médicaments : rechargée si elle date de plus d'un mois.
    if (isProd || process.env.ENABLE_BDPM_REFRESH === "1") {
      try {
        await refreshBdpmIfStale();
      } catch (e: any) {
        console.error("[bdpm]", errorSummary(e));
      }
    }
    try {
      await storage.purgeExpiredPortalTokens();
    } catch (e: any) {
      console.error("[espace-cliente] purge des jetons :", errorSummary(e));
    }
    try {
      await storage.purgeBlockedFeatureEvents(Date.now() - 365 * PURGE_MS);
    } catch (e) {
      console.error("[analytics] purge :", errorSummary(e));
    }
    // Lot 1 (action 11, décision 6) — un compte gratuit sans connexion depuis
    // 12 mois est supprimé avec ses données (mention affichée à l'inscription).
    try {
      const bilan = await purgeInactiveFreeAccounts();
      if (bilan.purged) console.log(`[purge-inactifs] ${bilan.purged} compte(s) purgé(s) : ${bilan.ids.join(", ")}`);
    } catch (e: any) {
      console.error("[purge-inactifs]", errorSummary(e));
    }
  };
  every(PURGE_MS, "purge", purger, { atStart: true });

  // ─── Rattrapage des acomptes Stripe payés sans rendez-vous créé ────────────
  // Le RDV est normalement créé au retour sur success_url ; si le client ferme son
  // onglet juste après avoir payé, l'argent est encaissé et rien n'est réservé.
  // Ce passage repêche ces sessions. Idempotent (stripe_session_id), best-effort.
  const RECONCILE_MS = 30 * 60 * 1000;
  if (isProd || process.env.ENABLE_STRIPE_RECONCILE === "1") {
    // Un premier passage au démarrage rattrape ce qui traînait.
    every(RECONCILE_MS, "stripe-reconcile", async () => {
      const bilan = await reconcilierPaiementsStripe();
      if (bilan.crees || bilan.conflits || bilan.factures) {
        console.log(`[stripe-reconcile] examinées=${bilan.examines} créées=${bilan.crees} conflits=${bilan.conflits} factures=${bilan.factures}`);
      }
    }, { atStart: true });
    console.log(`[stripe-reconcile] enabled, every ${RECONCILE_MS / 60000} min`);
  }

  // ─── Rappels, récapitulatifs, relances, avis et SMS aux heures choisies ─────
  const EMAIL_CRON_MS = 15 * 60 * 1000;
  if (isProd || process.env.ENABLE_EMAIL_CRON === "1") {
    every(EMAIL_CRON_MS, "email-cron", runEmailCrons);
    // Une mise en ligne à l'heure des rappels ne les retarde pas d'un quart d'heure.
    timers.push(setTimeout(() => void runEmailCrons().catch((e) => console.error("[email-cron]", errorSummary(e))), 60_000));
    console.log(`[email-cron] enabled, every ${EMAIL_CRON_MS / 60000} min (TZ=${TZ})`);
  }
}
