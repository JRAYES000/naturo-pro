/**
 * server/routes/auth-account.test.ts — compte : inscription, connexion, adresse, mot de passe,
 * confirmation, mise en route, suppression. Vraies routes, aucun envoi réel.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { storage } from "../storage";
import { registerAuthRoutes } from "./auth";
import { registerTwoFactorRoutes } from "./two-factor";
import { createContext } from "./_context";
import { createTestUser, deleteTestUsers, fakeStripe, startTestApp, TEST_PASSWORD } from "../test-support";
import { EXAMPLE_SERVICES, isExampleCatalog, isExampleHours } from "@shared/account";

let app: Awaited<ReturnType<typeof startTestApp>>;
const pass: any = (_q: any, _r: any, next: any) => next();
const registered: number[] = [];

before(async () => {
  app = await startTestApp((a) => {
    registerAuthRoutes(a, { authLimiter: pass, loginLimiter: pass, loginIpLimiter: pass, signupLimiter: pass, verifyEmailLimiter: pass } as any);
    registerTwoFactorRoutes(a);
  });
});
after(async () => {
  await app.close();
  await deleteTestUsers();
  for (const id of registered) await storage.deleteUserCascade(id);
});

const tag = `${process.pid}-${Date.now()}`;
const signup = async (body: object) => {
  const r = await app.anonymous("POST", "/api/auth/register", { name: "Marie Essai", password: TEST_PASSWORD, ...body });
  if (r.data?.user) registered.push(r.data.user.id);
  return r;
};

/** Service d'envoi simulé : garde les messages, ou échoue. */
async function withMail(ok: boolean, run: (sent: any[]) => Promise<void>) {
  const real = globalThis.fetch;
  const sent: any[] = [];
  process.env.EMAILIT_API_KEY = "essai";
  globalThis.fetch = (async (input: any, init: any) => {
    if (String(input?.url ?? input).startsWith("http://127.0.0.1")) return real(input, init);
    if (ok) sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify(ok ? { id: "m1" } : { error: "refusé" }), { status: ok ? 200 : 422 });
  }) as typeof fetch;
  try { await run(sent); } finally { globalThis.fetch = real; delete process.env.EMAILIT_API_KEY; }
}

test("inscription : 8 caractères, message nommé, aucun jeton dans la réponse, exemples posés", async () => {
  const short = await signup({ email: `court-${tag}@example.invalid`, password: "1234567" });
  assert.equal(short.status, 400);
  assert.deepEqual([short.data.message, short.data.field], ["Mot de passe : 8 caractères au minimum.", "password"]);
  const r = await signup({ email: `Neuve-${tag}@example.invalid` });
  assert.equal(r.status, 200);
  assert.equal("token" in r.data, false);
  assert.ok(isExampleCatalog(await storage.listCategories(r.data.user.id)));
  assert.ok(isExampleHours(await storage.listAvailability(r.data.user.id)));
  assert.equal((await signup({ email: `neuve-${tag}@example.invalid` })).data.code, "EMAIL_TAKEN");
});

test("connexion : un ancien mot de passe court marche encore, une demande mal formée reçoit 400", async () => {
  const { hashPassword } = await import("../auth");
  const u = await createTestUser({ passwordHash: hashPassword("court6") });
  const login = (body: unknown) => app.anonymous("POST", "/api/auth/login", body);
  const ok = await login({ email: ` ${u.email.toUpperCase()} `, password: "court6" });
  assert.equal(ok.status, 200);
  assert.equal("token" in ok.data, false);
  assert.equal((await login({ email: u.email, password: "faux" })).status, 401);
  assert.equal((await login({ email: "inconnue@example.invalid", password: "faux" })).status, 401);
  for (const body of [{}, { email: ["a"], password: "x" }, { email: u.email, password: { $gt: "" } }]) {
    assert.equal((await login(body)).status, 400);
  }
});

