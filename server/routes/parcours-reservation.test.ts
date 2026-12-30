/**
 * Réserver, payer un acompte, déplacer, annuler, confirmer : les vraies routes, sur une base SQLite,
 * avec Stripe et l'envoi d'e-mails simulés. Crée et supprime sa propre praticienne.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { storage } from "../storage";
import { registerPublicRoutes } from "./public";
import { registerProfileRoutes } from "./profile";
import { creerRdvDepuisSessionPayee } from "./helpers/stripe-booking";
import { reglerFactureDepuisSession } from "./helpers/stripe-invoice";
import { notifyPractitioner } from "./helpers/practitioner-notice";
import { sendToPractitioner } from "./helpers/email-sending";
import { retirerDeGoogle } from "./helpers/google-retrait";
import { rendezVousSurPeriode } from "./availability";
import { registerAppointmentRoutes } from "./appointments";
import { expirePendingBookings } from "./cron";
import { zonedDateKey, zonedParts, zonedTimeToUtc } from "../timezone";

const DAY = 86400000;
const realFetch = globalThis.fetch;
type Mail = { to: string; subject: string; html: string; text: string; ics: string };
let mails: Mail[] = [];
let stripe: { url: string; body: URLSearchParams }[] = [];
let stripeReply: () => { status: number; body: unknown } = () => ({ status: 200, body: { id: "cs_x", url: "https://checkout.stripe.test/x" } });

let server: Server;
let base = "";
let userId = 0;
let slug = "";
let cat = 0;
const user = () => storage.getUserById(userId) as Promise<any>;

/** 9 h à l'heure du cabinet, dans `days` jours : ouvert de 8 h à 20 h tous les jours. */
function at(days: number, hour = 9): number {
  const p = zonedParts(Date.now() + days * DAY);
  return zonedTimeToUtc(p.year, p.month, p.day, hour, 0);
}
const call = async (method: string, path: string, body?: unknown) => {
  const r = await realFetch(base + path, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: r.status, text, json };
};
const book = (startAt: number, extra: Record<string, unknown> = {}) =>
  call("POST", `/api/public/${slug}/book`, {
    categoryId: cat, startAt, firstName: "Léa", lastName: "Bernard", email: "lea@example.invalid", phone: "0611223344", ...extra,
  });
const settle = () => new Promise((r) => setTimeout(r, 60)); // e-mails partis sans être attendus

