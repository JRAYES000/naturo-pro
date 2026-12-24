import { test } from "node:test";
import assert from "node:assert/strict";
import { computeOverview, isHonoured, receiptsRows, salesRows } from "./stats";

const now = Date.UTC(2026, 11, 20, 12);
const period = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 31) };
const doc = (o: object) => ({ id: 1, docType: "invoice", status: "paid", number: "FACT-2026-0001", totalCents: 6000, subtotalCents: 6000, vatCents: 0, issueDate: Date.UTC(2026, 10, 20), paidAt: Date.UTC(2026, 11, 5), ...o }) as any;

test("séance honorée : terminée, ou confirmée et passée", () => {
  assert.equal(isHonoured({ status: "confirmed", endAt: now - 1 }, now), true);
  assert.equal(isHonoured({ status: "confirmed", endAt: now + 1 }, now), false);
  assert.equal(isHonoured({ status: "pending", endAt: now - 1 }, now), false);
  assert.equal(isHonoured({ status: "completed", endAt: now - 1 }, now), true);
});

test("prestations : l'avoir se déduit de celle de sa facture, même pour un rendez-vous hors période", () => {
  const r = computeOverview(
    [doc({ appointmentId: 9 }), doc({ id: 2, docType: "avoir", creditedInvoiceId: 1, totalCents: 2000 }), doc({ id: 3, status: "issued", paidAt: null })],
    [{ id: 10, status: "confirmed", endAt: now - 1, categoryId: 4 }],
    new Map([[9, 4]]), new Map([[4, "Bilan"]]), period, now,
  );
  assert.equal(r.caEncaisseCents, 4000);
  assert.equal(r.caPrevuCents, 6000);
  assert.deepEqual(r.topPrestations, [{ name: "Bilan", count: 1, caCents: 4000 }]);
});

test("fichiers : avoir en négatif, devis exclu, facture annulée gardée à zéro", () => {
  const docs = [doc({}), doc({ id: 2, docType: "avoir", number: "FACT-2026-0002" }), doc({ id: 3, docType: "devis" }), doc({ id: 4, status: "cancelled", number: "FACT-2026-0003" })];
  assert.deepEqual(receiptsRows(docs, period).slice(1).map((r) => r.at(-1)), [{ cents: 6000 }, { cents: -6000 }]);
  assert.deepEqual(salesRows(docs).slice(1).map((r) => [r[1], r.at(-1)]), [
    ["FACT-2026-0001", { cents: 6000 }], ["FACT-2026-0002", { cents: -6000 }], ["FACT-2026-0003", { cents: 0 }],
  ]);
});
