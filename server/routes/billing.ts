/**
 * server/routes/billing.ts — abonnement Naturo Pro à 19 €/mois, et suivi de conversion
 *
 *   - GET  /api/billing/status                   état de l'abonnement pour l'écran
 *   - POST /api/billing/create-checkout-session  démarre la souscription
 *   - POST /api/billing/confirm                  retour de paiement : active sans attendre le webhook
 *   - POST /api/billing/cancel, /resume          résiliation en fin de période, reprise avant cette date
 *   - POST /api/billing/portal                   page Stripe : changer de carte, retrouver ses factures
 *   - POST /api/billing/webhook                  événements Stripe (signature vérifiée sur le corps brut)
 *   - POST /api/billing/track                    événement de conversion côté écran
 *
 * Exempté du gating (server/routes/index.ts) : un compte gratuit doit toujours pouvoir souscrire.
 */

import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { recordEvent } from "../analytics";
import { background } from "../background";
import { errorSummary } from "../errors";
import {
  getSubscriptionConfig, createSubscriptionCheckoutSession, verifyStripeSignature, firstChargeAt,
  getSubscription, getCheckoutSession, setCancelAtPeriodEnd, cancelSubscription, createPortalSession,
  readSubscription,
} from "../stripe-subscription";
import { applySubscription, openSubscriptionsOf, rewardFirstPayment } from "../subscription";
import { sessionUser } from "./helpers/tokens";
import { zodMessage } from "../zod-message";
import { appUrl } from "../app-url";

const trackSchema = z.object({
  event: z.enum(["subscribe_click", "paid_screen_viewed"]),
  source: z.string().max(64).optional(),
}).strict();

const notConfigured = (res: Response) => res.status(501).json({
  message: "L'abonnement en ligne n'est pas encore disponible. Écrivez à l'équipe Naturo Pro pour activer votre compte.",
  code: "BILLING_NOT_CONFIGURED",
});
const alreadySubscribed = (res: Response) =>
  res.status(409).json({ message: "Votre abonnement est déjà actif.", code: "ALREADY_SUBSCRIBED" });
const noSubscription = (res: Response, message: string) => res.status(409).json({ message, code: "NO_SUBSCRIPTION" });
const stripeDown = (res: Response, what: string, error: string) => {
  console.error(`[billing] ${what} :`, error);
  return res.status(502).json({ message: "Stripe ne répond pas pour le moment. Réessayez dans un instant." });
};

/** Compte visé par un événement Stripe : inscrit dans l'objet, sinon retrouvé par ses identifiants. */
async function accountOf(ids: { userId?: unknown; subscriptionId?: string | null; customerId?: string | null }) {
  const userId = Number(ids.userId);
  return (userId ? await storage.getUserById(userId) : undefined) ?? storage.getUserByStripe(ids);
}

