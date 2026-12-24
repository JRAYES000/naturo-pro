/**
 * server/analytics.ts — analytics de conversion (Lot 1, action 9)
 *
 * 5 événements posés AVANT l'ouverture du 1er septembre, pour savoir ce qui a
 * converti : signup · paid_feature_blocked · subscribe_click ·
 * subscription_started · subscription_canceled.
 *
 * Enregistrement best-effort : un échec d'insert ne doit jamais casser la
 * requête métier qui l'a déclenché.
 */

import { storage } from "./storage";
import { errorSummary } from "./errors";

export const ANALYTICS_EVENTS = [
  "signup",
  "paid_feature_blocked",
  "subscribe_click",
  "subscription_started",
  "subscription_canceled",
  // Lot 2 — usage des nouvelles fonctionnalités (actions 14, 15, 17)
  "compte_rendu_envoye",
  "programme_ia_genere",
  "relance_envoyee",
  // Lot 3c — inscription par le lien de parrainage d'une consœur
  "signup_referral",
  // Administration : connexion à la place d'un compte (attachée à l'administrateur)
  "impersonation",
  // Écran payant affiché à un compte gratuit
  "paid_screen_viewed",
] as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];

export function recordEvent(userId: number, event: AnalyticsEventName, metadata?: Record<string, unknown>): void {
  storage.createAnalyticsEvent(userId, event, metadata).catch((e: any) => {
    console.error("[analytics]", event, errorSummary(e));
  });
}
