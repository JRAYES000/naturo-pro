import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appointmentInvoiceAmounts, canMarkPaid, creditedByInvoice, dueCents, isSettledByCredit, outstandingCents,
  overdueDays, paidAtIssue, receivedCents, refundsDueCents, signedTotalCents,
} from "./invoice-amounts";
import { daysBetween, monthKey, monthRange, previousMonthToDate, yearOf, yearRange } from "./cabinet-period";
import { toCsv } from "./csv";

const paris = (iso: string) => Date.parse(iso);
const doc = (over: Record<string, unknown> = {}) => ({
  id: 1, docType: "invoice", status: "sent", totalCents: 6000, issueDate: paris("2026-12-20T12:00:00+01:00"),
  paidAt: null as number | null, dueDate: null as number | null, prepaidCents: null as number | null,
  creditedInvoiceId: null as number | null, ...over,
});

test("périodes du cabinet : minuit à Paris, été comme hiver", () => {
  assert.equal(monthRange(0, paris("2026-12-24T10:00:00+01:00")).from, paris("2026-12-01T00:00:00+01:00"));
  assert.equal(monthRange(0, paris("2026-07-01T00:30:00+02:00")).from, paris("2026-07-01T00:00:00+02:00"));
  assert.equal(monthRange(-1, paris("2026-01-15T10:00:00+01:00")).from, paris("2025-12-01T00:00:00+01:00"));
  assert.equal(yearRange(2026).to, paris("2027-01-01T00:00:00+01:00") - 1);
  assert.equal(monthKey(paris("2027-01-01T00:30:00+01:00")), "2027-01");
  assert.equal(yearOf(paris("2026-12-31T23:30:00+01:00")), 2026);
  assert.equal(daysBetween(paris("2026-03-28T23:00:00+01:00"), paris("2026-03-30T01:00:00+02:00")), 2);
});

test("mois précédent à la même date, borné à son dernier jour", () => {
  const p = previousMonthToDate(paris("2026-12-24T10:00:00+01:00"));
  assert.deepEqual([p.from, p.to, p.days], [paris("2026-11-01T00:00:00+01:00"), paris("2026-11-25T00:00:00+01:00") - 1, 24]);
  assert.equal(previousMonthToDate(paris("2026-03-31T10:00:00+02:00")).days, 28);
});

test("encaissé : à la date du paiement, hors devis, avoirs déduits", () => {
  const docs = [
    doc({ status: "paid", paidAt: paris("2027-01-08T12:00:00+01:00") }),
    doc({ status: "paid", totalCents: 4000 }), // ancienne facture payée sans date
    doc({ docType: "avoir", status: "paid", totalCents: 1000, paidAt: paris("2027-01-09T12:00:00+01:00") }),
    doc({ docType: "devis", status: "accepted", totalCents: 90000 }),
    doc({ status: "sent" }),
  ];
  const december = monthRange(0, paris("2026-12-15T12:00:00+01:00"));
  const january = monthRange(1, paris("2026-12-15T12:00:00+01:00"));
  assert.equal(receivedCents(docs, december), 4000);
  assert.equal(receivedCents(docs, january), 5000);
  assert.equal(signedTotalCents({ docType: "avoir", totalCents: 1000 }), -1000);
});

test("reste dû : acompte et avoirs émis déduits, avoir annulé ou en brouillon ignoré", () => {
  const docs = [
    doc({ prepaidCents: 1800 }),
    doc({ id: 2, docType: "avoir", status: "issued", totalCents: 2000, creditedInvoiceId: 1 }),
    doc({ id: 3, docType: "avoir", status: "cancelled", totalCents: 2000, creditedInvoiceId: 1 }),
    doc({ id: 4, docType: "avoir", status: "draft", totalCents: 2000, creditedInvoiceId: 1 }),
  ];
  assert.equal(creditedByInvoice(docs).get(1), 2000);
  assert.equal(outstandingCents(docs), 2200);
  assert.equal(dueCents(doc(), 6000), 0);
  assert.equal(isSettledByCredit(doc(), 6000), true);
  assert.equal(dueCents(doc({ status: "paid" })), 0);
  assert.equal(dueCents(doc({ status: "draft" })), 0);
});