export function registerBillingRoutes(app: Express): void {
  app.post("/api/billing/create-checkout-session", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    if (user.plan === "suspended") {
      return res.status(403).json({ message: "Votre compte est suspendu. Écrivez à l'équipe Naturo Pro.", code: "ACCOUNT_SUSPENDED" });
    }
    if (user.plan === "active") return alreadySubscribed(res);
    const cfg = getSubscriptionConfig();
    if (!cfg.configured) return notConfigured(res);

    // Paiement déjà fait mais confirmation perdue : on ouvre l'accès au lieu de faire payer deux fois.
    const found = await openSubscriptionsOf(user);
    if ("error" in found) {
      // Contrôle impossible : on n'empêche pas une praticienne de s'abonner pour autant.
      console.error("[billing] recherche d'un abonnement en cours :", found.error);
    } else if (found.subscriptions.length) {
      try {
        // Le premier ouvre l'accès ; un éventuel second est arrêté.
        for (const sub of found.subscriptions) await applySubscription(user.id, sub);
      } catch (e) {
        return stripeDown(res, "abonnement retrouvé", errorSummary(e));
      }
      return alreadySubscribed(res);
    } else if (user.stripeSubscriptionId) {
      // Ancien abonnement impayé : il s'arrête, le nouveau le remplace.
      const r = await cancelSubscription(cfg.secretKey, user.stripeSubscriptionId);
      if ("error" in r) return stripeDown(res, "arrêt de l'abonnement impayé", r.error);
    }

    const out = await createSubscriptionCheckoutSession({
      secretKey: cfg.secretKey,
      priceId: cfg.priceId,
      userId: user.id,
      customerEmail: user.email,
      customerId: user.stripeCustomerId,
      trialEndsAt: firstChargeAt(user),
      // Paramètre avant le hash : après, il ferait partie du nom de la page (« Page introuvable »).
      // Stripe remplace {CHECKOUT_SESSION_ID} par l'identifiant de la session.
      successUrl: `${appUrl()}/?billing=success&session_id={CHECKOUT_SESSION_ID}#/app`,
      cancelUrl: `${appUrl()}/?billing=cancel#/app`,
    });
    if ("error" in out) return stripeDown(res, "create-checkout-session", out.error);
    res.json({ id: out.id, url: out.url });
  });

  // Retour de paiement. La session est relue chez Stripe : l'adresse seule ne prouve rien, et la
  // session d'une autre praticienne n'active pas ce compte.
  app.post("/api/billing/confirm", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = z.object({ sessionId: z.string().regex(/^cs_\w{8,250}$/) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Retour de paiement illisible" });
    const cfg = getSubscriptionConfig();
    if (!cfg.configured) return notConfigured(res);
    const session = await getCheckoutSession(cfg.secretKey, parsed.data.sessionId);
    if ("error" in session) return stripeDown(res, "confirm", session.error);
    if (session.userId !== req.userId) return res.status(403).json({ message: "Ce paiement concerne un autre compte." });
    if (!session.complete || !session.subscriptionId) return res.json({ active: false });
    const sub = await getSubscription(cfg.secretKey, session.subscriptionId);
    if ("error" in sub) return stripeDown(res, "confirm", sub.error);
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    try {
      await applySubscription(user.id, sub);
    } catch (e) {
      return stripeDown(res, "confirm", errorSummary(e));
    }
    const fresh = await storage.getUserById(user.id);
    res.json({ active: fresh?.plan === "active" });
  });

  const changeEnd = (cancel: boolean) => async (req: AuthedRequest, res: Response) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const { secretKey } = getSubscriptionConfig();
    const known = user.stripeSubscriptionId;
    if (!known) return noSubscription(res, "Aucun abonnement par carte n'est rattaché à votre compte : rien n'est prélevé.");
    if (!secretKey) return notConfigured(res);
    if (cancel) {
      // Les doublons d'abord : si l'un résiste, l'écran propose toujours « Résilier ».
      const open = await openSubscriptionsOf(user);
      if ("error" in open) return stripeDown(res, "résiliation", open.error);
      for (const other of open.subscriptions.filter((s) => s.id !== known)) {
        const r = await setCancelAtPeriodEnd(secretKey, other.id, true);
        if ("error" in r) return stripeDown(res, "résiliation", r.error);
        console.error(`[billing] user=${user.id} : deux abonnements en cours, ${known} et ${other.id}, tous deux résiliés. Paiements en double à REMBOURSER dans Stripe.`);
      }
    }
    const sub = await setCancelAtPeriodEnd(secretKey, known, cancel);
    if ("error" in sub) return stripeDown(res, cancel ? "résiliation" : "reprise", sub.error);
    console.log(`[billing] user=${user.id} : ${cancel ? "résiliation programmée" : "abonnement repris"} (${sub.id})`);
    res.json({ endsAt: sub.endsAt });
  };
  app.post("/api/billing/cancel", requireAuth, changeEnd(true));
  app.post("/api/billing/resume", requireAuth, changeEnd(false));

  app.post("/api/billing/portal", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const none = "Aucun paiement par carte n'est rattaché à votre compte : il n'y a ni carte ni facture à afficher.";
    if (!user.stripeCustomerId) return noSubscription(res, none);
    const { secretKey } = getSubscriptionConfig();
    if (!secretKey) return notConfigured(res);
    const out = await createPortalSession(secretKey, user.stripeCustomerId);
    if (!("error" in out)) return res.json({ url: out.url });
    // Client inconnu de ce compte Stripe (passage du mode test au mode réel).
    return out.code === "resource_missing" ? noSubscription(res, none) : stripeDown(res, "portail", out.error);
  });

  app.post("/api/billing/track", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = trackSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    recordEvent(req.userId!, parsed.data.event, parsed.data.source ? { source: parsed.data.source } : undefined);
    res.json({ ok: true });
  });

  // Webhook Stripe — PAS de requireAuth (appelé par Stripe), la signature fait foi.
  app.post("/api/billing/webhook", async (req: AuthedRequest, res) => {
    const cfg = getSubscriptionConfig();
    if (!cfg.webhookSecret) {
      return res.status(501).json({ message: "Webhook non configuré", code: "BILLING_NOT_CONFIGURED" });
    }
    const rawBody = (req as any).rawBody;
    const payload = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : JSON.stringify(req.body ?? {});
    const signature = req.header("stripe-signature");
    if (!verifyStripeSignature(payload, signature, cfg.webhookSecret)) {
      return res.status(400).json({ message: "Signature invalide" });
    }

    let event: any;
    try { event = JSON.parse(payload); } catch { return res.status(400).json({ message: "Corps illisible" }); }
    try {
      const handled = await handleEvent(event, cfg.secretKey);
      res.json(handled ? { received: true } : { received: true, ignored: true });
    } catch (e) {
      // 500 : Stripe renverra l'événement.
      console.error("[billing][webhook]", errorSummary(e));
      res.status(500).json({ message: "Erreur de traitement" });
    }
  });

  // État de l'abonnement pour l'écran. Stripe n'est interrogé que si un abonnement est rattaché.
  app.get("/api/billing/status", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const cfg = getSubscriptionConfig();
    let subscription: { status: string | null; periodEndsAt: number | null; endsAt: number | null } | null = null;
    if (user.stripeSubscriptionId) {
      const sub = cfg.secretKey ? await getSubscription(cfg.secretKey, user.stripeSubscriptionId) : { error: "clé Stripe absente" };
      if ("error" in sub) console.error(`[billing] status user=${user.id} :`, sub.error);
      subscription = "error" in sub
        ? { status: user.subscriptionStatus, periodEndsAt: null, endsAt: null }
        : { status: sub.status, periodEndsAt: sub.periodEndsAt, endsAt: sub.endsAt };
    }
    res.json({ user: sessionUser(user), checkoutAvailable: cfg.configured, firstChargeAt: firstChargeAt(user), subscription });
  });
}

