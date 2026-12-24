/**
 * server/routes/email-templates.ts — les quatre e-mails que la praticienne peut personnaliser
 * (confirmation, rappel, annulation, relance), et l'interrupteur de la relance.
 *
 * Sans modèle enregistré, le texte d'origine (email-templates/defaults.ts) est lu à la volée.
 */
import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { errorSummary, GENERIC_ERROR_MESSAGE } from "../errors";
import { unsubscribeUrl } from "../broadcast";
import { getDefaultTemplate } from "../email-templates/defaults";
import { renderTemplate, type TemplateVars } from "../email-templates/render";
import { appUrl } from "../app-url";
import { appointmentVars, bookingLink, manageLink } from "../email-templates/appointment-vars";
import { getEmailConfigForUser } from "./helpers/email-sending";
import { followupActive, getLocalDayBounds, RELANCE_DAYS } from "./helpers/reminders";
import { zodMessage } from "../zod-message";

const VALID_KINDS = ["confirmation", "reminder_d1", "cancellation", "relance"] as const;
type ValidKind = typeof VALID_KINDS[number];

function isValidKind(k: unknown): k is ValidKind {
  return typeof k === "string" && (VALID_KINDS as readonly string[]).includes(k);
}

/** La colonne accepte 65 535 octets ; au-delà la base refusait sans explication. */
const BODY_MAX_BYTES = 60_000;

