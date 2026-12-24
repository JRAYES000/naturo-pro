import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLines, draftTotals, lineTotal, newLine, vatFor, type DraftLine } from "./invoice-draft";

const line = (o: Partial<DraftLine> = {}): DraftLine => ({ ...newLine("Bilan"), unitPriceCents: 6000, ...o });

test("ligne chiffrée sans désignation : bloquée, avec sa place", () => {
  const r = checkLines([line(), line({ description: " ", unitPriceCents: 50000 })]);
  assert.deepEqual([r.problem?.index, r.problem?.field, r.items.length], [1, "description", 0]);
});

test("ligne entièrement vide : retirée ; aucune ligne : bloqué", () => {
  assert.equal(checkLines([line(), newLine()]).items.length, 1);
  assert.match(checkLines([newLine()]).problem!.message, /au moins une ligne/);
});

test("quantité vide ou à virgule : bloquée, et comptée pour rien dans le total", () => {
  for (const quantity of [null, 0, 1.5]) {
    assert.equal(checkLines([line({ quantity })]).problem?.field, "quantity");
    assert.equal(lineTotal(line({ quantity })), 0);
  }
  assert.equal(lineTotal(line({ quantity: 2 })), 12000);
});

test("total : TVA de la praticienne pour un brouillon, celle du document une fois émis ou pour un avoir", () => {
  const profile = { billingVatEnabled: true, billingVatRate: 2000 };
  assert.equal(draftTotals([line({ unitPriceCents: 5000 })], vatFor(undefined, profile)!).totalCents, 6000);
  assert.equal(draftTotals([line()], vatFor({ status: "issued", vatEnabled: false }, profile)!).totalCents, 6000);
  assert.equal(vatFor({ status: "draft", docType: "avoir", vatEnabled: false, vatRate: 2000 }, profile)!.vatEnabled, false);
  assert.equal(vatFor(undefined, undefined), null);
});

test("prix négatif : bloqué, avec la façon d'accorder une remise", () => {
  const r = checkLines([line(), line({ description: "Remise", unitPriceCents: -1000 })]);
  assert.deepEqual([r.problem?.index, r.problem?.field, r.items.length], [1, "price", 0]);
  assert.match(r.problem!.message, /remise/);
});
