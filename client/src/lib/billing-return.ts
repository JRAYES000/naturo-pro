/** Lecture du retour de paiement dans l'adresse. Sans navigateur : testé dans billing-return.test.ts. */

export type BillingReturn = { kind: "success"; sessionId: string | null } | { kind: "cancel" };

export function readBillingReturn(search: string): BillingReturn | null {
  const p = new URLSearchParams(search);
  const kind = p.get("billing");
  if (kind === "cancel") return { kind };
  if (kind !== "success") return null;
  const id = p.get("session_id");
  return { kind, sessionId: id && /^cs_\w{8,250}$/.test(id) ? id : null };
}

/** Adresse sans les paramètres du retour : un rechargement ne doit pas rejouer le message. */
export function withoutBillingReturn(search: string): string {
  const p = new URLSearchParams(search);
  p.delete("billing");
  p.delete("session_id");
  const rest = p.toString();
  return rest ? `?${rest}` : "";
}
