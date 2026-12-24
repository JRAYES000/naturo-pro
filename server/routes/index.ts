/**
 * server/routes/index.ts — orchestrateur des routes (Phase 4.0, split par domaine terminé)
 *
 * Point d'entrée unique du back HTTP. `registerRoutes(httpServer, app)` installe les
 * middlewares globaux (cookies, session, sous-domaine tenant, trial-guard, rate-limiters)
 * puis câble chaque domaine via son `register<Domaine>(app[, ctx])`. Aucune route n'est
 * déclarée inline ici : tout vit dans les sous-modules `server/routes/<domaine>.ts`.
 *
 * Historique : ce fichier remplace l'ancien `server/routes.ts` (2877 lignes au départ),
 * découpé domaine par domaine (étapes 0→14). Voir docs/ARCHITECTURE.md.
 */

import type { Express } from "express";
import type { Server } from "node:http";
import cookieParser from "cookie-parser";
import { apiLimiter, publicLimiter, adminLimiter } from "./limiters";
import { storage } from "../storage";
import { attachUser, type AuthedRequest } from "../auth";
import { readLargeBody } from "../body-limits";
import { demoGuard } from "../demo-guard";
import { hasFullAccess, isPaidRequest, FREE_CATEGORY_LIMIT, paidFeatureFromPath } from "@shared/plan-access";
import { recordEvent } from "../analytics";
import { startCrons } from "./cron";
import { registerBillingRoutes } from "./billing";
import { createContext } from "./_context";
import { registerCategoryRoutes } from "./categories";
import { registerAvailabilityRoutes } from "./availability";
import { registerProfileRoutes } from "./profile";
import { registerClientRoutes } from "./clients";
import { registerAppointmentRoutes } from "./appointments";
import { registerEmailTemplateRoutes } from "./email-templates";
import { registerReminderRoutes } from "./reminders";
import { registerInvoiceRoutes } from "./invoices";
import { registerEInvoicingRoutes } from "./einvoicing";
import { registerAdminRoutes } from "./admin";
import { registerGoogleRoutes } from "./google";
import { registerInternalRoutes } from "./internal";
import { registerPublicRoutes } from "./public";
import { registerPublicDocumentRoutes } from "./public-documents";
import { registerBroadcastRoutes } from "./broadcasts";
import { registerTwoFactorRoutes } from "./two-factor";
import { registerPortalRoutes } from "./portal";
import { registerIntegrationRoutes } from "./integrations";
import { registerNotesImportRoutes } from "./notes-import";
import { registerReferralRoutes } from "./referral";
import { registerMedicationRoutes } from "./medications";
import { registerAuthRoutes } from "./auth";
import { registerAnamneseRoutes } from "./anamnese";
import { registerProgrammeRoutes } from "./programmes";
import { registerCompteRenduRoutes } from "./compte-rendu";
import { registerDocumentRoutes } from "./documents";
import { registerStatsRoutes } from "./stats";
import { registerSolutionRoutes } from "./solutions";
import { registerPackageRoutes } from "./packages";
import { registerDiscussionRoutes } from "./discussions";
import { registerContentRoutes } from "./content";
import { registerAssistantAdminRoutes } from "./assistant-admin";
import { errorSummary } from "../errors";

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  app.use(cookieParser());
  // Sous /api seulement : un script, une image ou une feuille de style ne lit pas la session.
  app.use("/api", attachUser);
  app.use(readLargeBody);
  app.use(demoGuard);

  // Phase 3 Lot 2 — Détection de sous-domaine personnel ({slug}.app.ecole-naturo.fr)
  // Si la requête arrive sur un sous-domaine, on résout le naturopathe correspondant
  // et on injecte tenantUserId / tenantSlug pour que les routes publiques puissent
  // répondre sans avoir le slug dans l'URL (variante /api/public/_self).
  const BASE_DOMAIN = (process.env.BASE_DOMAIN || "app.ecole-naturo.fr").toLowerCase();
  const IP_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
  app.use(async (req: AuthedRequest, _res, next) => {
    try {
      const host = (req.hostname || "").toLowerCase();
      if (!host || host === BASE_DOMAIN || host === "localhost" || IP_RE.test(host)) {
        return next();
      }
      // Doit se terminer par ".BASE_DOMAIN" pour être un sous-domaine du SaaS.
      if (!host.endsWith("." + BASE_DOMAIN)) return next();
      const sub = host.slice(0, host.length - ("." + BASE_DOMAIN).length);
      if (!sub || sub === "www") return next();
      // Pas de sous-sous-domaine pour le moment ({foo}.{slug}.app… → on ignore).
      if (sub.includes(".")) return next();
      const u = await storage.getUserBySlug(sub);
      if (u && u.publicPageEnabled) {
        req.tenantUserId = u.id;
        req.tenantSlug = u.slug;
      } else {
        req.tenantNotFound = true;
      }
    } catch (e: any) {
      console.error("[subdomain-tenant]", errorSummary(e));
    }
    next();
  });

  // ── Gating par fonctionnalité (Lot 1, action 6) — remplace l'essai chronométré
  // tout-ou-rien. Un compte sans accès complet (essai expiré, plan "free" ou
  // "suspended") garde le socle gratuit de la décision 5 (agenda, page publique,
  // 1 prestation, fiche client coordonnées, export RGPD) et reçoit un 402
  // explicite — code PLAN_UPGRADE_REQUIRED, exploitable par l'interface — sur
  // toute route payante (isPaidRequest, shared/plan-access.ts). Lecture ET
  // écriture : un GET sur des notes de consultation est une donnée de santé.
  // Routes exemptées : auth, internal, public, admin, profile, billing.
  app.use(async (req: AuthedRequest, res, next) => {
    if (req.method === "OPTIONS") return next();
    if (!req.userId) return next();
    // Express sert aussi /API/Invoices/ : le verrou lit l'adresse comme lui.
    const p = req.path.toLowerCase().replace(/\/+$/, "");
    if (
      p.startsWith("/api/auth/") ||
      p.startsWith("/api/internal/") ||
      p.startsWith("/api/public/") ||
      p.startsWith("/api/admin/") ||
      p === "/api/profile" ||
      p.startsWith("/api/billing/")
    ) return next();
    if (!p.startsWith("/api/")) return next();
    try {
      const u = req.user ?? (await storage.getUserById(req.userId));
      if (u && !hasFullAccess(u)) {
        if (isPaidRequest(req.method, p)) {
          const feature = paidFeatureFromPath(p);
          // Les lectures partent toutes seules à l'ouverture d'une page : elles ne disent pas une envie.
          if (req.method !== "GET") recordEvent(u.id, "paid_feature_blocked", { feature, path: p, method: req.method });
          return res.status(402).json({
            message: "Cette fonctionnalité fait partie de l'abonnement Naturo Pro (19 €/mois). Votre compte gratuit garde l'agenda, la page de réservation et les coordonnées de vos clientes.",
            code: "PLAN_UPGRADE_REQUIRED",
            feature,
          });
        }
        // Cap du socle gratuit : une seule prestation active (décision 5). En modification, il ne
        // joue que si la prestation passe d'inactive à active : les autres restent modifiables.
        const patched = req.method === "PATCH" && req.body?.isActive === true && p.match(/^\/api\/categories\/(\d+)$/);
        if (patched || (req.method === "POST" && p === "/api/categories")) {
          const existing = await storage.listCategories(u.id);
          const alreadyActive = patched && existing.some((c) => c.id === Number(patched[1]) && c.isActive);
          if (!alreadyActive && existing.filter((c) => c.isActive).length >= FREE_CATEGORY_LIMIT) {
            recordEvent(u.id, "paid_feature_blocked", { feature: "categories", path: p, method: req.method });
            return res.status(402).json({
              message: `Le compte gratuit inclut ${FREE_CATEGORY_LIMIT} prestation active. Passez à Naturo Pro (19 €/mois) pour en proposer d'autres.`,
              code: "PLAN_UPGRADE_REQUIRED",
              feature: "categories",
            });
          }
        }
      }
    } catch (e: any) {
      console.error("[plan-guard]", errorSummary(e));
    }
    next();
  });

  // Rate limiters : singletons module-level dans ./limiters (mêmes seuils/options
  // qu'avant — comportement identique). createContext() réexpose les mêmes instances
  // aux domaines qui en ont besoin (auth → authLimiter, public → bookingLimiter).
  app.use("/api/public", publicLimiter);
  app.use("/api/admin", adminLimiter);
  app.use("/api", apiLimiter);

  // Contexte partagé (limiters + config env) injecté aux domaines qui en ont besoin.
  const ctx = createContext();

  // ── Câblage des domaines (l'ordre = ordre de matching Express, à préserver) ──
  registerAuthRoutes(app, ctx);
  registerTwoFactorRoutes(app);
  registerGoogleRoutes(app);
  registerInternalRoutes(app);
  registerProfileRoutes(app);
  registerCategoryRoutes(app);
  registerAvailabilityRoutes(app);
  registerClientRoutes(app);
  registerAppointmentRoutes(app);
  registerPublicRoutes(app, ctx);
  registerPublicDocumentRoutes(app);
  registerBroadcastRoutes(app);
  registerPortalRoutes(app);
  registerIntegrationRoutes(app);
  registerNotesImportRoutes(app);
  registerReferralRoutes(app);
  registerMedicationRoutes(app);
  registerInvoiceRoutes(app);
  registerEInvoicingRoutes(app);
  registerAdminRoutes(app);
  registerReminderRoutes(app);
  registerEmailTemplateRoutes(app);
  registerAnamneseRoutes(app);
  registerProgrammeRoutes(app);
  registerCompteRenduRoutes(app);
  registerDocumentRoutes(app);
  registerStatsRoutes(app);
  registerSolutionRoutes(app);
  registerPackageRoutes(app);
  registerDiscussionRoutes(app);
  registerContentRoutes(app);
  registerAssistantAdminRoutes(app);
  registerBillingRoutes(app);

  startCrons();

  return httpServer;
}
