import { test } from "node:test";
import assert from "node:assert/strict";
import { appointmentPayment } from "./appointment-payment";

const lu = (appt: Parameters<typeof appointmentPayment>[0], prix: number | null) => {
  const p = appointmentPayment(appt, prix);
  return [p.kind, p.paidCents, p.dueCents, p.label.replace(/[\u00a0\u202f]/g, " ")];
};

test("un acompte enregistré « paid » reste un acompte", () => {
  const rdv = { paymentStatus: "paid", paymentAmountCents: 2400, depositAmountCents: 2400 };
  assert.deepEqual(lu(rdv, 8000), ["deposit", 2400, 5600, "Acompte de 24,00 € payé"]);
  assert.deepEqual(lu({ ...rdv, paymentStatus: "partial" }, 8000), ["deposit", 2400, 5600, "Acompte de 24,00 € payé"]);
  assert.deepEqual(lu(rdv, null), ["deposit", 2400, null, "Acompte de 24,00 € payé"]);
});

test("un acompte égal au prix, ou complété ensuite, vaut paiement complet", () => {
  assert.deepEqual(lu({ paymentStatus: "paid", paymentAmountCents: 8000, depositAmountCents: 8000 }, 8000), ["paid", 8000, 0, "Payé"]);
  assert.deepEqual(lu({ paymentStatus: "paid", paymentAmountCents: 8000, depositAmountCents: 2400 }, 8000), ["paid", 8000, 0, "Payé"]);
});

test("règlement saisi à la main", () => {
  assert.deepEqual(lu({ paymentStatus: "paid", paymentAmountCents: 0 }, 6000), ["paid", 6000, 0, "Payé"]);
  assert.deepEqual(lu({ paymentStatus: "partial", paymentAmountCents: 2000 }, 6000), ["partial", 2000, 4000, "20,00 € déjà réglés"]);
  assert.deepEqual(lu({ paymentStatus: "unpaid", paymentAmountCents: 0 }, 6000), ["unpaid", 0, 6000, "Non payé"]);
  assert.deepEqual(lu({}, 0), ["free", 0, 0, "Gratuit"]);
  assert.deepEqual(lu({}, null), ["unpaid", 0, null, "Non payé"]);
});
