/**
 * server/routes/helpers/reminders.ts
 *
 * Rappels J-1 client + récap quotidien praticien, et helpers de temps local (TZ).
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Comportement identique.
 */

import { appointmentPlace } from "@shared/appointment-place";
import { daysBetween } from "@shared/cabinet-period";
import { formatJourCabinet } from "@shared/format";
import { hasFullAccess } from "@shared/plan-access";
import { sendEmail, renderRecapEmail, renderReviewRequestEmail, UNCONFIRMED_ADDRESS_NOTE, type RecapAppointmentRow } from "../../email";
import { appUrl } from "../../app-url";
import { appointmentVars, bookingLink, manageLink } from "../../email-templates/appointment-vars";
import { renderUserTemplate } from "../../email-templates/render-user";
import { unsubscribeHeaders, unsubscribeUrl } from "../../broadcast";
import { storage } from "../../storage";
import { getEmailConfigForUser } from "./email-sending";
import { recordEvent } from "../../analytics";
import { errorSummary } from "../../errors";
import { genToken } from "./tokens";
import { APP_TZ, zonedHour, zonedDateKey, zonedParts, zonedTimeToUtc } from "../../timezone";

/** Envoi et pause injectables : les tests passent par une vraie base, jamais par un vrai prestataire. */
export type SendDeps = { send?: typeof sendEmail; pause?: (ms: number) => Promise<void> };
/** Heures pendant lesquelles une tâche quotidienne manquée est rattrapée. */
export const CATCH_UP_HOURS = 5;
/** Resend refuse au-delà de deux envois par seconde. */
const PAUSE_MS = 600;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Fuseau des crons. Était figé sur Europe/Bucharest (celui du fondateur) alors que
 * les praticiens sont en France : « rappel à 10h » partait à 9h heure de Paris.
 * Délègue désormais à APP_TZ — source unique, cf. server/timezone.ts.
 */
export const TZ = APP_TZ;

/** Heure (0–23) locale au fuseau applicatif. */
export function getLocalHour(tz = TZ, date = new Date()): number {
  return zonedHour(date.getTime(), tz);
}

/** Clé jour locale "YYYY-MM-DD" pour idempotence quotidienne du cron. */
export function getLocalDayKey(tz = TZ, date = new Date()): string {
  return zonedDateKey(date.getTime(), tz);
}

/**
 * Renvoie [from, to] couvrant le jour civil « aujourd'hui + offsetDays » dans `tz`,
 * de minuit local à minuit local moins 1 ms.
 *
 * L'ancienne implémentation soustrayait `heureLocaleÀMinuitUTC × 3600000`, ce qui
 * n'est juste que pour les fuseaux à l'est de Greenwich et supposait une journée de
 * 24 h pile. Ici les deux bornes passent par zonedTimeToUtc : les jours de bascule
 * heure d'été / heure d'hiver (23 h ou 25 h) sont couverts exactement.
 */
export function getLocalDayBounds(offsetDays: number, tz = TZ): { from: number; to: number } {
  const today = zonedParts(Date.now(), tz);
  // Arithmétique en jours CIVILS via UTC (pas de DST en UTC) plutôt qu'en ms.
  const cible = new Date(Date.UTC(today.year, today.month - 1, today.day) + offsetDays * 86400000);
  const lendemain = new Date(cible.getTime() + 86400000);
  const minuit = (d: Date) =>
    zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, tz);
  return { from: minuit(cible), to: minuit(lendemain) - 1 };
}

export interface RemindersActiveState {
  active: boolean;
  reason: "disabled" | "no-email-config" | null;
}

/**
 * État réel du système de rappels J-1 pour un praticien : actif seulement si le
 * réglage est activé ET qu'une configuration email valide existe. Centralisé ici
 * pour que le déclencheur réel (sendRemindersForUser, plus bas) et l'affichage
 * (GET /api/reminders/stats) ne puissent jamais diverger — c'est exactement cette
 * divergence qui faisait afficher un tableau de bord "Prochain envoi : Aujourd'hui"
 * identique que les rappels soient actifs ou explicitement désactivés.
 */
export function getRemindersActiveState(user: any): RemindersActiveState {
  // Réglage « Rappels automatiques J-1 » : il était enregistré et affiché, mais AUCUN
  // code ne le lisait — la praticienne pouvait le couper, les rappels partaient quand même.
  if (user.emailRemindersEnabled === false) return { active: false, reason: "disabled" };
  if (!getEmailConfigForUser(user)) return { active: false, reason: "no-email-config" };
  return { active: true, reason: null };
}

/**
 * Rappel d'un rendez-vous, automatique ou demandé à la main : même texte, mêmes boutons.
 *
 * Le modèle enregistré par la praticienne écrit souvent « demain » en toutes lettres. Hors de la
 * veille, il ne sert que s'il contient {{appointment.when}} ; sinon le texte d'origine part.
 */
