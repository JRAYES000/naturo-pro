/**
 * server/routes/billing.test.ts — de l'essai à l'abonnement, puis au compte gratuit
 *
 * Les vraies routes sur une application de test, avec un faux Stripe : aucun réseau.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { storage } from "../storage";
import { registerBillingRoutes } from "./billing";
import { createTestUser, deleteTestUsers, fakeStripe, startTestApp } from "../test-support";

const J = 86400000;
const SECRET = "whsec_essai";
const ENV = { STRIPE_SUBSCRIPTION_SECRET_KEY: "sk_test_essai", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_PRICE_ID_19: "price_essai" };

let app: Awaited<ReturnType<typeof startTestApp>>;
let stripe: ReturnType<typeof fakeStripe>;
/** Ce que Stripe « sait » : abonnements, sessions de paiement, et une panne éventuelle. */
let subs: Record<string, any> = {};
let sessions: Record<string, any> = {};
let down = false;
/** Une seule adresse en panne. */
let downAt = "";
/** Clients Stripe par adresse e-mail. */
let customers: Record<string, string[]> = {};
/** Portail : réglé dans Stripe ou non, et configurations existantes. */
let portalReady = true;
let portals: any[] = [];

const missing = { status: 404, body: { error: { code: "resource_missing", message: "No such object" } } };

before(async () => {
  Object.assign(process.env, ENV);
  stripe = fakeStripe(({ method, path, params }) => {
    if (down || path === downAt) return { status: 500, body: { error: { message: "panne" } } };
    const [, kind, id, sub] = path.split("/");
    if (kind === "billing_portal" && id === "configurations") {
      if (method === "GET") return { data: portals };
      portals.push({ id: `bpc_${portals.length}`, metadata: { app: params.get("metadata[app]") } });
      return portals.at(-1);
    }
    if (kind === "billing_portal") {
      if (params.get("customer") === "cus_inconnu") return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      if (!portalReady && !params.get("configuration")) {
        return { status: 400, body: { error: { type: "invalid_request_error", message: "No configuration provided and your live mode default configuration has not been created." } } };
      }
      return { id: "bps_1", url: "https://billing.stripe.com/p/session/essai" };
    }
    if (kind === "subscriptions" && id) {
      if (!subs[id]) return missing;
      if (method === "DELETE") subs[id].status = "canceled";
      if (method === "POST") subs[id].cancel_at_period_end = params.get("cancel_at_period_end") === "true";
      return subs[id];
    }
    if (kind === "subscriptions") return { data: Object.values(subs).filter((s) => s.customer === params.get("customer")) };
    if (kind === "customers" && sub === "balance_transactions") return { id: "cbtxn_1" };
    if (kind === "customers") return { data: (customers[params.get("email")!] ?? []).map((c) => ({ id: c })) };
    if (kind === "checkout" && method === "GET") return sessions[path.split("/")[3]] ?? missing;
    if (kind === "checkout") {
      if (params.get("customer") === "cus_inconnu") return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      return { id: "cs_test_nouvelle", url: "https://checkout.stripe.com/c/pay/cs_test_nouvelle" };
    }
    return missing;
  });
  app = await startTestApp(registerBillingRoutes);
});
beforeEach(() => { subs = {}; sessions = {}; down = false; downAt = ""; customers = {}; portalReady = true; portals = []; stripe.calls.length = 0; });
after(async () => {
  await app.close();
  stripe.restore();
  for (const k of Object.keys(ENV)) delete process.env[k];
  await deleteTestUsers();
});

