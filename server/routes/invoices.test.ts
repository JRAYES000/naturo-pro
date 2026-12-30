/**
 * Routes des factures, sur une vraie base (SQLite) et sans réseau : l'envoi d'e-mail est simulé.
 * Gardé ici : ce qu'une facture émise n'accepte plus, l'acompte, les avoirs, les doubles clics.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { storage } from "../storage";
import { errorResponse } from "../errors";
import { registerInvoiceRoutes } from "./invoices";
import { registerPackageRoutes } from "./packages";
import { registerStatsRoutes } from "./stats";
import { getClientEmailConfig } from "./helpers/email-sending";
import { syncDraftPayment } from "./helpers/invoices";

let user: any;
let other: any;
let server: Server;
let base: string;
const realFetch = globalThis.fetch;
let mailOk = true;
const mails: any[] = [];

const newUser = (tag: string) => {
  const now = Date.now();
  return storage.createUser({
    email: `${tag}-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Marie Test", slug: `${tag}-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: null, city: null, createdAt: now, plan: "active",
  } as any);
};

before(async () => {
  user = await newUser("routes-fact");
  other = await newUser("routes-fact2");
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = user.id; next(); });
  registerInvoiceRoutes(app);
  registerPackageRoutes(app);
  registerStatsRoutes(app);
  app.use((err: unknown, _req: any, res: any, _next: any) => {
    const { status, message } = errorResponse(err);
    res.status(status).json({ message });
  });
  server = await new Promise((done) => { const s = app.listen(0, "127.0.0.1", () => done(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.EMAIL_ALLOW_TEST_ADDRESSES = "1"; // envoi simulé : les messages sont comptés, rien ne part
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).startsWith(base)) return realFetch(url, init);
    mails.push(JSON.parse(String(init?.body ?? "{}")));
    return mailOk
      ? new Response(JSON.stringify({ id: "x" }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ name: "validation_error", message: "API key is invalid", statusCode: 401 }), { status: 401, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  if (user) await storage.deleteUserCascade(user.id);
  if (other) await storage.deleteUserCascade(other.id);
});

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, {
    method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* CSV, PDF */ }
  return { status: r.status, data };
}
const line = (unitPriceCents: number, description = "Bilan") => ({ description, quantity: 1, unitPriceCents });
const draft = async (over: object = {}) => {
  const r = await call("POST", "/api/invoices", { clientFirstName: "Léa", clientLastName: "M", items: [line(7000)], ...over });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const issued = async (over: object = {}) => (await call("POST", `/api/invoices/${(await draft(over)).id}/issue`)).data;

async function appointment(over: object = {}, priceCents = 7000) {
  const cat = await storage.createCategory({ userId: user.id, name: "Suivi", durationMinutes: 60, priceCents, color: "#186749", location: "cabinet", isActive: true } as any);
  const startAt = Date.now() - 86400000;
  return storage.createAppointment({
    userId: user.id, categoryId: cat.id, startAt, endAt: startAt + 3600000, status: "confirmed", clientFirstName: "Léa", clientLastName: "M",
    clientEmail: "lea@example.invalid", createdAt: startAt - 86400000, ...over,
  } as any);
}

test("un document sans ligne chiffrée n'est jamais émis, par aucun chemin", async () => {
  const d = await draft({ items: [line(0)], clientEmail: "lea@example.invalid" });
  assert.equal((await call("POST", `/api/invoices/${d.id}/issue`)).status, 400);
  assert.equal((await call("PATCH", `/api/invoices/${d.id}`, { status: "paid" })).status, 400);
  assert.equal((await storage.getInvoice(d.id))!.status, "draft");
  const empty = await call("PATCH", `/api/invoices/${d.id}`, { items: [] });
  assert.equal(empty.status, 400);
  assert.match(empty.data.message, /au moins une ligne/);
  const noName = await call("PATCH", `/api/invoices/${d.id}`, { items: [line(500, " ")] });
  assert.equal(noName.data.message, "Chaque ligne a besoin d'une désignation.");
});

test("fiche cliente ou rendez-vous d'un autre compte : refusés", async () => {
  const c = await storage.createClient(other.id, { firstName: "Zoé", lastName: "Z", email: null } as any);
  const r = await call("POST", "/api/invoices", { clientId: c.id, items: [line(100)] });
  assert.equal(r.status, 400);
  assert.equal(r.data.message, "Fiche cliente introuvable.");
});

test("acompte : facture au prix de la séance, reste dû, et facture payée quand tout est réglé", async () => {
  const appt = await appointment({ paymentStatus: "paid", paymentAmountCents: 2000, depositAmountCents: 2000, stripeSessionId: `cs_a_${Date.now()}` });
  const [a, b] = await Promise.all([1, 2].map(() => call("POST", `/api/invoices/from-appointment/${appt.id}`)));
  assert.equal(a.data.id, b.data.id, "double clic : une seule facture");
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.data.totalCents, 7000);
  assert.equal(a.data.prepaidCents, 2000);
  const e = await call("POST", `/api/invoices/${a.data.id}/issue`);
  assert.equal(e.data.status, "issued");
  assert.equal(e.data.paidAt, null);

  const full = await appointment({ paymentStatus: "paid", paymentAmountCents: 7000 });
  const f = await call("POST", `/api/invoices/from-appointment/${full.id}`);
  const paid = await call("POST", `/api/invoices/${f.data.id}/issue`);
  assert.equal(paid.data.status, "paid");
  assert.ok(paid.data.paidAt);
});