export async function buildReminder(appt: any, user: any, now = Date.now()) {
  const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
  const client = appt.clientId ? await storage.getClient(appt.clientId) : null;
  const confirmToken: string = appt.confirmToken || genToken();
  const cancelToken: string = appt.cancelToken || genToken();
  const vars = appointmentVars({
    appt, cat, user, client, now,
    confirmLink: `${appUrl()}/api/rdv/confirm/${confirmToken}`,
    cancelLink: manageLink(cancelToken),
  });
  const days = daysBetween(now, appt.startAt);
  const mail = await renderUserTemplate(user.id, "reminder_d1", vars, {
    accept: (saved) => days === 1 || /\{\{\s*appointment\.when\s*\}\}/.test(saved.subject + saved.bodyHtml),
  });
  return {
    to: vars["client.email"] || null,
    ...mail,
    /** À enregistrer après l'envoi. Un rappel parti trop tôt ne remplace pas celui de la veille. */
    patch: { confirmToken, cancelToken, reminderSentAt: now, ...(days <= 1 ? { reminderSent: true } : {}) },
  };
}

/**
 * Envoie les rappels J-1 d'une praticienne. Un rendez-vous rappelé porte reminderSent : la tâche
 * peut repasser sans doubler. Renvoie le compte des envois et des échecs.
 */
export async function sendRemindersForUser(user: any, deps: SendDeps = {}): Promise<{ sent: number; skipped: number; errors: number }> {
  const out = { sent: 0, skipped: 0, errors: 0 };
  if (!getRemindersActiveState(user).active) { out.skipped++; return out; }
  const cfg = getEmailConfigForUser(user)!; // l'état actif vient de le vérifier
  const { send = sendEmail, pause = wait } = deps;

  const { from, to } = getLocalDayBounds(1);
  for (const row of await storage.listAppointmentsForReminder(user.id, from, to)) {
    try {
      // Relu juste avant l'envoi : il a pu être annulé ou déplacé depuis le début de la tâche.
      const appt = await storage.getAppointment(row.id);
      if (!appt || appt.status !== row.status || appt.startAt !== row.startAt || appt.reminderSent) { out.skipped++; continue; }
      const mail = await buildReminder(appt, user);
      if (!mail.to) { out.skipped++; continue; }
      if (out.sent + out.errors > 0) await pause(PAUSE_MS);
      const r = await send(cfg, mail.to, mail.subject, mail.html, mail.text);
      if (r.ok) {
        await storage.updateAppointment(appt.id, mail.patch as any);
        out.sent++;
      } else {
        out.errors++;
        console.error(`[reminder] échec user=${user.id} rdv=${appt.id} : ${r.error}`);
      }
    } catch (e) {
      out.errors++;
      console.error(`[reminder] user=${user.id} rdv=${row.id} :`, errorSummary(e));
    }
  }
  return out;
}

/**
 * Envoie à la praticienne ses rendez-vous du jour, une fois par jour.
 */
export async function sendDailyRecapForUser(user: any, deps: SendDeps = {}): Promise<{ ok: boolean; reason?: string; sent?: number }> {
  if (!user.dailyRecapEnabled) return { ok: false, reason: "disabled" };
  const cfg = getEmailConfigForUser(user);
  if (!cfg) return { ok: false, reason: "no-config" };
  if (!user.email) return { ok: false, reason: "no-recipient" };

  // Le marqueur est en base : un redémarrage ne renvoie pas le récapitulatif.
  if (user.recapSentAt && getLocalDayKey(TZ, new Date(user.recapSentAt)) === getLocalDayKey()) {
    return { ok: false, reason: "already-sent-today" };
  }

  const { from, to } = getLocalDayBounds(0);
  const appts = await storage.listAppointments(user.id, from, to);
  appts.sort((a, b) => a.startAt - b.startAt);

  const rows: RecapAppointmentRow[] = [];
  for (const a of appts) {
    const client = a.clientId ? await storage.getClient(a.clientId) : null;
    const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
    const place = appointmentPlace(a.location || cat?.location, user, "praticienne");
    rows.push({
      startAtMs: a.startAt,
      endAtMs: a.endAt,
      clientName: `${client?.firstName || a.clientFirstName || ""} ${client?.lastName || a.clientLastName || ""}`.trim() || "(sans nom)",
      categoryName: cat?.name || null,
      // Elle connaît l'adresse de son cabinet.
      location: a.status === "blocked" ? null : place.kind === "cabinet" ? "Au cabinet" : place.label,
      status: a.status ?? "",
      clientConfirmed: !!a.clientConfirmedAt,
      clientCancelled: !!a.clientCancelledAt,
    });
  }

  const { subject, html, text } = renderRecapEmail({
    practitionerFirstName: (user.name || user.email || "").split(" ")[0],
    dateText: formatJourCabinet(Date.now()),
    // Adresse pas encore confirmée : les horaires et leur état, rien sur les clientes.
    rows: user.emailVerifiedAt ? rows : rows.map((r) => ({ ...r, clientName: "Rendez-vous", categoryName: null, location: null })),
    appUrl: appUrl(),
    note: user.emailVerifiedAt ? undefined : UNCONFIRMED_ADDRESS_NOTE,
  });

  const r = await (deps.send ?? sendEmail)(cfg, user.email, subject, html, text);
  if (r.ok) {
    await storage.updateUser(user.id, { recapSentAt: Date.now() } as any);
    return { ok: true, sent: rows.length };
  }
  console.error(`[recap] échec user=${user.id} : ${r.error}`);
  return { ok: false, reason: r.error };
}

