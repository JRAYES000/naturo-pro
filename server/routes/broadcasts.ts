/**
 * server/routes/broadcasts.ts — message groupé à toutes les clientes (lot 2b).
 *
 * GET  /api/broadcasts        historique, nombre de destinataires, quota du jour
 * POST /api/broadcasts/test   envoi d'essai à la praticienne elle-même
 * POST /api/broadcasts        envoi à toutes les clientes (en tâche de fond)
 *
 * POST /api/broadcasts/:id/resume  termine un envoi coupé par un redémarrage
 *
 * Expéditeur : la clé de la praticienne, sinon l'envoi système à son nom (getClientEmailConfig).
 * Les quotas (BROADCAST_LIMITS) protègent la réputation du domaine d'envoi.
 */
import type { Express } from "express";
import { z } from "zod";
import { storage, serialiserParUser } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { sendEmail, sendErrorMessage, type EmailConfig, type SendResult } from "../email";
import {
  BROADCAST_LIMITS, broadcastRecipients, broadcastRefusal, renderBroadcastEmail, unsubscribeHeaders, unsubscribeUrl,
} from "../broadcast";
import { background, isStopping } from "../background";
import { errorSummary } from "../errors";
import { getClientEmailConfig, getEmailConfigForUser } from "./helpers/email-sending";
import { zodMessage } from "../zod-message";
import type { Client, ClientBroadcast } from "@shared/schema-active";

const practitionerName = (user: any) => user.emailFromName || user.name || "votre naturopathe";

/** Envois qui tournent dans ce processus. « sending » en base sans être ici : coupé par un redémarrage. */
const running = new Set<number>();
const isInterrupted = (b: Pick<ClientBroadcast, "id" | "status">) => b.status === "sending" && !running.has(b.id);

/**
 * Envoie le message à chaque destinataire, une par une (débit limité), consigne
 * l'envoi dans le journal de suivi de chaque cliente et met à jour le compteur.
 * Un arrêt du serveur l'interrompt entre deux clientes : il reste « sending », à reprendre à la main.
 * Exporté pour les tests (envoi et pause injectables).
 */
export async function runBroadcast(
  broadcastId: number,
  user: any,
  recipients: Client[],
  message: { subject: string; body: string },
  deps: {
    send?: (cfg: EmailConfig, to: string, subject: string, html: string, text: string, headers: Record<string, string>) => Promise<SendResult>;
    pause?: (ms: number) => Promise<void>;
    /** Clientes déjà servies avant une reprise. */
    alreadySent?: number;
  } = {},
): Promise<{ sent: number; failed: number }> {
  const base = getClientEmailConfig(user);
  // Un compte qui n'aurait pas droit à cet envoi par Naturo Pro ne l'obtient pas par le repli de sa propre
  // clé : un expéditeur non vérifié ferait partir chaque message par le domaine commun à toutes.
  const cfg = base && getEmailConfigForUser(user) && broadcastRefusal(user, (deps.alreadySent ?? 0) + recipients.length, false)
    ? { ...base, noSystemFallback: true } : base;
  const send = deps.send ?? ((c, to, s, h, t, hd) => sendEmail(c, to, s, h, t, undefined, hd));
  const pause = deps.pause ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const progress = (patch: Partial<ClientBroadcast>) => storage.updateBroadcast(broadcastId, patch)
    .catch((e) => { console.error(`[broadcast ${broadcastId}] compteur :`, errorSummary(e)); });
  let sent = deps.alreadySent ?? 0;
  let failed = 0;
  for (let i = 0; i < recipients.length; i++) {
    if (isStopping()) {
      await progress({ sentCount: sent, failedCount: failed });
      return { sent, failed };
    }
    const c = recipients[i];
    try {
      if (!cfg) throw new Error("Configuration email manquante");
      const url = unsubscribeUrl(await storage.ensureClientOptOutToken(c.id));
      const mail = renderBroadcastEmail({ subject: message.subject, body: message.body, client: c, practitionerName: practitionerName(user), unsubscribeUrl: url });
      const r = await send(cfg, c.email!, mail.subject, mail.html, mail.text, unsubscribeHeaders(url));
      if (!r.ok) throw new Error(r.error);
      sent++;
      // Le message est parti : une panne du journal ne le compte pas en échec.
      await storage.createClientFollowup({ userId: user.id, clientId: c.id, kind: "email", content: `Message groupé : ${message.subject}`, occurredAt: Date.now(), broadcastId })
        .catch((e) => console.error(`[broadcast ${broadcastId}] journal cliente=${c.id} :`, errorSummary(e)));
    } catch (e: any) {
      failed++;
      console.error(`[broadcast ${broadcastId}] cliente=${c.id} :`, errorSummary(e));
    }
    // Compteur visible pendant l'envoi (toutes les 10 clientes et à la fin).
    if ((i + 1) % 10 === 0) await progress({ sentCount: sent, failedCount: failed });
    if (i < recipients.length - 1) await pause(BROADCAST_LIMITS.pauseMs);
  }
  await progress({ sentCount: sent, failedCount: failed, status: sent ? "sent" : "failed", finishedAt: Date.now() });
  return { sent, failed };
}

const messageSchema = z.object({
  subject: z.string().trim().min(1, "Écrivez un objet.").max(BROADCAST_LIMITS.subjectMax),
  body: z.string().trim().min(1, "Écrivez votre message.").max(BROADCAST_LIMITS.bodyMax),
});

/** Lance l'envoi en arrière-plan : environ 0,6 s par cliente. */
function start(b: ClientBroadcast, user: any, recipients: Client[], alreadySent = 0): void {
  running.add(b.id);
  background(`broadcast ${b.id}`, runBroadcast(b.id, user, recipients, { subject: b.subject, body: b.body }, { alreadySent })
    .finally(() => running.delete(b.id)));
}