test("avoir : un seul brouillon à la fois, jamais plus que la facture", async () => {
  const inv = await issued();
  const a = await call("POST", `/api/invoices/${inv.id}/avoir`);
  const again = await call("POST", `/api/invoices/${inv.id}/avoir`);
  assert.equal(a.status, 201);
  assert.equal(again.data.id, a.data.id);
  assert.equal((await call("PATCH", `/api/invoices/${a.data.id}`, { items: [line(9000)] })).status, 200);
  const tooMuch = await call("POST", `/api/invoices/${a.data.id}/issue`);
  assert.equal(tooMuch.status, 409);
  assert.match(tooMuch.data.message, /dépasse/);
  await call("PATCH", `/api/invoices/${a.data.id}`, { items: [line(2000)] });
  assert.equal((await call("POST", `/api/invoices/${a.data.id}/issue`)).status, 200);
  assert.equal((await call("GET", `/api/invoices/${inv.id}`)).data.creditedCents, 2000);

  const refund = await call("PATCH", `/api/invoices/${a.data.id}`, { status: "paid" });
  assert.equal(refund.status, 409);
  assert.match(refund.data.message, /rien à rembourser/);

  // Réglée ensuite : l'avoir est imputé le même jour, et rendu si le règlement est annulé.
  const paidAt = Date.now();
  assert.equal((await call("PATCH", `/api/invoices/${inv.id}`, { status: "paid", paidAt, paymentMethod: "transfer" })).status, 200);
  assert.equal((await storage.getInvoice(a.data.id))!.paidAt, paidAt);
  assert.equal((await call("PATCH", `/api/invoices/${inv.id}`, { paidAt: null })).status, 400);
  const back = await call("PATCH", `/api/invoices/${inv.id}`, { status: "issued" });
  assert.equal(back.data.paidAt, null);
  assert.equal(back.data.paymentMethod, null);
  assert.equal((await storage.getInvoice(a.data.id))!.status, "issued");
});

test("un brouillon ne s'annule pas ; une facture transmise garde son échéance et ne se retransmet pas", async () => {
  const d = await draft();
  assert.equal((await call("PATCH", `/api/invoices/${d.id}`, { status: "cancelled" })).status, 400);
  const inv = await issued();
  await storage.updateInvoice(inv.id, { einvoiceExternalId: "12" } as any);
  assert.equal((await call("PATCH", `/api/invoices/${inv.id}`, { notes: "Autre" })).status, 409);
  assert.equal((await call("PATCH", `/api/invoices/${inv.id}`, { status: "cancelled" })).status, 409);
  assert.equal((await call("PATCH", `/api/invoices/${inv.id}`, { status: "paid" })).status, 200);
});

test("régime de TVA changé : le brouillon refuse l'émission puis se recalcule à l'enregistrement", async () => {
  const d = await draft();
  await storage.updateUser(user.id, { billingVatEnabled: true, billingVatRate: 2000 } as any);
  try {
    const r = await call("POST", `/api/invoices/${d.id}/issue`);
    assert.equal(r.status, 409);
    assert.match(r.data.message, /régime de TVA a changé/);
    assert.equal((await call("PATCH", `/api/invoices/${d.id}`, { items: [line(7000)] })).data.totalCents, 8400);
    assert.equal((await call("POST", `/api/invoices/${d.id}/issue`)).status, 200);
    // Tarif TTC d'un rendez-vous : le total facturé reste celui que la cliente a vu.
    const appt = await appointment({}, 6000);
    assert.equal((await call("POST", `/api/invoices/from-appointment/${appt.id}`)).data.totalCents, 6000);
  } finally {
    await storage.updateUser(user.id, { billingVatEnabled: false } as any);
  }
});

