/**
 * server/routes/helpers/purge.test.ts — purge des comptes gratuits inactifs (Lot 1, action 11)
 *
 * isPurgeable est le prédicat exact appliqué par purgeInactiveFreeAccounts()
 * avant chaque deleteUserCascade : le tester, c'est tester qui est supprimé.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { storage } from "../../storage";
import { createTestUser, deleteTestUsers, fakeStripe } from "../../test-support";
import { consultationNotes } from "@shared/schema-active";
import { isPurgeable, purgeInactiveFreeAccounts, PURGE_INACTIVITY_MS } from "./purge";

after(deleteTestUsers);

test("isPurgeable — gratuit inactif 13 mois OUI ; abonné, essai en cours, actif récent ou compte protégé NON", () => {
  const NOW = 1_700_000_000_000;
  const M13 = NOW - PURGE_INACTIVITY_MS - 30 * 24 * 3600 * 1000; // ~13 mois
  const base = { plan: "trial", trialEndsAt: M13, createdAt: M13, email: "x@y.fr" };

  // Essai expiré (= socle gratuit), dernière connexion il y a 13 mois → purgé.
  assert.equal(isPurgeable({ ...base, lastLoginAt: M13 }, NOW), true);
  // Sans last_login_at (compte antérieur à la colonne) : created_at fait foi.
  assert.equal(isPurgeable({ ...base, lastLoginAt: null }, NOW), true);
  // Plan "free" explicite (résilié) inactif → purgé aussi.
  assert.equal(isPurgeable({ ...base, plan: "free", lastLoginAt: M13 }, NOW), true);
  // Abonné payant, même inactif 13 mois → JAMAIS purgé.
  assert.equal(isPurgeable({ ...base, plan: "active", lastLoginAt: M13 }, NOW), false);
  // Essai encore en cours → jamais purgé (l'essai dure 30 j, cas défensif).
  assert.equal(isPurgeable({ ...base, trialEndsAt: NOW + 1000, lastLoginAt: M13 }, NOW), false);
  // Connexion récente → conservé, même en gratuit.
  assert.equal(isPurgeable({ ...base, lastLoginAt: NOW - 24 * 3600 * 1000 }, NOW), false);
  // Abonnée absente depuis 13 mois dont l'abonnement vient de finir : elle garde 12 mois.
  assert.equal(isPurgeable({ ...base, plan: "free", trialEndsAt: NOW - 1000, lastLoginAt: M13 }, NOW), false);
  // Juste sous le seuil de 12 mois → conservé (pas de purge anticipée).
  assert.equal(isPurgeable({ ...base, lastLoginAt: NOW - PURGE_INACTIVITY_MS + 60_000 }, NOW), false);
  // Comptes protégés (démo + owner) → jamais purgés, quel que soit l'état.
  assert.equal(isPurgeable({ ...base, email: "marie@demo.fr", lastLoginAt: M13 }, NOW), false);
  assert.equal(isPurgeable({ ...base, email: "JRAYES000@GMAIL.COM", lastLoginAt: M13 }, NOW), false);
});

const M13 = Date.now() - PURGE_INACTIVITY_MS - 30 * 86400000;
const inactive = (extra = {}) => createTestUser({ plan: "free", trialEndsAt: M13, createdAt: M13, lastLoginAt: M13, ...extra } as any);
const appointment = (userId: number, extra = {}) => storage.createAppointment({
  userId, clientId: null, categoryId: null, startAt: Date.now() + 86400000, endAt: Date.now() + 90000000,
  status: "confirmed", clientFirstName: "Julie", source: "public", createdAt: M13, ...extra,
} as any);

test("purge — un compte qui a des rendez-vous à venir est gardé ; un agenda Google ou annulé ne compte pas", async () => {
  const empty = await inactive();
  const booked = await inactive();
  const googleOnly = await inactive();
  const cancelled = await inactive();
  await appointment(booked.id);
  await appointment(googleOnly.id, { source: "google" });
  await appointment(cancelled.id, { status: "cancelled" });
  const { ids } = await purgeInactiveFreeAccounts();
  for (const u of [empty, googleOnly, cancelled]) assert.ok(ids.includes(u.id));
  assert.ok(!ids.includes(booked.id));
  assert.ok(await storage.getUserById(booked.id));
});

test("purge — factures émises : elles restent, les données de santé partent, une seule fois", async () => {
  const u = await inactive({ dashboardNote: "privé", billingCompanyName: "Cabinet Essai" });
  const client = (extra: object) => storage.createClient(u.id, { firstName: "Julie", lastName: "Test", ...extra } as any);
  const invoiced = await client({ allergies: "pollen", antecedents: "asthme" });
  const other = await client({ allergies: "latex" });
  const now = Date.now();
  const invoice = await storage.createInvoice({
    userId: u.id, number: "FACT-2024-1", status: "paid", issueDate: M13, clientId: invoiced.id, createdAt: M13, updatedAt: M13,
  } as any);
  await storage.replaceInvoiceItems(invoice.id, [{ invoiceId: invoice.id, description: "Séance" } as any]);
  await storage.createNote({ userId: u.id, clientId: invoiced.id, motif: "fatigue", createdAt: now, updatedAt: now } as any);

  assert.ok((await purgeInactiveFreeAccounts()).ids.includes(u.id));
  assert.equal((await storage.listInvoices(u.id)).length, 1);
  assert.equal((await storage.getInvoiceItems(invoice.id)).length, 1);
  assert.equal((await storage.listUserRows(consultationNotes, u.id, 0, 10)).length, 0);
  assert.equal(await storage.getClient(other.id), undefined);
  assert.equal((await storage.getClient(invoiced.id))!.allergies, null);
  const kept = (await storage.getUserById(u.id))!;
  assert.deepEqual([kept.billingCompanyName, kept.dashboardNote, kept.publicPageEnabled], ["Cabinet Essai", null, false]);
  assert.ok(!(await purgeInactiveFreeAccounts()).ids.includes(u.id), "pas rejouée le lendemain");
});

test("purge — un brouillon de facture n'empêche pas la suppression", async () => {
  const u = await inactive();
  await storage.createInvoice({ userId: u.id, number: "BROUILLON-1", status: "draft", issueDate: M13, createdAt: M13, updatedAt: M13 } as any);
  assert.ok((await purgeInactiveFreeAccounts()).ids.includes(u.id));
  assert.equal(await storage.getUserById(u.id), undefined);
});

test("purge — un abonnement que Stripe n'arrive pas à arrêter garde le compte", async () => {
  process.env.STRIPE_SUBSCRIPTION_SECRET_KEY = "sk_test_purge";
  let down = true;
  const stripe = fakeStripe(() => (down ? { status: 500, body: { error: { message: "panne" } } } : { id: "sub_impaye", status: "canceled" }));
  try {
    const u = await inactive({ stripeSubscriptionId: "sub_impaye" });
    assert.ok(!(await purgeInactiveFreeAccounts()).ids.includes(u.id));
    assert.ok(await storage.getUserById(u.id));
    down = false;
    assert.ok((await purgeInactiveFreeAccounts()).ids.includes(u.id));
  } finally {
    stripe.restore();
    delete process.env.STRIPE_SUBSCRIPTION_SECRET_KEY;
  }
});
