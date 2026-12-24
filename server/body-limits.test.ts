import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { readBody, readLargeBody } from "./body-limits";
import { errorResponse } from "./errors";

let server: Server;
let base = "";

before(async () => {
  const app = express();
  app.use(readBody);
  app.use((req: any, _res, next) => { if (req.headers["x-connectee"]) req.userId = 1; next(); });
  app.use(readLargeBody);
  app.use((req, res) => { res.json({ taille: JSON.stringify(req.body ?? {}).length, brut: Buffer.isBuffer((req as any).rawBody) }); });
  app.use((err: any, _req: any, res: any, _next: any) => { const r = errorResponse(err); res.status(r.status).json(r); });
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

const post = (path: string, mo: number, connectee = true, method = "POST") =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(connectee ? { "x-connectee": "1" } : {}) },
    body: JSON.stringify({ dataBase64: "a".repeat(mo * 1024 * 1024) }),
  });

test("un document de 5 Mo passe sur sa route, et nulle part ailleurs", async () => {
  assert.equal((await post("/api/clients/12/documents", 6.7)).status, 200);
  assert.equal((await post("/api/clients/12/import-notes", 6.7)).status, 200);
  assert.equal((await post("/api/clients/12", 3)).status, 413);
  const refus = await post("/api/clients/12/documents", 9);
  assert.equal(refus.status, 413);
  assert.match((await refus.json()).message, /volumineux/);
});

test("un envoi lourd n'est pas lu sans session", async () => {
  assert.equal((await post("/api/clients/12/documents", 1, false)).status, 401);
  assert.equal((await post("/api/admin/assistant/documents", 1, false)).status, 401);
});

test("le corps brut reste disponible pour la signature Stripe", async () => {
  assert.equal((await (await post("/api/billing/webhook", 0.1, false)).json()).brut, true);
});
