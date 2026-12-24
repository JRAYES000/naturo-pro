/**
 * server/routes/reminders.ts — page Rappels et rappel envoyé à la main
 *
 *   - GET  /api/reminders/log
 *   - GET  /api/reminders/stats
 *   - POST /api/appointments/:id/send-reminder
 *
 * Les rappels automatiques partent de routes/cron.ts ; les deux chemins construisent l'e-mail
 * avec buildReminder.
 */
import type { Express } from "express";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { sendEmail, sendErrorMessage } from "../email";
import { reminderSendAt } from "../email-templates/appointment-vars";
import { zonedParts, zonedTimeToUtc } from "../timezone";
import { getClientEmailConfig } from "./helpers/email-sending";
import { buildReminder, CATCH_UP_HOURS, getRemindersActiveState } from "./helpers/reminders";

const DAY = 86_400_000;
/** Lignes renvoyées par bloc : trente jours d'un agenda plein. */
const LOG_MAX = 300;

type LogAppointment = {
  id: number; startAt: number; status: string | null; clientId: number | null; clientEmail: string | null;
  clientFirstName: string | null; clientLastName: string | null;
  reminderSent: boolean | null; reminderSentAt: number | null; clientCancelledAt: number | null;
};

/**
 * État du rappel d'un rendez-vous, avec les règles de l'envoi réel.
 *  - disabled : aucune adresse e-mail ;
 *  - failed : l'heure d'envoi et son rattrapage sont passés, les rappels sont actifs, rien n'est parti ;
 *  - late : pris après l'heure d'envoi, trop tard pour un rappel ;
 *  - past : rendez-vous passé sans rappel, sans panne connue (les rappels étaient peut-être coupés).
 * Exporté pour les tests.
 */
export function reminderStatus(
  a: Pick<LogAppointment, "startAt" | "status" | "reminderSent" | "reminderSentAt" | "clientCancelledAt"> & { createdAt?: number },
  opts: { email: string | null; active: boolean; hour: number; now: number; lastErrorAt?: number | null },
): "sent" | "pending" | "disabled" | "past" | "cancelled" | "failed" | "late" {
  if (a.status === "cancelled" || a.clientCancelledAt) return "cancelled";
  if (a.reminderSent) return "sent";
  if (!opts.email) return "disabled";
  const due = reminderSendAt(a.startAt, opts.hour);
  // Pris après l'heure d'envoi : la confirmation vient de partir, aucun rappel n'est prévu.
  const late = (a.createdAt ?? 0) >= due;
  const missed = opts.active && !late && opts.now > due + (CATCH_UP_HOURS + 1) * 3_600_000;
  if (!missed && a.startAt > opts.now) return late && !a.reminderSentAt ? "late" : a.reminderSentAt && opts.now > due ? "sent" : "pending";
  // Envoyé à la main, longtemps avant : la cliente a bien reçu un rappel.
  if (a.reminderSentAt) return "sent";
  return missed && (a.startAt > opts.now || (opts.lastErrorAt ?? 0) >= due) ? "failed" : "past";
}

