/** Routes de l'agenda, appelées comme le fait la page : séries, statut, acceptation, suppression, notes. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { storage } from "../storage";
import { zonedTimeKey, zonedTimeToUtc } from "../timezone";
import { noticePossible } from "@shared/booking";
import { renderMovedEmail } from "./helpers/appointment-notice";
import { registerAppointmentRoutes } from "./appointments";

const J = 86400000, H = 3600000;
let userId: number, server: Server, base: string;
let creneau = Date.now() + 40 * J;
/** Un créneau libre à chaque appel. */
const libre = () => { creneau += J; return { startAt: creneau, endAt: creneau + H }; };

async function api(method: string, url: string, body?: unknown) {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() as any };
}
const creer = async (extra: Record<string, unknown> = {}) =>
  (await api("POST", "/api/appointments", { ...libre(), clientFirstName: "Jeanne", clientLastName: "Dupont", ...extra })).data;

before(async () => {
  const now = Date.now();
  userId = (await storage.createUser({
    email: `rdv-routes-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Routes", slug: `rdv-routes-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: null, city: null, createdAt: now, plan: "active",
  } as any)).id;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = userId; next(); });
  registerAppointmentRoutes(app);
  server = app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await storage.deleteUserCascade(userId); });

test("une série traverse le changement d'heure et n'est payée qu'une fois", async () => {
  const startAt = zonedTimeToUtc(2027, 3, 24, 14, 0);
  const { data } = await api("POST", "/api/appointments", {
    startAt, endAt: startAt + H, clientFirstName: "Série", recurrence: "weekly", occurrences: 3, paymentStatus: "paid", paymentAmountCents: 6000,
  });
  assert.deepEqual(data.map((a: any) => zonedTimeKey(a.startAt)), ["14:00", "14:00", "14:00"]);
  assert.deepEqual(data.map((a: any) => a.paymentAmountCents), [6000, 0, 0]);
  assert.equal((await api("POST", "/api/appointments", { startAt, endAt: startAt + H, clientFirstName: "Double" })).status, 409);
});

test("deux créations simultanées sur le même créneau : une seule passe", async () => {
  const c = { ...libre(), clientFirstName: "A" };
  const statuts = (await Promise.all([api("POST", "/api/appointments", c), api("POST", "/api/appointments", c)])).map((r) => r.status);
  assert.deepEqual(statuts.sort(), [200, 409]);
});

test("fin avant le début et texte trop long : refus lisible", async () => {
  const { startAt } = libre();
  const inverse = await api("POST", "/api/appointments", { startAt, endAt: startAt - H, clientFirstName: "A" });
  assert.equal(inverse.status, 400);
  assert.match(inverse.data.message, /heure de fin/);
  const long = await api("POST", "/api/appointments", { ...libre(), clientFirstName: "A", clientPhone: "0".repeat(60) });
  assert.equal(long.data.message, "Téléphone trop long.");
});

test("déplacer remet le rappel et la confirmation à zéro ; corriger un autre champ n'y touche pas", async () => {
  const a = await creer();
  await storage.updateAppointment(a.id, { reminderSent: true, reminderSentAt: 1, clientConfirmedAt: 1, confirmToken: "t" });
  let { data } = await api("PATCH", `/api/appointments/${a.id}`, { notesBefore: "Bilan", startAt: a.startAt, endAt: a.endAt });
  assert.equal(data.reminderSent, true);
  ({ data } = await api("PATCH", `/api/appointments/${a.id}`, libre()));
  assert.equal(data.reminderSent, false, "la cliente ne recevait aucun rappel à la nouvelle date");
  assert.equal(data.clientConfirmedAt, null);
});

test("un rendez-vous annulé ne reprend pas un créneau occupé depuis", async () => {
  const c = libre();
  const a = (await api("POST", "/api/appointments", { ...c, clientFirstName: "A" })).data;
  await api("PATCH", `/api/appointments/${a.id}`, { status: "cancelled" });
  await api("POST", "/api/appointments", { ...c, clientFirstName: "B" });
  assert.equal((await api("PATCH", `/api/appointments/${a.id}`, { status: "confirmed" })).status, 409);
  // Modifier la note d'un rendez-vous annulé dont le créneau est repris reste possible.
  assert.equal((await api("PATCH", `/api/appointments/${a.id}`, { notesBefore: "x", startAt: a.startAt })).status, 200);
});

