import { test } from "node:test";
import assert from "node:assert/strict";
import { apparenceRdv, encreSur, FORMATS_AGENDA, plageDeDates, titreRdv } from "./agenda";
import { contrastRatio } from "./public-page";

const prestations = [
  { id: 1, name: "Première consultation", color: "#186749" },
  { id: 2, name: "Suivi", color: "#17EC9B" },
  { id: 3, name: "Sans couleur", color: null },
];

test("le texte d'un rendez-vous reste lisible sur toute couleur de prestation", () => {
  // Balayage de la roue des couleurs : la praticienne choisit librement la sienne.
  for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
    const fond = "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
    assert.ok((contrastRatio(fond, encreSur(fond)) ?? 0) >= 4.5, `${encreSur(fond)} illisible sur ${fond}`);
  }
  assert.equal(encreSur("#186749"), "#ffffff");
  assert.equal(encreSur("#17EC9B"), "#1b4332");
});

test("chaque état a son apparence : prestation, à valider, Google", () => {
  assert.equal(apparenceRdv({ categoryId: 2 }, prestations).fond, "#17EC9B");
  assert.equal(apparenceRdv({ categoryId: 3 }, prestations).fond, "#186749");
  assert.equal(apparenceRdv({ categoryId: 99 }, prestations).fond, "#186749");
  const demande = apparenceRdv({ categoryId: 2, status: "pending" }, prestations);
  assert.match(demande.bord!, /dashed/);
  assert.notEqual(demande.fond, "#17EC9B");
  assert.ok((contrastRatio(demande.fond, demande.encre) ?? 0) >= 4.5);
  for (const status of ["confirmed", "blocked"]) {
    const g = apparenceRdv({ source: "google", status, categoryId: 2 }, prestations);
    assert.notEqual(g.fond, "#17EC9B");
    assert.ok((contrastRatio(g.fond, g.encre) ?? 0) >= 4.5);
  }
});

test("le titre n'a jamais de séparateur orphelin", () => {
  assert.equal(titreRdv({ clientFirstName: "Nadia", clientLastName: "Benali", categoryId: 1 }, prestations), "Nadia Benali · Première consultation");
  assert.equal(titreRdv({ clientFirstName: "Formation", source: "google" }, prestations), "Formation");
  assert.equal(titreRdv({ clientConfirmedAt: 1, categoryId: 2 }, prestations), "Confirmé · Sans nom · Suivi");
  assert.equal(titreRdv({ clientFirstName: "Léa", status: "pending", categoryId: 2 }, prestations), "À valider · Léa · Suivi");
});

test("les dates du calendrier s'écrivent en français", () => {
  const j = (a: number, m: number, d: number) => new Date(a, m - 1, d);
  assert.equal(plageDeDates({ start: j(2026, 12, 21), end: j(2026, 12, 27) }), "21 – 27 décembre 2026");
  assert.equal(plageDeDates({ start: j(2026, 11, 30), end: j(2026, 12, 6) }), "30 novembre – 6 décembre 2026");
  assert.equal(plageDeDates({ start: j(2026, 12, 28), end: j(2027, 1, 3) }), "28 décembre 2026 – 3 janvier 2027");
  assert.equal(FORMATS_AGENDA.dayFormat(j(2026, 12, 21)), "lun. 21");
  assert.equal(FORMATS_AGENDA.agendaDateFormat(j(2026, 12, 25)), "vendredi 25 décembre");
});
