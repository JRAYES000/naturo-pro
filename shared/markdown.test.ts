import { test } from "node:test";
import assert from "node:assert/strict";
import { stripMarkdown } from "./markdown";

test("stripMarkdown : gras, italique, code et titres", () => {
  assert.equal(stripMarkdown("**Des ballonnements après les repas ?**"), "Des ballonnements après les repas ?");
  assert.equal(stripMarkdown("Le microbiote, ton **allié** silencieux"), "Le microbiote, ton allié silencieux");
  assert.equal(stripMarkdown("__gras__ et *italique* et `code`"), "gras et italique et code");
  assert.equal(stripMarkdown("## Titre"), "Titre");
});

test("stripMarkdown : un texte sans marqueur, un nom avec _ et les hashtags restent intacts", () => {
  assert.equal(stripMarkdown("Ton ventre a des choses à te dire."), "Ton ventre a des choses à te dire.");
  assert.equal(stripMarkdown("marie_dupont"), "marie_dupont");
  assert.equal(stripMarkdown("Bonsoir\n#sommeil #naturo"), "Bonsoir\n#sommeil #naturo");
});

test("stripMarkdown : les lignes vides avant un titre et les puces sont gardées", () => {
  assert.equal(stripMarkdown("point deux\n\n\n## Titre"), "point deux\n\n\nTitre");
  assert.equal(stripMarkdown("* un *mot* fort\n* deux"), "* un mot fort\n* deux");
});

test("stripMarkdown : liens en clair, filets retirés", () => {
  assert.equal(stripMarkdown("[Réserver](https://exemple.fr/p/marie)"), "Réserver : https://exemple.fr/p/marie");
  assert.equal(stripMarkdown("un\n\n---\n\ndeux"), "un\n\n\n\ndeux");
});

test("stripMarkdown : un tableau devient des lignes lisibles", () => {
  assert.equal(
    stripMarkdown("| Plante | Moment |\n| --- | :---: |\n| Mélisse | Soir |\n\nFin"),
    "Plante · Moment\nMélisse · Soir\n\nFin",
  );
});
