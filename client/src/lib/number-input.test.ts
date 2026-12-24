import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDecimal, formatDecimal, parseDecimal } from "./number-input";

test("un prix se lit avec une virgule, un point, des espaces ou le signe euro", () => {
  assert.equal(parseDecimal("65"), 65);
  assert.equal(parseDecimal("65,50"), 65.5);
  assert.equal(parseDecimal("65.5"), 65.5);
  assert.equal(parseDecimal("1 234,50 €"), 1234.5);
  assert.equal(parseDecimal("65,"), 65);
  assert.equal(parseDecimal(""), null);
  assert.equal(parseDecimal(","), null);
  assert.equal(parseDecimal("-5"), null);
});

test("la frappe garde le texte tapé, sans caractère parasite", () => {
  assert.equal(cleanDecimal("120", 2), "120");
  assert.equal(cleanDecimal("65,", 2), "65,");
  assert.equal(cleanDecimal("65.505", 2), "65,50");
  assert.equal(cleanDecimal("6e5-", 2), "65");
  assert.equal(cleanDecimal("1,5", 0), "1");
});

test("à la sortie du champ, le nombre est remis en forme", () => {
  assert.equal(formatDecimal(65, 2), "65");
  assert.equal(formatDecimal(65.5, 2), "65,50");
  assert.equal(formatDecimal(1234.5, 2), "1234,50");
});
