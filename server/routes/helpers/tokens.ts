/**
 * server/routes/helpers/tokens.ts
 *
 * Petits helpers transverses : génération de token, slug public, projection
 * "publique" d'un utilisateur (retire les secrets avant envoi au frontend).
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Comportement identique.
 */

import { randomBytes } from "node:crypto";
import { hasFullAccess } from "@shared/plan-access";
import { isAdminUser, isProtectedEmail } from "../../auth";
import { photoLink } from "../../seo-pages";

export function genToken(): string {
  return randomBytes(24).toString("hex");
}

export function slugify(s: string) {
  // Marques diacritiques combinantes (U+0300–U+036F) produites par la décomposition NFD.
  // Équivalent à \p{Diacritic} mais sans le flag `u` (qui exige un target ≥ ES2015).
  // Couper AVANT de retirer les tirets de bord : un nom long finissait par un tiret que l'éditeur refuse.
  const slug = s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  if (!slug) return "naturo";
  return slug.length < 3 ? `${slug}-naturo` : slug; // l'éditeur demande 3 caractères
}

/** « test » ou « live » d'après le début de la clé Stripe ; null sans clé ou clé inconnue. */
export function stripeKeyMode(key: string | null | undefined): "test" | "live" | null {
  const m = /^(?:sk|rk)_(test|live)_/.exec(key || "");
  return m ? (m[1] as "test" | "live") : null;
}

export function publicUser(u: any) {
  if (!u) return null;
  const {
    passwordHash, googleCalendarToken, googleId, resendApiKey,
    stripeSecretKey,
    emailVerifyToken, emailVerifyExpiresAt,
    passwordResetToken, passwordResetExpiresAt,
    totpSecret, totpBackupCodes, totpLastCounter,
    brevoApiKey,
    ...rest
  } = u;
  // Indique au frontend si une clé Resend est configurée (sans la révéler).
  // Ajoute les infos de trial / onboarding pour la bannière et les guards UI.
  let daysUntilTrialEnds: number | null = null;
  if (rest.plan === "trial" && rest.trialEndsAt) {
    const ms = rest.trialEndsAt - Date.now();
    daysUntilTrialEnds = ms <= 0 ? 0 : Math.ceil(ms / (1000 * 60 * 60 * 24));
  }
  return {
    ...rest,
    hasResendApiKey: !!resendApiKey,
    hasStripeSecretKey: !!stripeSecretKey,
    stripeMode: stripeKeyMode(stripeSecretKey),
    twoFactorEnabled: !!rest.totpEnabledAt,
    hasBrevo: !!brevoApiKey,
    emailVerified: !!rest.emailVerifiedAt,
    onboardingCompleted: !!rest.onboardingCompletedAt,
    daysUntilTrialEnds,
    // Lot 1 — le serveur fait foi sur l'accès complet (abonné ou essai en cours) ;
    // l'interface s'en sert pour afficher les états bloqués (FeatureGate).
    hasFullAccess: hasFullAccess(rest as { plan: string | null; trialEndsAt: number | null }),
    isAdmin: isAdminUser(rest),
    isProtected: isProtectedEmail(rest.email),
  };
}

/**
 * Compte rendu à la connexion, puis à chaque ouverture et retour sur l'onglet : l'adresse de la
 * photo au lieu de l'image, et pas de logo. Les réglages les lisent en entier (/api/profile).
 */
export function sessionUser(u: any) {
  const { billingLogoBase64: _logo, ...user } = publicUser(u)!;
  return { ...user, photoUrl: photoLink(u) };
}
