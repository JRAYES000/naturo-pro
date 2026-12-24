import { test } from "node:test";
import assert from "node:assert/strict";
import { atCity } from "./display-name";

test("atCity : l'article d'une ville se contracte, sauf « La » et « L' »", () => {
  assert.equal(atCity("lyon"), "à Lyon");
  assert.equal(atCity("LE MANS"), "au Mans");
  assert.equal(atCity("Les Sables-d'Olonne"), "aux Sables-d'Olonne");
  assert.equal(atCity("La Rochelle"), "à La Rochelle");
  assert.equal(atCity("L'Isle-Adam"), "à L'Isle-Adam");
  assert.equal(atCity("Lesneven"), "à Lesneven");
});
