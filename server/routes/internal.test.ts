import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerInternalRoutes } from "./internal";

const TOKEN = "jeton-de-test";
process.env.INTERNAL_CRON_TOKEN = TOKEN;

const joues: string[] = [];
let panne = false;
const app = express();
registerInternalRoutes(app, {
  emails: async () => { joues.push("emails"); if (panne) throw new Error("Emailit injoignable"); },
  google: async () => { joues.push("google"); return { practitioners: 2, changes: 0, failures: 0 }; },
});
const server = app.listen(0);
after(() => { server.close(); });

const appeler = async (headers: Record<string, string> = {}, query = "") => {
  const { port } = server.address() as AddressInfo;
  const r = await fetch(`http://127.0.0.1:${port}/api/internal/run-crons${query}`, { method: "POST", headers });
  return { status: r.status, body: await r.json() };
};

test("sans le bon jeton dans l'en-tête, rien n'est joué", async () => {
  assert.equal((await appeler()).status, 401);
  assert.equal((await appeler({ "X-Internal-Token": "faux" })).status, 401);
  assert.equal((await appeler({}, `?token=${TOKEN}`)).status, 401, "un jeton dans l'adresse finit dans les journaux");
  assert.deepEqual(joues, []);
});

test("toutes les tâches sont jouées, et une panne se voit au statut sans arrêter les autres", async () => {
  const ok = await appeler({ "X-Internal-Token": TOKEN });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ok: true, emails: "fait", google: { practitioners: 2, changes: 0, failures: 0 } });

  panne = true;
  joues.length = 0;
  const ko = await appeler({ "X-Internal-Token": TOKEN });
  assert.equal(ko.status, 500);
  assert.equal(ko.body.emails, "en échec");
  assert.deepEqual(joues, ["emails", "google"]);
});