const webhook = (type: string, object: any) => {
  const payload = JSON.stringify({ type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", SECRET).update(`${t}.${payload}`).digest("hex");
  return app.anonymous("POST", "/api/billing/webhook", payload, { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${v1}` });
};
const newSub = (id: string, userId: number, status = "active", customer = `cus_${userId}`) =>
  (subs[id] = { id, status, customer, metadata: { userId: String(userId) }, current_period_end: 2_000_000_000 });
const paid = (userId: number, subscription: string, amount_total = 1900) => webhook("checkout.session.completed", {
  id: "cs_test_x", mode: "subscription", subscription, amount_total, metadata: { userId: String(userId) },
});
const plan = async (id: number) => (await storage.getUserById(id))!.plan;
/** Le mois offert part sans être attendu par la réponse. */
const settled = () => new Promise((r) => setTimeout(r, 60));

test("essai → abonnée → gratuite, et un ancien paiement rejoué ne rouvre rien", async () => {
  const u = await createTestUser();
  newSub("sub_a", u.id);
  assert.equal((await paid(u.id, "sub_a")).status, 200);
  const active = (await storage.getUserById(u.id))!;
  assert.deepEqual([active.plan, active.stripeSubscriptionId, active.stripeCustomerId, active.subscriptionStatus],
    ["active", "sub_a", `cus_${u.id}`, "active"]);

  const before = Date.now();
  subs.sub_a.status = "canceled";
  await webhook("customer.subscription.deleted", subs.sub_a);
  const free = (await storage.getUserById(u.id))!;
  assert.deepEqual([free.plan, free.stripeSubscriptionId], ["free", null]);
  assert.ok(free.trialEndsAt! >= before, "le délai de purge part de la résiliation");

  assert.equal((await paid(u.id, "sub_a")).data.ignored, true);
  assert.equal(await plan(u.id), "free");
});

test("signature forgée : rien ne change", async () => {
  const u = await createTestUser({ plan: "free" });
  newSub("sub_forge", u.id);
  const r = await app.anonymous("POST", "/api/billing/webhook",
    { type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_forge", metadata: { userId: u.id } } } },
    { "stripe-signature": "t=1,v1=00" });
  assert.equal(r.status, 400);
  assert.equal(await plan(u.id), "free");
});

test("Stripe injoignable à la relecture : 500, l'événement sera renvoyé", async () => {
  const u = await createTestUser({ plan: "free" });
  newSub("sub_panne", u.id);
  down = true;
  assert.equal((await paid(u.id, "sub_panne")).status, 500);
  assert.equal(await plan(u.id), "free");
});

test("état de l'abonnement : en relance l'accès reste, impayé il se ferme, payé il revient", async () => {
  const u = await createTestUser();
  newSub("sub_etat", u.id);
  await paid(u.id, "sub_etat");
  const becomes = async (status: string, type = "customer.subscription.updated") => {
    subs.sub_etat.status = status;
    await webhook(type, type.startsWith("invoice") ? { subscription: "sub_etat", customer: `cus_${u.id}` } : subs.sub_etat);
    const x = (await storage.getUserById(u.id))!;
    return [x.plan, x.subscriptionStatus];
  };
  assert.deepEqual(await becomes("past_due", "invoice.payment_failed"), ["active", "past_due"]);
  assert.deepEqual(await becomes("active"), ["active", "active"]);
  assert.deepEqual(await becomes("unpaid"), ["free", "unpaid"]);
  assert.deepEqual(await becomes("active"), ["active", "active"]);
  assert.deepEqual(await becomes("incomplete_expired"), ["free", "incomplete_expired"]);
});

test("la fin d'un doublon ne coupe pas l'abonnement en cours", async () => {
  const u = await createTestUser();
  newSub("sub_garde", u.id);
  await paid(u.id, "sub_garde");
  const doublon = { ...newSub("sub_doublon", u.id), status: "canceled" };
  assert.equal((await webhook("customer.subscription.deleted", doublon)).data.ignored, true);
  assert.equal((await webhook("customer.subscription.updated", doublon)).data.ignored, true);
  assert.equal((await storage.getUserById(u.id))!.stripeSubscriptionId, "sub_garde");
  assert.equal(await plan(u.id), "active");
});

/** Compte qui a payé deux fois : `sub_1` et `sub_2` courent chez deux clients Stripe, le compte suit `sub_2`. */
async function subscribedTwice() {
  const u = await createTestUser({ plan: "active", stripeSubscriptionId: "sub_2", stripeCustomerId: "cus_2" });
  newSub("sub_1", u.id, "active", "cus_1");
  newSub("sub_2", u.id, "active", "cus_2");
  customers[u.email] = ["cus_1", "cus_2"];
  return u;
}

test("second paiement pendant que le premier court : le premier reste, le second s'arrête chez Stripe", async () => {
  const u = await createTestUser();
  newSub("sub_un", u.id, "active", "cus_un");
  newSub("sub_deux", u.id, "active", "cus_deux");
  await paid(u.id, "sub_un");
  const state = async () => {
    const x = (await storage.getUserById(u.id))!;
    return [x.plan, x.stripeSubscriptionId, x.stripeCustomerId, subs.sub_un.status, subs.sub_deux.status];
  };

  downAt = "/subscriptions/sub_un";
  assert.equal((await paid(u.id, "sub_deux")).status, 500, "Stripe ne dit pas si le premier court : l'événement sera renvoyé");
  assert.deepEqual(await state(), ["active", "sub_un", "cus_un", "active", "active"]);
  sessions.cs_test_deux = { mode: "subscription", status: "complete", subscription: "sub_deux", metadata: { userId: String(u.id) } };
  const call = await app.as(u);
  assert.equal((await call("POST", "/api/billing/confirm", { sessionId: "cs_test_deux" })).status, 502);

  downAt = "";
  const kept = ["active", "sub_un", "cus_un", "active", "canceled"];
  assert.equal((await call("POST", "/api/billing/confirm", { sessionId: "cs_test_deux" })).data.active, true);
  assert.deepEqual(await state(), kept);
  // Mêmes événements, deux fois et dans le désordre.
  for (const send of [() => webhook("customer.subscription.deleted", subs.sub_deux), () => paid(u.id, "sub_deux"), () => paid(u.id, "sub_un")]) {
    await send();
    await send();
    assert.deepEqual(await state(), kept);
  }
});

test("deux paiements confirmés au même instant : un seul abonnement reste ouvert", async () => {
  const u = await createTestUser();
  newSub("sub_x", u.id, "active", "cus_x");
  newSub("sub_y", u.id, "active", "cus_y");
  await Promise.all([paid(u.id, "sub_x"), paid(u.id, "sub_y")]);
  assert.deepEqual([subs.sub_x.status, subs.sub_y.status].sort(), ["active", "canceled"]);
  assert.equal(subs[(await storage.getUserById(u.id))!.stripeSubscriptionId!].status, "active");
});

test("premier abonnement fini chez Stripe : le nouveau le remplace", async () => {
  for (const status of ["canceled", null]) {
    const u = await createTestUser({ plan: "active", stripeSubscriptionId: "sub_vieux" });
    if (status) newSub("sub_vieux", u.id, status); else delete subs.sub_vieux;
    newSub("sub_neuf", u.id);
    assert.equal((await paid(u.id, "sub_neuf")).status, 200);
    assert.equal((await storage.getUserById(u.id))!.stripeSubscriptionId, "sub_neuf");
    assert.equal(subs.sub_neuf.status, "active");
  }
});

test("doublon annulé dans Stripe par l'administration : l'autre abonnement prend le relais", async () => {
  const u = await subscribedTwice();
  subs.sub_2.status = "canceled";
  downAt = "/customers";
  assert.equal((await webhook("customer.subscription.deleted", subs.sub_2)).status, 500, "recherche impossible : rien n'est coupé");
  assert.equal(await plan(u.id), "active");
  downAt = "";
  for (let i = 0; i < 2; i++) {
    await webhook("customer.subscription.deleted", subs.sub_2);
    const x = (await storage.getUserById(u.id))!;
    assert.deepEqual([x.plan, x.stripeSubscriptionId, x.stripeCustomerId], ["active", "sub_1", "cus_1"]);
  }
  subs.sub_1.status = "canceled";
  await webhook("customer.subscription.updated", subs.sub_1);
  assert.equal(await plan(u.id), "free", "plus aucun abonnement ouvert");
});

test("résilier avec deux abonnements les arrête tous les deux ; reprendre ne vise que celui du compte", async () => {
  const u = await subscribedTwice();
  newSub("sub_autre_compte", u.id + 1_000_000, "active", "cus_1");
  const call = await app.as(u);
  const ending = () => [!!subs.sub_1.cancel_at_period_end, !!subs.sub_2.cancel_at_period_end];
  downAt = "/subscriptions/sub_1";
  assert.equal((await call("POST", "/api/billing/cancel")).status, 502);
  assert.deepEqual(ending(), [false, false], "l'écran propose encore de résilier");
  downAt = "";
  assert.equal((await call("POST", "/api/billing/cancel")).data.endsAt, 2_000_000_000_000);
  assert.deepEqual(ending(), [true, true]);
  assert.equal(subs.sub_autre_compte.cancel_at_period_end, undefined);
  assert.equal((await call("POST", "/api/billing/resume")).data.endsAt, null);
  assert.deepEqual(ending(), [true, false]);
});

test("carte et factures : le portail Stripe s'ouvre, et se configure tout seul la première fois", async () => {
  const u = await createTestUser({ plan: "active", stripeCustomerId: "cus_portail", stripeSubscriptionId: "sub_p" });
  const open = async (user = u) => (await app.as(user))("POST", "/api/billing/portal");
  assert.equal((await open()).data.url, "https://billing.stripe.com/p/session/essai");
  const sent = stripe.calls.at(-1)!.params;
  assert.deepEqual([sent.get("customer"), sent.get("locale")], ["cus_portail", "fr"]);
  assert.match(sent.get("return_url")!, /\/#\/app\/settings$/);

  portalReady = false;
  portals = [{ id: "bpc_autre_usage", metadata: {} }];
  assert.equal((await open()).status, 200);
  const created = stripe.calls.find((c) => c.method === "POST" && c.path === "/billing_portal/configurations")!;
  assert.deepEqual(Array.from(created.params.keys()).filter((k) => k.startsWith("features")),
    ["features[invoice_history][enabled]", "features[payment_method_update][enabled]"]);
  assert.equal(stripe.calls.at(-1)!.params.get("configuration"), "bpc_1");
  assert.equal((await open()).status, 200);
  assert.equal(portals.length, 2, "la configuration créée est reprise");

  down = true;
  assert.equal((await open()).status, 502);
  down = false;
  stripe.calls.length = 0;
  const without = await open(await createTestUser({ plan: "active" }));
  assert.deepEqual([without.status, without.data.code, stripe.calls.length], [409, "NO_SUBSCRIPTION", 0]);
  assert.equal((await open(await createTestUser({ stripeCustomerId: "cus_inconnu" }))).data.code, "NO_SUBSCRIPTION");
  assert.equal((await app.anonymous("POST", "/api/billing/portal")).status, 401);
});

test("compte suspendu : pas de paiement possible, et payer ne lève pas la suspension", async () => {
  const u = await createTestUser({ plan: "suspended" });
  const call = await app.as(u);
  assert.equal((await call("POST", "/api/billing/create-checkout-session")).status, 403);
  newSub("sub_susp", u.id);
  await paid(u.id, "sub_susp");
  const x = (await storage.getUserById(u.id))!;
  assert.deepEqual([x.plan, x.stripeSubscriptionId], ["suspended", "sub_susp"]);
  subs.sub_susp.status = "canceled";
  await webhook("customer.subscription.deleted", subs.sub_susp);
  assert.equal(await plan(u.id), "suspended");
});

test("s'abonner pendant l'essai : premier prélèvement à la fin de l'essai, si elle est à plus de 48 h", async () => {
  const end = Date.now() + 20 * J;
  const u = await createTestUser({ trialEndsAt: end });
  const call = await app.as(u);
  assert.equal((await call("GET", "/api/billing/status")).data.firstChargeAt, end);
  assert.equal((await call("POST", "/api/billing/create-checkout-session")).status, 200);
  const sent = stripe.calls.at(-1)!;
  assert.equal(sent.params.get("subscription_data[trial_end]"), String(Math.floor(end / 1000)));
  assert.equal(sent.params.get("customer_email"), u.email);
  assert.match(sent.params.get("success_url")!, /\?billing=success&session_id=\{CHECKOUT_SESSION_ID\}#\/app$/);
  assert.match(sent.params.get("cancel_url")!, /\?billing=cancel#\/app$/);
  // Un second clic reçoit la même session chez Stripe.
  await call("POST", "/api/billing/create-checkout-session");
  assert.equal(stripe.calls.at(-1)!.headers.get("idempotency-key"), sent.headers.get("idempotency-key"));

  const late = await createTestUser({ trialEndsAt: Date.now() + J });
  const lateCall = await app.as(late);
  assert.equal((await lateCall("GET", "/api/billing/status")).data.firstChargeAt, null);
  await lateCall("POST", "/api/billing/create-checkout-session");
  assert.equal(stripe.calls.at(-1)!.params.get("subscription_data[trial_end]"), null);
});

test("réabonnement : le client Stripe est repris, ou recréé s'il est inconnu de ce compte Stripe", async () => {
  const known = await createTestUser({ plan: "free", stripeCustomerId: "cus_connu" });
  await (await app.as(known))("POST", "/api/billing/create-checkout-session");
  assert.equal(stripe.calls.at(-1)!.params.get("customer"), "cus_connu");
  assert.equal(stripe.calls.at(-1)!.params.get("customer_email"), null);
  const lost = await createTestUser({ plan: "free", stripeCustomerId: "cus_inconnu" });
  assert.equal((await (await app.as(lost))("POST", "/api/billing/create-checkout-session")).status, 200);
  assert.equal(stripe.calls.at(-1)!.params.get("customer_email"), lost.email);
});

test("confirmation perdue : l'abonnement en cours est retrouvé, pas repayé", async () => {
  const u = await createTestUser({ plan: "free", stripeCustomerId: "cus_perdu" });
  newSub("sub_perdu", u.id, "active", "cus_perdu");
  const r = await (await app.as(u))("POST", "/api/billing/create-checkout-session");
  assert.equal(r.status, 409);
  assert.equal(await plan(u.id), "active");
  // L'abonnement d'un autre compte chez le même client Stripe n'ouvre rien.
  const other = await createTestUser({ plan: "free", stripeCustomerId: "cus_perdu" });
  assert.equal((await (await app.as(other))("POST", "/api/billing/create-checkout-session")).status, 200);
  assert.equal(await plan(other.id), "free");
});

test("retour de paiement : active sans attendre le webhook, jamais avec la session d'une autre", async () => {
  const u = await createTestUser({ plan: "free" });
  const thief = await createTestUser({ plan: "free" });
  newSub("sub_retour", u.id, "trialing");
  sessions.cs_test_retour = { mode: "subscription", status: "complete", subscription: "sub_retour", metadata: { userId: String(u.id) } };
  sessions.cs_test_ouverte = { mode: "subscription", status: "open", subscription: null, metadata: { userId: String(u.id) } };
  const call = await app.as(u);
  assert.equal((await (await app.as(thief))("POST", "/api/billing/confirm", { sessionId: "cs_test_retour" })).status, 403);
  assert.equal(await plan(thief.id), "free");
  assert.equal((await call("POST", "/api/billing/confirm", { sessionId: "cs_test_ouverte" })).data.active, false);
  assert.equal((await call("POST", "/api/billing/confirm", { sessionId: "cs_test_retour" })).data.active, true);
  assert.equal(await plan(u.id), "active");
});

test("parrainage : le mois offert attend le premier prélèvement, et ne part qu'une fois", async () => {
  const sponsor = await createTestUser({ plan: "active", stripeCustomerId: "cus_marraine" });
  const u = await createTestUser({ referredByUserId: sponsor.id });
  newSub("sub_filleule", u.id, "trialing");
  await paid(u.id, "sub_filleule", 0);
  await settled();
  assert.equal((await storage.getUserById(u.id))!.referralRewardedAt, null, "rien n'est encore prélevé");
  subs.sub_filleule.status = "active";
  const invoice = { subscription: "sub_filleule", customer: `cus_${u.id}`, amount_paid: 1900 };
  await webhook("invoice.paid", invoice);
  await webhook("invoice.paid", invoice);
  await settled();
  assert.ok((await storage.getUserById(u.id))!.referralRewardedAt);
  assert.equal(stripe.calls.filter((c) => c.path.endsWith("/balance_transactions")).length, 2, "une pour chacune");
});

test("résilier garde l'accès jusqu'à la date annoncée, reprendre l'annule", async () => {
  const u = await createTestUser({ plan: "active", stripeSubscriptionId: "sub_fin" });
  newSub("sub_fin", u.id);
  const call = await app.as(u);
  assert.equal((await call("POST", "/api/billing/cancel")).data.endsAt, 2_000_000_000_000);
  assert.equal((await call("GET", "/api/billing/status")).data.subscription.endsAt, 2_000_000_000_000);
  assert.equal(await plan(u.id), "active");
  assert.equal((await call("POST", "/api/billing/resume")).data.endsAt, null);
  // Compte ouvert par l'administration : rien à résilier, et on le dit.
  const manual = await createTestUser({ plan: "active" });
  assert.equal((await (await app.as(manual))("POST", "/api/billing/cancel")).data.code, "NO_SUBSCRIPTION");
});