test("devis : partagé il est envoyé, corrigible tant qu'il n'est pas accepté, converti une seule fois avec ses notes", async () => {
  const q = await draft({ docType: "devis", notes: "Prévoir une tenue souple." });
  assert.equal((await call("POST", `/api/invoices/${q.id}/share-link`)).status, 200);
  assert.equal((await storage.getInvoice(q.id))!.status, "sent");
  assert.equal((await call("PATCH", `/api/invoices/${q.id}`, { status: "draft" })).status, 200);
  const [a, b] = await Promise.all([1, 2].map(() => call("POST", `/api/invoices/${q.id}/convert`)));
  assert.equal(a.data.id, b.data.id);
  assert.match(a.data.notes, /^Selon devis DEVIS-.*\.\nPrévoir une tenue souple\.$/);
  assert.equal((await call("PATCH", `/api/invoices/${q.id}`, { status: "draft" })).status, 409, "un devis accepté est une pièce à garder");
});

test("un devis sort du brouillon à l'identité du jour, par le statut comme par la conversion", async () => {
  const identity = async (id: number) => JSON.parse((await storage.getInvoice(id))!.practitionerSnapshot!).companyName;
  const quotes = [];
  for (let i = 0; i < 4; i++) quotes.push(await draft({ docType: "devis" }));
  await storage.updateUser(user.id, { billingCompanyName: "Cabinet du Tilleul" } as any);
  const [sent, accepted, converted, untouched] = quotes;
  assert.equal((await call("PATCH", `/api/invoices/${sent.id}`, { status: "sent" })).status, 200);
  assert.equal((await call("PATCH", `/api/invoices/${accepted.id}`, { status: "accepted" })).status, 200);
  assert.equal((await call("POST", `/api/invoices/${converted.id}/convert`)).status, 201);
  for (const q of [sent, accepted, converted]) assert.equal(await identity(q.id), "Cabinet du Tilleul");

  // Une fois sorti du brouillon, il ne bouge plus.
  await storage.updateUser(user.id, { billingCompanyName: "Autre nom" } as any);
  await call("PATCH", `/api/invoices/${sent.id}`, { status: "accepted" });
  await call("POST", `/api/invoices/${accepted.id}/convert`);
  assert.equal(await identity(sent.id), "Cabinet du Tilleul");
  assert.equal(await identity(accepted.id), "Cabinet du Tilleul");
  await call("PATCH", `/api/invoices/${untouched.id}`, { notes: "x" });
  assert.notEqual(await identity(untouched.id), "Autre nom");
  await storage.updateUser(user.id, { billingCompanyName: null } as any);
});

test("devis accepté : les notes et la validité lues par la cliente ne changent plus", async () => {
  const quote = await draft({ docType: "devis", notes: "Trois séances" });
  await call("PATCH", `/api/invoices/${quote.id}`, { status: "accepted" });
  for (const body of [{ notes: "Deux séances" }, { dueDate: Date.UTC(2027, 5, 30) }]) {
    assert.equal((await call("PATCH", `/api/invoices/${quote.id}`, body)).status, 409);
  }
  assert.equal((await storage.getInvoice(quote.id))!.notes, "Trois séances");
  assert.equal((await call("PATCH", `/api/invoices/${quote.id}`, { notes: "Trois séances" })).status, 200, "renvoyées telles quelles : rien à refuser");
});

test("facture et lignes : tout ou rien", async () => {
  const count = async () => (await storage.listInvoices(user.id, {} as any)).length;
  const { items: _items, id: _id, ...header } = await draft();
  const before = await count();
  await assert.rejects(storage.createInvoiceWithItems({ ...header, number: `T-${Date.now()}` }, [
    { position: 0, description: "Bilan", quantity: 1, unitPriceCents: 7000, totalCents: 7000 },
    { position: 1, description: null as any, quantity: 1, unitPriceCents: 1, totalCents: 1 },
  ]));
  assert.equal(await count(), before, "un brouillon chiffré et sans ligne restait en base");
});

test("devis : un numéro pris entre-temps fait essayer le suivant, lignes comprises", async (t) => {
  const first = await draft({ docType: "devis" });
  // Liste lue avant que l'autre création n'aboutisse.
  t.mock.method(storage, "listInvoiceNumbers", async () => []);
  const second = await draft({ docType: "devis", items: [line(100), line(200)] });
  assert.notEqual(second.number, first.number);
  assert.equal(second.items.length, 2);
});

