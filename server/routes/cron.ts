/**
 * server/routes/cron.ts
 *
 * Crons in-process : poll Google Calendar + rappels/recap email aux heures locales.
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Comportement identique.
 *
 * startCrons() est appelé une fois au démarrage depuis registerRoutes.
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
import { hasFullAccess } from "@shared/plan-access";
import {
  sendRemindersForUser, sendDailyRecapForUser, sendReviewRequestsForUser,
  sendFollowupsForUser, getLocalHour, getLocalDayKey, TZ,
} from "./helpers/reminders";

// État mutable d'idempotence du cron email, PAR PRATICIEN.
// Historiquement trois chaînes globales recevaient une clé `${jour}:${userId}` :
// avec 2 comptes, chacun écrasait la clé de l'autre et les deux se réarmaient
// mutuellement à chaque tick (le récap quotidien, seul sans garde-fou en base,
// partait donc jusqu'à 4× par jour). Une Map par userId supprime l'interférence.
//
// Le marquage reste APRÈS l'envoi, comme avant : le cron tourne 4× dans l'heure
// cible, donc une exception (hoquet MySQL sur listAppointmentsForReminder, qui n'a
// pas de try/catch interne) est rattrapée au tick suivant. Marquer avant coûterait
// une journée entière de rappels J-1 pour un incident DB de quelques secondes.
//
// ponytail: état en mémoire, donc un redéploiement pendant l'heure d'envoi peut
// relancer un récap. Passer à une colonne `recap_sent_at` si ça devient gênant.
const lastReminderRunDay = new Map<number, string>();
const lastRecapRunDay = new Map<number, string>();
const lastReviewRunDay = new Map<number, string>();
const lastRelanceRunDay = new Map<number, string>();
const lastSmsRunDay = new Map<number, string>();

/** Délai de réponse d'une praticienne à une demande de rendez-vous. */
import { PENDING_BOOKING_TTL_MS } from "@shared/booking";
export { PENDING_BOOKING_TTL_MS };

