import { test } from "node:test";
import assert from "node:assert/strict";
import { Autosave } from "./autosave";

type Note = { motif: string; bilan: string; suivi: string };
const tick = () => new Promise((r) => setTimeout(r, 5));

test("deux champs modifiés avant l'envoi partent ensemble, et rien d'autre", async () => {
  const sent: Partial<Note>[] = [];
  const a = new Autosave<Note>(async (c) => { sent.push(c); }, 60_000);
  a.edit({ motif: "Fatigue" });
  a.edit({ bilan: "Terrain" });
  a.edit({ motif: "Fatigue le matin" });
  assert.equal(await a.flush(), true);
  assert.deepEqual(sent, [{ motif: "Fatigue le matin", bilan: "Terrain" }]);
  assert.equal(a.state.status, "saved");
});

test("un échec garde la saisie, se signale, puis repart avec les frappes suivantes", async () => {
  const sent: Partial<Note>[] = [];
  let down = true;
  const a = new Autosave<Note>(async (c) => { if (down) throw new Error("coupure"); sent.push(c); }, 60_000);
  a.edit({ motif: "A", bilan: "B" });
  assert.equal(await a.flush(), false);
  assert.equal(a.state.status, "error");
  assert.deepEqual(a.pending, { motif: "A", bilan: "B" });
  down = false;
  a.edit({ bilan: "B corrigé" });
  assert.equal(await a.flush(), true);
  assert.deepEqual(sent, [{ motif: "A", bilan: "B corrigé" }]);
});

test("jamais deux envois en même temps : le dernier texte arrive en dernier", async () => {
  const order: string[] = [];
  let release = () => {};
  let first = true;
  const a = new Autosave<Note>(async (c) => {
    order.push(`début ${c.motif}`);
    if (first) { first = false; await new Promise<void>((r) => { release = r; }); }
    order.push(`fin ${c.motif}`);
  }, 60_000);
  a.edit({ motif: "1" });
  const one = a.flush();
  await tick();
  a.edit({ motif: "2" });
  const two = a.flush();
  await tick();
  assert.deepEqual(order, ["début 1"]);
  release();
  await Promise.all([one, two]);
  assert.deepEqual(order, ["début 1", "fin 1", "début 2", "fin 2"]);
  assert.deepEqual(a.pending, {});
});

test("rien à enregistrer : aucun envoi", async () => {
  let calls = 0;
  const a = new Autosave<Note>(async () => { calls++; });
  assert.equal(await a.flush(), true);
  assert.equal(calls, 0);
});
