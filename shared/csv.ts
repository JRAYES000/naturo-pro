/** Fichiers CSV lus par Excel en français : « ; » entre les colonnes, virgule dans les montants. */

const BOM = "\uFEFF";

/** Un nombre reste un nombre ; un texte qui commence comme une formule est neutralisé. */
export function csvCell(v: string | number | null | undefined): string {
  if (typeof v === "number") return String(v).replace(".", ",");
  const s = v ?? "";
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** « -60,00 » : toujours deux décimales, lu comme un nombre par le tableur. */
const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

export type CsvValue = string | number | null | undefined | { cents: number };

export function toCsv(rows: CsvValue[][]): string {
  return BOM + rows
    .map((r) => r.map((v) => (v && typeof v === "object" ? money(v.cents) : csvCell(v))).join(";"))
    .join("\r\n");
}