test("un avoir sur une facture payée se rembourse, il ne rend pas l'attente négative", () => {
  const docs = [doc({ status: "paid" }), doc({ id: 2, docType: "avoir", status: "issued", creditedInvoiceId: 1 })];
  assert.equal(outstandingCents(docs), 0);
  assert.equal(refundsDueCents(docs), 6000);
});

test("retard : le lendemain de l'échéance, ou 30 jours après l'émission", () => {
  const due = paris("2026-12-20T12:00:00+01:00");
  assert.equal(overdueDays(doc({ dueDate: due }), 0, paris("2026-12-20T23:00:00+01:00")), 0);
  assert.equal(overdueDays(doc({ dueDate: due }), 0, paris("2026-12-21T00:10:00+01:00")), 1);
  assert.equal(overdueDays(doc(), 0, paris("2027-01-19T12:00:00+01:00")), 0);
  assert.equal(overdueDays(doc(), 0, paris("2027-01-20T12:00:00+01:00")), 1);
  assert.equal(overdueDays(doc({ dueDate: due }), 6000, paris("2027-03-01T12:00:00+01:00")), 0);
  assert.equal(overdueDays(doc({ dueDate: due, docType: "avoir" }), 0, paris("2027-03-01T12:00:00+01:00")), 0);
});

test("« Marquer payée » : jamais sur un devis ni un brouillon vide", () => {
  assert.equal(canMarkPaid(doc({ docType: "devis" })), false);
  assert.equal(canMarkPaid(doc()), true);
  assert.equal(canMarkPaid(doc({ status: "paid" })), false);
  assert.equal(canMarkPaid(doc({ status: "draft" })), true);
  assert.equal(canMarkPaid(doc({ status: "draft", totalCents: 0 })), false);
  assert.equal(canMarkPaid(doc({ docType: "avoir", status: "issued" }), 0, "paid"), true);
  assert.equal(canMarkPaid(doc({ docType: "avoir", status: "issued" }), 0, "sent"), false);
  assert.equal(canMarkPaid(doc(), 6000), false);
});

test("payée à l'émission : le jour même ou avant", () => {
  const issueDate = paris("2026-12-20T12:00:00+01:00");
  assert.equal(paidAtIssue(doc({ status: "paid", issueDate, paidAt: paris("2026-12-20T18:00:00+01:00") })), true);
  assert.equal(paidAtIssue(doc({ status: "paid", issueDate, paidAt: paris("2026-12-21T08:00:00+01:00") })), false);
});

test("facture d'un rendez-vous : prix de la séance, somme reçue à part", () => {
  const cases: Array<[string, Parameters<typeof appointmentInvoiceAmounts>, number, number]> = [
    ["acompte de 30 %", [{ paymentStatus: "paid", paymentAmountCents: 1800, depositAmountCents: 1800 }, 6000], 6000, 1800],
    ["acompte de 100 %", [{ paymentStatus: "paid", paymentAmountCents: 6000, depositAmountCents: 6000 }, 6000], 6000, 6000],
    ["partiel saisi à la main", [{ paymentStatus: "partial", paymentAmountCents: 2000 }, 6000], 6000, 2000],
    ["remise réglée en entier", [{ paymentStatus: "paid", paymentAmountCents: 5000 }, 6000], 5000, 5000],
    ["sans tarif", [{ paymentStatus: "paid", paymentAmountCents: 4500 }, null], 4500, 4500],
    ["payé sans montant", [{ paymentStatus: "paid", paymentAmountCents: 0 }, 6000], 6000, 6000],
    ["non payé", [{ paymentStatus: "unpaid", paymentAmountCents: 0 }, 6000], 6000, 0],
    ["solde réglé après l'acompte", [{ paymentStatus: "paid", paymentAmountCents: 6000, depositAmountCents: 1800 }, 6000], 6000, 6000],
  ];
  for (const [name, args, priceCents, prepaidCents] of cases) {
    assert.deepEqual(appointmentInvoiceAmounts(...args), { priceCents, prepaidCents }, name);
  }
});

test("CSV : point-virgule, virgule décimale, formules neutralisées sauf les montants", () => {
  assert.equal(
    toCsv([["Client", "Montant (€)"], ['=HYPERLINK("http://x";"Voir")', { cents: -6000 }], ["+33 6 12", { cents: 1250 }]]),
    '\uFEFFClient;Montant (€)\r\n"\'=HYPERLINK(""http://x"";""Voir"")";-60,00\r\n\'+33 6 12;12,50',
  );
});