before(async () => {
  process.env.EMAIL_ALLOW_TEST_ADDRESSES = "1"; // envoi simulé : les messages sont comptés, rien ne part
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input?.url ?? input);
    if (url.startsWith("https://api.stripe.com")) {
      stripe.push({ url, body: new URLSearchParams(String(init?.body ?? "")) });
      const { status, body } = stripeReply();
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("resend.com")) {
      const m = JSON.parse(String(init?.body ?? "{}"));
      const ics = Buffer.from(m.attachments?.[0]?.content ?? "", "base64").toString();
      mails.push({ to: [m.to].flat().join(","), subject: m.subject, html: m.html, text: m.text, ics });
      return new Response(JSON.stringify({ id: "mail" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`appel externe interdit en test : ${url}`);
  }) as typeof fetch;

  const now = Date.now();
  slug = `parcours-${now}`;
  const u = await storage.createUser({
    email: `parcours-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Claire Petit", slug, bio: "", photoUrl: null,
    phone: "0600000000", specialties: "[]", address: "3 rue du Parc", city: null, createdAt: now, plan: "trial", publicPageEnabled: true,
    resendApiKey: "re_test", emailFromAddress: "cabinet@example.invalid", emailVerifiedAt: now,
  } as any);
  userId = u.id;
  cat = (await storage.createCategory({ userId, name: "Consultation", durationMinutes: 60, priceCents: 6000 } as any)).id;
  await storage.replaceAvailability(userId, [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ userId, dayOfWeek, startTime: "08:00", endTime: "20:00" })));

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { if (/^\/api\/(profile|appointments)/.test(req.path)) req.userId = userId; next(); });
  const pass: express.RequestHandler = (_req, _res, next) => next();
  registerPublicRoutes(app, { bookingLimiter: pass, APP_URL: "https://test.invalid" } as any);
  registerProfileRoutes(app);
  registerAppointmentRoutes(app);
  server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await settle();
  globalThis.fetch = realFetch;
  server?.close();
  if (userId) await storage.deleteUserCascade(userId);
});

beforeEach(async () => {
  await settle();
  for (const a of await storage.listAllAppointments(userId)) await storage.deleteAppointment(a.id);
  await storage.updateUser(userId, {
    stripeSecretKey: null, stripeDepositPercent: 0, bookingRequiresApproval: false, bookingNewClientsAllowed: true,
    bookingCancelNoticeHours: 0, bookingMaxDaysAhead: null,
  } as any);
  mails = []; stripe = [];
  stripeReply = () => ({ status: 200, body: { id: "cs_x", url: "https://checkout.stripe.test/x" } });
});

let n = 0;
const paid = (startAt: number, metadata: Record<string, string> = {}) => ({
  id: `cs_test_parcours_${Date.now()}_${n++}`, payment_status: "paid", amount_total: 1800,
  metadata: {
    userId: String(userId), categoryId: String(cat), startAt: String(startAt), firstName: "Léa", lastName: "Bernard",
    email: "lea@example.invalid", phone: "0611223344", notes: "", depositCents: "1800", ...metadata,
  },
});

// ── Fiche publique ───────────────────────────────────────────────────────────

test("la fiche publique annonce l'acompte sans jamais montrer la clé ni les contacts", async () => {
  await storage.updateUser(userId, { stripeSecretKey: "sk_test_secret", stripeDepositPercent: 30 } as any);
  const r = await call("GET", `/api/public/${slug}`);
  assert.equal(r.json.categories[0].depositCents, 1800);
  assert.equal(r.json.naturo.newClientsAllowed, true);
  assert.doesNotMatch(r.text, /sk_test|stripeSecretKey|0600000000|parcours-\d+@/);
  await storage.updateUser(userId, { bookingRequiresApproval: true, bookingMaxDaysAhead: 180 } as any);
  const v = (await call("GET", `/api/public/${slug}`)).json;
  assert.equal(v.categories[0].depositCents, 0, "une demande à valider ne se paie pas d'avance");
  assert.equal(v.naturo.requiresApproval, true);
  assert.equal(v.naturo.maxDaysAhead, 180);
});

// ── Réservation ──────────────────────────────────────────────────────────────

test("chaque champ refusé est nommé en français", async () => {
  const cases: [Record<string, unknown>, RegExp, string][] = [
    [{ email: "marie@gmail" }, /adresse e-mail/, "email"],
    [{ phone: "0".repeat(60) }, /téléphone : 50 caractères/i, "phone"],
    [{ firstName: " " }, /prénom/, "firstName"],
    [{ lastName: "x".repeat(101) }, /Nom : 100/, "lastName"],
    [{ notes: "a".repeat(499) + "🌿" }, /message : 500/i, "notes"],
  ];
  for (const [extra, message, field] of cases) {
    const r = await book(at(10), extra);
    assert.equal(r.status, 400);
    assert.match(r.json.message, message);
    assert.equal(r.json.field, field);
  }
  assert.equal((await book(at(10), { notes: "a".repeat(498) + "🌿" })).status, 200);
});

test("une prestation désactivée n'est plus réservable", async () => {
  await storage.updateCategory(cat, { isActive: false });
  const r = await book(at(10));
  await storage.updateCategory(cat, { isActive: true });
  assert.equal(r.status, 400);
  assert.match(r.json.message, /n'est plus proposée/);
});

test("à domicile, l'adresse est demandée puis enregistrée", async () => {
  await storage.updateCategory(cat, { location: "domicile" });
  const sans = await book(at(10));
  const avec = await book(at(10), { address: "4 allée des Tilleuls, Lyon" });
  await storage.updateCategory(cat, { location: "cabinet" });
  assert.equal(sans.status, 400);
  assert.equal(sans.json.field, "address");
  assert.equal(avec.json.appointment.location, "À domicile : 4 allée des Tilleuls, Lyon");
});

test("la cliente connue est rattachée à sa fiche, une autre personne à la même adresse ne l'est pas", async () => {
  const fiche = await storage.createClient(userId, { firstName: "Léa", lastName: "Bernard", email: "Lea@Example.invalid" } as any);
  const lea = await book(at(10));
  const fille = await book(at(11), { firstName: "Zoé" });
  assert.equal((await storage.getAppointment(lea.json.appointment.id))!.clientId, fiche.id);
  assert.equal((await storage.getAppointment(fille.json.appointment.id))!.clientId, null);
  assert.doesNotMatch(lea.text, /clientId/, "la visiteuse n'a pas à savoir si elle est connue");
  assert.match(lea.json.manageUrl, /^\/#\/manage\/[0-9a-f]{32}$/);
  await storage.deleteClient(fiche.id);
});

test("des congés de plusieurs jours bloquent chaque jour, pas seulement le premier", async () => {
  await storage.createAppointment({
    userId, clientId: null, categoryId: null, startAt: at(-3), endAt: at(6), status: "blocked", source: "google",
  } as any);
  assert.equal((await book(at(4))).status, 409);
  const r = await call("GET", `/api/public/${slug}/availability?from=${Date.now()}&to=${at(8)}&duration=60`);
  assert.equal(r.json.slotsByDay[zonedDateKey(at(4))], undefined);
  assert.ok(r.json.slotsByDay[zonedDateKey(at(7))].length > 0);
  assert.equal((await book(at(7))).status, 200);
});

test("le dernier jour demandé tient compte des rendez-vous de ce jour-là", async () => {
  await book(at(12, 9));
  const jour = zonedDateKey(at(12));
  const r = await call("GET", `/api/public/${slug}/availability?from=${at(10)}&to=${zonedTimeToUtc(...(jour.split("-").map(Number) as [number, number, number]), 1, 0)}&duration=60`);
  assert.ok(!r.json.slotsByDay[jour].includes(new Date(at(12, 9)).toISOString()));
});

// ── Acompte ──────────────────────────────────────────────────────────────────

test("la page de paiement d'un acompte expire en une demi-heure et porte le message entier", async () => {
  await storage.updateUser(userId, { stripeSecretKey: "sk_test_secret", stripeDepositPercent: 30 } as any);
  const r = await book(at(10), { notes: "é".repeat(500) });
  assert.equal(r.json.checkoutUrl, "https://checkout.stripe.test/x");
  const body = stripe[0].body;
  const minutes = (Number(body.get("expires_at")) * 1000 - Date.now()) / 60000;
  assert.ok(minutes >= 30 && minutes <= 32, `${minutes} min`);
  assert.equal(body.get("metadata[notes]")!.length, 500);
  assert.equal((await storage.listAllAppointments(userId)).length, 0);
});

test("Stripe en panne : la réservation passe et la praticienne sait que l'acompte manque", async () => {
  await storage.updateUser(userId, { stripeSecretKey: "sk_test_secret", stripeDepositPercent: 30 } as any);
  stripeReply = () => ({ status: 500, body: { error: { message: "panne" } } });
  assert.equal((await book(at(10))).status, 200);
  await settle();
  assert.match(mails.find((m) => m.to.startsWith("parcours-"))!.html, /Acompte non demandé/);
});

test("un acompte payé donne un rendez-vous confirmé, réglé en partie", async () => {
  const s = paid(at(10), { location: "À domicile : 4 allée des Tilleuls" });
  const r = await creerRdvDepuisSessionPayee(await user(), s);
  assert.equal(r.statut, "cree");
  const a = (await storage.getAppointmentByStripeSessionId(s.id))!;
  assert.deepEqual([a.status, a.paymentStatus, a.paymentAmountCents, a.depositAmountCents], ["confirmed", "partial", 1800, 1800]);
  assert.equal(a.location, "À domicile : 4 allée des Tilleuls");
  const total = paid(at(11), { depositCents: "6000" });
  await creerRdvDepuisSessionPayee(await user(), total);
  assert.equal((await storage.getAppointmentByStripeSessionId(total.id))!.paymentStatus, "paid");
});

test("créneau pris pendant le paiement : une seule alerte, même après trois passages", async () => {
  await book(at(10));
  await settle();
  mails = [];
  const s = paid(at(10), { email: "tard@example.invalid" });
  for (const attendu of ["creneau_pris", "deja_traitee", "deja_traitee"]) {
    assert.equal((await creerRdvDepuisSessionPayee(await user(), s)).statut, attendu);
  }
  assert.deepEqual(mails.map((m) => m.to.split("@")[0].replace(/\d+/, "n")).sort(), ["parcours-n", "tard"]);
  assert.match(mails.find((m) => m.to.startsWith("parcours-"))!.html, /Montant : 18\s€/);
  assert.equal((await storage.listAllAppointments(userId)).length, 1);
  assert.doesNotMatch(mails.map((m) => m.html).join(" "), /vous sera rembours/);
});

test("créneau déjà passé ou prestation supprimée : signalé, sans rendez-vous", async () => {
  assert.equal((await creerRdvDepuisSessionPayee(await user(), paid(Date.now() - 3600000))).statut, "creneau_pris");
  assert.equal((await creerRdvDepuisSessionPayee(await user(), paid(at(10), { categoryId: "99999999" }))).statut, "donnees_invalides");
  assert.equal(mails.length, 4);
  assert.equal((await storage.listAllAppointments(userId)).length, 0);
});

test("une autre vente du compte Stripe n'est ni marquée ni signalée", async () => {
  const s = { id: `cs_autre_${Date.now()}`, payment_status: "paid", amount_total: 5000, metadata: {} };
  assert.equal((await creerRdvDepuisSessionPayee(await user(), s)).statut, "donnees_invalides");
  assert.equal(await storage.isStripeSessionProcessed(s.id), false);
  assert.equal(mails.length, 0);
});

test("création en échec une fois : le passage suivant crée bien le rendez-vous", async (t) => {
  const s = paid(at(10));
  const m = t.mock.method(storage, "createAppointment", async () => { throw new Error("base coupée"); }, { times: 1 });
  await assert.rejects(creerRdvDepuisSessionPayee(await user(), s), /base coupée/);
  m.mock.restore();
  assert.equal((await creerRdvDepuisSessionPayee(await user(), s)).statut, "cree");
});

test("retour de paiement : « confirmé » seulement si le rendez-vous existe", async () => {
  await storage.updateUser(userId, { stripeSecretKey: "sk_test_secret" } as any);
  const s = paid(at(10));
  const url = `/api/public/pay/success?u=${userId}&session_id=${s.id}`;
  stripeReply = () => ({ status: 200, body: s });
  const ok = await call("GET", url);
  assert.match(ok.text, /Votre rendez-vous est confirmé/);
  assert.match(ok.text, /3 rue du Parc/);
  assert.match(ok.text, /Gérer mon rendez-vous/);
  await storage.deleteAppointment((await storage.getAppointmentByStripeSessionId(s.id))!.id);
  const apres = await call("GET", url);
  assert.doesNotMatch(apres.text, /est confirmé/);
  assert.match(apres.text, /rendez-vous non enregistré/);
  stripeReply = () => ({ status: 500, body: {} });
  assert.match((await call("GET", `/api/public/pay/success?u=${userId}&session_id=cs_inconnue`)).text, /Ne payez pas une seconde fois/);
  assert.match((await call("GET", `/api/public/pay/cancel?slug=${slug}&cat=${cat}`)).text, new RegExp(`/p/${slug}/book/${cat}`));
});

// ── Adresse de la praticienne pas encore confirmée ───────────────────────────

test("adresse jamais confirmée : aucun e-mail à la praticienne ne dit quoi que ce soit d'une cliente", async (t) => {
  await storage.updateUser(userId, { emailVerifiedAt: null } as any);
  process.env.RESEND_API_KEY = "re_systeme"; // l'avis « questionnaire rempli » part de l'application
  t.after(async () => {
    delete process.env.RESEND_API_KEY;
    await storage.updateUser(userId, { emailVerifiedAt: Date.now() } as any);
  });
  const recus = async () => { await settle(); return mails.splice(0).filter((m) => m.to.startsWith("parcours-")); };
  const secret = /Léa|Bernard|lea@|0611223344/;

  const token = (await book(at(10))).json.manageUrl.split("/").pop();
  const [resa] = await recus();
  assert.match(resa.subject, /^Nouvelle réservation/, "déjà réduit : il part tel quel");
  await call("POST", `/api/public/manage/${token}/reschedule`, { newStartMs: at(12) });
  await call("POST", `/api/public/manage/${token}/cancel`);
  const fiche = await storage.createClient(userId, { firstName: "Léa", lastName: "Bernard", email: "lea@example.invalid" } as any);
  notifyPractitioner(userId, fiche.id, "questionnaire");
  const neutres = await recus();
  assert.deepEqual(neutres.map((m) => m.subject), Array(3).fill("Du nouveau dans Naturo Pro"));
  for (const m of [resa, ...neutres]) assert.doesNotMatch(m.subject + m.html, secret);
  assert.match(neutres[0].html, /Une de vos clientes a fait quelque chose[\s\S]*Ouvrir Naturo Pro[\s\S]*pas encore confirmée/);

  // De l'argent est arrivé : le montant et la référence partent quand même.
  await creerRdvDepuisSessionPayee(await user(), { ...paid(Date.now() - 3600000), payment_intent: "pi_reference" });
  const [acompte] = await recus();
  assert.match(acompte.html, /Montant : 18\s€[\s\S]*Date demandée[\s\S]*pi_reference/);
  assert.doesNotMatch(acompte.subject + acompte.html, secret);
  const now = Date.now();
  const facture = await storage.createInvoice({
    userId, number: `FACT-NC-${now}`, docType: "invoice", status: "sent", issueDate: now, clientFirstName: "Léa", clientLastName: "Bernard",
    subtotalCents: 6000, vatCents: 0, totalCents: 6000, vatRate: 0, vatEnabled: false, createdAt: now, updatedAt: now,
    publicToken: `${now}`.padStart(32, "a"),
  } as any);
  // Sans abonnement, le lien d'ordinaire est public.
  await reglerFactureDepuisSession({ ...(await user())!, plan: "free" }, { id: `cs_nc_${now}`, payment_status: "paid", amount_total: 6000, metadata: { kind: "invoice", invoiceId: String(facture.id) } });
  const [reglee] = await recus();
  assert.match(reglee.subject, /FACT-NC-\d+ réglée en ligne/);
  assert.doesNotMatch(reglee.subject + reglee.html, secret);
  assert.doesNotMatch(reglee.html, /api\/public\/doc/, "ce lien ouvre la facture sans connexion");

  await sendToPractitioner(await user(), { subject: "Un mois offert", html: "", text: "" }, "essai", undefined, { anonymous: true });
  assert.equal((await recus())[0].subject, "Un mois offert");
  await storage.deleteClient(fiche.id);
});

// ── Report ───────────────────────────────────────────────────────────────────

const deplacer = (token: string, newStartMs: number) => call("POST", `/api/public/manage/${token}/reschedule`, { newStartMs });

test("un report garde la ligne, le lien et l'acompte, et remet les rappels à zéro", async () => {
  const s = paid(at(10));
  await creerRdvDepuisSessionPayee(await user(), s);
  const avant = (await storage.getAppointmentByStripeSessionId(s.id))!;
  const token = await storage.ensureCancelToken(avant.id);
  await storage.updateAppointment(avant.id, {
    reminderSent: true, reminderSentAt: 1, smsReminderSentAt: 1, confirmToken: "ancien-jeton", clientConfirmedAt: 1,
  });
  await settle(); mails = [];
  const r = await deplacer(token, at(12, 14));
  assert.equal(r.status, 200);
  assert.equal(r.json.newToken, token);
  const a = (await storage.getAppointment(avant.id))!;
  assert.deepEqual(
    [a.startAt, a.endAt - a.startAt, a.status, a.paymentStatus, a.paymentAmountCents, a.depositAmountCents, a.stripeSessionId, a.cancelToken],
    [at(12, 14), 3600000, "confirmed", "partial", 1800, 1800, s.id, token],
  );
  assert.deepEqual([a.confirmToken, a.clientConfirmedAt, a.reminderSent, a.reminderSentAt, a.smsReminderSentAt], [null, null, false, null, null]);
  assert.equal((await storage.listAllAppointments(userId)).length, 1);
  await settle();
  assert.equal(mails.length, 2);
  // Second clic : rien ne repart.
  assert.equal((await deplacer(token, at(12, 14))).status, 200);
  await settle();
  assert.equal(mails.length, 2);
});

test("avec validation manuelle, un report redevient une demande au délai remis à neuf", async () => {
  const r = await book(at(10));
  const token = r.json.manageUrl.split("/").pop();
  const creation = Date.now() - 5 * DAY;
  await storage.updateAppointment(r.json.appointment.id, { createdAt: creation });
  await storage.updateUser(userId, { bookingRequiresApproval: true } as any);
  await settle(); mails = [];
  const d = await deplacer(token, at(12));
  assert.equal(d.json.pending, true);
  const a = (await storage.getAppointment(r.json.appointment.id))!;
  assert.equal(a.status, "pending");
  assert.ok(Date.now() - a.pendingSince! < 60000);
  assert.equal(a.createdAt, creation, "la date de l'acompte et la version du fichier agenda en dépendent");
  await expirePendingBookings();
  assert.equal((await storage.getAppointment(a.id))!.status, "pending");
  await settle();
  assert.match(mails.map((m) => m.subject).join(" | "), /Report à valider/);
  assert.doesNotMatch(mails.map((m) => m.subject).join(" | "), /Confirmation/);
});

test("accepter une demande en changeant l'heure n'envoie qu'un e-mail à la cliente, avec le bon horaire", async () => {
  await storage.updateUser(userId, { bookingRequiresApproval: true } as any);
  const id = (await book(at(10))).json.appointment.id;
  await settle(); mails = [];
  const r = await call("PATCH", `/api/appointments/${id}`, { status: "confirmed", startAt: at(10, 11), endAt: at(10, 12), notifyClient: true });
  assert.deepEqual([r.status, r.json.status, r.json.clientNotified], [200, "confirmed", true]);
  await settle();
  const recus = mails.filter((m) => m.to === "lea@example.invalid");
  assert.equal(recus.length, 1);
  assert.match(recus[0].subject, /Confirmation/);
  assert.match(recus[0].html, /11[:h ]/);
});

test("un report et une réservation simultanés ne prennent pas le même créneau", async () => {
  const token = (await book(at(10))).json.manageUrl.split("/").pop();
  const [a, b] = await Promise.all([deplacer(token, at(12)), book(at(12), { email: "autre@example.invalid" })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
});

test("écriture en échec pendant le report : le rendez-vous d'origine reste entier", async (t) => {
  const r = await book(at(10));
  const token = r.json.manageUrl.split("/").pop();
  await settle();
  const m = t.mock.method(storage, "updateAppointment", async () => { throw new Error("base coupée"); }, { times: 1 });
  assert.equal((await deplacer(token, at(12))).status, 500);
  m.mock.restore();
  const a = (await storage.getAppointment(r.json.appointment.id))!;
  assert.deepEqual([a.startAt, a.status], [at(10), "confirmed"]);
});

test("les créneaux du report suivent la durée du rendez-vous et l'horizon réglé", async () => {
  const r = await book(at(10));
  const token = r.json.manageUrl.split("/").pop();
  await storage.updateAppointment(r.json.appointment.id, { endAt: at(10) + 90 * 60000 });
  await storage.updateUser(userId, { bookingMaxDaysAhead: 11 } as any);
  const s = (await call("GET", `/api/public/manage/${token}/slots?from=${zonedDateKey(at(10))}&to=${zonedDateKey(at(16))}`)).json;
  assert.equal(s.durationMinutes, 90);
  assert.ok(s.slotsByDay[zonedDateKey(at(10))].length);
  assert.ok(!s.slotsByDay[zonedDateKey(at(10))].includes(new Date(at(10)).toISOString()));
  assert.equal(s.slotsByDay[zonedDateKey(at(13))], undefined);
});

// ── Gestion et annulation ────────────────────────────────────────────────────

test("délai dépassé : les boutons sont retirés et la raison est donnée", async () => {
  const token = (await book(at(2))).json.manageUrl.split("/").pop();
  await storage.updateUser(userId, { bookingCancelNoticeHours: 168 } as any);
  const g = (await call("GET", `/api/public/manage/${token}`)).json;
  assert.deepEqual([g.canCancel, g.canReschedule, g.cancelNoticeHours], [false, false, 168]);
  const c = await call("POST", `/api/public/manage/${token}/cancel`);
  assert.equal(c.json.code, "TOO_LATE");
  assert.match(c.json.message, /Contactez Claire Petit/);
});

test("annulation : l'acompte est rappelé des deux côtés, sans promesse de remboursement", async () => {
  const s = paid(at(10));
  await creerRdvDepuisSessionPayee(await user(), s);
  const a = (await storage.getAppointmentByStripeSessionId(s.id))!;
  const token = await storage.ensureCancelToken(a.id);
  await settle(); mails = [];
  assert.equal((await call("GET", `/api/public/manage/${token}`)).json.appointment.payment.kind, "deposit");
  assert.equal((await call("POST", `/api/public/manage/${token}/cancel`)).status, 200);
  assert.equal(mails.length, 2);
  for (const m of mails) assert.match(m.html, /acompte de 18\s€/i);
  assert.match(mails.find((m) => m.to.startsWith("parcours-"))!.html, /à rembourser ou à conserver/);
  const g = (await call("GET", `/api/public/manage/${token}`)).json;
  assert.equal(g.appointment.cancelledBy, "client");
  assert.equal((await call("POST", `/api/public/manage/${token}/cancel`)).status, 409);
});

test("sans acompte, aucun e-mail d'annulation n'en parle ; annulé par la praticienne, c'est dit", async () => {
  const r = await book(at(10));
  const token = r.json.manageUrl.split("/").pop();
  await storage.updateAppointment(r.json.appointment.id, { status: "cancelled" });
  assert.equal((await call("GET", `/api/public/manage/${token}`)).json.appointment.cancelledBy, "practitioner");
  await storage.updateAppointment(r.json.appointment.id, { status: "confirmed" });
  await settle(); mails = [];
  await call("POST", `/api/public/manage/${token}/cancel`);
  assert.equal(mails.length, 2);
  assert.doesNotMatch(mails.map((m) => m.html).join(" "), /acompte/i);
});

test("rendez-vous passé : 410, avec de quoi en reprendre un", async () => {
  const r = await book(at(10));
  const token = r.json.manageUrl.split("/").pop();
  await storage.updateAppointment(r.json.appointment.id, { startAt: at(-2), endAt: at(-2) + 3600000 });
  const g = await call("GET", `/api/public/manage/${token}`);
  assert.equal(g.status, 410);
  assert.equal(g.json.practitionerSlug, slug);
});

test("ouvrir le lien de présence ne confirme rien, le bouton si", async () => {
  const id = (await book(at(10))).json.appointment.id;
  await storage.updateAppointment(id, { confirmToken: `jeton-${id}` });
  const vue = await call("GET", `/api/rdv/confirm/jeton-${id}`);
  assert.match(vue.text, /<form method="post"/);
  assert.equal((await storage.getAppointment(id))!.clientConfirmedAt, null);
  assert.match((await call("POST", `/api/rdv/confirm/jeton-${id}`)).text, /Votre venue est confirmée/);
  assert.ok((await storage.getAppointment(id))!.clientConfirmedAt);
  await storage.updateAppointment(id, { status: "cancelled", clientConfirmedAt: null });
  assert.match((await call("POST", `/api/rdv/confirm/jeton-${id}`)).text, /est annulé/);
  assert.equal((await storage.getAppointment(id))!.clientConfirmedAt, null);
  const mort = await call("GET", "/api/rdv/confirm/inconnu");
  assert.equal(mort.status, 404);
  assert.match(mort.text, /\/naturopathes">Voir l&#39;annuaire des naturopathes/);
});

test("nom et ville saisis en majuscules : écrits pareil sur la fiche, le rendez-vous et la page de présence", async () => {
  await storage.updateUser(userId, { name: "CLAIRE PETIT", city: "LYON" } as any);
  const fiche = (await call("GET", `/api/public/${slug}`)).json.naturo;
  assert.deepEqual([fiche.name, fiche.city], ["Claire Petit", "Lyon"]);
  const r = (await book(at(10))).json;
  const rdv = (await call("GET", r.manageUrl.replace("/#/manage/", "/api/public/manage/"))).json.appointment;
  assert.equal(rdv.practitionerName, "Claire Petit");
  assert.match(rdv.place.label, /Lyon$/);
  await storage.updateAppointment(r.appointment.id, { confirmToken: `majuscules-${r.appointment.id}` });
  assert.match((await call("GET", `/api/rdv/confirm/majuscules-${r.appointment.id}`)).text, /Lyon<br>avec Claire Petit/);
  await storage.updateUser(userId, { name: "Claire Petit", city: null } as any);
});

test("rendez-vous importé de Google annulé par la cliente : la praticienne sait qu'il lui reste à l'effacer", async () => {
  for (const source of ["google", "online"]) {
    const r = await book(at(10));
    await storage.updateAppointment(r.json.appointment.id, { source });
    await settle(); mails = [];
    await call("POST", `/api/public/manage/${r.json.manageUrl.split("/").pop()}/cancel`);
    const m = mails.find((x) => x.to.startsWith("parcours-"))!;
    for (const corps of [m.html, m.text]) {
      assert.equal(/Supprimez-le aussi dans Google Agenda/.test(corps), source === "google");
      assert.equal(/désormais libre/.test(corps), source !== "google");
    }
  }
});

test("report à valider : l'ancienne date quitte l'agenda de la cliente, l'acceptation y remet la nouvelle", async () => {
  const champ = (m: Mail, nom: string) => m.ics.match(new RegExp(`^${nom}:(.*)$`, "m"))?.[1].trim();
  const { appointment: { id }, manageUrl } = (await book(at(10))).json;
  const token = manageUrl.split("/").pop();
  await storage.updateUser(userId, { bookingRequiresApproval: true } as any);
  await settle(); mails = [];
  assert.equal((await deplacer(token, at(12))).status, 200);
  await settle();
  const recu = mails.find((m) => m.to === "lea@example.invalid")!;
  assert.match(recu.subject, /reçue/);
  assert.match(recu.text, /Votre rendez-vous du .+ est libéré en attendant la réponse\./);
  assert.deepEqual([champ(recu, "METHOD"), champ(recu, "STATUS")], ["CANCEL", "CANCELLED"]);
  assert.equal(champ(recu, "DTSTART"), new Date(at(10)).toISOString().replace(/[-:]|\.000/g, ""), "c'est l'ancienne date qui est retirée");

  // Second report : l'ancienne date est déjà partie.
  mails = [];
  await deplacer(token, at(13));
  await settle();
  const second = mails.find((m) => m.to === "lea@example.invalid")!;
  assert.equal(second.ics, "");
  assert.doesNotMatch(second.text, /est libéré/);

  // La SEQUENCE compte les secondes.
  mails = [];
  await new Promise((r) => setTimeout(r, 1100));
  await call("POST", `/api/appointments/${id}/accept`);
  await settle();
  const accepte = mails.find((m) => m.to === "lea@example.invalid")!;
  assert.equal(champ(accepte, "METHOD"), "REQUEST");
  assert.equal(champ(accepte, "UID"), champ(recu, "UID"));
  assert.ok(Number(champ(accepte, "SEQUENCE")) > Number(champ(recu, "SEQUENCE")));
});

test("adresse partagée : la fiche retenue est celle de la personne, active d'abord, et seulement sans doute", async () => {
  const email = "famille@example.invalid";
  const fiche = async (firstName: string, archivedAt: number | null = null) => {
    const c = await storage.createClient(userId, { firstName, lastName: "Roy", email } as any);
    return (await storage.updateClient(c.id, { archivedAt } as any))!;
  };
  let jour = 10;
  const reliee = async (firstName: string) =>
    (await storage.getAppointment((await book(at(jour++), { firstName, lastName: "Roy", email })).json.appointment.id))!.clientId;

  const mere = await fiche("Anne");
  const fille = await fiche("Lou");
  assert.equal(await reliee("Anne"), mere.id);
  assert.equal(await reliee("Lou"), fille.id, "seule la fiche de la mère était comparée");
  assert.equal(await reliee("Paul"), null);

  const archivee = await fiche("Zoé", 1);
  assert.equal(await reliee("Zoé"), archivee.id, "une seule fiche, archivée : elle reste retenue");
  const active = await fiche("Zoé");
  assert.equal(await reliee("Zoé"), active.id);
  await fiche("Zoé");
  assert.equal(await reliee("Zoé"), null, "deux homonymes : aucun lien");
});

test("Google : l'identifiant de l'événement n'est effacé qu'après une vraie suppression", async () => {
  const id = (await book(at(10))).json.appointment.id;
  const appt = (await storage.updateAppointment(id, { googleEventId: "ev1" }))!;
  assert.equal(await retirerDeGoogle(userId, appt, async () => undefined), false);
  assert.equal((await storage.getAppointment(id))!.googleEventId, "ev1");
  assert.equal(await retirerDeGoogle(userId, appt, async () => null), true);
  assert.equal((await storage.getAppointment(id))!.googleEventId, null);
});

// ── Congés, profil, effacement ───────────────────────────────────────────────

test("bloquer une période compte les rendez-vous déjà pris, heures comprises", async () => {
  await book(at(10, 9));
  await book(at(10, 15), { email: "b@example.invalid" });
  const jour = zonedDateKey(at(10));
  const { count, firstId } = await rendezVousSurPeriode(userId, { startDate: jour, endDate: jour });
  assert.equal(count, 2);
  assert.equal((await storage.getAppointment(firstId!))!.startAt, at(10, 9));
  assert.equal((await rendezVousSurPeriode(userId, { startDate: jour, endDate: jour, startTime: "14:00", endTime: "18:00" })).count, 1);
  const autreJour = String((new Date(`${jour}T12:00:00Z`).getUTCDay() + 1) % 7);
  assert.equal((await rendezVousSurPeriode(userId, { startDate: jour, endDate: jour, weekdays: autreJour })).count, 0);
});

test("la ville n'est exigée que pour mettre la page en ligne", async () => {
  assert.equal((await call("PATCH", "/api/profile", { bio: "Bonjour", publicPageEnabled: true })).status, 200, "page déjà en ligne");
  assert.equal((await call("PATCH", "/api/profile", { publicPageEnabled: false })).status, 200);
  const r = await call("PATCH", "/api/profile", { publicPageEnabled: true });
  assert.equal(r.status, 400);
  assert.match(r.json.message, /ville/);
  await storage.updateUser(userId, { publicPageEnabled: true } as any);
  assert.match((await call("PATCH", "/api/profile", { googleReviewUrl: "g.page/avis" })).json.message, /^Lien d'avis Google : lien incomplet/);
});

test("effacer une cliente efface aussi son message, son adresse et ses réservations sans fiche", async () => {
  const fiche = await storage.createClient(userId, { firstName: "Léa", lastName: "Bernard", email: "lea@example.invalid" } as any);
  const lie = (await book(at(10), { notes: "Fatigue depuis un an" })).json.appointment.id;
  const libre = (await book(at(11), { firstName: "L.", notes: "Suite" })).json.appointment.id;
  await storage.updateAppointment(libre, { location: "À domicile : 4 allée des Tilleuls", paymentStatus: "paid", paymentAmountCents: 6000 });
  await storage.deleteClient(fiche.id);
  for (const id of [lie, libre]) {
    const a = (await storage.getAppointment(id))!;
    assert.deepEqual(
      [a.status, a.clientId, a.clientFirstName, a.clientEmail, a.clientPhone, a.notesBefore, a.cancelToken, a.confirmToken],
      ["cancelled", null, null, null, null, null, null, null],
    );
  }
  assert.equal((await storage.getAppointment(libre))!.location, null);
  assert.equal((await storage.getAppointment(libre))!.paymentAmountCents, 6000);

  // La fille réserve avec l'adresse de sa mère : effacer la mère ne touche pas à ses rendez-vous.
  const mere = await storage.createClient(userId, { firstName: "Anne", lastName: "Roy", email: "roy@example.invalid" } as any);
  const fille = (await book(at(13), { firstName: "Julie", lastName: "Roy", email: "roy@example.invalid", notes: "Migraines" })).json.appointment.id;
  await storage.deleteClient(mere.id);
  const reste = (await storage.getAppointment(fille))!;
  assert.deepEqual([reste.status, reste.clientFirstName, reste.notesBefore], ["confirmed", "Julie", "Migraines"]);

  // Deux fiches à la même adresse : les réservations sans fiche ne sont pas touchées.
  const a = await storage.createClient(userId, { firstName: "Anne", lastName: "D", email: "famille@example.invalid" } as any);
  await storage.createClient(userId, { firstName: "Paul", lastName: "D", email: "famille@example.invalid" } as any);
  const inconnu = (await book(at(12), { firstName: "Zoé", email: "famille@example.invalid" })).json.appointment.id;
  await storage.deleteClient(a.id);
  assert.equal((await storage.getAppointment(inconnu))!.clientFirstName, "Zoé");
});