test("devis signé en ligne : annulé puis remis « Accepté », il garde le nom, la date et le texte signés", async () => {
  const quote = await draft({ docType: "devis", notes: "Trois séances" });
  await storage.updateInvoice(quote.id, { status: "accepted", quoteDecidedAt: 1000, quoteSignerName: "Léa Martin" } as any);
  assert.equal((await call("PATCH", `/api/invoices/${quote.id}`, { status: "cancelled" })).status, 200);
  assert.equal((await call("PATCH", `/api/invoices/${quote.id}`, { notes: "Deux séances" })).status, 409);
  assert.equal((await call("PATCH", `/api/invoices/${quote.id}`, { status: "accepted" })).status, 200);
  const kept = (await storage.getInvoice(quote.id))!;
  assert.deepEqual([kept.status, kept.quoteSignerName, kept.quoteDecidedAt, kept.notes], ["accepted", "Léa Martin", 1000, "Trois séances"]);
  await call("PATCH", `/api/invoices/${quote.id}`, { status: "refused" });
  assert.equal((await storage.getInvoice(quote.id))!.quoteSignerName, null, "un refus efface l'accord");
});

test("deux onglets enregistrent le même brouillon : un seul jeu de lignes, celui du total ; émis entre-temps, il ne se réécrit pas", async (t) => {
  const d = await draft();
  // La base de production répond après un aller-retour : les requêtes s'y entremêlent, pas avec SQLite.
  const read = storage.getInvoiceItems.bind(storage);
  t.mock.method(storage, "getInvoiceItems", async (id: number) => { const r = await read(id); await new Promise((done) => setTimeout(done, 5)); return r; });
  await Promise.all([1000, 2000, 3000].map((p) => call("PATCH", `/api/invoices/${d.id}`, { items: [line(p), line(p)] })));
  const { data } = await call("GET", `/api/invoices/${d.id}`);
  assert.equal(data.items.length, 2);
  assert.equal(data.totalCents, data.items[0].unitPriceCents * 2);

  const [issue] = await Promise.all([
    call("POST", `/api/invoices/${d.id}/issue`), call("PATCH", `/api/invoices/${d.id}`, { items: [line(9900)] }),
  ]);
  const after = (await call("GET", `/api/invoices/${d.id}`)).data;
  assert.equal(after.totalCents, after.items.reduce((s: number, i: any) => s + i.totalCents, 0));
  assert.equal(issue.status, 200, JSON.stringify(issue.data));
});

test("règlement de la séance changé après coup : le brouillon le suit, sans toucher aux lignes ni à une facture émise", async () => {
  const appt = await appointment();
  const { data: d } = await call("POST", `/api/invoices/from-appointment/${appt.id}`);
  assert.equal(d.prepaidCents, null);
  const settle = async (patch: object) => {
    await syncDraftPayment((await storage.updateAppointment(appt.id, patch as any))!);
    return (await storage.getInvoice(d.id))!;
  };
  let inv = await settle({ paymentStatus: "partial", paymentAmountCents: 2000 });
  assert.deepEqual([inv.prepaidCents, inv.paidAt], [2000, null]);
  inv = await settle({ paymentStatus: "paid", paymentAmountCents: 7000 });
  assert.deepEqual([inv.totalCents, inv.prepaidCents, inv.paidAt, inv.paymentMethod], [7000, 7000, appt.startAt, null]);
  // Le mode choisi à la main reste, le règlement n'ayant pas changé.
  await storage.updateInvoice(inv.id, { paymentMethod: "check", paidAt: 5 });
  inv = await settle({ paymentStatus: "paid", paymentAmountCents: 7000 });
  assert.deepEqual([inv.paymentMethod, inv.paidAt], ["check", 5]);
  inv = await settle({ paymentStatus: "unpaid", paymentAmountCents: 0 });
  assert.deepEqual([inv.prepaidCents, inv.paidAt, inv.paymentMethod], [null, null, null]);
  // Un produit ajouté au brouillon n'est pas couvert par le prix de la séance.
  await call("PATCH", `/api/invoices/${d.id}`, { items: [line(7000), line(1500, "Tisane")] });
  inv = await settle({ paymentStatus: "paid", paymentAmountCents: 7000 });
  assert.deepEqual([inv.totalCents, inv.prepaidCents, inv.paidAt], [8500, 7000, null]);
  assert.equal((await call("POST", `/api/invoices/${d.id}/issue`)).data.status, "issued");
  inv = await settle({ paymentStatus: "unpaid", paymentAmountCents: 0 });
  assert.equal(inv.prepaidCents, 7000, "une facture émise ne bouge plus");
});

