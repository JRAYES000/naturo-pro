// Tâches planifiées : jamais deux passages en même temps, une panne n'arrête pas la suite,
// et l'arrêt du serveur attend le passage en cours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { every, stopCrons } from "./cron";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("un passage long n'est jamais doublé, et l'arrêt l'attend", async () => {
  let enCours = 0;
  let maximum = 0;
  let finis = 0;
  every(5, "essai-long", async () => {
    maximum = Math.max(maximum, ++enCours);
    await pause(40);
    enCours--;
    finis++;
  }, { atStart: true });
  await pause(20);
  assert.equal(finis, 0);
  await stopCrons();
  assert.equal(maximum, 1);
  assert.equal(finis, 1);
  await pause(30);
  assert.equal(finis, 1, "plus aucun passage après l'arrêt");
});

test("une panne est écrite au journal et le passage suivant a lieu", async (t) => {
  const journal = t.mock.method(console, "error", () => {});
  let passages = 0;
  every(5, "essai-panne", async () => {
    passages++;
    throw new Error("panne");
  });
  await pause(60);
  await stopCrons();
  assert.ok(passages >= 2, `${passages} passage(s)`);
  assert.equal(journal.mock.callCount(), passages);
});