export function registerReminderRoutes(app: Express): void {
  /** Rendez-vous à rappeler : ni créneau bloqué, ni demande pas encore acceptée. */
  const remindable = (a: LogAppointment) => a.status !== "blocked" && a.status !== "pending";

  /**
   * GET /api/reminders/log — les 30 prochains jours, du plus proche au plus lointain, puis les 7
   * derniers, du plus récent au plus ancien.
   */
  app.get("/api/reminders/log", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const now = Date.now();
    const user = await storage.getUserById(userId);
    const active = !!user && getRemindersActiveState(user).active;
    const hour = user?.reminderHourLocal ?? 10;
    const rows = ((await storage.listAppointmentsForReminderLog(userId, now - 7 * DAY, now + 30 * DAY)) as Array<LogAppointment & { createdAt: number }>).filter(remindable);
    const upcoming = rows.filter((a) => a.startAt >= now).sort((a, b) => a.startAt - b.startAt).slice(0, LOG_MAX);
    const past = rows.filter((a) => a.startAt < now).sort((a, b) => b.startAt - a.startAt).slice(0, LOG_MAX);
    const clients = new Map((await storage.listClients(userId)).map((c) => [c.id, c]));

    res.json([...upcoming, ...past].map((a) => {
      const c = a.clientId ? clients.get(a.clientId) : undefined;
      const email = c?.email || a.clientEmail || null;
      const name = `${c?.firstName || a.clientFirstName || ""} ${c?.lastName || a.clientLastName || ""}`.trim();
      return {
        id: a.id,
        clientName: name || "(sans nom)",
        clientEmail: email,
        scheduledAt: a.startAt,
        status: reminderStatus(a, { email, active, hour, now, lastErrorAt: user?.lastEmailErrorAt }),
        reminderSentAt: a.reminderSentAt || null,
      };
    }));
  });

  /**
   * GET /api/reminders/stats — compteurs, prochain envoi à l'heure choisie dans Paramètres, et
   * dernière panne d'envoi.
   */
  app.get("/api/reminders/stats", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const now = Date.now();
    const user = await storage.getUserById(userId);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const { active, reason } = getRemindersActiveState(user);
    const hour = user.reminderHourLocal ?? 10;

    const all = await storage.listAllAppointments(userId);
    const p = zonedParts(now);
    const startOfMonth = zonedTimeToUtc(p.year, p.month, 1, 0, 0);
    const sent = all.filter((a) => a.reminderSentAt || a.reminderSent);

    // Mêmes règles que l'envoi, adresse de la fiche comprise.
    const withEmail = new Set((await storage.listClients(userId)).filter((c) => c.email).map((c) => c.id));
    const waiting = all.filter((a) =>
      a.startAt > now && a.startAt <= now + 30 * DAY && remindable(a) && a.status !== "cancelled" && !a.clientCancelledAt
      && !a.reminderSent && a.createdAt < reminderSendAt(a.startAt, hour) && (a.clientEmail || (a.clientId && withEmail.has(a.clientId))));
    const nextSendAt = waiting.map((a) => reminderSendAt(a.startAt, hour)).filter((t) => t > now).sort((a, b) => a - b)[0] ?? null;

    res.json({
      sentThisMonth: sent.filter((a) => (a.reminderSentAt ?? 0) >= startOfMonth).length,
      sentTotal: sent.length,
      pendingCount: waiting.length,
      nextSendAt: active ? nextSendAt : null,
      reminderHour: hour,
      active,
      reason,
    });
  });

  // ────── Rappel envoyé à la main ──────
  app.post("/api/appointments/:id/send-reminder", requireAuth, async (req: AuthedRequest, res) => {
    const appt = await storage.getAppointment(Number(req.params.id) || 0);
    if (!appt || appt.userId !== req.userId) return res.status(404).json({ message: "Rendez-vous introuvable." });
    if (appt.status === "cancelled" || appt.clientCancelledAt) return res.status(409).json({ message: "Ce rendez-vous est annulé." });
    if (appt.status === "pending") return res.status(409).json({ message: "Acceptez d'abord cette demande : la cliente recevra sa confirmation." });
    if (appt.status === "blocked") return res.status(409).json({ message: "Ce créneau est bloqué, il n'a pas de cliente." });
    if (appt.startAt <= Date.now()) return res.status(400).json({ message: "Ce rendez-vous est passé." });

    const user = await storage.getUserById(req.userId!);
    // Geste volontaire de la praticienne : sans clé personnelle, l'e-mail part par l'envoi système, à son nom.
    const cfg = getClientEmailConfig(user);
    if (!user || !cfg) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas encore configuré. Ouvrez Paramètres pour l'activer." });
    const { to, subject, html, text, patch } = await buildReminder(appt, user);
    if (!to) return res.status(400).json({ message: "Cette cliente n'a pas d'adresse e-mail." });

    const r = await sendEmail(cfg, to, subject, html, text);
    if (!r.ok) return res.status(502).json({ message: sendErrorMessage(r.error, cfg.provider !== "emailit") });
    await storage.updateAppointment(appt.id, patch as any);
    res.json({ success: true, alreadySent: !!appt.reminderSent, sentAt: patch.reminderSentAt });
  });
}
