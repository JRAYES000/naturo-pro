// Liste des factures : filtres et libellés. Séparé de la page pour être testé sans DOM.
import { canMarkPaid, creditedByInvoice, overdueDays } from "@shared/invoice-amounts";
import type { Invoice } from "@shared/schema";

/** Facture telle que la liste la reçoit : sans l'identité figée, qui porte le logo. */
export type InvoiceRow = Omit<Invoice, "practitionerSnapshot">;

export type InvoiceFilters = { status: string; type: string; search: string };
export const NO_FILTERS: InvoiceFilters = { status: "all", type: "all", search: "" };

/** Filtre demandé par un lien du tableau de bord : `?filtre=retard`, `?filtre=brouillons`. */
export function filtersFromIntent(filter: string | null): InvoiceFilters {
  if (filter === "retard") return { ...NO_FILTERS, status: "late" };
  if (filter === "brouillons") return { ...NO_FILTERS, status: "draft", type: "invoice" };
  return NO_FILTERS;
}

export const clientOf = (i: InvoiceRow): string =>
  i.clientCompanyName || `${i.clientFirstName || ""} ${i.clientLastName || ""}`.trim();

export type ListedInvoice = InvoiceRow & { creditedCents: number; lateDays: number; payable: boolean };

/** Chaque document avec ses avoirs, son retard et ce qui peut s'encaisser ou se rembourser. */
export function withBalances(docs: InvoiceRow[], now = Date.now()): ListedInvoice[] {
  const credited = creditedByInvoice(docs);
  const statusOf = new Map(docs.map((d) => [d.id, d.status]));
  return docs.map((d) => {
    const creditedCents = credited.get(d.id) || 0;
    return { ...d, creditedCents, lateDays: overdueDays(d, creditedCents, now), payable: canMarkPaid(d, creditedCents, statusOf.get(d.creditedInvoiceId ?? 0)) };
  });
}

export function matchesFilters(i: ListedInvoice, f: InvoiceFilters): boolean {
  if (f.status === "late" ? i.lateDays === 0 : f.status !== "all" && i.status !== f.status) return false;
  if (f.type !== "all" && (i.docType || "invoice") !== f.type) return false;
  const q = f.search.trim().toLowerCase();
  return !q || `${i.clientFirstName} ${i.clientLastName} ${i.clientCompanyName || ""} ${i.number}`.toLowerCase().includes(q);
}

const CREDIT_NOTE_STATUS: Record<string, string> = { issued: "Émis", sent: "Envoyé", paid: "Remboursé", cancelled: "Annulé" };

/** Statut au bon genre et au bon sens : un avoir est « remboursé », pas « payée ». */
export const statusDisplay = (i: { docType?: string | null; status: string }): { domain: "quote" | "invoice"; label?: string } => ({
  domain: i.docType === "devis" ? "quote" : "invoice",
  label: i.docType === "avoir" ? CREDIT_NOTE_STATUS[i.status] : undefined,
});
