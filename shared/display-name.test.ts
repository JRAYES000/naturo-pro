import { test } from "node:test";
import assert from "node:assert/strict";
import { atCity, invoiceClientName } from "./display-name";

test("destinataire d'un document : la société, sinon la personne, sinon rien", () => {
  assert.equal(invoiceClientName({ clientCompanyName: "SARL Tilleul", clientFirstName: "Julie", clientLastName: "Martin" }), "SARL Tilleul");
  assert.equal(invoiceClientName({ clientFirstName: "Julie", clientLastName: null }), "Julie");
  assert.equal(invoiceClientName({}), "");
});

test("atCity : l'article d'une ville se contracte, sauf « La » et « L' »", () => {
  assert.equal(atCity("lyon"), "à Lyon");
  assert.equal(atCity("LE MANS"), "au Mans");
  assert.equal(atCity("Les Sables-d'Olonne"), "aux Sables-d'Olonne");
  assert.equal(atCity("La Rochelle"), "à La Rochelle");
  assert.equal(atCity("L'Isle-Adam"), "à L'Isle-Adam");
  assert.equal(atCity("Lesneven"), "à Lesneven");
});
