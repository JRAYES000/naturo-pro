import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_HOURS, EXAMPLE_SERVICES, isExampleCatalog, isExampleHours } from "./account";

test("les prestations d'exemple cessent d'en être une dès qu'une seule change", () => {
  const cats = EXAMPLE_SERVICES.map((s) => ({ ...s })) as any[];
  assert.equal(isExampleCatalog(cats), true);
  assert.equal(isExampleCatalog(cats.map((c, i) => (i ? c : { ...c, priceCents: c.priceCents + 100 }))), false);
  assert.equal(isExampleCatalog([...cats, { name: "Atelier", durationMinutes: 60, priceCents: 1000 }]), false);
});

test("les horaires d'exemple cessent d'en être dès qu'un créneau bouge", () => {
  const hours = EXAMPLE_HOURS.map((h) => ({ ...h })) as any[];
  assert.equal(isExampleHours([...hours].reverse()), true, "l'ordre ne compte pas");
  assert.equal(isExampleHours(hours.slice(1)), false);
  assert.equal(isExampleHours(hours.map((h, i) => (i ? h : { ...h, startTime: "10:00" }))), false);
});
