/**
 * Tests unitaires — client/src/lib/slide-canvas.ts (logique pure de mise en lignes).
 * Le rendu Canvas lui-même est navigateur ; on teste wrapLines, fitLines, buildCaptionFile.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { wrapLines, fitLines, buildCaptionFile, slideRole } from "./slide-canvas";

// Mesure factice : 10 px par caractère (espaces compris).
const measure = (s: string) => s.length * 10;

test("wrapLines — coupe quand la ligne dépasse la largeur", () => {
  const lines = wrapLines(measure, "aaa bbb ccc ddd", 70); // 70px ≈ 7 caractères
  assert.deepEqual(lines, ["aaa bbb", "ccc ddd"]);
});

test("wrapLines — texte vide renvoie un tableau vide", () => {
  assert.deepEqual(wrapLines(measure, "", 100), []);
  assert.deepEqual(wrapLines(measure, "   ", 100), []);
});

test("wrapLines — un mot plus long que la largeur reste seul sur sa ligne", () => {
  const lines = wrapLines(measure, "court motbeaucouptroplong fin", 80);
  assert.equal(lines[0], "court");
  assert.equal(lines[1], "motbeaucouptroplong");
  assert.equal(lines[2], "fin");
});

test("buildCaptionFile — concatène légende puis hashtags", () => {
  const txt = buildCaptionFile({ slides: [], caption: "Bien dormir", hashtags: ["#Sommeil", "#Naturo"] });
  assert.ok(txt.includes("Bien dormir"));
  assert.ok(txt.includes("#Sommeil #Naturo"));
});

test("buildCaptionFile — sans hashtags, ne met que la légende", () => {
  const txt = buildCaptionFile({ slides: [], caption: "Juste une légende", hashtags: [] });
  assert.ok(txt.includes("Juste une légende"));
  assert.ok(!txt.includes("#"));
});

test("buildCaptionFile — la légende part sans Markdown", () => {
  assert.equal(buildCaptionFile({ slides: [], caption: "**Ton ventre gonfle ?**", hashtags: ["#Naturo"] }), "Ton ventre gonfle ?\n\n#Naturo\n");
});

test("fitLines — un texte trop long finit par « … » dans la largeur", () => {
  assert.deepEqual(fitLines(measure, "aaa bbb ccc", 70, 2), { lines: ["aaa bbb", "ccc"], truncated: false });
  assert.deepEqual(fitLines(measure, "aaa bbb ccc ddd eee", 70, 2), { lines: ["aaa bbb", "ccc…"], truncated: true });
});

test("slideRole — couverture, contenu, CTA selon la position", () => {
  assert.equal(slideRole(0, 5), "cover");
  assert.equal(slideRole(1, 5), "content");
  assert.equal(slideRole(3, 5), "content");
  assert.equal(slideRole(4, 5), "cta");
  assert.equal(slideRole(0, 1), "cover");   // slide unique = couverture
  assert.equal(slideRole(1, 2), "cta");     // 2 slides = couverture + CTA
});