test("accepter une demande rattache la fiche existante, et n'en crée jamais", async () => {
  const fiche = await storage.createClient(userId, { firstName: "Léa", lastName: "Martin", email: "lea-routes@example.invalid" } as any);
  const demande = (clientEmail: string, clientFirstName = "Léa") => storage.createAppointment({
    userId, ...libre(), clientId: null, categoryId: null, status: "pending", clientFirstName, clientLastName: "Martin", clientEmail,
    clientPhone: null, notesBefore: null, location: null, source: "public",
  } as any);
  const connue = await demande("lea-routes@example.invalid");
  assert.equal((await api("POST", `/api/appointments/${connue.id}/accept`)).data.clientId, fiche.id);
  assert.equal((await api("POST", `/api/appointments/${connue.id}/accept`)).status, 409);
  const parStatut = await demande("lea-routes@example.invalid");
  assert.equal((await api("PATCH", `/api/appointments/${parStatut.id}`, { status: "confirmed" })).data.clientId, fiche.id);
  const inconnue = await demande("inconnue-routes@example.invalid");
  assert.equal((await api("POST", `/api/appointments/${inconnue.id}/accept`)).data.clientId, null);
  // Sa fille réserve avec la même adresse : sa demande ne va pas dans la fiche de sa mère.
  const fille = await demande("lea-routes@example.invalid", "Zoé");
  assert.equal((await api("POST", `/api/appointments/${fille.id}/accept`)).data.clientId, null);
  assert.equal((await storage.listClients(userId)).length, 1);
});

test("supprimer un rendez-vous qui porte une note l'annule et garde la note", async () => {
  const sans = await creer();
  assert.equal((await api("DELETE", `/api/appointments/${sans.id}`)).data.kept, false);
  const avec = await creer();
  const note = (await api("POST", `/api/appointments/${avec.id}/note`, { motif: "Fatigue" })).data;
  assert.equal((await api("DELETE", `/api/appointments/${avec.id}`)).data.kept, true);
  assert.equal((await api("GET", `/api/appointments/${avec.id}`)).data.status, "cancelled");
  assert.equal((await api("GET", `/api/notes/${note.id}`)).data.motif, "Fatigue");
});

test("note : une seule par rendez-vous, rattachée à la fiche, sans écraser l'autre appareil", async () => {
  const a = await creer();
  const notes = await Promise.all([1, 2, 3].map((i) => api("POST", `/api/appointments/${a.id}/note`, { motif: `v${i}` })));
  assert.equal(new Set(notes.map((r) => r.data.id)).size, 1);
  const fiche = await storage.createClient(userId, { firstName: "Eva", lastName: "Roux", email: "eva-routes@example.invalid" } as any);
  await api("PATCH", `/api/appointments/${a.id}`, { clientId: fiche.id });
  assert.equal((await storage.listClientNotes(fiche.id)).length, 1, "la note restait absente de la fiche");

  await api("POST", `/api/appointments/${a.id}/note`, { motif: "Sommeil" });
  const conflit = await api("POST", `/api/appointments/${a.id}/note`, { motif: "Digestion", base: { motif: "v3" } });
  assert.equal(conflit.status, 409);
  assert.equal(conflit.data.note.motif, "Sommeil");
  assert.equal((await api("POST", `/api/appointments/${a.id}/note`, { bilan: "Calme", base: { bilan: null } })).status, 200);
  const { id } = conflit.data.note;
  assert.equal((await api("PATCH", `/api/notes/${id}`, { motif: "Digestion", base: { motif: "v3" } })).status, 409, "même garde par l'identifiant de la note");
  assert.equal((await api("PATCH", `/api/notes/${id}`, { motif: "Digestion", base: { motif: "Sommeil" } })).data.motif, "Digestion");
});

test("facture automatique : créée une fois, et jamais sur un compte gratuit", async () => {
  await storage.updateUser(userId, { autoInvoiceOnCompleted: true } as any);
  const cat = await storage.createCategory({ userId, name: "Bilan", durationMinutes: 60, priceCents: 7000, color: "#186749" } as any);
  const a = await creer({ categoryId: cat.id });
  assert.equal((await api("PATCH", `/api/appointments/${a.id}`, { status: "completed" })).data.autoInvoice, "created");
  const offerte = await storage.createCategory({ userId, name: "Appel découverte", durationMinutes: 15, priceCents: 0, color: "#186749" } as any);
  const gratuit = await creer({ categoryId: offerte.id });
  assert.equal((await api("PATCH", `/api/appointments/${gratuit.id}`, { status: "completed" })).data.autoInvoice, undefined);
  assert.equal(await storage.getInvoiceByAppointment(gratuit.userId, gratuit.id), undefined, "une séance offerte créait un brouillon à 0 €");
  await storage.updateUser(userId, { plan: "free" } as any);
  const b = await creer({ categoryId: cat.id });
  assert.equal((await api("PATCH", `/api/appointments/${b.id}`, { status: "completed" })).data.autoInvoice, undefined);
  assert.equal(await storage.getInvoiceByAppointment(b.userId, b.id), undefined);
});

