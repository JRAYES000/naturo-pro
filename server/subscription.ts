/**
 * server/subscription.ts — effet d'un abonnement Stripe sur un compte.
 *
 * Un seul endroit accorde ou retire l'accès : le webhook, le retour de paiement et le contrôle
 * avant un nouveau paiement passent tous par `applySubscription`. Rejouer un événement ne change rien.
 */
import { serialiserParUser, storage } from "./storage";
import type { User } from "@shared/schema";
import { recordEvent } from "./analytics";
import { errorSummary } from "./errors";
import { rewardReferral } from "./referral-reward";
import {
  cancelSubscription, endsAccess, findOpenSubscriptions, getSubscription, getSubscriptionConfig, givesAccess,
  type StripeSubscription,
} from "./stripe-subscription";

type Account = Pick<User, "id" | "email" | "stripeCustomerId" | "stripeSubscriptionId">;

/** Abonnements ouverts d'un compte chez Stripe : un doublon peut courir à côté de celui qui est rattaché. */
export const openSubscriptionsOf = (user: Account) => findOpenSubscriptions({
  secretKey: getSubscriptionConfig().secretKey, userId: user.id, customerId: user.stripeCustomerId, email: user.email,
});

/**
 * Aligne le compte sur l'état de son abonnement.
 *   - actif, en essai ou en relance de paiement : accès complet ;
 *   - impayé ou terminé : compte gratuit, et le délai de purge part de ce jour, sauf si un autre
 *     abonnement court encore : il prend le relais ;
 *   - compte suspendu par l'administration : il le reste, l'abonnement est seulement rattaché.
 * Un second abonnement payé pendant que le premier court est arrêté chez Stripe. La fin d'un autre
 * abonnement que celui du compte (doublon annulé, vieil événement) est ignorée.
 *
 * Le compte se relit dans la file de la praticienne : deux paiements confirmés au même instant se
 * voient l'un l'autre. Une panne de Stripe lève une erreur, sans rien changer au compte.
 */
export function applySubscription(userId: number, sub: StripeSubscription, now = Date.now()): Promise<"granted" | "ended" | "ignored"> {
  return serialiserParUser(userId, async () => {
    const user = await storage.getUserById(userId);
    if (!user) return "ignored";
    const same = user.stripeSubscriptionId === sub.id;

    if (givesAccess(sub.status)) {
      const current = user.plan === "active" && !same ? user.stripeSubscriptionId : null;
      if (current && (await stopDuplicate(user.id, current, sub))) return "ignored";
      return grant(user, sub);
    }

    if (!endsAccess(sub.status) || !same) return "ignored";
    const open = await openSubscriptionsOf(user);
    if ("error" in open) throw new Error(`Recherche d'un autre abonnement, user=${user.id} : ${open.error}`);
    const other = open.subscriptions.find((s) => s.id !== sub.id);
    if (other) return grant(user, other);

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
  });
}

async function grant(user: User, sub: StripeSubscription): Promise<"granted"> {
  const same = user.stripeSubscriptionId === sub.id;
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

/** Arrête `sub` si l'abonnement du compte court toujours. `false` : il est fini, `sub` le remplace. */
async function stopDuplicate(userId: number, currentId: string, sub: StripeSubscription): Promise<boolean> {
  const { secretKey } = getSubscriptionConfig();
  const current = await getSubscription(secretKey, currentId);
  if ("error" in current) {
    if (current.code === "resource_missing") return false;
    throw new Error(`Relecture de l'abonnement ${currentId} : ${current.error}`);
  }
  if (!givesAccess(current.status)) return false;
  const r = await cancelSubscription(secretKey, sub.id);
  if ("error" in r) throw new Error(`Arrêt du second abonnement ${sub.id} : ${r.error}`);
  const refund = sub.status === "trialing" ? "Encore à l'essai : rien n'a été prélevé." : `Paiement à REMBOURSER dans Stripe : client ${sub.customerId}, abonnement ${sub.id}.`;
  console.error(`[billing] user=${userId} : second abonnement ${sub.id} arrêté, ${currentId} continue. ${refund}`);
  return true;
}

/** Mois offert du parrainage, au premier prélèvement réel. Une seule fois, même si l'événement est rejoué. */
export function rewardFirstPayment(userId: number): Promise<unknown> {
  return rewardReferral(userId).catch((e) => console.error("[billing][parrainage]", errorSummary(e)));
}

/**
 * Arrête tous les abonnements d'un compte qui va disparaître : une fois effacé, plus rien ne
 * permettrait de les retrouver. `false` : ne pas le supprimer, il serait encore prélevé.
 */
export async function stopSubscription(user: Account): Promise<boolean> {
  const known = user.stripeSubscriptionId;
  if (!known && !user.stripeCustomerId) return true; // jamais abonnée, ou compte ouvert par l'administration
  const refuse = (error: string) => {
    console.error(`[billing] user=${user.id} : abonnement non arrêté, suppression annulée. ${error}`);
    return false;
  };
  const { secretKey } = getSubscriptionConfig();
  const open = secretKey ? await openSubscriptionsOf(user) : { error: "clé Stripe absente" };
  if ("error" in open) {
    if (known) return refuse(open.error);
    console.error(`[billing] user=${user.id} : abonnements en cours non vérifiés avant suppression. ${open.error}`);
    return true;
  }
  for (const id of Array.from(new Set([...(known ? [known] : []), ...open.subscriptions.map((s) => s.id)]))) {
    const r = await cancelSubscription(secretKey, id);
    if ("error" in r) return refuse(r.error);
  }
  return true;
}
