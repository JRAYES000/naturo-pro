/**
 * server/routes/profile.ts — domaine Profil praticien
 *
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Handlers verbatim,
 * comportement strictement identique.
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { jetonGoogleActif } from "../google";
import { publicUser } from "./helpers/tokens";
import { isIndexable, missingForIndexing } from "../seo-pages";
import { normalizeVatNumber } from "../einvoicing/identifiers";
import { validationError } from "../errors";
import { MAX_KEY_LENGTH } from "../user-keys";
import { isExampleCatalog, isExampleHours } from "@shared/account";

const emptyToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);
/** Texte facultatif borné par sa colonne en production (MariaDB refuse ce qui dépasse). */
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalEmail = z.preprocess(emptyToNull, z.string().trim().max(255).email().nullable().optional());
/** Clé d'un service : `null` la retire, une chaîne vide ne change rien. */
const secretKey = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() || undefined : v),
  z.string().max(MAX_KEY_LENGTH).nullable().optional(),
);

export const profilePatchSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/).optional(),
  bio: z.string().optional(),
  phone: text(50),
  address: z.string().nullable().optional(),
  city: text(255),
  photoUrl: z.string().nullable().optional(),
  specialties: z.array(z.string()).optional(),
  publicPageEnabled: z.boolean().optional(),
  emailRemindersEnabled: z.boolean().optional(),
  primaryColor: z.string().max(20).optional(),
  accentColor: z.string().max(20).optional(),
  // Apparence — préférence de thème de l'interface.
  themePreference: z.enum(["dark", "light"]).optional(),
  instagram: text(255),
  facebook: text(255),
  websiteUrl: text(255),
  // Phase 0.7 — config email Resend
  resendApiKey: secretKey,
  emailFromAddress: optionalEmail,
  emailFromName: text(255),
  dailyRecapEnabled: z.boolean().optional(),
  reminderHourLocal: z.number().int().min(0).max(23).optional(),
  recapHourLocal: z.number().int().min(0).max(23).optional(),
  // Phase 1 — Facturation
  billingCompanyName: text(255),
  billingSiret: text(32),
  billingAddress: z.string().nullable().optional(),
  billingPostalCode: text(20),
  billingCity: text(255),
  billingCountry: text(100),
  billingIban: text(64),
  billingBic: text(32),
  billingLogoBase64: z.string().nullable().optional(),
  billingVatEnabled: z.boolean().optional(),
  billingVatRate: z.number().int().min(0).max(10000).optional(),
  billingLegalMention: z.string().nullable().optional(),
  billingPaymentTerms: z.string().nullable().optional(),
  // Réforme facturation 2026 — identité légale
  billingLegalForm: z.enum(["EI", "EURL", "SASU", "SARL", "SAS", "SELARL", "ASSOCIATION", "AUTRE"]).nullable().optional(),
  billingVatNumber: text(32),
  billingVatRegime: z.enum(["franchise", "simplifie", "normal_mensuel", "normal_trimestriel"]).nullable().optional(),
  billingVatOnDebits: z.boolean().optional(),
  billingRcs: text(255),
  billingShareCapital: text(64),
  billingMediatorName: text(255),
  billingMediatorUrl: text(255),
  autoInvoiceOnCompleted: z.boolean().optional(),
  // Règles de réservation en ligne
  bookingMinNoticeHours: z.number().int().min(0).max(168).optional(),
  bookingMaxDaysAhead: z.number().int().min(1).max(365).nullable().optional(),
  bookingCancelNoticeHours: z.number().int().min(0).max(168).optional(),
  bookingRequiresApproval: z.boolean().optional(),
  bookingNewClientsAllowed: z.boolean().optional(),
  // Avis Google
  googleReviewUrl: z.preprocess(emptyToNull, z.string().trim().url()
    .refine((v) => v.length <= 512, "lien trop long, utilisez le lien court donné par Google").nullable().optional()),
  reviewRequestEnabled: z.boolean().optional(),
  // Paiements en ligne (Stripe)
  stripeSecretKey: secretKey,
  stripeDepositPercent: z.number().int().min(0).max(100).optional(),
  // Lot 4 — Reply-To, note du tableau de bord, masquage checklist
  emailReplyTo: optionalEmail,
  dashboardNote: z.string().max(5000).nullable().optional(),
  onboardingChecklistHiddenAt: z.number().int().nullable().optional(),
  // Lot 5 (NaturoBot N10) — bannière d'intro Discussion vs Studio
  naturobotIntroSeenAt: z.number().int().nullable().optional(),
});