/** Une demande d'avis vise une séance terminée depuis 2 à 9 jours, jamais tout l'historique. */
export const REVIEW_DELAY_MS = 2 * 86_400_000;

/**
 * Demandes d'avis Google. Un seul e-mail par adresse et par passage : les autres séances récentes
 * de la même cliente sont marquées en même temps.
 */
export async function sendReviewRequestsForUser(user: any, deps: SendDeps = {}): Promise<{ sent: number; skipped: number; errors: number }> {
  const out = { sent: 0, skipped: 0, errors: 0 };
  if (!user.reviewRequestEnabled || !user.googleReviewUrl) return out;
  const cfg = getEmailConfigForUser(user);
  if (!cfg) return out;
  const { send = sendEmail, pause = wait } = deps;

  const byAddress = new Map<string, { firstName: string; appointmentIds: number[] }>();
  for (const a of await storage.listAppointmentsForReviewRequest(user.id, Date.now() - REVIEW_DELAY_MS)) {
    const client = a.clientId ? await storage.getClient(a.clientId) : null;
    const to = (client?.email || a.clientEmail || "").trim().toLowerCase();
    if (!to || client?.archivedAt || client?.emailOptOutAt) { out.skipped++; continue; }
    const entry = byAddress.get(to) ?? { firstName: client?.firstName || a.clientFirstName || "", appointmentIds: [] };
    entry.appointmentIds.push(a.id);
    byAddress.set(to, entry);
  }

  for (const [to, { firstName, appointmentIds }] of Array.from(byAddress)) {
    try {
      const { subject, html, text } = renderReviewRequestEmail({
        clientFirstName: firstName,
        practitionerName: user.name || user.email || "",
        googleReviewUrl: user.googleReviewUrl,
      });
      if (out.sent + out.errors > 0) await pause(PAUSE_MS);
      const res = await send(cfg, to, subject, html, text);
      if (res.ok) {
        for (const id of appointmentIds) await storage.updateAppointment(id, { reviewEmailSentAt: Date.now() } as any);
        out.sent++;
      } else {
        out.errors++;
        console.error(`[review-request] échec user=${user.id} rdv=${appointmentIds[0]} : ${res.error}`);
      }
    } catch (e) {
      out.errors++;
      console.error(`[review-request] user=${user.id} rdv=${appointmentIds[0]} :`, errorSummary(e));
    }
  }
  return out;
}

// ─── Relance à 30 jours ──────────────────────────────────────────────────────
//
// Une cliente est relancée une fois, RELANCE_DAYS jours après son dernier rendez-vous, si elle
// n'en a pas repris. La fenêtre de quelques jours rattrape un arrêt du serveur ;
// clients.last_followup_sent_at garantit l'envoi unique. Les clientes vues il y a plus longtemps
// ne sont jamais relancées : allumer l'interrupteur n'écrit pas à tout l'historique.
export const RELANCE_DAYS = 30;
const RELANCE_TOLERANCE_DAYS = 5;

export type RelanceClient = {
  id: number; firstName: string; lastName: string; email: string | null;
  archivedAt?: number | null; emailOptOutAt?: number | null; lastFollowupSentAt?: number | null;
};
export type RelanceAppointment = { clientId: number | null; startAt: number; status: string | null; clientEmail?: string | null };

