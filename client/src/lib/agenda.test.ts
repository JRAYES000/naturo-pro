import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { apparenceRdv, echeance, encreSur, FORMATS_AGENDA, initialesRdv, plageDeDates, titreRdv } from "./agenda";
import { zonedTimeToUtc } from "@shared/zoned-time";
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
  const css = readFileSync(new URL("../components/agenda/agenda.css", import.meta.url), "utf8");
  const valeur = (v: string) => css.match(new RegExp(`${v.slice(4, -1)}: (#[0-9a-f]{6})`))![1];
  assert.ok((contrastRatio(valeur(demande.fond), valeur(demande.encre)) ?? 0) >= 4.5);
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

test("la semaine du téléphone montre des initiales, même sans nom de famille", () => {
  assert.equal(initialesRdv({ clientFirstName: "Marie-Françoise", clientLastName: "de La Tour" }), "MD");
  assert.equal(initialesRdv({ clientFirstName: "Formation", clientLastName: null }), "FO");
  assert.equal(initialesRdv({ clientFirstName: "élodie", clientLastName: " " }), "ÉL");
  assert.equal(initialesRdv({}), "SA");
});

test("l'échéance d'une demande se lit sans calcul", () => {
  const paris = (d: number, h: number, mi = 0) => zonedTimeToUtc(2026, 12, d, h, mi);
  const jeudi = paris(24, 15);
  assert.equal(echeance(jeudi - 1, jeudi), "dans 1 min");
  assert.equal(echeance(jeudi + 14 * 60_000, jeudi), "dans 14 min");
  assert.equal(echeance(jeudi + 5.5 * 3_600_000, jeudi), "dans 5 h");
  assert.equal(echeance(paris(25, 14), jeudi), "dans 23 h");
  assert.equal(echeance(paris(25, 16), jeudi), "demain à 16:00");
  assert.equal(echeance(jeudi + 47 * 3_600_000, jeudi), "samedi à 14:00");
  assert.equal(echeance(paris(30, 9), jeudi), "mercredi à 09:00");
  assert.equal(echeance(zonedTimeToUtc(2027, 1, 2, 9, 0), jeudi), "dans 9 jours");
  // Passage à l'heure d'hiver : 24 heures plus tard, c'est encore le même jour.
  assert.equal(echeance(zonedTimeToUtc(2026, 10, 25, 23, 30), zonedTimeToUtc(2026, 10, 25, 0, 15)), "dans 24 h");
});

test("les dates du calendrier s'écrivent en français", () => {
  const j = (a: number, m: number, d: number) => new Date(a, m - 1, d);
  assert.equal(plageDeDates({ start: j(2026, 12, 21), end: j(2026, 12, 27) }), "21 – 27 décembre 2026");
  assert.equal(plageDeDates({ start: j(2026, 11, 30), end: j(2026, 12, 6) }), "30 novembre – 6 décembre 2026");
  assert.equal(plageDeDates({ start: j(2026, 12, 28), end: j(2027, 1, 3) }), "28 décembre 2026 – 3 janvier 2027");
  assert.equal(plageDeDates({ start: j(2026, 12, 1), end: j(2026, 12, 7) }), "1er – 7 décembre 2026");
  assert.equal(plageDeDates({ start: j(2027, 2, 1), end: j(2027, 3, 1) }), "1er février – 1er mars 2027");
  assert.equal(FORMATS_AGENDA.dayHeaderFormat(j(2026, 12, 1)), "mardi 1er décembre 2026");
  assert.equal(FORMATS_AGENDA.dateFormat(j(2026, 12, 1)), "1");
  assert.equal(FORMATS_AGENDA.dayFormat(j(2026, 12, 21)), "lun. 21");
  assert.equal(FORMATS_AGENDA.agendaDateFormat(j(2026, 12, 25)), "vendredi 25 décembre");
});