const MAX_IF_CHANGED: Record<string, number> = {
  slug: 63, bio: 5000, address: 500, billingAddress: 500, billingLegalMention: 2000, billingPaymentTerms: 2000,
};

const PUBLIC_PAGE_FIELDS = [
  "name", "slug", "bio", "photoUrl", "address", "city", "specialties",
  "primaryColor", "accentColor", "instagram", "facebook", "websiteUrl",
  "publicPageEnabled",
];

/** Nom de chaque champ tel que l'écran l'affiche, pour les messages d'erreur. */
const LABELS: Record<string, string> = {
  name: "Nom affiché", slug: "Adresse de la page", bio: "Présentation", phone: "Téléphone", address: "Adresse",
  city: "Ville", specialties: "Spécialités", instagram: "Instagram", facebook: "Facebook", websiteUrl: "Site web",
  resendApiKey: "Clé d'envoi Resend", emailFromAddress: "Adresse d'expéditeur", emailFromName: "Nom d'expéditeur",
  emailReplyTo: "Adresse de réponse", billingCompanyName: "Raison sociale", billingSiret: "SIRET",
  billingAddress: "Adresse de facturation", billingPostalCode: "Code postal", billingCity: "Ville de facturation",
  billingCountry: "Pays", billingIban: "IBAN", billingBic: "BIC", billingVatRate: "Taux de TVA",
  billingLegalMention: "Mention légale", billingPaymentTerms: "Conditions de paiement", billingVatNumber: "N° de TVA",
  billingRcs: "RCS", billingShareCapital: "Capital social", billingMediatorName: "Nom du médiateur",
  billingMediatorUrl: "Site du médiateur", googleReviewUrl: "Lien d'avis Google", stripeSecretKey: "Clé Stripe",
  stripeDepositPercent: "Acompte", dashboardNote: "Note à moi-même",
  bookingMinNoticeHours: "Délai avant un rendez-vous", bookingMaxDaysAhead: "Réservation jusqu'à",
  bookingCancelNoticeHours: "Délai d'annulation",
};