test("acompte en ligne complété au cabinet : réglé le jour de la séance, pas par carte à la réservation", async () => {
  const appt = await appointment({ paymentStatus: "partial", paymentAmountCents: 2000, depositAmountCents: 2000, stripeSessionId: `cs_b_${Date.now()}` });
  const { data: d } = await call("POST", `/api/invoices/from-appointment/${appt.id}`);
  await storage.updateAppointment(appt.id, { paymentStatus: "paid", paymentAmountCents: 7000 } as any);
  // Rouvrir la facture depuis l'agenda rattrape aussi un brouillon resté en arrière.
  const again = await call("POST", `/api/invoices/from-appointment/${appt.id}`);
  assert.equal(again.data.id, d.id);
  assert.deepEqual([again.data.prepaidCents, again.data.paidAt, again.data.paymentMethod], [7000, appt.startAt, null]);
  assert.equal((await call("POST", `/api/invoices/${d.id}/issue`)).data.status, "paid");
});

test("envoi refusé : la facture est émise, le message le dit, et le renvoi réussit", async () => {
  await storage.updateUser(user.id, { resendApiKey: "re_test", emailFromAddress: "cabinet@example.invalid" } as any);
  const d = await draft({ clientEmail: "lea@example.invalid", notes: "Merci <b>" });
  mailOk = false;
  const ko = await call("POST", `/api/invoices/${d.id}/send`);
  assert.equal(ko.status, 502);
  assert.match(ko.data.message, /^Facture émise sous le n° FACT-\d{4}-\d{4}, mais l'e-mail n'est pas parti/);
  assert.doesNotMatch(ko.data.message, /API key/);
  assert.equal((await storage.getInvoice(d.id))!.status, "issued");
  mailOk = true;
  const ok = await call("POST", `/api/invoices/${d.id}/send`);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.invoice.status, "sent");
  assert.match(mails.at(-1).html, /Merci &lt;b&gt;/);
});

test("sans clé personnelle, l'e-mail part au nom de la praticienne avec son adresse de réponse", () => {
  const before = { ...process.env };
  try {
    Object.assign(process.env, { EMAILIT_API_KEY: "k", MAIL_FROM: "app@example.invalid", MAIL_FROM_NAME: "Naturo Pro" });
    const cfg = getClientEmailConfig({ id: 1, name: "Marie", email: "marie@example.invalid" })!;
    assert.deepEqual([cfg.fromAddress, cfg.fromName, cfg.replyTo], ["app@example.invalid", "Marie", "marie@example.invalid"]);
    delete process.env.EMAILIT_API_KEY;
    delete process.env.RESEND_API_KEY;
    assert.equal(getClientEmailConfig({ id: 1, name: "Marie" }), null);
  } finally {
    process.env = before;
  }
});

test("forfait : séance rendue, total jamais sous les séances faites", async () => {
  const c = await storage.createClient(user.id, { firstName: "Ana", lastName: "B", email: null } as any);
  const p = (await call("POST", "/api/packages", { clientId: c.id, name: "Suivi", totalSessions: 3, priceCents: 100 })).data;
  assert.equal((await call("POST", `/api/packages/${p.id}/restore-session`)).status, 409);
  await call("POST", `/api/packages/${p.id}/use-session`);
  await call("POST", `/api/packages/${p.id}/use-session`);
  assert.equal((await call("PATCH", `/api/packages/${p.id}`, { totalSessions: 1 })).data.message, "2 séances sont déjà utilisées : le total ne peut pas être inférieur.");
  assert.equal((await call("POST", `/api/packages/${p.id}/restore-session`)).data.usedSessions, 1);
});

test("statistiques : la page, le graphique et les fichiers disent le même encaissé", async () => {
  const overview = (await call("GET", "/api/stats/overview")).data;
  const months = (await call("GET", "/api/stats/revenue-monthly")).data;
  assert.equal(months.length, 12);
  assert.equal(months.at(-1).caCents, overview.caEncaisseCents);
  const csv = await call("GET", "/api/stats/recettes.csv");
  assert.match(csv.data, /Date d'encaissement/);
  const total = csv.data.trim().split("\r\n").slice(1)
    .map((l: string) => Number(l.split(";").at(-1)!.replace(/"/g, "").replace(",", ".")))
    .reduce((s: number, n: number) => s + n, 0);
  assert.equal(Math.round(total * 100), overview.caEncaisseCents);
});
