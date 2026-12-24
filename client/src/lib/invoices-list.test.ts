import { test } from "node:test";
import assert from "node:assert/strict";
import { filtersFromIntent, matchesFilters, NO_FILTERS, statusDisplay, withBalances, type InvoiceRow } from "./invoices-list";

const now = Date.UTC(2026, 11, 24, 12);
const doc = (o: object) => ({ id: 1, docType: "invoice", status: "sent", number: "FACT-2026-0001", totalCents: 6000, issueDate: Date.UTC(2026, 11, 1), dueDate: Date.UTC(2026, 11, 14, 12), clientFirstName: "Léa", clientLastName: "Martin", clientCompanyName: null, ...o }) as InvoiceRow;

test("filtre « en retard » : échéance passée, hors devis, payées et soldées par avoir", () => {
  const rows = withBalances([
    doc({}), doc({ id: 2, status: "paid" }), doc({ id: 3, docType: "devis" }),
    doc({ id: 4 }), doc({ id: 5, docType: "avoir", creditedInvoiceId: 4 }), doc({ id: 6, dueDate: now }),
  ], now);
  assert.deepEqual(rows.filter((r) => matchesFilters(r, filtersFromIntent("retard"))).map((r) => [r.id, r.lateDays]), [[1, 10]]);
});

test("brouillons à émettre : factures seulement ; recherche par nom ou numéro", () => {
  const rows = withBalances([doc({ status: "draft" }), doc({ id: 2, status: "draft", docType: "devis" })], now);
  assert.deepEqual(rows.filter((r) => matchesFilters(r, filtersFromIntent("brouillons"))).map((r) => r.id), [1]);
  assert.equal(matchesFilters(rows[0], { ...NO_FILTERS, search: "martin" }), true);
  assert.equal(matchesFilters(rows[0], { ...NO_FILTERS, search: "0002" }), false);
  assert.equal(filtersFromIntent("autre"), NO_FILTERS);
});

test("un avoir est remboursé, pas payé", () => {
  assert.deepEqual(statusDisplay({ docType: "avoir", status: "paid" }), { domain: "invoice", label: "Remboursé" });
  assert.deepEqual(statusDisplay({ docType: "devis", status: "sent" }), { domain: "quote", label: undefined });
});