test("session, relue à chaque ouverture : ni logo, ni image de la photo ; la base, elle, les garde", async () => {
  const photoUrl = "data:image/jpeg;base64,AAAA", billingLogoBase64 = "data:image/png;base64,BBBB";
  const u = await createTestUser({ photoUrl, billingLogoBase64, publicPageEnabled: true, publicPageUpdatedAt: 7 });
  const login = await app.anonymous("POST", "/api/auth/login", { email: u.email, password: TEST_PASSWORD });
  const me = await (await app.as(u))("GET", "/api/auth/me");
  for (const r of [login, me]) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /base64/);
    assert.deepEqual([r.data.user.photoUrl, r.data.user.hasFullAccess], [`/p/${u.slug}/photo?v=7`, true]);
  }
  const saved = (await storage.getUserById(u.id))!;
  assert.deepEqual([saved.photoUrl, saved.billingLogoBase64], [photoUrl, billingLogoBase64]);
});

test("salle de formation : un compte bloqué ne bloque pas les autres, et les confirmations ne ferment pas l'inscription", async () => {
  const room = await startTestApp((a) => registerAuthRoutes(a, createContext()));
  try {
    const [clumsy, neighbour] = [await createTestUser(), await createTestUser()];
    const login = (email: string, password: string) => room.anonymous("POST", "/api/auth/login", { email, password });
    for (let i = 0; i < 10; i++) assert.equal((await login(i % 2 ? ` ${clumsy.email.toUpperCase()} ` : clumsy.email, "faux")).status, 401);
    assert.equal((await login(clumsy.email, TEST_PASSWORD)).status, 429, "le compte visé est protégé");
    for (let i = 0; i < 12; i++) assert.equal((await login(neighbour.email, TEST_PASSWORD)).status, 200, "sa voisine entre, et ses succès ne comptent pas");
    for (let i = 0; i < 50; i++) assert.equal((await login(`inconnue-${i}@example.invalid`, "faux")).status, 401);
    assert.equal((await login(neighbour.email, TEST_PASSWORD)).status, 429, "soixante échecs ferment l'adresse IP");

    for (let i = 0; i < 100; i++) assert.equal((await room.anonymous("POST", "/api/auth/verify-email/jeton-inconnu-0000")).status, 404);
    assert.equal((await room.anonymous("POST", "/api/auth/verify-email/jeton-inconnu-0000")).status, 429);
    assert.equal((await room.anonymous("POST", "/api/auth/register", {})).status, 400, "l'inscription a son propre compteur");
  } finally {
    await room.close();
  }
});

test("nouveau mot de passe : un lien coupé est refusé pour le lien, pas pour la saisie", async () => {
  const { status, data } = await app.anonymous("POST", "/api/auth/reset-password", { token: "abc", password: TEST_PASSWORD });
  assert.deepEqual([status, data.field, data.message], [400, "token", "Ce lien est incomplet. Demandez-en un nouveau."]);
});

test("confirmation : deux clics sur le même lien, 200 puis « déjà confirmée »", async () => {
  const u = await createTestUser({ emailVerifiedAt: null, emailVerifyToken: `jeton-${tag}-verification`, emailVerifyExpiresAt: Date.now() + 1000 });
  const click = () => app.anonymous("POST", `/api/auth/verify-email/jeton-${tag}-verification`);
  assert.deepEqual((await click()).data, { ok: true, email: u.email });
  assert.deepEqual((await click()).data, { ok: true, alreadyVerified: true });
});

test("renvoi du lien : un échec d'envoi se dit", async () => {
  const call = await app.as(await createTestUser({ emailVerifiedAt: null }));
  assert.equal((await call("POST", "/api/auth/resend-verification")).status, 502, "aucun service configuré");
  await withMail(false, async () => assert.equal((await call("POST", "/api/auth/resend-verification")).status, 502));
  await withMail(true, async () => assert.equal((await call("POST", "/api/auth/resend-verification")).status, 200));
});

