// Brouillon de facture : lignes saisies, contrôle avant enregistrement, total affiché.
// Séparé de la page pour être testé sans DOM.
import { computeInvoiceTotals, computeItemTotal } from "@shared/invoice-amounts";

export type LineKind = "service" | "goods";

/** Ligne en cours de frappe : `null` pour un champ vide, jamais un zéro ou un 1 en douce. */
export interface DraftLine {
  description: string;
  quantity: number | null;
  unitPriceCents: number | null;
  kind: LineKind;
}

export type LineField = "description" | "quantity" | "price";
export type LineProblem = { index: number; field: LineField; message: string };

export const NEGATIVE_PRICE = "Pas de prix négatif. Pour une remise, baissez le prix unitaire et notez-la dans la désignation.";

export const newLine = (description = ""): DraftLine => ({ description, quantity: 1, unitPriceCents: null, kind: "service" });

/** Ligne ajoutée puis laissée vide : la seule que l'enregistrement retire sans rien dire. */
export const isBlankLine = (l: DraftLine): boolean => !l.description.trim() && !l.unitPriceCents;

/** Pendant la frappe, une quantité vide ou à virgule compte pour 0 : le total ne promet rien de faux. */
const typedAmounts = (l: DraftLine) => ({ quantity: Number.isInteger(l.quantity) ? l.quantity! : 0, unitPriceCents: l.unitPriceCents ?? 0 });

export function lineTotal(l: DraftLine): number {
  const { quantity, unitPriceCents } = typedAmounts(l);
  return computeItemTotal(quantity, unitPriceCents);
}

/**
 * Lignes à enregistrer, et première erreur à corriger. Une ligne chiffrée sans désignation comptait
 * dans le total affiché puis disparaissait de la facture : elle bloque désormais.
 */
export function checkLines(lines: DraftLine[]): { problem: LineProblem | null; items: Array<{ description: string; quantity: number; unitPriceCents: number; kind: LineKind }> } {
  for (let index = 0; index < lines.length; index++) {
    const l = lines[index];
    if (isBlankLine(l)) continue;
    if (!l.description.trim()) return { problem: { index, field: "description", message: "Indiquez une désignation." }, items: [] };
    if (l.quantity === null || l.quantity < 1 || !Number.isInteger(l.quantity)) {
      return { problem: { index, field: "quantity", message: "Quantité entière, 1 au minimum. Pour 1 h 30, mettez 1 et ajustez le prix." }, items: [] };
    }
    if ((l.unitPriceCents ?? 0) < 0) return { problem: { index, field: "price", message: NEGATIVE_PRICE }, items: [] };
  }
  const kept = lines.filter((l) => !isBlankLine(l));
  if (!kept.length) return { problem: { index: 0, field: "description", message: "Ajoutez au moins une ligne." }, items: [] };
  return {
    problem: null,
    items: kept.map((l) => ({ description: l.description.trim(), quantity: l.quantity!, unitPriceCents: l.unitPriceCents ?? 0, kind: l.kind })),
  };
}

export type Vat = { vatEnabled: boolean; vatRate: number };

/** Même calcul que le serveur. */
export const draftTotals = (lines: DraftLine[], { vatEnabled, vatRate }: Vat) =>
  ({ ...computeInvoiceTotals(lines.map(typedAmounts), vatEnabled, vatRate), vatEnabled, vatRate });

/**
 * Régime de TVA d'un document à l'écran : celui de la praticienne tant que rien n'est figé, celui du
 * document pour un avoir ou une pièce émise. `null` tant que le profil n'est pas lu.
 */
export function vatFor(
  doc: { status: string; docType?: string | null; vatEnabled?: boolean | null; vatRate?: number | null } | undefined,
  profile: { billingVatEnabled?: boolean | null; billingVatRate?: number | null } | undefined,
): Vat | null {
  if (doc && (doc.status !== "draft" || doc.docType === "avoir")) return { vatEnabled: !!doc.vatEnabled, vatRate: doc.vatRate ?? 0 };
  return profile ? { vatEnabled: !!profile.billingVatEnabled, vatRate: profile.billingVatRate ?? 2000 } : null;
}
