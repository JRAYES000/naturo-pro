/**
 * server/routes/packages.ts — domaine Forfaits / carnets de séances
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { zodMessage } from "../zod-message";
import { insertPackageSchema } from "@shared/schema-active";

export const patchPackageSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  totalSessions: z.number().int().positive().optional(),
  usedSessions: z.number().int().min(0).optional(),
  priceCents: z.number().int().min(0).optional(),
  notes: z.string().nullable().optional(),
}).strict();

const LABELS = { name: "Nom du forfait", totalSessions: "Nombre de séances", usedSessions: "Séances faites" };

/** Total trop petit pour les séances déjà faites : message, ou null si les deux nombres s'accordent. */
export function sessionsConflict(total: number, used: number): string | null {
  if (used <= total) return null;
  return used > 1
    ? `${used} séances sont déjà utilisées : le total ne peut pas être inférieur.`
    : "Une séance est déjà utilisée : le total ne peut pas être inférieur.";
}

export function registerPackageRoutes(app: Express): void {
  // Liste tous les forfaits (optionnellement filtrée par clientId)
  app.get("/api/packages", requireAuth, async (req: AuthedRequest, res) => {
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;
    res.json(await storage.listPackages(req.userId!, clientId));
  });

  // Détail d'un forfait avec ownership check
  app.get("/api/packages/:id", requireAuth, async (req: AuthedRequest, res) => {
    const pkg = await storage.getPackage(Number(req.params.id));
    if (!pkg || pkg.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(pkg);
  });

  // Création d'un forfait
  app.post("/api/packages", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = insertPackageSchema.safeParse({ ...req.body, userId: req.userId });
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const data = { ...parsed.data };
    // Le client doit appartenir à ce praticien (même contrôle que sur GET/PATCH/DELETE
    // ci-dessous, absent ici jusqu'alors : un clientId inexistant ou d'une autre
    // praticienne était accepté sans erreur).
    const client = await storage.getClient(data.clientId);
    if (!client || client.userId !== req.userId) return res.status(400).json({ message: "Client invalide" });
    // Même plafond qu'en modification (PATCH ci-dessous) : usedSessions ne doit
    // jamais dépasser totalSessions, y compris à la création.
    if (data.usedSessions !== undefined) {
      data.usedSessions = Math.min(data.usedSessions, data.totalSessions);
    }
    const pkg = await storage.createPackage({ ...data, userId: req.userId! });
    res.json(pkg);
  });

  // Consomme une séance — incrément atomique côté serveur (voir usePackageSession).
  app.post("/api/packages/:id/use-session", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const pkg = await storage.getPackage(id);
    if (!pkg || pkg.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const updated = await storage.usePackageSession(id, req.userId!);
    if (!updated) return res.status(409).json({ message: "Toutes les séances de ce forfait sont déjà utilisées." });
    res.json(updated);
  });

  // Rend une séance décomptée par erreur.
  app.post("/api/packages/:id/restore-session", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const pkg = await storage.getPackage(id);
    if (!pkg || pkg.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const updated = await storage.restorePackageSession(id, req.userId!);
    if (!updated) return res.status(409).json({ message: "Aucune séance n'a été utilisée sur ce forfait." });
    res.json(updated);
  });

  // Mise à jour partielle (y compris incrément usedSessions)
  app.patch("/api/packages/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const pkg = await storage.getPackage(id);
    if (!pkg || pkg.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = patchPackageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const patch = parsed.data;
    const conflict = sessionsConflict(patch.totalSessions ?? pkg.totalSessions, patch.usedSessions ?? pkg.usedSessions);
    if (conflict) return res.status(400).json({ message: conflict });
    const updated = await storage.updatePackage(id, patch);
    res.json(updated);
  });

  // Suppression
  app.delete("/api/packages/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const pkg = await storage.getPackage(id);
    if (!pkg || pkg.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    await storage.deletePackage(id);
    res.json({ ok: true });
  });
}
