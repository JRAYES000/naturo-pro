/**
 * server/user-keys.ts — clés Stripe et Resend des praticiennes, chiffrées en base.
 *
 * `storage` chiffre à l'écriture et déchiffre à la lecture : le reste du code voit la clé
 * telle quelle. Une valeur sans préfixe « v1. » date d'avant le chiffrement et se lit en clair.
 */
import { sealToken, openToken } from "./einvoicing/token-crypto";

export const USER_KEY_FIELDS = ["resendApiKey", "stripeSecretKey"] as const;

/** Au-delà, la clé chiffrée ne tiendrait plus dans la colonne (255 caractères). */
export const MAX_KEY_LENGTH = 150;

const PURPOSE = { resendApiKey: "resend-api-key", stripeSecretKey: "stripe-secret-key" } as const;

export const isSealed = (value: unknown): boolean => typeof value === "string" && value.startsWith("v1.");

export function sealUserKeys<T extends object>(row: T): T {
  const out: any = { ...row };
  for (const f of USER_KEY_FIELDS) {
    if (typeof out[f] === "string" && out[f] && !isSealed(out[f])) out[f] = sealToken(out[f], PURPOSE[f]);
  }
  return out;
}

export function openUserKeys<T extends object>(row: T | undefined): T | undefined {
  if (!row) return row;
  const out: any = { ...row };
  for (const f of USER_KEY_FIELDS) if (isSealed(out[f])) out[f] = openToken(out[f], PURPOSE[f]);
  return out;
}
