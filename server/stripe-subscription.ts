/**
 * server/stripe-subscription.ts — abonnement Naturo Pro à 19 €/mois (Lot 1, action 8)
 *
 * À ne pas confondre avec server/stripe.ts : là-bas, chaque praticien encaisse des
 * ACOMPTES avec SA propre clé Stripe. Ici, c'est la plateforme qui encaisse
 * l'ABONNEMENT du praticien, avec les clés de la plateforme :
 *
 *   STRIPE_SUBSCRIPTION_SECRET_KEY  clé secrète du compte plateforme (sk_test_/sk_live_)
 *   STRIPE_WEBHOOK_SECRET           secret de signature du webhook (whsec_…)
 *   STRIPE_PRICE_ID_19              Price Stripe du palier unique 19 €/mois (price_…)
 *
 * Le passage en production se réduit au remplacement de ces trois variables —
 * documenté dans docs/STRIPE-PRODUCTION.md.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { appUrl } from "./app-url";

const STRIPE_API = "https://api.stripe.com/v1";

export function getSubscriptionConfig() {
  const secretKey = process.env.STRIPE_SUBSCRIPTION_SECRET_KEY || "";
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
  const priceId = process.env.STRIPE_PRICE_ID_19 || "";
  const configured = !!(secretKey && webhookSecret && priceId);
  return { secretKey, webhookSecret, priceId, configured };
}

type StripeReply<T = any> = { data: T } | { error: string; code?: string };

/** Appel à l'API Stripe de la plateforme. Ne lève jamais : une panne réseau revient en `error`. */
async function stripeCall(
  secretKey: string, method: "GET" | "POST" | "DELETE", path: string,
  params?: URLSearchParams, idempotencyKey?: string,
): Promise<StripeReply> {
  const query = method === "GET" && params ? `?${params}` : "";
  try {
    const res = await fetch(`${STRIPE_API}${path}${query}`, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: method === "POST" ? (params ?? new URLSearchParams()).toString() : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const data: any = await res.json();
    if (!res.ok) return { error: data?.error?.message || `Stripe HTTP ${res.status}`, code: data?.error?.code };
    return { data };
  } catch (e: any) {
    return { error: e?.message || "Échec requête Stripe" };
  }
}

/** Stripe refuse une fin d'essai à moins de 48 h : on garde une heure de marge pour le temps du paiement. */
const MIN_TRIAL_LEFT_MS = 49 * 60 * 60 * 1000;

/**
 * Date du premier prélèvement si elle s'abonne maintenant (ms), ou null s'il est immédiat.
 * L'écran et la session de paiement lisent la même règle.
 */
export function firstChargeAt(u: { plan: string | null; trialEndsAt: number | null }, now = Date.now()): number | null {
  return u.plan === "trial" && u.trialEndsAt && u.trialEndsAt - now > MIN_TRIAL_LEFT_MS ? u.trialEndsAt : null;
}

/** Crée une Checkout Session en mode subscription (palier unique 19 €/mois). */
export async function createSubscriptionCheckoutSession(opts: {
  secretKey: string;
  priceId: string;
  userId: number;
  customerEmail: string;
  /** Client Stripe déjà connu : garde son avoir de parrainage et ses factures. */
  customerId?: string | null;
  /** Fin de l'essai en cours (ms) : aucun prélèvement avant. */
  trialEndsAt?: number | null;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ id: string; url: string } | { error: string }> {
  const params = new URLSearchParams();
  params.set("mode", "subscription");
  params.set("success_url", opts.successUrl);
  params.set("cancel_url", opts.cancelUrl);
  // Stripe refuse les deux ensemble.
  if (opts.customerId) params.set("customer", opts.customerId);
  else params.set("customer_email", opts.customerEmail);
  params.set("line_items[0][price]", opts.priceId);
  params.set("line_items[0][quantity]", "1");
  params.set("metadata[userId]", String(opts.userId));
  params.set("subscription_data[metadata][userId]", String(opts.userId));
  if (opts.trialEndsAt) params.set("subscription_data[trial_end]", String(Math.floor(opts.trialEndsAt / 1000)));

  // Deux onglets, ou deux clics, reçoivent la même session : elle ne se paie qu'une fois.
  const key = createHash("sha256").update(`${Math.floor(Date.now() / (30 * 60_000))}.${params}`).digest("hex");
  const r = await stripeCall(opts.secretKey, "POST", "/checkout/sessions", params, `naturo-checkout-${key}`);
  if ("error" in r) {
    // Client inconnu de ce compte Stripe (passage du mode test au mode réel) : on repart de l'adresse.
    if (r.code === "resource_missing" && opts.customerId) {
      return createSubscriptionCheckoutSession({ ...opts, customerId: null });
    }
    return { error: r.error };
  }
  if (!r.data?.url) return { error: "Réponse Stripe sans URL de paiement" };
  return { id: r.data.id, url: r.data.url };
}

/** Abonnement Stripe réduit à ce que l'application lit. Dates en millisecondes. */
export type StripeSubscription = {
  id: string;
  status: string;
  customerId: string | null;
  /** Compte Naturo Pro inscrit dans l'abonnement à sa création. */
  userId: number | null;
  /** Fin de la période payée ou de l'essai : prochain prélèvement, sauf arrêt programmé. */
  periodEndsAt: number | null;
  /** Date d'arrêt si la résiliation est programmée. */
  endsAt: number | null;
};

const ms = (seconds: unknown): number | null => (Number(seconds) > 0 ? Number(seconds) * 1000 : null);

export function readSubscription(s: any): StripeSubscription {
  // Selon la version de l'API, la période est sur l'abonnement ou sur sa ligne.
  const periodEndsAt = ms(s?.current_period_end ?? s?.items?.data?.[0]?.current_period_end);
  return {
    id: String(s?.id ?? ""),
    status: String(s?.status ?? ""),
    customerId: s?.customer ? String(s.customer?.id ?? s.customer) : null,
    userId: Number(s?.metadata?.userId) || null,
    periodEndsAt,
    endsAt: ms(s?.cancel_at) ?? (s?.cancel_at_period_end ? periodEndsAt : null),
  };
}

/** Payé, en essai, ou paiement en cours de nouvelle tentative : l'accès reste ouvert. */
export const givesAccess = (status: string): boolean => ["active", "trialing", "past_due"].includes(status);
/** Fini ou impayé après toutes les relances : l'accès se ferme. */
export const endsAccess = (status: string): boolean => ["unpaid", "canceled", "incomplete_expired"].includes(status);

export async function getSubscription(secretKey: string, id: string): Promise<StripeSubscription | { error: string; code?: string }> {
  const r = await stripeCall(secretKey, "GET", `/subscriptions/${encodeURIComponent(id)}`);
  return "error" in r ? r : readSubscription(r.data);
}

/**
 * Abonnements en cours de cette praticienne, d'après Stripe. Deux premiers paiements créent deux
 * clients Stripe : on cherche chez celui du compte et chez tous ceux qui portent son adresse.
 * L'abonnement d'un autre compte ne compte pas, même à la même adresse.
 */
export async function findOpenSubscriptions(opts: {
  secretKey: string; userId: number; customerId: string | null; email: string;
}): Promise<{ subscriptions: StripeSubscription[] } | { error: string }> {
  const list = async (path: string, params: Record<string, string>): Promise<any[] | { error: string }> => {
    const r = await stripeCall(opts.secretKey, "GET", path, new URLSearchParams({ ...params, limit: "100" }));
    if ("error" in r) return r.code === "resource_missing" ? [] : r;
    return r.data?.data ?? [];
  };
  const byEmail = await list("/customers", { email: opts.email });
  if ("error" in byEmail) return byEmail;
  const customers = Array.from(new Set([opts.customerId, ...byEmail.map((c) => String(c.id))]));
  const subscriptions: StripeSubscription[] = [];
  for (const customer of customers) {
    if (!customer) continue;
    const found = await list("/subscriptions", { customer, status: "all" });
    if ("error" in found) return found;
    subscriptions.push(...found.map(readSubscription).filter((s) => givesAccess(s.status) && s.userId === opts.userId));
  }
  return { subscriptions };
}

/** Session de paiement au retour de Stripe : à qui, terminée ou non, pour quel abonnement. */
export async function getCheckoutSession(secretKey: string, id: string): Promise<
  { userId: number | null; complete: boolean; subscriptionId: string | null } | { error: string }
> {
  const r = await stripeCall(secretKey, "GET", `/checkout/sessions/${encodeURIComponent(id)}`);
  if ("error" in r) return r;
  const s = r.data;
  return {
    userId: Number(s?.metadata?.userId) || null,
    complete: s?.mode === "subscription" && s?.status === "complete",
    subscriptionId: s?.subscription ? String(s.subscription?.id ?? s.subscription) : null,
  };
}

/** Résiliation à la fin de la période payée (`true`), ou reprise avant cette date (`false`). */
export async function setCancelAtPeriodEnd(secretKey: string, id: string, cancel: boolean): Promise<StripeSubscription | { error: string }> {
  const r = await stripeCall(secretKey, "POST", `/subscriptions/${encodeURIComponent(id)}`,
    new URLSearchParams({ cancel_at_period_end: String(cancel) }));
  return "error" in r ? r : readSubscription(r.data);
}

/** Arrêt immédiat. Un abonnement inconnu ou déjà arrêté est un succès : plus rien ne sera prélevé. */
export async function cancelSubscription(secretKey: string, id: string): Promise<{ ok: true } | { error: string }> {
  const r = await stripeCall(secretKey, "DELETE", `/subscriptions/${encodeURIComponent(id)}`);
  return "error" in r && r.code !== "resource_missing" ? { error: r.error } : { ok: true };
}

/** Réglage du portail créé par l'application, reconnu à cette marque. */
const PORTAL_MARK = "naturo-pro";

/**
 * Page Stripe où l'abonnée change de carte et retrouve ses factures. Tant que personne n'a réglé le
 * portail dans Stripe, l'application crée le sien : carte et factures, ni résiliation ni autre offre.
 */
export async function createPortalSession(secretKey: string, customerId: string): Promise<{ url: string } | { error: string; code?: string }> {
  const open = async (configuration?: string) => {
    const r = await stripeCall(secretKey, "POST", "/billing_portal/sessions", new URLSearchParams({
      customer: customerId, return_url: `${appUrl()}/#/app/settings`, locale: "fr", ...(configuration ? { configuration } : {}),
    }));
    if ("error" in r) return r;
    return r.data?.url ? { url: String(r.data.url) } : { error: "Réponse Stripe sans adresse de portail" };
  };
  const first = await open();
  // Ce refus n'a pas de code : « No configuration provided and your … default configuration has not been created ».
  if (!("error" in first) || first.code === "resource_missing" || !/configuration/i.test(first.error)) return first;

  const known = await stripeCall(secretKey, "GET", "/billing_portal/configurations", new URLSearchParams({ active: "true", limit: "100" }));
  if ("error" in known) return known;
  const mine = (known.data?.data ?? []).find((c: any) => c.metadata?.app === PORTAL_MARK);
  if (mine) return open(String(mine.id));
  const created = await stripeCall(secretKey, "POST", "/billing_portal/configurations", new URLSearchParams({
    "features[invoice_history][enabled]": "true",
    "features[payment_method_update][enabled]": "true",
    "metadata[app]": PORTAL_MARK,
  }));
  return "error" in created ? created : open(String(created.data.id));
}

/**
 * Lot 3c — crédit sur le solde client Stripe (montant négatif) : il s'impute sur
 * la prochaine facture d'abonnement. Sert au mois offert du parrainage.
 */
export async function createCustomerCredit(opts: {
  secretKey: string;
  customerId: string;
  amountCents: number;
  description: string;
}): Promise<{ id: string } | { error: string }> {
  const r = await stripeCall(opts.secretKey, "POST", `/customers/${encodeURIComponent(opts.customerId)}/balance_transactions`,
    new URLSearchParams({ amount: String(-Math.abs(opts.amountCents)), currency: "eur", description: opts.description }));
  return "error" in r ? { error: r.error } : { id: String(r.data.id) };
}

/**
 * Vérifie la signature Stripe d'un webhook (en-tête `stripe-signature`,
 * format `t=<timestamp>,v1=<hmac>`). HMAC-SHA256 de `${t}.${payload}` avec le
 * secret whsec_…, comparaison à temps constant, tolérance de rejeu 5 minutes.
 *
 * Fonction pure (payload + header + secret + horloge injectable) : testée dans
 * stripe-subscription.test.ts sans réseau ni Stripe réel.
 */
export function verifyStripeSignature(
  payload: string,
  signatureHeader: string | undefined,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!signatureHeader || !secret) return false;
  const parts = new Map<string, string[]>();
  for (const kv of signatureHeader.split(",")) {
    const i = kv.indexOf("=");
    if (i <= 0) continue;
    const k = kv.slice(0, i).trim();
    const v = kv.slice(i + 1).trim();
    parts.set(k, [...(parts.get(k) || []), v]);
  }
  const t = Number(parts.get("t")?.[0]);
  const candidates = parts.get("v1") || [];
  if (!Number.isFinite(t) || candidates.length === 0) return false;
  const TOLERANCE_S = 5 * 60;
  if (Math.abs(nowMs / 1000 - t) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  return candidates.some((c) => {
    const buf = Buffer.from(c, "utf8");
    return buf.length === expectedBuf.length && timingSafeEqual(buf, expectedBuf);
  });
}
