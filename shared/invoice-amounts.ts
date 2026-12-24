/**
 * Montants d'une facture : encaissé, reste dû, retard. Une seule règle pour l'écran, les
 * statistiques, les exports, l'e-mail, la page publique et le paiement en ligne.
 */
import { dayKey, daysBetween, type Period } from "./cabinet-period";

type Doc = {
  docType?: string | null;
  status: string;
  totalCents: number;
  issueDate: number;
};
type Receipt = Doc & { paidAt?: number | null };
type Due = Doc & { prepaidCents?: number | null; creditedInvoiceId?: number | null; id?: number };

export const isInvoice = (d: Pick<Doc, "docType">): boolean => (d.docType || "invoice") === "invoice";
/** Émise et pas encore réglée. */
export const isAwaiting = (d: Pick<Doc, "status">): boolean => d.status === "issued" || d.status === "sent";

// ── Lignes et totaux ────────────────────────────────────────────────────────

export interface InvoiceTotals {
  subtotalCents: number; // HT
  vatCents: number;
  totalCents: number; // TTC
}

/** Total hors taxes d'une ligne : quantité entière, jamais négatif. */
export const computeItemTotal = (qty: number, unitPriceCents: number): number =>
  Math.max(0, Math.floor(qty)) * Math.max(0, Math.floor(unitPriceCents));

/** Totaux d'un document, TVA arrondie sur le total hors taxes. `vatRate` : 2000 pour 20 %. */
export function computeInvoiceTotals(
  items: Array<{ quantity: number; unitPriceCents: number }>, vatEnabled: boolean, vatRate: number,
): InvoiceTotals {
  const subtotalCents = items.reduce((sum, it) => sum + computeItemTotal(it.quantity || 0, it.unitPriceCents || 0), 0);
  const vatCents = vatEnabled ? Math.round((subtotalCents * Math.max(0, vatRate)) / 10000) : 0;
  return { subtotalCents, vatCents, totalCents: subtotalCents + vatCents };
}

/** Un avoir vient en déduction du chiffre d'affaires. */
export function signedTotalCents(d: { docType?: string | null; totalCents: number }): number {
  const t = d.totalCents || 0;
  return d.docType === "avoir" ? -Math.abs(t) : t;
}

// ── Encaissé ────────────────────────────────────────────────────────────────

/** Date de la recette. Les anciennes factures payées sans date gardent leur date d'émission. */
export const receiptDate = (d: Receipt): number => d.paidAt ?? d.issueDate;

export const isReceipt = (d: Receipt): boolean => d.docType !== "devis" && d.status === "paid";

export function receiptsIn<T extends Receipt>(docs: T[], { from, to }: Period): T[] {
  return docs.filter((d) => isReceipt(d) && receiptDate(d) >= from && receiptDate(d) <= to);
}

/** Chiffre d'affaires encaissé sur la période, avoirs remboursés déduits. */
export const receivedCents = (docs: Receipt[], period: Period): number =>
  receiptsIn(docs, period).reduce((sum, d) => sum + signedTotalCents(d), 0);

// ── Reste dû ────────────────────────────────────────────────────────────────

/** Avoirs émis et non annulés, par facture corrigée. */
export function creditedByInvoice(docs: Due[]): Map<number, number> {
  const byInvoice = new Map<number, number>();
  for (const d of docs) {
    if (d.docType !== "avoir" || !d.creditedInvoiceId || d.status === "draft" || d.status === "cancelled") continue;
    byInvoice.set(d.creditedInvoiceId, (byInvoice.get(d.creditedInvoiceId) || 0) + Math.abs(d.totalCents || 0));
  }
  return byInvoice;
}

/** Total moins l'acompte et les avoirs, jamais négatif. Vaut aussi pour un brouillon. */
export const remainingCents = (d: Pick<Due, "totalCents" | "prepaidCents">, creditedCents = 0): number =>
  Math.max(0, (d.totalCents || 0) - (d.prepaidCents || 0) - creditedCents);

/** Ce que la cliente doit encore : 0 sauf pour une facture émise et non réglée. */
export const dueCents = (d: Due, creditedCents = 0): number =>
  isInvoice(d) && isAwaiting(d) ? remainingCents(d, creditedCents) : 0;

