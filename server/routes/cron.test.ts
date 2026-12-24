// Tâches planifiées : jamais deux passages en même temps, une panne n'arrête pas la suite,
// et l'arrêt du serveur attend le passage en cours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { every, runDaily, stopCrons } from "./cron";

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
  for (let i = 0; i < 100 && passages < 2; i++) await pause(20);
  await stopCrons();
  assert.ok(passages >= 2, `${passages} passage(s)`);
  assert.equal(journal.mock.callCount(), passages);
});

test("tâche du jour : à l'heure, rattrapée, une seule fois, quatre essais au plus", async (t) => {
  t.mock.method(console, "log", () => {});
  let passages = 0;
  let errors = 1;
  const task = async () => { passages++; return { sent: 0, errors }; };
  const at = (hour: number, day = "2026-12-28") => runDaily("essai-jour", 1, 10, task, { hour, day });
  await at(9);
  assert.equal(passages, 0, "avant l'heure");
  await at(10);
  await at(12);
  assert.equal(passages, 2, "un échec est retenté");
  errors = 0;
  await at(15);
  await at(15);
  assert.equal(passages, 3, "réussie : plus rien ce jour-là");
  await at(16, "2026-12-29");
  assert.equal(passages, 3, "six heures après, trop tard");
  errors = 1;
  for (let i = 0; i < 8; i++) await at(11, "2026-12-29");
  assert.equal(passages, 7, "quatre essais");
});

test("SMS : rattrapage jamais après 20 h, sauf heure choisie plus tardive", async () => {
  const heures: number[] = [];
  const at = (hour: number, due: number, id: number) => runDaily("essai-sms", id, due, async () => { heures.push(hour); return { errors: 0 }; }, { hour, day: "2026-12-28", lastHour: 20 });
  await at(21, 18, 2);
  assert.deepEqual(heures, []);
  await at(20, 18, 2);
  await at(21, 21, 3);
  assert.deepEqual(heures, [20, 21]);
});
