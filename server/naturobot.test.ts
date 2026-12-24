import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSources, feedbackByMessage, ragQuery, reviewFeedback, searchSnippet, truncateUtf8 } from "./naturobot";
import { clientContextLines } from "@shared/naturobot";

test("buildSources : un document par entrée, extrait du premier passage, tronqué", () => {
  const docs = [{ id: 1, title: "Cours plantes" }, { id: 2, title: "Cours sommeil" }];
  const out = buildSources(
    [
      { documentId: 2, content: "La  valériane\n favorise l'endormissement." },
      { documentId: 2, content: "Autre passage" },
      { documentId: 1, content: "x".repeat(20) },
      { documentId: 9, content: "document supprimé" },
    ],
    docs,
    10,
  );
  assert.deepEqual(out, [
    { title: "Cours sommeil", excerpt: "La valéria…" },
    { title: "Cours plantes", excerpt: "xxxxxxxxxx…" },
  ]);
});

test("feedbackByMessage : le dernier avis gagne, 0 annule, métadonnées invalides ignorées", () => {
  const ev = (o: unknown) => ({ metadata: JSON.stringify(o) });
  const map = feedbackByMessage([
    ev({ messageId: 5, value: 1 }),
    ev({ messageId: 5, value: -1 }),
    ev({ messageId: 7, value: 1 }),
    ev({ messageId: 7, value: 0 }),
    { metadata: "{pas du json" },
    { metadata: null },
  ]);
  assert.deepEqual(map, { 5: -1 });
});

test("searchSnippet : extrait centré, ellipses, repli sans occurrence", () => {
  const text = "a".repeat(100) + " Millepertuis et pilule " + "b".repeat(100);
  const s = searchSnippet(text, "MILLEPERTUIS", 10);
  assert.ok(s.startsWith("…") && s.endsWith("…"));
  assert.ok(s.includes("Millepertuis"));
  assert.equal(searchSnippet("court", "absent", 10), "court");
});

test("fiche transmise : un champ de sécurité vide est dit vide, l'hygiène de vie vide est omise", () => {
  assert.deepEqual(
    clientContextLines({ firstName: "Léa", dateOfBirth: "1984-06-15", allergies: " ", currentTreatments: "Kardégic" }, new Date(2026, 11, 24)),
    [
      "Prénom : Léa", "Âge : 42 ans", "Traitements en cours : Kardégic",
      "Allergies : non renseignées dans la fiche", "Antécédents : non renseignés dans la fiche",
    ],
  );
});

test("ragQuery : relance courte jointe à la question précédente, simple bonjour ignoré", () => {
  const prior = [{ role: "user", content: "Quelles plantes pour le sommeil ?" }, { role: "assistant", content: "La mélisse." }];
  assert.equal(ragQuery(prior, "Et pour les enfants ?"), "Quelles plantes pour le sommeil ?\nEt pour les enfants ?");
  assert.equal(ragQuery([], "Bonjour"), null);
  assert.equal(ragQuery([], "Plantes et sommeil"), "Plantes et sommeil");
  const long = "a".repeat(80);
  assert.equal(ragQuery(prior, long), long);
});

test("truncateUtf8 : ne coupe pas un caractère en deux", () => {
  assert.equal(truncateUtf8("éé", 3), "é");
  assert.equal(truncateUtf8("éé", 4), "éé");
  assert.equal(truncateUtf8("a😀", 4), "a");
});

test("reviewFeedback : le dernier avis compte, un avis annulé ne compte pas", () => {
  const ev = (o: unknown, createdAt: number) => ({ metadata: JSON.stringify(o), createdAt });
  const out = reviewFeedback([
    ev({ messageId: 1, value: 0 }, 5),
    ev({ messageId: 1, value: -1, question: "q", answer: "a" }, 4),
    ev({ messageId: 2, value: -1, question: "q2", answer: "a2" }, 3),
    ev({ messageId: 3, value: 1 }, 2),
    { metadata: "{pas du json", createdAt: 1 },
  ]);
  assert.equal(out.total, 2);
  assert.deepEqual(out.negative, [{ messageId: 2, question: "q2", answer: "a2", createdAt: 3 }]);
});
