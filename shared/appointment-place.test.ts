import { test } from "node:test";
import assert from "node:assert/strict";
import { appointmentPlace } from "./appointment-place";

const practice = { address: "12 rue des Plantes", city: "Lyon" };

test("la cliente lit une adresse, jamais « cabinet »", () => {
  assert.equal(appointmentPlace("cabinet", practice).label, "Au cabinet, 12 rue des Plantes, Lyon");
  assert.equal(appointmentPlace(null, { address: "3 place Bellecour, 69002 Lyon", city: "lyon" }).label, "Au cabinet, 3 place Bellecour, 69002 Lyon");
  assert.equal(appointmentPlace("cabinet", {}).label, "Au cabinet");
});

test("en visio ou à domicile, l'adresse du cabinet ne s'affiche pas", () => {
  assert.equal(appointmentPlace("Visio", practice).label, "En visio");
  assert.equal(appointmentPlace("domicile", practice).label, "À votre domicile");
  assert.equal(appointmentPlace("domicile", practice, "praticienne").label, "Au domicile de la cliente");
});

test("une adresse saisie à la main passe telle quelle", () => {
  assert.deepEqual(appointmentPlace(" Salle des fêtes, Bron ", practice), { kind: "autre", label: "Salle des fêtes, Bron" });
});
