import { test } from "node:test";
import assert from "node:assert/strict";
import { durationLabel, formatDateHeureCabinet, formatPrice, formatTarif } from "./format";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

test("durées et prix s'écrivent d'une seule façon", () => {
  assert.deepEqual([45, 60, 90, 125].map(durationLabel).map(plain), ["45 min", "1 h", "1 h 30", "2 h 05"]);
  assert.equal(plain(formatPrice(8000)), "80,00 €");
  assert.deepEqual([8000, 6250].map(formatTarif).map(plain), ["80 €", "62,50 €"]);
});

test("l'heure est celle du cabinet, en hiver comme en été", () => {
  assert.equal(formatDateHeureCabinet(Date.UTC(2026, 11, 28, 8, 0)), "lundi 28 décembre 2026 à 09:00");
  assert.equal(formatDateHeureCabinet(Date.UTC(2026, 6, 6, 7, 0)), "lundi 6 juillet 2026 à 09:00");
});