test("changer d'adresse : l'ancienne sert jusqu'au clic, puis la nouvelle", async () => {
  const u = await createTestUser({ emailVerifiedAt: null });
  const taken = await createTestUser();
  const next = `corrigee-${tag}@example.invalid`;
  const call = await app.as(u);
  const change = (email: string, password = TEST_PASSWORD) => call("POST", "/api/auth/change-email", { email, password });
  assert.equal((await change(next, "faux")).status, 403);
  assert.equal((await change(taken.email)).status, 409);
  assert.equal((await change("pas-une-adresse")).data.message, "Adresse e-mail : adresse incomplète ou mal écrite.");
  assert.equal((await change(next)).status, 502, "rien ne part : la demande est annulée");
  assert.equal((await storage.getUserById(u.id))!.pendingEmail, null);

  await withMail(true, async (sent) => {
    assert.equal((await change(next.toUpperCase())).status, 200);
    assert.ok(JSON.stringify(sent[0]).includes(next), "le lien part à la nouvelle adresse");
  });
  const waiting = (await storage.getUserById(u.id))!;
  assert.deepEqual([waiting.email, waiting.pendingEmail, waiting.emailVerifiedAt], [u.email, next, null]);
  assert.equal((await app.anonymous("POST", `/api/auth/verify-email/${waiting.emailVerifyToken}`)).data.email, next);
  const done = (await storage.getUserById(u.id))!;
  assert.deepEqual([done.email, done.pendingEmail], [next, null]);
  assert.ok(done.emailVerifiedAt);
});

test("changer d'adresse : annuler rend le lien inutilisable ; une adresse prise entre-temps est refusée", async () => {
  const u = await createTestUser({ emailVerifiedAt: 1, pendingEmail: `b-${tag}@example.invalid`, emailVerifyToken: `jeton-${tag}-annule-000`, emailVerifyExpiresAt: Date.now() + 99999 });
  await (await app.as(u))("DELETE", "/api/auth/change-email");
  assert.equal((await app.anonymous("POST", `/api/auth/verify-email/jeton-${tag}-annule-000`)).status, 404);
  const late = await createTestUser({ pendingEmail: u.email, emailVerifyToken: `jeton-${tag}-tardif-000`, emailVerifyExpiresAt: Date.now() + 99999 });
  assert.equal((await app.anonymous("POST", `/api/auth/verify-email/jeton-${tag}-tardif-000`)).status, 409);
  assert.equal((await storage.getUserById(late.id))!.email, late.email);
});

