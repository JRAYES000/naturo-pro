/**
 * server/routes/clients.ts — domaine Clients (+ sous-ressources appointments/notes)
 *
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Handlers verbatim,
 * comportement strictement identique. Les routes /clients/:id/appointments et
 * /clients/:id/notes ne font que des lectures storage scoped client (aucun couplage
 * avec le domaine appointments).
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { clientEmailSchema } from "@shared/schema-active";
import { CLIENT_HEALTH_FIELDS, hasFullAccess, sanitizeClientForPlan, stripClientHealthFields } from "@shared/plan-access";
import { errorSummary } from "../errors";
import { zodMessage } from "../zod-message";
import { duplicateFinder, parseClientsCsv } from "./helpers/csv-clients";
import { syncApptToGoogle } from "./helpers/google-sync";

// Lot 1 (décisions 5-6) — la fiche client du socle gratuit se limite aux
// coordonnées (nom, email, téléphone). Les champs santé/étendus (naissance,
// adresse, allergies, antécédents, hygiène de vie, pense-bête) sont neutralisés
// en lecture ET ignorés en écriture pour un compte sans accès complet : le
// serveur fait foi, l'interface (ClientDetail/Clients) affiche l'état bloqué.
async function fullAccessFor(req: AuthedRequest): Promise<boolean> {
  const u = req.user ?? (await storage.getUserById(req.userId!));
  return hasFullAccess(u);
}

/**
 * Sans accès complet, une donnée de santé saisie ne part pas à la trappe en silence : l'écran a pu
 * être ouvert avant la fin de l'essai. L'interface envoie parfois tous les champs : seule une
 * valeur remplie et différente de la base compte.
 */
function writesHealthData(body: Record<string, unknown>, current?: Record<string, unknown>): boolean {
  return CLIENT_HEALTH_FIELDS.some((f) => {
    const value = body[f];
    return value != null && String(value).trim() !== "" && String(value) !== String(current?.[f] ?? "");
  });
}
const HEALTH_LOCKED = {
  message: "Les informations de santé font partie de l'abonnement : rien n'a été enregistré. Votre saisie est encore à l'écran.",
  code: "PLAN_UPGRADE_REQUIRED",
};

/** Efface de Google Agenda les événements créés par l'application. Rend ceux qui y restent. */
async function removeFromGoogle(userId: number, clientId: number): Promise<number> {
  const linked = (await storage.listClientAppointments(clientId)).filter((a) => a.googleEventId);
  const ours = linked.filter((a) => a.source !== "google");
  let removed = 0;
  for (let i = 0; i < ours.length; i += 5) {
    const results = await Promise.all(ours.slice(i, i + 5).map((a) => syncApptToGoogle("delete", userId, a)));
    removed += results.filter((r) => r === null).length; // undefined : Google a refusé ou n'est plus relié
  }
  return linked.length - removed;
}

// Limite les champs modifiables via PATCH (empêche le transfert via {userId:X}).
// email réutilise clientEmailSchema (shared/schema.ts) — même règle qu'à la création,
// pour ne plus jamais diverger entre POST et PATCH.
const patchClientSchema = z.object({
  firstName: z.string().min(1).max(255).optional(),
  lastName: z.string().min(1).max(255).optional(),
  email: clientEmailSchema,
  phone: z.string().max(50).nullable().optional(),
  dateOfBirth: z.string().max(20).nullable().optional(),
  address: z.string().nullable().optional(),
  // Lot 5 (QC Facture) — code postal / ville, repris sur les factures.
  postalCode: z.string().max(20).nullable().optional(),
  city: z.string().max(255).nullable().optional(),
  allergies: z.string().nullable().optional(),
  antecedents: z.string().nullable().optional(),
  // Traitements médicamenteux en cours (saisie aidée par la BDPM).
  currentTreatments: z.string().max(5000).nullable().optional(),
  lifestyleNotes: z.string().nullable().optional(),
  penseBete: z.string().nullable().optional(),
  // Lot 4 — B2B + morphologie
  // Réforme 2026 : association et entité publique s'ajoutent (e-reporting, Chorus Pro).
  clientType: z.enum(["particulier", "entreprise", "association", "public"]).optional(),
  companyName: z.string().max(255).nullable().optional(),
  companySiret: z.string().max(32).nullable().optional(),
  companyVatNumber: z.string().max(32).nullable().optional(),
  // Colonnes entières : « 62,5 » s'arrondit, il ne fait plus refuser toute la fiche.
  heightCm: z.number().min(0).max(300).transform(Math.round).nullable().optional(),
  weightKg: z.number().min(0).max(500).transform(Math.round).nullable().optional(),
  // Lot 2b — désinscription des messages groupés (demandée de vive voix, par exemple).
  emailOptOut: z.boolean().optional(),
}).strict();