/** Destinataires restantes d'un envoi interrompu, relues maintenant : une désinscription récente compte. */
export async function remainingRecipients(b: ClientBroadcast): Promise<{ recipients: Client[]; alreadySent: number }> {
  const served = new Set(await storage.listBroadcastClientIds(b));
  const all = await storage.listClients(b.userId);
  // Une adresse partagée par deux fiches n'a pas à recevoir le message deux fois.
  const servedEmails = new Set(all.filter((c) => served.has(c.id)).map((c) => (c.email || "").trim().toLowerCase()));
  const recipients = broadcastRecipients(all).filter((c) => !servedEmails.has(c.email!.trim().toLowerCase()));
  return { recipients: recipients.slice(0, Math.max(0, BROADCAST_LIMITS.maxRecipients - served.size)), alreadySent: served.size };
}

export function registerBroadcastRoutes(app: Express): void {
  app.get("/api/broadcasts", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const history = await storage.listBroadcasts(req.userId!, 20);
    const since = Date.now() - 24 * 3600 * 1000;
    const recipients = broadcastRecipients(await storage.listClients(req.userId!));
    const usesOwnKey = !!getEmailConfigForUser(user);
    res.json({
      history: history.map((b) => ({ ...b, interrupted: isInterrupted(b) })),
      usesOwnKey,
      blocked: broadcastRefusal(user, recipients.length, usesOwnKey),
      recipients: Math.min(recipients.length, BROADCAST_LIMITS.maxRecipients),
      totalEligible: recipients.length,
      sentLast24h: history.filter((b) => b.createdAt >= since).length,
      maxPerDay: BROADCAST_LIMITS.maxPerDay,
      maxRecipients: BROADCAST_LIMITS.maxRecipients,
      emailReady: !!getClientEmailConfig(user),
    });
  });

  app.post("/api/broadcasts/test", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = messageSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { subject: "Objet", body: "Message" }));
    const user = await storage.getUserById(req.userId!);
    if (!user?.email) return res.status(400).json({ message: "Votre compte n'a pas d'adresse e-mail." });
    const cfg = getClientEmailConfig(user);
    if (!cfg) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas configuré." });
    const prenom = (user.name || "").trim().split(/\s+/)[0] || "";
    const url = unsubscribeUrl("exemple");
    const mail = renderBroadcastEmail({ ...parsed.data, client: { firstName: prenom, lastName: "" }, practitionerName: practitionerName(user), unsubscribeUrl: url });
    const r = await sendEmail(cfg, user.email, `[Essai] ${mail.subject}`, mail.html, mail.text);
    if (!r.ok) return res.status(502).json({ message: sendErrorMessage(r.error, cfg.provider !== "emailit") });
    res.json({ ok: true, to: user.email });
  });

  app.post("/api/broadcasts", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = messageSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { subject: "Objet", body: "Message" }));
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    if (!getClientEmailConfig(user)) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas configuré." });

    // Un compte à la fois : deux clics simultanés passaient tous les deux sous la limite.
    const { status, body } = await serialiserParUser(user.id, async () => {
      const since = Date.now() - 24 * 3600 * 1000;
      const recent = (await storage.listBroadcasts(user.id, 10)).filter((b) => b.createdAt >= since);
      if (recent.length >= BROADCAST_LIMITS.maxPerDay) {
        return { status: 429, body: { message: `Limite atteinte : ${BROADCAST_LIMITS.maxPerDay} messages groupés par 24 heures.` } };
      }
      if (recent.some((b) => running.has(b.id))) return { status: 409, body: { message: "Un message groupé est déjà en cours d'envoi." } };
      const recipients = broadcastRecipients(await storage.listClients(user.id)).slice(0, BROADCAST_LIMITS.maxRecipients);
      if (!recipients.length) return { status: 400, body: { message: "Aucune cliente avec une adresse e-mail à qui écrire." } };
      const refusal = broadcastRefusal(user, recipients.length, !!getEmailConfigForUser(user));
      if (refusal) return { status: 403, body: { message: refusal } };
      const b = await storage.createBroadcast({ userId: user.id, ...parsed.data, recipientCount: recipients.length });
      start(b, user, recipients);
      return { status: 202, body: { id: b.id, recipientCount: recipients.length } };
    });
    res.status(status).json(body);
  });

  /** Geste de la praticienne, hors limite du jour : les clientes déjà servies ne reçoivent rien. */
  app.post("/api/broadcasts/:id/resume", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    if (!getClientEmailConfig(user)) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas configuré." });
    const { status, body } = await serialiserParUser(user.id, async () => {
      const b = await storage.getBroadcast(Number(req.params.id) || 0);
      if (!b || b.userId !== user.id) return { status: 404, body: { message: "Message introuvable." } };
      if (!isInterrupted(b)) return { status: 409, body: { message: "Cet envoi n'est pas interrompu." } };
      const { recipients, alreadySent } = await remainingRecipients(b);
      if (!recipients.length) {
        await storage.updateBroadcast(b.id, { status: alreadySent ? "sent" : "failed", sentCount: alreadySent, finishedAt: Date.now() });
        return { status: 200, body: { id: b.id, recipientCount: 0 } };
      }
      await storage.updateBroadcast(b.id, { recipientCount: alreadySent + recipients.length });
      start(b, user, recipients, alreadySent);
      return { status: 202, body: { id: b.id, recipientCount: recipients.length } };
    });
    res.status(status).json(body);
  });
}
