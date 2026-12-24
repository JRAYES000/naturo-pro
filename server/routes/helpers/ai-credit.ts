import type { Response } from "express";
import type { AuthedRequest } from "../../auth";
import { DEMO_REFUSAL, isLockedDemoUser } from "../../demo-guard";
import { AI_DAILY_LIMIT } from "../../mistral";
import { storage } from "../../storage";
import { zonedDateKey } from "../../timezone";

/** Jour du quota d'IA : celui de Paris, le même pour toutes les fonctions et pour l'affichage. */
export const aiUsageDay = () => zonedDateKey(Date.now());

export const AI_LIMIT_MESSAGE = `Limite du jour atteinte (${AI_DAILY_LIMIT} demandes à l'IA). Elle se remet à zéro demain.`;

export interface AiCredit {
  /** `false` : limite du jour atteinte, répondre 429 avec `AI_LIMIT_MESSAGE`. */
  ok: boolean;
  /** Rend le crédit quand l'IA n'a rien produit. Sans effet la seconde fois. */
  refund: () => Promise<void>;
}

/** Réserve un appel à l'IA avant de le faire : deux demandes simultanées comptent pour deux. */
export async function reserveAiCredit(userId: number): Promise<AiCredit> {
  const day = aiUsageDay();
  let refunded = false;
  const refund = async () => {
    if (refunded) return;
    refunded = true;
    await storage.decrementAiChatUsage(userId, day).catch(() => {});
  };
  const ok = (await storage.incrementAiChatUsage(userId, day)) <= AI_DAILY_LIMIT;
  if (!ok) await refund();
  return { ok, refund };
}

/**
 * Le même crédit, pris par une route. `null` : la réponse est déjà partie, compte de démonstration ou
 * limite du jour. Toute route qui appelle l'IA passe par ici, une nouvelle comprise.
 */
export async function takeAiCredit(req: AuthedRequest, res: Response): Promise<AiCredit | null> {
  if (isLockedDemoUser(req.user)) { res.status(403).json(DEMO_REFUSAL); return null; }
  const credit = await reserveAiCredit(req.userId!);
  if (credit.ok) return credit;
  res.status(429).json({ message: AI_LIMIT_MESSAGE });
  return null;
}