/** Création : mêmes règles, prénom et nom exigés. Archivage, désinscription et jetons ne se posent pas d'ici. */
const createClientSchema = patchClientSchema.omit({ emailOptOut: true }).required({ firstName: true, lastName: true }).strip();

// Lot 2b — journal de suivi daté.
export const FOLLOWUP_KINDS = ["appel", "email", "message", "rencontre", "note"] as const;
const followupSchema = z.object({
  kind: z.enum(FOLLOWUP_KINDS).default("note"),
  content: z.string().trim().min(1, "Écrivez ce que vous voulez noter.").max(5000),
  occurredAt: z.number().int().positive().optional(),
});

export function registerClientRoutes(app: Express): void {
  // Import CSV de coordonnées (Lot 3) — la vraie barrière d'entrée depuis
  // Excel/carnet. Coordonnées uniquement, jamais de champ santé.
  app.post("/api/clients/import", requireAuth, async (req: AuthedRequest, res) => {
    // `apercu` : même lecture, même tri, rien d'écrit. La praticienne voit ce qui va entrer.
    const schema = z.object({ csv: z.string().min(1).max(500_000), apercu: z.boolean().default(false) });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Fichier CSV manquant ou trop volumineux" });

    const result = parseClientsCsv(parsed.data.csv);
    if (result.erreurGlobale) return res.status(400).json({ message: result.erreurGlobale });

    const connues = duplicateFinder(await storage.listClients(req.userId!));
    const ignorees = result.erreurs.map((e) => ({ ligne: e.ligne, nom: "", motif: e.motif }));
    const avertissements = [...result.avertissements];
    const retenues: typeof result.rows = [];
    let doublons = 0;
    let echecsDeSuite = 0;
    for (const row of result.rows) {
      const nom = `${row.firstName} ${row.lastName}`;
      if (connues.isDuplicate(row)) {
        doublons++;
        ignorees.push({ ligne: row.ligne, nom, motif: "déjà dans vos fiches" });
        continue;
      }
      // Une ligne refusée par la base ne bloque pas les suivantes ; trois de suite, c'est une panne.
      if (echecsDeSuite >= 3) {
        ignorees.push({ ligne: row.ligne, nom, motif: "import interrompu, à relancer" });
        continue;
      }
      try {
        if (!parsed.data.apercu) await storage.createClient(req.userId!, { firstName: row.firstName, lastName: row.lastName, email: row.email, phone: row.phone } as any);
      } catch (e) {
        echecsDeSuite++;
        console.error(`[import-clients] user=${req.userId} ligne=${row.ligne} :`, errorSummary(e));
        ignorees.push({ ligne: row.ligne, nom, motif: "refusée par la base" });
        continue;
      }
      echecsDeSuite = 0;
      if (connues.sharesEmail(row)) avertissements.push({ ligne: row.ligne, motif: `e-mail déjà utilisé par une autre fiche (${row.email})` });
      connues.add(row);
      retenues.push(row);
    }
    ignorees.sort((a, b) => a.ligne - b.ligne);
    avertissements.sort((a, b) => a.ligne - b.ligne);
    res.json({
      ok: true,
      apercu: parsed.data.apercu,
      exemples: parsed.data.apercu ? retenues.slice(0, 5) : undefined,
      crees: retenues.length,
      doublons,
      ignorees,
      avertissements,
      colonnesIgnorees: result.colonnesIgnorees,
    });
  });

  app.get("/api/clients", requireAuth, async (req: AuthedRequest, res) => {
    const search = String(req.query.search || "");
    const full = await fullAccessFor(req);
    const list = await storage.listClients(req.userId!, search);
    res.json(list.map((c) => sanitizeClientForPlan(c as any, full)));
  });
  // Lot 5 (action P21) — dernier RDV par client, pour enrichir la liste Clients.
  app.get("/api/clients-last-appointment", requireAuth, async (req: AuthedRequest, res) => {
    res.json(await storage.mapClientLastAppointment(req.userId!));
  });
  app.get("/api/clients/:id", requireAuth, async (req: AuthedRequest, res) => {
    const c = await storage.getClient(Number(req.params.id));
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(sanitizeClientForPlan(c as any, await fullAccessFor(req)));
  });
  app.post("/api/clients", requireAuth, async (req: AuthedRequest, res) => {
    const full = await fullAccessFor(req);
    if (!full && writesHealthData(req.body ?? {})) return res.status(402).json(HEALTH_LOCKED);
    const parsed = createClientSchema.safeParse(stripClientHealthFields(req.body ?? {}, full));
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const created = await storage.createClient(req.userId!, parsed.data);
    res.json(sanitizeClientForPlan(created as any, full));
  });
  app.patch("/api/clients/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const full = await fullAccessFor(req);
    if (!full && writesHealthData(req.body ?? {}, c as any)) return res.status(402).json(HEALTH_LOCKED);
    const parsed = patchClientSchema.safeParse(stripClientHealthFields(req.body ?? {}, full));
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const { emailOptOut, ...rest } = parsed.data;
    const patch: Record<string, unknown> = { ...rest };
    if (emailOptOut !== undefined) patch.emailOptOutAt = emailOptOut ? (c.emailOptOutAt || Date.now()) : null;
    const updated = await storage.updateClient(id, patch as any);
    // L'ancienne adresse a pu recevoir une invitation, peut-être chez une inconnue : son accès s'arrête.
    const sameEmail = rest.email === undefined || (rest.email || "").trim().toLowerCase() === (c.email || "").trim().toLowerCase();
    const portalClosed = sameEmail ? 0 : await storage.deletePortalTokensForClient(id);
    res.json({ ...sanitizeClientForPlan(updated as any, full), portalClosed: portalClosed > 0 });
  });

  // Ferme l'accès à l'espace cliente : liens envoyés et sessions ouvertes. Libre même sans
  // abonnement, c'est un droit de la cliente.
  app.delete("/api/clients/:id/portal-access", requireAuth, async (req: AuthedRequest, res) => {
    const c = await storage.getClient(Number(req.params.id));
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json({ ok: true, closed: await storage.deletePortalTokensForClient(c.id) });
  });

  // Lot 2b — archivage : la fiche quitte la liste et les messages groupés, mais garde
  // tout son historique (rendez-vous, factures, notes) ; elle se désarchive à tout moment.
  app.post("/api/clients/:id/archive", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = z.object({ archived: z.boolean() }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const updated = await storage.updateClient(id, { archivedAt: parsed.data.archived ? Date.now() : null } as any);
    if (parsed.data.archived) await storage.deletePortalTokensForClient(id);
    res.json(sanitizeClientForPlan(updated as any, await fullAccessFor(req)));
  });

  // Lot 2b — journal de suivi : appels, emails, messages, rencontres, notes datées.
  app.get("/api/clients/:id/followups", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(await storage.listClientFollowups(id));
  });
  app.post("/api/clients/:id/followups", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = followupSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const created = await storage.createClientFollowup({
      userId: req.userId!, clientId: id, kind: parsed.data.kind, content: parsed.data.content,
      occurredAt: parsed.data.occurredAt ?? Date.now(),
    });
    res.status(201).json(created);
  });
  app.delete("/api/clients/:id/followups/:fid", requireAuth, async (req: AuthedRequest, res) => {
    const f = await storage.getClientFollowup(Number(req.params.fid));
    if (!f || f.userId !== req.userId || f.clientId !== Number(req.params.id)) return res.status(404).json({ message: "Introuvable" });
    await storage.deleteClientFollowup(f.id);
    res.json({ ok: true });
  });
  app.delete("/api/clients/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const googleRestants = await removeFromGoogle(req.userId!, id);
    await storage.detachClientFromDiscussions(id); // les discussions deviennent « Non classé », les échanges restent
    await storage.deleteClient(id);
    res.json({ ok: true, googleRestants });
  });
  app.get("/api/clients/:id/appointments", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(await storage.listClientAppointments(id));
  });
  app.get("/api/clients/:id/notes", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const c = await storage.getClient(id);
    if (!c || c.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(await storage.listClientNotes(id));
  });
}
