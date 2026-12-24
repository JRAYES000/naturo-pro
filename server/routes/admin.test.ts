/** Administration : un essai ne remplace jamais un abonnement, une connexion à la place de laisse une trace. */
import { test, after, before, mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { registerAdminRoutes, IMPERSONATION_TTL_MS } from "./admin";
import { storage } from "../storage";

const J = 86400000;
const now = Date.now();
const ids: number[] = [];
let server: Server;
let base = "";
let adminId = 0;

const mk = async (suffix: string, extra: Record<string, unknown> = {}) => {
  const u = await storage.createUser({
    email: `adm-${suffix}-${now}@example.invalid`, passwordHash: "x", name: `Adm ${suffix}`, slug: `adm-${suffix}-${now}`,
    photoUrl: "data:image/png;base64,AAAA", createdAt: now, ...extra,
  } as any);
  ids.push(u.id);
  return u;
};
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
const adminEmails = process.env.ADMIN_EMAILS;

before(async () => {
  const admin = await mk("chef", { plan: "active", emailVerifiedAt: now });
  adminId = admin.id;
  process.env.ADMIN_EMAILS = admin.email;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = admin.id; req.user = admin; next(); });
  registerAdminRoutes(app);
  server = app.listen(0);
  await new Promise<void>((ok) => server.once("listening", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  if (adminEmails === undefined) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = adminEmails;
  for (const id of ids) await storage.deleteUserCascade(id);
});

test("prolonger l'essai : refusé à une abonnée et à un compte suspendu, sans rien écrire", async () => {
  for (const plan of ["active", "suspended"]) {
    const u = await mk(plan, { plan, trialEndsAt: now - J });
    const r = await call("POST", `/api/admin/users/${u.id}/extend-trial`, { days: 30 });
    assert.equal(r.status, 409);
    assert.equal((await storage.getUserById(u.id))!.plan, plan);
  }
});

test("prolonger l'essai : ajouté à la date de fin, ou à partir d'aujourd'hui pour un compte gratuit", async () => {
  const essai = await mk("essai", { plan: "trial", trialEndsAt: now + 5 * J });
  assert.equal((await call("POST", `/api/admin/users/${essai.id}/extend-trial`, { days: 7 })).body.user.trialEndsAt, now + 12 * J);
  const gratuit = await mk("gratuit", { plan: "free", trialEndsAt: now - 90 * J });
  const r = await call("POST", `/api/admin/users/${gratuit.id}/extend-trial`, { days: 30 });
  assert.equal(r.body.user.plan, "trial");
  assert.ok(r.body.user.trialEndsAt >= now + 30 * J);
});

test("changer la formule : un abonnement Stripe en cours ne repasse ni en essai ni en gratuit", async () => {
  const u = await mk("stripe", { plan: "active", stripeSubscriptionId: "sub_test" });
  for (const plan of ["trial", "free"]) assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { plan })).status, 409);
  assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { plan: "active", isDemo: true })).status, 200);
  assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { plan: "suspended" })).status, 200);
});

test("liste des comptes : compteurs justes, ni photo ni secret, total complet", async (t) => {
  // Les autres fichiers de test créent des comptes en même temps : le total réel bouge entre deux lectures.
  t.mock.method(storage, "countUsers", async () => 4321);
  const u = await mk("liste", { plan: "free" });
  await storage.createClient(u.id, { firstName: "A", lastName: "B" } as any);
  const r = await call("GET", "/api/admin/users?limit=500");
  const row = r.body.users.find((x: any) => x.id === u.id);
  assert.deepEqual(row._stats, { appointments: 0, clients: 1, invoices: 0 });
  assert.equal("photoUrl" in row || "passwordHash" in row, false);
  assert.equal(r.body.total, 4321);
  assert.equal((await call("GET", "/api/admin/users?limit=1")).body.users.length, 1);
});

test("se connecter à la place d'un compte : une heure, et une trace au nom de l'administrateur", async () => {
  const u = await mk("cible");
  const r = await call("POST", `/api/admin/users/${u.id}/impersonate`, {});
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie")!;
  assert.match(cookie, /Max-Age=3600/);
  assert.equal("token" in r.body, false, "le jeton reste dans le cookie, hors de portée des scripts");
  const session = await storage.getSessionByToken(decodeURIComponent(cookie.match(/^[^=]+=([^;]+)/)![1]));
  assert.ok(session!.expiresAt <= Date.now() + IMPERSONATION_TTL_MS);
  const recent = (await call("GET", "/api/admin/analytics")).body.recent;
  const trace = recent.find((e: any) => e.event === "impersonation" && e.userId === adminId);
  assert.equal(JSON.parse(trace.metadata).targetId, u.id);
  assert.equal(trace.userName, "Adm chef");
});

test("journal : seules les tentatives payantes anciennes sont purgées", async () => {
  const u = await mk("journal");
  const horloge = mock.method(Date, "now", () => 1000);
  await storage.createAnalyticsEvent(u.id, "paid_feature_blocked", { feature: "invoices" });
  await storage.createAnalyticsEvent(u.id, "relance_envoyee", { clientId: 1 });
  horloge.mock.restore();
  await storage.createAnalyticsEvent(u.id, "paid_feature_blocked", { feature: "stats" });
  await storage.purgeBlockedFeatureEvents(2000);
  const bloques = await storage.listUserAnalyticsEvents(u.id, "paid_feature_blocked");
  assert.deepEqual(bloques.map((e) => e.metadata), ['{"feature":"stats"}'], "la récente est gardée");
  assert.equal((await storage.listUserAnalyticsEvents(u.id, "relance_envoyee")).length, 1);
});