test("changer de mot de passe ferme les autres appareils et garde celui-ci", async () => {
  const u = await createTestUser();
  const [here, elsewhere] = [await app.as(u), await app.as(u)];
  assert.equal((await here("POST", "/api/auth/change-password", { currentPassword: "faux", newPassword: "NouveauPasse1" })).status, 403);
  assert.equal((await here("POST", "/api/auth/change-password", { currentPassword: TEST_PASSWORD, newPassword: "court" })).status, 400);
  const r = await here("POST", "/api/auth/change-password", { currentPassword: TEST_PASSWORD, newPassword: "NouveauPasse1" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie") ?? "", /naturo/);
  assert.equal((await elsewhere("GET", "/api/auth/me")).status, 401);
  assert.equal((await app.anonymous("POST", "/api/auth/login", { email: u.email, password: "NouveauPasse1" })).status, 200);
});

test("double authentification : mot de passe exigé, et cinq essais au plus par compte", async () => {
  const u = await createTestUser();
  const call = await app.as(u);
  assert.equal((await call("POST", "/api/auth/2fa/setup")).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/auth/2fa/setup", { password: "faux" })).status, 403);
  assert.equal((await call("POST", "/api/auth/2fa/setup", { password: TEST_PASSWORD })).status, 429);
});

test("mise en route : la prestation saisie remplace un exemple au lieu de s'ajouter", async () => {
  const u = await createTestUser();
  for (const s of EXAMPLE_SERVICES) await storage.createCategory({ userId: u.id, ...s } as any);
  const call = await app.as(u);
  await call("POST", "/api/auth/onboarding", { firstCategory: { name: "Consultation découverte", durationMinutes: 45, priceCents: 6000 } });
  assert.deepEqual((await storage.listCategories(u.id)).map((c) => c.name).sort(), ["Bilan vitalité", "Consultation découverte", "Séance de suivi"]);
});

test("supprimer un compte à deux abonnements arrête les deux, ou ne supprime rien", async () => {
  process.env.STRIPE_SUBSCRIPTION_SECRET_KEY = "sk_test_suppression";
  const u = await createTestUser({ plan: "active", stripeSubscriptionId: "sub_b", stripeCustomerId: "cus_b" });
  const open: Record<string, string> = { sub_a: "cus_a", sub_b: "cus_b" };
  let stuck = "sub_a";
  const stripe = fakeStripe(({ method, path, params }) => {
    if (path === "/customers") return { data: params.get("email") === u.email ? [{ id: "cus_a" }, { id: "cus_b" }] : [] };
    if (path === "/subscriptions") {
      return { data: Object.keys(open).filter((id) => open[id] === params.get("customer"))
        .map((id) => ({ id, status: "active", customer: open[id], metadata: { userId: String(u.id) } })) };
    }
    const id = path.split("/")[2];
    if (id === stuck) return { status: 500, body: { error: { message: "panne" } } };
    if (!open[id]) return { status: 404, body: { error: { code: "resource_missing", message: "No such subscription" } } };
    if (method === "DELETE") delete open[id];
    return { id, status: "canceled" };
  });
  try {
    const remove = async () => (await app.as(u))("DELETE", "/api/auth/me", { password: TEST_PASSWORD, confirm: true });
    assert.equal((await remove()).status, 502);
    assert.ok(await storage.getUserById(u.id));
    stuck = "";
    assert.equal((await remove()).status, 200);
    assert.deepEqual(open, {}, "plus rien ne sera prélevé");

    // Ancienne abonnée, sans abonnement connu : une panne de Stripe ne retient pas son compte.
    stripe.restore();
    const down = fakeStripe(() => ({ status: 500, body: { error: { message: "panne" } } }));
    try {
      const old = await createTestUser({ plan: "free", stripeCustomerId: "cus_ancienne" });
      assert.equal((await (await app.as(old))("DELETE", "/api/auth/me", { password: TEST_PASSWORD, confirm: true })).status, 200);
    } finally { down.restore(); }
  } finally {
    stripe.restore();
    delete process.env.STRIPE_SUBSCRIPTION_SECRET_KEY;
  }
});

test("supprimer son compte arrête l'abonnement ; Stripe en panne, rien n'est supprimé", async () => {
  process.env.STRIPE_SUBSCRIPTION_SECRET_KEY = "sk_test_suppression";
  let reply: any = { status: 500, body: { error: { message: "panne" } } };
  const stripe = fakeStripe(() => reply);
  try {
    const remove = async (u: { id: number }) => (await app.as(u))("DELETE", "/api/auth/me", { password: TEST_PASSWORD, confirm: true });
    const u = await createTestUser({ plan: "active", stripeSubscriptionId: "sub_suppr" });
    assert.equal((await remove(u)).status, 502);
    assert.ok(await storage.getUserById(u.id));
    reply = { id: "sub_suppr", status: "canceled" };
    assert.equal((await remove(u)).status, 200);
    assert.deepEqual([stripe.calls.at(-1)!.method, stripe.calls.at(-1)!.path], ["DELETE", "/subscriptions/sub_suppr"]);
    assert.equal(await storage.getUserById(u.id), undefined);
    // Déjà arrêté chez Stripe : ce n'est pas une panne.
    reply = { status: 404, body: { error: { code: "resource_missing", message: "No such subscription" } } };
    assert.equal((await remove(await createTestUser({ plan: "active", stripeSubscriptionId: "sub_fini" }))).status, 200);
    // Compte ouvert par l'administration : Stripe n'est pas appelé.
    const before = stripe.calls.length;
    assert.equal((await remove(await createTestUser({ plan: "active" }))).status, 200);
    assert.equal(stripe.calls.length, before);
  } finally {
    stripe.restore();
    delete process.env.STRIPE_SUBSCRIPTION_SECRET_KEY;
  }
});