/** Expire les demandes trop anciennes (ou dont le créneau est passé). Exporté pour les tests. */
export async function expirePendingBookings(now = Date.now()): Promise<number> {
  let n = 0;
  try {
    for (const a of await storage.listPendingAppointments()) {
      if (now - a.createdAt < PENDING_BOOKING_TTL_MS && a.startAt > now) continue;
      await storage.updateAppointment(a.id, { status: "cancelled" } as any);
      n++;
      const user = await storage.getUserById(a.userId);
      const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
      if (user) await sendBookingExpiredEmail(user, a, cat).catch((e) => console.error("[booking-expire]", e?.message || e));
    }
    if (n) console.log(`[booking-expire] ${n} demande(s) expirée(s)`);
  } catch (e: any) {
    console.error("[booking-expire]", e?.message || e);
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

/** Au-delà, un passage est tenu pour bloqué (service externe muet) et le suivant repart. */
const STUCK_AFTER_MS = 60 * 60 * 1000;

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
  await Promise.all(passes);
}

export function startCrons(): void {
  const isProd = process.env.NODE_ENV === "production";

  // ---------- In-process cron: poll Google Calendar every 15 minutes ----------
  // Belt + braces: a Hostinger cron also hits /api/internal/sync-google-all on the same cadence.
  // Disable in development unless explicitly enabled to avoid hammering the API while coding.
  const cronEnabled = isProd || process.env.ENABLE_GOOGLE_POLL === "1";
  if (cronEnabled && isGoogleConfigured()) {
    const POLL_MS = 15 * 60 * 1000;
    every(POLL_MS, "google-poll", async () => {
      const usersWithToken = (await storage.listUsersWithGoogleToken()).filter((u) => hasFullAccess(u));
      for (const u of usersWithToken) {
        try {
          const stats = await importFromGoogleForUser(u.id);
          if (stats.created || stats.updated || stats.deleted) {
            console.log(`[google-poll] user=${u.id} created=${stats.created} updated=${stats.updated} deleted=${stats.deleted} total=${stats.total}`);
          }
        } catch (e) {
          console.error(`[google-poll] user=${u.id} failed:`, errorSummary(e));
        }
      }
    });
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
      console.error("[sessions]", e?.message || e);
    }
    // Base publique des médicaments : rechargée si elle date de plus d'un mois.
    if (isProd || process.env.ENABLE_BDPM_REFRESH === "1") {
      try {
        await refreshBdpmIfStale();
      } catch (e: any) {
        console.error("[bdpm]", e?.message || e);
      }
    }
    try {
      await storage.purgeExpiredPortalTokens();
    } catch (e: any) {
      console.error("[espace-cliente] purge des jetons :", e?.message || e);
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
      console.error("[purge-inactifs]", e?.message || e);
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

  // ─── Cron interne horaire : déclenche reminders/recap aux heures locales ────
  // Tourne toutes les 15min mais les actions sont gardées par lastRunDay (idempotent).
  const EMAIL_CRON_MS = 15 * 60 * 1000;
  const emailCronEnabled = isProd || process.env.ENABLE_EMAIL_CRON === "1";
  if (emailCronEnabled) {
    every(EMAIL_CRON_MS, "email-cron", async () => {
      const hour = getLocalHour();
      const dayKey = getLocalDayKey();
      const users = await storage.listUsersWithEmailConfig();

      // Reminders
      for (const u of users) {
        const reminderHour = (u as any).reminderHourLocal ?? 10;
        if (hour === reminderHour && lastReminderRunDay.get(u.id) !== dayKey) {
          try {
            const r = await sendRemindersForUser(u);
            if (r.sent || r.errors) {
              console.log(`[reminder-cron] user=${u.id} sent=${r.sent} skipped=${r.skipped} errors=${r.errors}`);
            }
            lastReminderRunDay.set(u.id, dayKey);
          } catch (e) {
            console.error(`[reminder-cron] user=${u.id}:`, errorSummary(e));
          }
        }
        const recapHour = (u as any).recapHourLocal ?? 10;
        if (hour === recapHour && lastRecapRunDay.get(u.id) !== dayKey && (u as any).dailyRecapEnabled) {
          try {
            const r = await sendDailyRecapForUser(u);
            if (r.ok) console.log(`[recap-cron] user=${u.id} sent (${r.sent} RDV)`);
            lastRecapRunDay.set(u.id, dayKey);
          } catch (e) {
            console.error(`[recap-cron] user=${u.id}:`, errorSummary(e));
          }
        }
        // Relance post-consultation J+30 (Lot 2, action 17) — même heure que le
        // récap, 1×/jour. Opt-in vérifié DANS sendFollowupsForUser (template
        // « relance » enregistré) — pas de colonne de réglage dédiée.
        if (hour === recapHour && lastRelanceRunDay.get(u.id) !== dayKey) {
          try {
            const r = await sendFollowupsForUser(u);
            if (r.sent || r.errors) {
              console.log(`[relance-cron] user=${u.id} sent=${r.sent} skipped=${r.skipped} errors=${r.errors}`);
            }
            lastRelanceRunDay.set(u.id, dayKey);
          } catch (e) {
            console.error(`[relance-cron] user=${u.id}:`, errorSummary(e));
          }
        }
        // Avis Google — tourne à la même heure que le récap, 1×/jour
        if (hour === recapHour && lastReviewRunDay.get(u.id) !== dayKey && (u as any).reviewRequestEnabled) {
          try {
            const r = await sendReviewRequestsForUser(u);
            if (r.sent || r.errors) {
              console.log(`[review-cron] user=${u.id} sent=${r.sent} skipped=${r.skipped} errors=${r.errors}`);
            }
            lastReviewRunDay.set(u.id, dayKey);
          } catch (e) {
            console.error(`[review-cron] user=${u.id}:`, errorSummary(e));
          }
        }
      }

      // Lot 3b — rappels SMS de la veille (compte Brevo de la praticienne), à l'heure
      // de ses rappels email ; indépendants de la configuration email.
      for (const u of await storage.listUsersWithSmsReminders()) {
        const reminderHour = (u as any).reminderHourLocal ?? 10;
        if (hour !== reminderHour || lastSmsRunDay.get(u.id) === dayKey || !hasFullAccess(u)) continue;
        try {
          const r = await sendSmsRemindersForUser(u);
          if (r.sent || r.errors) console.log(`[sms-cron] user=${u.id} sent=${r.sent} skipped=${r.skipped} errors=${r.errors}`);
          lastSmsRunDay.set(u.id, dayKey);
        } catch (e) {
          console.error(`[sms-cron] user=${u.id}:`, errorSummary(e));
        }
      }
    });
    console.log(`[email-cron] enabled, every ${EMAIL_CRON_MS / 60000} min (TZ=${TZ})`);
  }
}
