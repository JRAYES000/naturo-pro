/** Saisie d'un nombre à la française : virgule ou point, espaces et « € » tolérés. */

/** « 1 234,50 » → 1234.5 ; vide ou illisible → null. */
export function parseDecimal(text: string): number | null {
  const t = text.replace(/[\s\u00a0\u202f€]/g, "").replace(",", ".");
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

/** Garde ce qui se tape dans un nombre : chiffres, une seule virgule, `decimals` chiffres derrière. */
export function cleanDecimal(text: string, decimals: number): string {
  const t = text.replace(/\./g, ",").replace(/[^\d,]/g, "");
  const [whole, ...rest] = t.split(",");
  return rest.length && decimals ? `${whole},${rest.join("").slice(0, decimals)}` : whole;
}

/** 65.5 → « 65,50 » avec deux décimales, « 65 » quand il n'y en a pas à écrire. */
export function formatDecimal(value: number, decimals: number): string {
  return value.toLocaleString("fr-FR", {
    useGrouping: false, minimumFractionDigits: Number.isInteger(value) ? 0 : decimals, maximumFractionDigits: decimals,
  });
}
