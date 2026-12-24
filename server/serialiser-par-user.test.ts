/** File d'attente par praticienne : l'ordre, l'isolement, et les tâches lancées depuis une tâche. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { serialiserParUser } from "./storage";

test("les tâches d'une praticienne se suivent, même après un échec ; les autres n'attendent pas", async () => {
  const trace: string[] = [];
  const tache = (nom: string, ms: number, echec = false) => async () => {
    trace.push(`${nom}+`); await pause(ms); trace.push(`${nom}-`);
    if (echec) throw new Error("panne");
  };
  const resultats = await Promise.allSettled([
    serialiserParUser(-1, tache("a", 20, true)), serialiserParUser(-1, tache("b", 1)), serialiserParUser(-2, tache("c", 1)),
  ]);
  assert.deepEqual(resultats.map((r) => r.status), ["rejected", "fulfilled", "fulfilled"]);
  assert.deepEqual(trace.filter((t) => !t.startsWith("c")), ["a+", "a-", "b+", "b-"]);
  assert.ok(trace.indexOf("c-") < trace.indexOf("a-"));
});

test("une tâche lancée depuis une autre ne bloque pas la file", { timeout: 2000 }, async () => {
  const r = await serialiserParUser(-3, () => serialiserParUser(-4, () => serialiserParUser(-3, async () => "fait")));
  assert.equal(r, "fait");
});

test("ce qu'une tâche finie a laissé en route reprend sa place dans la file", async () => {
  const trace: string[] = [];
  let suite!: Promise<unknown>;
  await serialiserParUser(-5, async () => {
    suite = pause(5).then(() => serialiserParUser(-5, async () => { trace.push("suite"); }));
  });
  const longue = serialiserParUser(-5, async () => { await pause(30); trace.push("longue"); });
  await Promise.all([suite, longue]);
  assert.deepEqual(trace, ["longue", "suite"]);
});