/** Clientes à relancer aujourd'hui — fonction pure, testée. */
export function clientsARelancer(
  clients: RelanceClient[],
  appointments: RelanceAppointment[],
  nowMs: number,
): Array<{ client: RelanceClient; lastApptMs: number }> {
  const address = (email: string | null | undefined) => (email || "").trim().toLowerCase();
  // Une réservation en ligne n'est pas toujours rattachée à la fiche : l'adresse la retrouve.
  const idsByAddress = new Map<string, number[]>();
  for (const c of clients) {
    const key = address(c.email);
    if (key) idsByAddress.set(key, [...(idsByAddress.get(key) ?? []), c.id]);
  }
  const lastPast = new Map<number, number>();
  const hasFuture = new Set<number>();
  for (const a of appointments) {
    if (a.status === "cancelled" || a.status === "blocked") continue;
    for (const id of a.clientId ? [a.clientId] : idsByAddress.get(address(a.clientEmail)) ?? []) {
      if (a.startAt > nowMs) hasFuture.add(id);
      else lastPast.set(id, Math.max(lastPast.get(id) ?? 0, a.startAt));
    }
  }
  const out: Array<{ client: RelanceClient; lastApptMs: number }> = [];
  const written = new Set<string>();
  for (const c of clients) {
    const key = address(c.email);
    const last = lastPast.get(c.id);
    if (!key || !last || c.archivedAt || c.emailOptOutAt || written.has(key)) continue;
    if ((idsByAddress.get(key) ?? []).some((id) => hasFuture.has(id))) continue;
    if (c.lastFollowupSentAt && c.lastFollowupSentAt > last) continue;
    const days = daysBetween(last, nowMs);
    if (days < RELANCE_DAYS || days > RELANCE_DAYS + RELANCE_TOLERANCE_DAYS) continue;
    written.add(key);
    out.push({ client: c, lastApptMs: last });
  }
  return out;
}

/** La relance est-elle allumée ? Avant l'interrupteur, enregistrer le modèle suffisait : ces comptes restent actifs. */
export function followupActive(user: { followupEnabled?: boolean | null }, hasTemplate: boolean): boolean {
  return user.followupEnabled ?? hasTemplate;
}

/** Envoie les relances du jour d'une praticienne. */
export async function sendFollowupsForUser(user: any, deps: SendDeps = {}): Promise<{ sent: number; skipped: number; errors: number }> {
  const out = { sent: 0, skipped: 0, errors: 0 };
  // En gratuit, la page des modèles est fermée : elle ne pourrait ni relire ni arrêter la relance.
  if (!hasFullAccess(user)) return out;
  const cfg = getEmailConfigForUser(user);
  if (!cfg) return out;
  if (!followupActive(user, !!(await storage.getEmailTemplate(user.id, "relance")))) return out;
  const { send = sendEmail, pause = wait } = deps;

  const [clients, appointments, events] = await Promise.all([
    storage.listClients(user.id),
    // Une cliente vue avant cette fenêtre n'est jamais relancée : inutile de relire tout l'historique.
    storage.listAppointments(user.id, Date.now() - (RELANCE_DAYS + RELANCE_TOLERANCE_DAYS + 2) * 86_400_000, Number.MAX_SAFE_INTEGER),
    storage.listUserAnalyticsEvents(user.id, "relance_envoyee"),
  ]);
  // Relances parties avant la colonne last_followup_sent_at : seul le journal les connaît.
  const logged = new Map<number, number>();
  for (const e of events) {
    try {
      const id = Number(JSON.parse(e.metadata || "{}").clientId);
      if (id) logged.set(id, Math.max(logged.get(id) ?? 0, e.createdAt));
    } catch { /* ligne illisible : ignorée */ }
  }
  const known = clients.map((c) => ({ ...c, lastFollowupSentAt: c.lastFollowupSentAt ?? logged.get(c.id) ?? null }));

  for (const { client } of clientsARelancer(known, appointments, Date.now())) {
    try {
      const url = unsubscribeUrl(await storage.ensureClientOptOutToken(client.id));
      const mail = await renderUserTemplate(user.id, "relance", {
        "client.name": `${client.firstName} ${client.lastName}`.trim(),
        "client.firstName": client.firstName,
        "client.email": client.email || "",
        "practitioner.name": user.name || user.email || "",
        "practitioner.email": user.email || "",
        bookingLink: bookingLink(user),
      }, { unsubscribeUrl: url });
      if (out.sent + out.errors > 0) await pause(PAUSE_MS);
      // Noté avant l'envoi : un arrêt au mauvais moment perd une relance plutôt que de la doubler.
      await storage.updateClient(client.id, { lastFollowupSentAt: Date.now() } as any);
      const res = await send(cfg, client.email!, mail.subject, mail.html, mail.text, undefined, unsubscribeHeaders(url));
      if (res.ok) {
        out.sent++;
        recordEvent(user.id, "relance_envoyee", { clientId: client.id });
      } else {
        await storage.updateClient(client.id, { lastFollowupSentAt: client.lastFollowupSentAt ?? null } as any);
        out.errors++;
        console.error(`[relance] échec user=${user.id} cliente=${client.id} : ${res.error}`);
      }
    } catch (e) {
      out.errors++;
      console.error(`[relance] user=${user.id} cliente=${client.id} :`, errorSummary(e));
    }
  }
  return out;
}