export function registerProfileRoutes(app: Express): void {
  app.get("/api/profile", requireAuth, async (req: AuthedRequest, res) => {
    const u = await storage.getUserById(req.userId!);
    res.json({ user: publicUser(u) });
  });

  app.patch("/api/profile", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = profilePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      const issues = parsed.error.errors;
      return res.status(400).json({ ...validationError(issues as any, LABELS, "Invalide"), errors: issues });
    }
    const current = await storage.getUserById(req.userId!);
    if (!current) return res.status(401).json({ message: "Non authentifié" });
    const patch: any = { ...parsed.data };

    // Longueur contrôlée sur ce qui change seulement : un ancien texte plus long ne doit pas
    // empêcher d'enregistrer le reste de la page.
    for (const [field, max] of Object.entries(MAX_IF_CHANGED)) {
      const value = patch[field];
      if (typeof value === "string" && value.length > max && value !== (current as any)[field]) {
        return res.status(400).json({ message: `${LABELS[field]} : ${max} caractères au maximum.`, field });
      }
    }

    if (patch.specialties) patch.specialties = JSON.stringify(patch.specialties);
    // Le régime de TVA commande l'assujettissement : la franchise n'applique aucune TVA.
    if (patch.billingVatRegime) patch.billingVatEnabled = patch.billingVatRegime !== "franchise";
    if (patch.billingVatNumber !== undefined) patch.billingVatNumber = normalizeVatNumber(patch.billingVatNumber);
    const slugChanges = !!patch.slug && patch.slug !== current.slug;
    if (slugChanges) {
      // Une ancienne adresse appartient toujours à celle qui l'a portée : elle seule peut la reprendre.
      const owner = await storage.getUserBySlug(patch.slug);
      if (owner && owner.id !== current.id) {
        return res.status(409).json({ message: "Cette adresse de page est déjà prise. Choisissez-en une autre.", field: "slug" });
      }
    }

    // A4 (audit SEO 15/08/2026) — une page publique sans ville ne peut ranker sur
    // aucune requête locale, qui est l'essentiel du trafic visé. La ville devient
    // donc requise pour PUBLIER. On ne bloque que l'activation : les pages déjà en
    // ligne sans ville continuent de fonctionner, elles sont simplement hors index
    // (cf. isIndexable) jusqu'à ce que leur autrice complète la fiche.
    if (patch.publicPageEnabled === true && !current.publicPageEnabled) {
      const city = patch.city !== undefined ? patch.city : current.city;
      if (!city || !String(city).trim()) {
        return res.status(400).json({
          message: "Indiquez la ville de votre cabinet avant de publier votre page.",
          field: "city",
        });
      }
    }

    // A7 — <lastmod> du sitemap : date de dernière modification RÉELLE de la page
    // publique. L'écran renvoie des champs inchangés : ils ne comptent pas.
    if (PUBLIC_PAGE_FIELDS.some((f) => patch[f] !== undefined && (patch[f] ?? null) !== ((current as any)[f] ?? null))) {
      patch.publicPageUpdatedAt = Date.now();
    }

    const u = await storage.updateUser(current.id, patch);
    if (slugChanges) await storage.rememberSlug(current.id, current.slug, patch.slug);
    res.json({ user: publicUser(u) });
  });

  /**
   * A11 — état d'indexation de la page publique : ce qui manque pour qu'elle
   * entre dans le sitemap et l'annuaire. Consommé par l'éditeur de page publique.
   * Une fiche sous le seuil reste accessible par son lien, mais part en noindex :
   * autant que la praticienne sache pourquoi, et quoi compléter.
   */
  app.get("/api/profile/seo", requireAuth, async (req: AuthedRequest, res) => {
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(404).json({ message: "Introuvable" });
    const p = await storage.getSeoProfileBySlug(u.slug);
    if (!p) {
      return res.json({ indexable: false, missing: ["l'activation de votre page publique"] });
    }
    res.json({ indexable: isIndexable(p), missing: missingForIndexing(p) });
  });

  // Lot 4 — checklist de démarrage persistante : état réel calculé sur les
  // données existantes, aucune table dédiée. Affichée sur le tableau de bord
  // tant que tout n'est pas fait (et non masquée par la praticienne).
  app.get("/api/onboarding/checklist", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const u = await storage.getUserById(userId);
    if (u?.onboardingChecklistHiddenAt) return res.json({ hiddenAt: u.onboardingChecklistHiddenAt, steps: {} });
    const [cats, avail, clients, appts, anamneses] = await Promise.all([
      storage.listCategories(userId),
      storage.listAvailability(userId),
      storage.countClientsForUser(userId),
      storage.countAppointmentsForUser(userId),
      storage.listAnamnesisTemplates(userId),
    ]);
    res.json({
      hiddenAt: u?.onboardingChecklistHiddenAt ?? null,
      steps: {
        profil: !!(u?.bio && u.bio.trim().length > 0),
        // Les exemples posés à l'inscription ne comptent pas : elle ne les a pas encore vérifiés.
        prestation: cats.length > 0 && !isExampleCatalog(cats),
        disponibilites: avail.length > 0 && !isExampleHours(avail),
        client: clients > 0,
        rdv: appts > 0,
        anamnese: anamneses.length > 0,
        pagePublique: !!u?.publicPageEnabled && !!u?.photoUrl,
        google: !!jetonGoogleActif(u?.googleCalendarToken),
      },
    });
  });
}