/** Traite un événement signé. `false` : rien à faire. Une erreur levée fait rejouer l'événement. */
async function handleEvent(event: any, secretKey: string): Promise<boolean> {
  const obj = event?.data?.object ?? {};

  // Stripe n'ordonne pas ses événements, et les renvoie : l'état se relit chez lui.
  const currentState = async (id: string) => {
    const sub = await getSubscription(secretKey, id);
    if (!("error" in sub)) return sub;
    if (sub.code === "resource_missing") return null;
    throw new Error(`Relecture de l'abonnement ${id} : ${sub.error}`);
  };

  switch (event?.type) {
    case "checkout.session.completed": {
      if (obj.mode !== "subscription" || !obj.subscription) return false;
      const user = await accountOf({ userId: obj.metadata?.userId });
      if (!user) {
        console.error("[billing][webhook] paiement sans compte correspondant", obj.id);
        return false;
      }
      const sub = await currentState(String(obj.subscription?.id ?? obj.subscription));
      if (!sub || (await applySubscription(user.id, sub)) !== "granted") return false;
      // Pendant l'essai rien n'est encore prélevé : le mois offert attend `invoice.paid`.
      if (Number(obj.amount_total) > 0) background("parrainage", rewardFirstPayment(user.id));
      return true;
    }
    case "customer.subscription.updated": {
      const user = await accountOf({ userId: obj.metadata?.userId, subscriptionId: obj.id, customerId: obj.customer });
      // Seul l'abonnement du compte compte : un doublon ou un ancien ne change rien.
      if (!user || user.stripeSubscriptionId !== String(obj.id)) return false;
      const sub = await currentState(String(obj.id));
      return !!sub && (await applySubscription(user.id, sub)) !== "ignored";
    }
    case "customer.subscription.deleted": {
      const user = await accountOf({ userId: obj.metadata?.userId, subscriptionId: obj.id, customerId: obj.customer });
      if (!user) return false;
      return (await applySubscription(user.id, { ...readSubscription(obj), status: "canceled" })) !== "ignored";
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const details = obj.parent?.subscription_details ?? obj.subscription_details;
      const subscriptionId = obj.subscription ?? details?.subscription;
      if (!subscriptionId) return false;
      const user = await accountOf({ userId: details?.metadata?.userId, subscriptionId: String(subscriptionId), customerId: obj.customer });
      if (!user || (user.stripeSubscriptionId && user.stripeSubscriptionId !== String(subscriptionId))) return false;
      const sub = await currentState(String(subscriptionId));
      if (!sub) return false;
      const effect = await applySubscription(user.id, sub);
      if (event.type === "invoice.paid" && effect === "granted" && Number(obj.amount_paid) > 0) background("parrainage", rewardFirstPayment(user.id));
      return effect !== "ignored";
    }
    default:
      return false;
  }
}
