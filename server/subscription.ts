/**
 * server/subscription.ts — effet d'un abonnement Stripe sur un compte.
 *
 * Un seul endroit accorde ou retire l'accès : le webhook, le retour de paiement et le contrôle
 * avant un nouveau paiement passent tous par `applySubscription`. Rejouer un événement ne change rien.
 */
import { storage } from "./storage";
import { recordEvent } from "./analytics";
import { errorSummary } from "./errors";
import { rewardReferral } from "./referral-reward";
import { cancelSubscription, endsAccess, getSubscriptionConfig, givesAccess, type StripeSubscription } from "./stripe-subscription";

type Account = {
  id: number; plan: string | null; stripeCustomerId: string | null; stripeSubscriptionId: string | null;
};

/**
 * Aligne le compte sur l'état de son abonnement.
 *   - actif, en essai ou en relance de paiement : accès complet ;
 *   - impayé ou terminé : compte gratuit, et le délai de purge part de ce jour ;
 *   - compte suspendu par l'administration : il le reste, l'abonnement est seulement rattaché.
 * La fin d'un autre abonnement que celui du compte (doublon annulé, vieil événement) est ignorée.
 */
export async function applySubscription(user: Account, sub: StripeSubscription, now = Date.now()): Promise<"granted" | "ended" | "ignored"> {
  const same = user.stripeSubscriptionId === sub.id;

  if (givesAccess(sub.status)) {
    if (user.stripeSubscriptionId && !same && user.plan === "active") {
      console.error(`[billing] user=${user.id} : deux abonnements en cours, ${user.stripeSubscriptionId} et ${sub.id}. À vérifier dans Stripe.`);
    }
    if (user.plan === "suspended" && !same) {
      console.error(`[billing] user=${user.id} : compte suspendu qui vient de s'abonner (${sub.id}). Accès non rouvert, paiement à rembourser ou suspension à lever.`);
    }
    await storage.updateUser(user.id, {
      ...(user.plan === "suspended" ? {} : { plan: "active" }),
      stripeCustomerId: sub.customerId ?? user.stripeCustomerId,
      stripeSubscriptionId: sub.id,
      subscriptionStatus: sub.status,
    } as any);
    if (user.plan !== "active" || !same) {
      recordEvent(user.id, "subscription_started", { subscriptionId: sub.id });
      console.log(`[billing] user=${user.id} abonnement ${sub.id} : ${sub.status}`);
    }
    return "granted";
  }

  if (!endsAccess(sub.status) || !same) return "ignored";
  await storage.updateUser(user.id, {
    // Un impayé reste rattaché : il se rouvre si elle paie, et s'arrête avec le compte.
    stripeSubscriptionId: sub.status === "unpaid" ? sub.id : null,
    subscriptionStatus: sub.status,
    ...(user.plan === "active" ? { plan: "free", trialEndsAt: now } : {}),
  } as any);
  if (user.plan === "active") {
    recordEvent(user.id, "subscription_canceled", { subscriptionId: sub.id });
    console.log(`[billing] user=${user.id} → plan=free (abonnement ${sub.id} : ${sub.status})`);
  }
  return "ended";
}

/** Mois offert du parrainage, au premier prélèvement réel. Une seule fois, même si l'événement est rejoué. */
export function rewardFirstPayment(userId: number): Promise<unknown> {
  return rewardReferral(userId).catch((e) => console.error("[billing][parrainage]", errorSummary(e)));
}

/** Arrête l'abonnement d'un compte qui va disparaître. `false` : ne pas le supprimer, il serait encore prélevé. */
export async function stopSubscription(user: { id: number; stripeSubscriptionId: string | null }): Promise<boolean> {
  if (!user.stripeSubscriptionId) return true; // jamais abonnée, ou compte ouvert par l'administration
  const { secretKey } = getSubscriptionConfig();
  const r = secretKey ? await cancelSubscription(secretKey, user.stripeSubscriptionId) : { error: "clé Stripe absente" };
  if ("error" in r) {
    console.error(`[billing] user=${user.id} : abonnement non arrêté, suppression annulée. ${r.error}`);
    return false;
  }
  return true;
}
