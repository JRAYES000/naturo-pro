/**
 * server/routes/admin.ts — administration : comptes, prolongation d'essai, connexion à la
 * place d'une praticienne, événements de conversion.
 *
 * Tout passe par requireAuth + requireAdmin (liste ADMIN_EMAILS), sauf GET /api/admin/me, qui
 * dit seulement si le compte courant est administrateur. La limite de débit est posée en amont
 * sur /api/admin (server/routes/index.ts).
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import {
  requireAuth, requireAdmin, isAdminUser,
  createSessionFor, setSessionCookie,
  type AuthedRequest,
} from "../auth";
import { publicUser } from "./helpers/tokens";
import { zodMessage } from "../zod-message";

/** Une connexion à la place d'une praticienne sert à dépanner : une heure, pas trente jours. */
export const IMPERSONATION_TTL_MS = 60 * 60 * 1000;

export function registerAdminRoutes(app: Express): void {
  const patchAdminUserSchema = z.object({
    // "free" = socle gratuit à vie (Lot 1, décision 5)
    plan: z.enum(["trial", "active", "free", "suspended"]).optional(),
    trialEndsAt: z.number().int().nullable().optional(),
    emailVerifiedAt: z.number().int().nullable().optional(),
    // A7 (audit SEO 15/08/2026) — compte de démonstration ou de test : exclu du
    // sitemap, de l'annuaire et de llms.txt, et servi en noindex. Soumettre à
    // Google un praticien de santé fictif est un signal de qualité négatif.
    // Réglable ici plutôt qu'en SQL : un flag qui ne se pose qu'à la main en base
    // finit toujours par ne plus être posé.
    isDemo: z.boolean().optional(),
  }).strict();

  const extendTrialSchema = z.object({
    days: z.number().int().min(1).max(365),
  }).strict();

  async function userWithStats(u: any) {
    const [appts, clientsCount, invoicesCount] = await Promise.all([
      storage.countAppointmentsForUser(u.id),
      storage.countClientsForUser(u.id),
      storage.countInvoicesForUser(u.id),
    ]);
    return {
      ...publicUser(u),
      _stats: { appointments: appts, clients: clientsCount, invoices: invoicesCount },
    };
  }

  app.get("/api/admin/users", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const limit = Math.max(1, Math.min(500, parseInt(String(req.query.limit ?? "50"), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset ?? "0"), 10) || 0);
    const [list, total] = await Promise.all([storage.listUsersForAdmin(limit, offset), storage.countUsers()]);
    res.setHeader("X-Total-Count", String(total));
    res.json({ users: list, total });
  });

  app.get("/api/admin/users/:id", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const u = await storage.getUserById(id);
    if (!u) return res.status(404).json({ message: "Utilisateur introuvable" });
    res.json({ user: await userWithStats(u) });
  });

  app.patch("/api/admin/users/:id", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const parsed = patchAdminUserSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { days: "Nombre de jours", trialEndsAt: "Fin de l'essai" }));
    const existing = await storage.getUserById(id);
    if (!existing) return res.status(404).json({ message: "Utilisateur introuvable" });
    // Stripe continue de prélever : la remettre en essai ou en gratuit lui couperait l'accès
    // tout en la laissant payer.
    if (existing.plan === "active" && existing.stripeSubscriptionId && ["trial", "free"].includes(parsed.data.plan ?? "")) {
      return res.status(409).json({ message: "Ce compte a un abonnement en cours. Résiliez-le d'abord dans Stripe : la formule changera toute seule." });
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    // La purge compte 12 mois à partir de la perte de l'accès complet, pas de la dernière connexion.
    if (existing.plan === "active" && (patch.plan === "free" || patch.plan === "suspended") && patch.trialEndsAt === undefined) {
      patch.trialEndsAt = Date.now();
    }
    const updated = await storage.updateUser(id, patch as any);
    res.json({ user: await userWithStats(updated) });
  });

  app.post("/api/admin/users/:id/impersonate", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const target = await storage.getUserById(id);
    if (!target) return res.status(404).json({ message: "Utilisateur introuvable" });
    // Trace d'abord : sans elle, pas de connexion.
    await storage.createAnalyticsEvent(req.userId!, "impersonation", { targetId: target.id, targetName: target.name });
    const token = await createSessionFor(target.id, IMPERSONATION_TTL_MS);
    setSessionCookie(res, token, IMPERSONATION_TTL_MS);
    res.json({ user: publicUser(target) });
  });

  app.post("/api/admin/users/:id/extend-trial", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const parsed = extendTrialSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { days: "Nombre de jours", trialEndsAt: "Fin de l'essai" }));
    const target = await storage.getUserById(id);
    if (!target) return res.status(404).json({ message: "Utilisateur introuvable" });
    if (target.plan === "active") {
      return res.status(409).json({ message: "Ce compte est abonné, il n'y a pas d'essai à prolonger." });
    }
    if (target.plan === "suspended") {
      return res.status(409).json({ message: "Ce compte est suspendu. Changez d'abord sa formule." });
    }
    const now = Date.now();
    if (target.plan === "trial" && !target.trialEndsAt) {
      return res.status(409).json({ message: "Cet essai n'a pas de date de fin, il n'y a rien à prolonger." });
    }
    // Compte gratuit : l'ancienne date de fin est passée, l'essai repart d'aujourd'hui.
    const base = Math.max(now, target.trialEndsAt || 0);
    const newEnd = base + parsed.data.days * 24 * 60 * 60 * 1000;
    const updated = await storage.updateUser(id, { plan: "trial", trialEndsAt: newEnd } as any);
    res.json({ user: await userWithStats(updated) });
  });

  // Helper côté client pour savoir si l'utilisateur courant est admin
  app.get("/api/admin/me", requireAuth, async (req: AuthedRequest, res) => {
    const u = await storage.getUserById(req.userId!);
    res.json({ isAdmin: isAdminUser(u) });
  });

  // Lot 1 (action 9) — tableau de bord des événements de conversion :
  // totaux depuis l'origine + sur 30 jours, et les derniers événements reçus.
  app.get("/api/admin/analytics", requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
    const THIRTY_D = 30 * 24 * 60 * 60 * 1000;
    const [total, last30d, recent] = await Promise.all([
      storage.countAnalyticsByEvent(),
      storage.countAnalyticsByEvent(Date.now() - THIRTY_D),
      storage.listRecentAnalyticsEvents(50),
    ]);
    res.json({ total, last30d, recent });
  });
}
