import { test } from "node:test";
import assert from "node:assert/strict";
import { diffPayload, withHttps } from "./diff-payload";

test("seuls les champs modifiés partent, un texte vidé devient null", () => {
  const saved = { name: "Marie", billingCity: "Lyon", billingSiret: "", recap: 10, tags: ["a"] };
  assert.deepEqual(diffPayload(saved, saved), {});
  assert.deepEqual(diffPayload({ ...saved, billingCity: " " }, saved), { billingCity: null });
  assert.deepEqual(diffPayload({ ...saved, name: "Marie  " }, saved), {}, "un espace en trop n'est pas une modification");
  assert.deepEqual(diffPayload({ ...saved, name: "", recap: 8, tags: ["b"] }, saved, ["name"]), { name: "", recap: 8, tags: ["b"] });
});

test("https:// est ajouté quand il manque", () => {
  assert.equal(withHttps(" g.page/r/abc/review "), "https://g.page/r/abc/review");
  assert.equal(withHttps("http://exemple.fr"), "http://exemple.fr");
  assert.equal(withHttps("  "), "");
});
