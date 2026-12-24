/**
 * Base coupée : Drizzle recopie la requête et ses valeurs dans le message de l'erreur. Aucune route ne
 * doit le montrer, ni le garder en base.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { storage } from "../storage";
import { signState } from "../google";
import { sealToken } from "../einvoicing/token-crypto";
import { syncAllStatuses } from "../einvoicing/service";
import { SuperPdpClient } from "../einvoicing/superpdp";
import { createTestUser, deleteTestUsers, startTestApp } from "../test-support";
import { registerGoogleRoutes } from "./google";
import { BREVO_PURPOSE, registerIntegrationRoutes } from "./integrations";

const { auth } = createRequire(import.meta.url)("googleapis/build/src/apis/calendar");
const SECRET = "jeton-tres-secret";
const databaseDown = async () => {
  throw Object.assign(new Error(`Failed query: update users set … params: ${SECRET}`), { cause: { code: "ECONNREFUSED" } });
};

const env = { ...process.env };
const realFetch = globalThis.fetch;
let app: Awaited<ReturnType<typeof startTestApp>>;
before(async () => {
  Object.assign(process.env, { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", SUPERPDP_CLIENT_ID: "pdp" });
  app = await startTestApp((a) => { registerGoogleRoutes(a); registerIntegrationRoutes(a); });
});
after(async () => {
  for (const k of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SUPERPDP_CLIENT_ID"]) {
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
  globalThis.fetch = realFetch;
  await app.close();
  await deleteTestUsers();
});

test("retour de Google : les jetons ne partent jamais dans l'adresse", async (t) => {
  t.mock.method(console, "error", () => {});
  const user = await createTestUser();
  t.mock.method(auth.OAuth2.prototype, "getToken", async () => ({ tokens: { access_token: SECRET } }));
  t.mock.method(storage, "updateUser", databaseDown);
  t.mock.method(globalThis, "fetch", (url: any, init: any) => realFetch(url, { ...init, redirect: "manual" }));
  const as = await app.as(user);
  const r = await as("GET", `/api/auth/google/callback?code=x&state=${encodeURIComponent(signState({ userId: user.id })!)}`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/?google=error&reason=unknown#/app/settings");
});

test("Brevo : une panne de la base ne montre ni la requête ni la clé, un refus de Brevo reste lisible", async (t) => {
  const user = await createTestUser({ brevoApiKey: sealToken("cle-brevo-assez-longue", BREVO_PURPOSE) } as any);
  const as = await app.as(user);
  let refused = false;
  t.mock.method(globalThis, "fetch", (async (url: any, init: any) => {
    if (String(url).startsWith("http://127.0.0.1")) return realFetch(url, init);
    return new Response(JSON.stringify(refused ? { message: "Compte suspendu" } : { email: "a@b.fr", lists: [] }), { status: refused ? 403 : 200 });
  }) as any);
  const m = t.mock.method(storage, "updateUser", databaseDown);
  const down = await as("POST", "/api/integrations/brevo", { apiKey: "une-cle-api-brevo-assez-longue" });
  assert.equal(down.status, 500);
  assert.doesNotMatch(down.text, /Failed query|params/);
  m.mock.restore();
  refused = true;
  assert.equal((await as("POST", "/api/integrations/brevo", { apiKey: "une-cle-api-brevo-assez-longue" })).data.message, "Compte suspendu");
  assert.equal((await as("GET", "/api/integrations/brevo")).data.error, "Compte suspendu");
});

test("plateforme de facturation : l'erreur gardée pour l'écran ne recopie pas la base", async (t) => {
  t.mock.method(console, "error", () => {});
  const kept: any[] = [];
  t.mock.method(storage, "listEInvoicingConnections", async () => [{ id: 1, userId: 1, accessToken: sealToken("a"), refreshToken: null, expiresAt: null, lastEventId: null }] as any);
  t.mock.method(storage, "updateEInvoicingConnection", async (_id: number, patch: any) => { kept.push(patch); });
  const m = t.mock.method(SuperPdpClient.prototype, "listEvents", databaseDown as any);
  await syncAllStatuses();
  m.mock.mockImplementation((async () => { throw new Error("Super PDP : accès refusé"); }) as any);
  await syncAllStatuses();
  assert.doesNotMatch(kept[0].lastError, /Failed query|params/);
  assert.equal(kept[1].lastError, "Super PDP : accès refusé");
});