test("règlement saisi après « Terminer » : le brouillon le reçoit, et un échec n'empêche pas d'enregistrer", async (t) => {
  await storage.updateUser(userId, { autoInvoiceOnCompleted: true, plan: "active" } as any);
  const cat = await storage.createCategory({ userId, name: "Bilan", durationMinutes: 60, priceCents: 6000, color: "#186749" } as any);
  const a = await creer({ categoryId: cat.id });
  assert.equal((await api("PATCH", `/api/appointments/${a.id}`, { status: "completed" })).data.autoInvoice, "created");
  await api("PATCH", `/api/appointments/${a.id}`, { paymentStatus: "paid", paymentAmountCents: 6000 });
  const inv = (await storage.getInvoiceByAppointment(userId, a.id))!;
  assert.deepEqual([inv.totalCents, inv.prepaidCents, !!inv.paidAt], [6000, 6000, true], "la facture émise réclamait encore 60 €");

  t.mock.method(console, "error", () => undefined);
  t.mock.method(storage, "getInvoiceByAppointment", async () => { throw new Error("base coupée"); });
  const { status, data } = await api("PATCH", `/api/appointments/${a.id}`, { paymentStatus: "unpaid", paymentAmountCents: 0 });
  assert.deepEqual([status, data.paymentStatus], [200, "unpaid"]);
});

test("une facture annulée n'empêche pas de refacturer la séance", async () => {
  const a = await creer();
  const inv = await storage.createInvoice({
    userId, status: "cancelled", docType: "invoice", number: `T-${a.id}`, issueDate: 1, appointmentId: a.id, subtotalCents: 1, vatCents: 0,
    totalCents: 1, vatRate: 0, vatEnabled: false, createdAt: 1, updatedAt: 1,
  } as any);
  assert.equal(await storage.getInvoiceByAppointment(a.userId, a.id), undefined);
  await storage.updateInvoice(inv.id, { status: "issued" });
  assert.equal((await storage.getInvoiceByAppointment(a.userId, a.id))!.id, inv.id);
});

test("demande d'avis : une par cliente, une fois pour toutes, sur les séances récentes seulement", async () => {
  const seance = (joursAvant: number, clientEmail: string, extra: Record<string, unknown> = {}) => storage.createAppointment({
    userId, startAt: Date.now() - joursAvant * J - H, endAt: Date.now() - joursAvant * J, clientId: null, categoryId: null, status: "completed",
    clientFirstName: "Avis", clientLastName: "", clientEmail, clientPhone: null, notesBefore: null, location: null, source: "manual", ...extra,
  } as any);
  const recente = await seance(3, "a@example.invalid");
  await seance(5, "A@example.invalid");
  await seance(60, "ancienne@example.invalid");
  await seance(4, "import@example.invalid", { source: "import" });
  await seance(4, "annulee@example.invalid", { status: "cancelled" });
  await seance(90, "deja@example.invalid", { reviewEmailSentAt: 1 });
  await seance(3, "deja@example.invalid");
  // Ancienne note reprise : sa marque ne veut pas dire que la cliente a déjà été sollicitée.
  await seance(90, "reprise@example.invalid", { source: "import", reviewEmailSentAt: 1 });
  const revenue = await seance(6, "reprise@example.invalid");
  const cibles = await storage.listAppointmentsForReviewRequest(userId, Date.now() - 2 * J);
  assert.deepEqual(cibles.map((c) => c.id), [recente.id, revenue.id]);
});

test("les notes écrites avant le rattachement rejoignent la fiche", async () => {
  const fiche = await storage.createClient(userId, { firstName: "Ida", lastName: "Noir", email: "ida-routes@example.invalid" } as any);
  const a = await creer({ clientId: fiche.id });
  const note = await storage.createNote({ userId, appointmentId: a.id, clientId: null, motif: "x", createdAt: 1, updatedAt: 1 } as any);
  await storage.linkOrphanNotes();
  assert.equal((await storage.getNote(note.id))!.clientId, fiche.id);
});

test("e-mail de déplacement : deux dates, texte échappé ; jamais pour un blocage, un import ou le passé", () => {
  const m = renderMovedEmail({ firstName: "Léa <b>", practitionerName: "Marie", before: "lundi 4 mai", after: "mardi 5 mai", place: "Au cabinet", manageUrl: "https://x.test/m" });
  assert.equal(m.subject, "Votre rendez-vous est déplacé au mardi 5 mai");
  assert.match(m.html, /Léa &lt;b&gt;/);
  assert.match(m.text, /Nouvelle date : mardi 5 mai\nAncienne date : lundi 4 mai/);
  const demain = Date.now() + J;
  assert.equal(noticePossible({ status: "confirmed", source: "manual", startAt: demain }), true);
  assert.equal(noticePossible({ status: "blocked", source: "manual", startAt: demain }), false);
  assert.equal(noticePossible({ status: "confirmed", source: "google", startAt: demain }), false);
  assert.equal(noticePossible({ status: "confirmed", source: "manual", startAt: Date.now() - H }), false);
});