/** Facture émise que ses avoirs ou son acompte soldent, sans règlement à attendre. */
export const isSettledByCredit = (d: Due, creditedCents: number): boolean =>
  isInvoice(d) && isAwaiting(d) && creditedCents > 0 && remainingCents(d, creditedCents) === 0;

/** Factures émises non réglées, toutes dates confondues. */
export function outstandingCents(docs: Due[]): number {
  const credited = creditedByInvoice(docs);
  return docs.reduce((sum, d) => sum + dueCents(d, credited.get(d.id ?? 0)), 0);
}

/** Avoirs émis sur des factures déjà payées : l'argent reste à rendre. */
export function refundsDueCents(docs: Due[]): number {
  const paid = new Set(docs.filter((d) => isInvoice(d) && d.status === "paid").map((d) => d.id));
  return docs.reduce((sum, d) =>
    sum + (d.docType === "avoir" && isAwaiting(d) && paid.has(d.creditedInvoiceId ?? -1) ? Math.abs(d.totalCents) : 0), 0);
}

// ── Retard ──────────────────────────────────────────────────────────────────

/** Sans échéance écrite, une facture est dite en retard 30 jours après son émission (affichage seul). */
const DEFAULT_DUE_DAYS = 30;

/** Jours de retard, 0 si la facture n'est pas due ou pas encore échue. L'échéance est incluse. */
export function overdueDays(d: Due & { dueDate?: number | null }, creditedCents = 0, now = Date.now()): number {
  if (dueCents(d, creditedCents) === 0) return 0;
  const late = d.dueDate ? daysBetween(d.dueDate, now) : daysBetween(d.issueDate, now) - DEFAULT_DUE_DAYS;
  return Math.max(0, late);
}

// ── Règlement ───────────────────────────────────────────────────────────────

/** Avoir remboursable : la facture qu'il corrige a été réglée. Sinon il se déduit seulement de ce qu'elle doit. */
export const isRefundable = (sourceStatus: string | null | undefined): boolean => !sourceStatus || sourceStatus === "paid";

/**
 * Un devis ne se règle pas ; un avoir se rembourse ; un brouillon vide n'est pas encore une facture.
 * `sourceStatus` : pour un avoir, l'état de la facture qu'il corrige.
 */
export function canMarkPaid(d: Due, creditedCents = 0, sourceStatus?: string | null): boolean {
  if (d.docType === "devis") return false;
  if (d.status === "draft") return isInvoice(d) && d.totalCents > 0;
  if (!isAwaiting(d)) return false;
  return isInvoice(d) ? !isSettledByCredit(d, creditedCents) : isRefundable(sourceStatus);
}

/** Réglée au plus tard le jour de son émission : le document le porte, et ne changera plus. */
export const paidAtIssue = (d: Receipt): boolean =>
  d.status === "paid" && !!d.paidAt && dayKey(d.paidAt) <= dayKey(d.issueDate);

// ── Rendez-vous ─────────────────────────────────────────────────────────────

type PaidAppointment = {
  paymentStatus?: string | null;
  paymentAmountCents?: number | null;
  depositAmountCents?: number | null;
};

/**
 * Prix à facturer et somme déjà reçue pour une séance. Un acompte payé en ligne a longtemps été
 * enregistré « paid » avec son seul montant : il ne vaut pas le prix de la séance.
 */
export function appointmentInvoiceAmounts(
  appt: PaidAppointment,
  categoryPriceCents: number | null | undefined,
): { priceCents: number; prepaidCents: number } {
  const amount = appt.paymentAmountCents || 0;
  const deposit = appt.depositAmountCents || 0;
  const list = categoryPriceCents || 0;
  if (appt.paymentStatus === "paid" && amount > deposit) return { priceCents: amount, prepaidCents: amount };
  if (appt.paymentStatus === "paid" && !amount && !deposit) return { priceCents: list, prepaidCents: list };
  const settled = appt.paymentStatus === "paid" || appt.paymentStatus === "partial";
  const received = settled ? Math.max(amount, deposit) : 0;
  return { priceCents: Math.max(list || amount, received), prepaidCents: received };
}
