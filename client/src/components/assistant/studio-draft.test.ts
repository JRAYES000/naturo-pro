import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_RESULT, patchDraft, readDraft, snapshot } from "./studio-draft";

test("« Version précédente » : rien à garder tant qu'aucun contenu n'est affiché", () => {
  assert.equal(snapshot(false), null);
});

test("le brouillon du Studio est à jour dès l'écriture, réglages compris", () => {
  patchDraft({ topic: "Sommeil", text: "Bonjour", postId: 4, saved: true });
  assert.equal(readDraft().text, "Bonjour");
  const before = snapshot(true);
  patchDraft({ ...EMPTY_RESULT, previous: before });
  assert.equal(readDraft().topic, "Sommeil");
  assert.equal(readDraft().text, "");
  assert.deepEqual([readDraft().previous?.text, readDraft().previous?.postId, readDraft().previous?.rewrite], ["Bonjour", 4, true]);
});
