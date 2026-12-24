/**
 * Enregistrement d'un formulaire : seuls les champs modifiés partent. Un onglet resté ouvert
 * depuis la veille ne réécrit donc pas ce qui a changé ailleurs. Sans navigateur : testé à côté.
 */

/** Adresse web complète : espaces retirés, `https://` ajouté quand il manque. */
export function withHttps(value: string): string {
  const v = value.trim();
  return !v || /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
}

/** Champs de `draft` qui diffèrent de `saved`. Un texte vidé devient `null`, sauf dans `required`. */
export function diffPayload<T extends Record<string, unknown>>(draft: T, saved: T, required: (keyof T)[] = []): Partial<Record<keyof T, unknown>> {
  const out: Partial<Record<keyof T, unknown>> = {};
  for (const key of Object.keys(draft) as (keyof T)[]) {
    const value = draft[key];
    const next = typeof value === "string" ? value.trim() : value;
    if (JSON.stringify(next) === JSON.stringify(saved[key])) continue;
    out[key] = next === "" && !required.includes(key) ? null : next;
  }
  return out;
}