export const templateSchema = z.object({
  subject: z.string().trim().min(1, "Écrivez l'objet de l'e-mail.").max(500, "Objet trop long : 500 caractères au plus."),
  bodyHtml: z.string().min(1, "Écrivez le texte de l'e-mail.")
    .refine((v) => !/<img\b[^>]*\bsrc\s*=\s*["']?\s*data:/i.test(v), "Une image collée ne s'affiche pas dans les messageries. Retirez-la, puis enregistrez.")
    .refine((v) => Buffer.byteLength(v) <= BODY_MAX_BYTES, "Modèle trop lourd. Raccourcissez le texte ou retirez la mise en forme copiée d'un autre logiciel."),
});

const defaultRow = (userId: number, kind: ValidKind) => ({ id: null, userId, kind, ...getDefaultTemplate(kind), updatedAt: null, isDefault: true });

/** Journal sans les données : l'erreur de Drizzle contient tout le texte du modèle. */
function fail(res: Response, label: string, e: unknown) {
  console.error(`[email-templates ${label}]`, errorSummary(e));
  res.status(500).json({ message: GENERIC_ERROR_MESSAGE });
}

/** Rendez-vous d'exemple : mêmes variables qu'un vrai envoi de ce modèle, avec des liens sans effet. */
function sampleVars(kind: ValidKind, user: any): TemplateVars {
  const client = { firstName: "Marie", lastName: "Dupont", email: "marie@exemple.fr" };
  if (kind === "relance") {
    return {
      "client.name": "Marie Dupont", "client.firstName": client.firstName, "client.email": client.email,
      "practitioner.name": user.name || user.email, "practitioner.email": user.email, bookingLink: bookingLink(user),
    };
  }
  const startAt = getLocalDayBounds(kind === "reminder_d1" ? 1 : 7).from + 14.5 * 3_600_000;
  return appointmentVars({
    appt: { startAt, endAt: startAt + 60 * 60_000, location: "cabinet" },
    cat: { name: "Consultation de naturopathie" },
    user, client,
    confirmLink: kind === "reminder_d1" ? `${appUrl()}/api/rdv/confirm/exemple` : "",
    cancelLink: kind === "cancellation" ? "" : manageLink("exemple"),
  });
}

export function registerEmailTemplateRoutes(app: Express): void {
  app.get("/api/email-templates", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const saved = await storage.listEmailTemplates(req.userId!);
      res.json(VALID_KINDS.map((kind) => saved.find((t) => t.kind === kind) ?? defaultRow(req.userId!, kind)));
    } catch (e) {
      fail(res, "liste", e);
    }
  });

  /** Relance automatique : allumée ou non, et si elle peut partir. */
  const followupState = async (userId: number) => {
    const user = await storage.getUserById(userId);
    return {
      enabled: followupActive(user ?? {}, !!(await storage.getEmailTemplate(userId, "relance"))),
      delayDays: RELANCE_DAYS,
      emailReady: !!getEmailConfigForUser(user),
    };
  };

  app.get("/api/email-templates/relance/automation", requireAuth, async (req: AuthedRequest, res) => {
    try {
      res.json(await followupState(req.userId!));
    } catch (e) {
      fail(res, "relance", e);
    }
  });

  app.put("/api/email-templates/relance/automation", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Demande incomplète." });
    try {
      await storage.updateUser(req.userId!, { followupEnabled: parsed.data.enabled } as any);
      res.json(await followupState(req.userId!));
    } catch (e) {
      fail(res, "relance", e);
    }
  });

  app.get("/api/email-templates/:kind", requireAuth, async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (!isValidKind(kind)) return res.status(400).json({ message: "Modèle inconnu." });
    try {
      res.json((await storage.getEmailTemplate(req.userId!, kind)) ?? defaultRow(req.userId!, kind));
    } catch (e) {
      fail(res, kind, e);
    }
  });

  /** Texte d'origine, même quand un modèle est enregistré. */
  app.get("/api/email-templates/:kind/default", requireAuth, async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (!isValidKind(kind)) return res.status(400).json({ message: "Modèle inconnu." });
    res.json(getDefaultTemplate(kind));
  });

  app.put("/api/email-templates/:kind", requireAuth, async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (!isValidKind(kind)) return res.status(400).json({ message: "Modèle inconnu." });
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    try {
      // Enregistrer un texte n'allume pas la relance : seul l'interrupteur le fait.
      if (kind === "relance") await freezeFollowup(req.userId!);
      res.json(await storage.upsertEmailTemplate(req.userId!, kind, parsed.data));
    } catch (e) {
      fail(res, `${kind} enregistrement`, e);
    }
  });

  /** Retour au texte d'origine : le modèle enregistré est supprimé. */
  app.delete("/api/email-templates/:kind", requireAuth, async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (!isValidKind(kind)) return res.status(400).json({ message: "Modèle inconnu." });
    try {
      if (kind === "relance") await freezeFollowup(req.userId!);
      await storage.deleteEmailTemplate(req.userId!, kind);
      res.json(defaultRow(req.userId!, kind));
    } catch (e) {
      fail(res, `${kind} remise à l'origine`, e);
    }
  });

  /** Écrit l'état actuel de la relance avant que son modèle change : il ne dépendra plus que de l'interrupteur. */
  async function freezeFollowup(userId: number): Promise<void> {
    const user = await storage.getUserById(userId);
    if (user?.followupEnabled != null) return;
    await storage.updateUser(userId, { followupEnabled: !!(await storage.getEmailTemplate(userId, "relance")) } as any);
  }

  /** Aperçu du brouillon reçu, sinon du modèle enregistré. */
  app.post("/api/email-templates/:kind/preview", requireAuth, async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (!isValidKind(kind)) return res.status(400).json({ message: "Modèle inconnu." });
    const draft = z.object({ subject: z.string().max(500), bodyHtml: z.string().max(200_000) }).partial().safeParse(req.body ?? {});
    if (!draft.success) return res.status(400).json({ message: "Modèle trop long pour être affiché." });
    try {
      const user = await storage.getUserById(req.userId!);
      if (!user) return res.status(401).json({ message: "Non authentifié" });
      const { subject, bodyHtml } = draft.data;
      const template = subject !== undefined && bodyHtml !== undefined
        ? { subject, bodyHtml }
        : (await storage.getEmailTemplate(user.id, kind)) ?? getDefaultTemplate(kind);
      const { subject: renderedSubject, html } = renderTemplate(template, sampleVars(kind, user), kind === "relance" ? { unsubscribeUrl: unsubscribeUrl("exemple") } : {});
      res.json({ subject: renderedSubject, html });
    } catch (e) {
      fail(res, `${kind} aperçu`, e);
    }
  });
}
