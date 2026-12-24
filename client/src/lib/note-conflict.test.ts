import test from "node:test";
import assert from "node:assert/strict";
import { mergePending, mergeTexts } from "./note-conflict";

test("mergeTexts — garde les deux textes, sans répéter celui qui contient l'autre", () => {
  assert.equal(mergeTexts("Dort mal", "Digère mieux"), "Dort mal\n\n— Écrit aussi sur cet appareil —\n\nDigère mieux");
  assert.equal(mergeTexts("Dort mal", "Dort mal depuis mai"), "Dort mal depuis mai");
  assert.equal(mergeTexts("Dort mal depuis mai", "Dort mal"), "Dort mal depuis mai");
  assert.equal(mergeTexts("", "Digère mieux"), "Digère mieux");
  assert.equal(mergeTexts("Dort mal", ""), "Dort mal", "rubrique vidée ici, complétée ailleurs : on ne perd rien");
});

test("mergePending — seules les rubriques changées ailleurs sont réunies", () => {
  const base = { motif: "Sommeil", bilan: "", suivi: "Dans un mois" };
  const server = { motif: "Sommeil, stress", bilan: "", suivi: "Dans un mois" };
  assert.deepEqual(mergePending(server, { motif: "Sommeil et digestion", bilan: "Terrain nerveux" }, base), {
    motif: "Sommeil, stress\n\n— Écrit aussi sur cet appareil —\n\nSommeil et digestion",
    bilan: "Terrain nerveux",
  });
});
