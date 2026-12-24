/**
 * server/routes/helpers/google-sync.test.ts
 *
 * Panne du 28/11 au 24/12/2026 : un seul événement Google dont le lien visio dépassait
 * la colonne `location` faisait échouer TOUTE la synchro du praticien, à chaque passage.
 * Et un jeton refusé par Google (invalid_grant) laissait l'interface afficher « Connecté ».
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { storage } from "../../storage";
import { jetonGoogleActif, NATURO_DESC_MARKER, type GoogleEventLite } from "../../google";
import { importFromGoogleForUser, syncApptToGoogle } from "./google-sync";

const J = 86400000;
let userId: number;

before(async () => {
  const now = Date.now();
  const u = await storage.createUser({
    email: `google-sync-${now}@example.invalid`, passwordHash: "x", googleId: null,
    name: "Google Sync", slug: `google-sync-${now}`, bio: "", photoUrl: null, phone: null,
    specialties: "[]", address: null, city: null, createdAt: now, plan: "trial",
  } as any);
  userId = u.id;
  await storage.updateUser(userId, { googleCalendarToken: JSON.stringify({ refresh_token: "r" }) } as any);
});

after(async () => {
  mock.restoreAll();
  if (userId) await storage.deleteUserCascade(userId);
});

function evenement(id: string, extra: Partial<GoogleEventLite> = {}): GoogleEventLite {
  const startAt = Date.now() + 5 * J;
  return {
    id, summary: "Occupé", description: null, location: null, startAt, endAt: startAt + 3600000,
    attendees: [], status: "confirmed", isAllDay: false, isCreatedByNaturo: false, updatedAtMs: Date.now(), ...extra,
  };
}

test("un événement refusé par la base n'arrête ni les suivants ni les suppressions", async () => {
  await importFromGoogleForUser(userId, async () => [evenement("a"), evenement("b"), evenement("disparu")]);
  const a = await storage.getAppointmentByGoogleEventId(userId, "a");

  const vrai = storage.updateAppointment.bind(storage);
  const espion = mock.method(storage, "updateAppointment", async (id: number, patch: any) => {
    if (id === a!.id) throw new Error("Failed query", { cause: new Error("Data too long for column 'location'") });
    return vrai(id, patch);
  });
  const lien = "https://exemple.zoom.us/j/12345678901?pwd=" + "x".repeat(80);
  const stats = await importFromGoogleForUser(userId, async () => [
    evenement("a"), evenement("b", { location: lien }), evenement("c", { location: "y".repeat(900) }),
  ]);
  espion.mock.restore();

  assert.deepEqual({ ...stats }, { created: 1, updated: 1, deleted: 1, skipped: 0, total: 3, status: "ok" });
  assert.equal((await storage.getAppointmentByGoogleEventId(userId, "b"))!.location, lien, "lien visio tronqué");
  assert.equal((await storage.getAppointmentByGoogleEventId(userId, "c"))!.location!.length, 512);
  assert.equal(await storage.getAppointmentByGoogleEventId(userId, "disparu"), undefined);
});

test("une liste Google tronquée ne supprime aucun RDV local", async () => {
  await importFromGoogleForUser(userId, async () => [evenement("lointain")]);
  const stats = await importFromGoogleForUser(userId, async (_t, _de, _a, _r, max) => Array(max).fill(evenement("proche")));
  assert.equal(stats.deleted, 0);
  assert.ok(await storage.getAppointmentByGoogleEventId(userId, "lointain"));
});

test("un RDV importé longtemps après sa fin ne déclenche pas de demande d'avis", async () => {
  const invite = [{ email: "invitee@example.invalid", displayName: "Invitée Test" }];
  const fin = Date.now() - 4 * J;
  await importFromGoogleForUser(userId, async () => [evenement("passe", { startAt: fin - 3600000, endAt: fin, attendees: invite })]);
  await storage.createAppointment({
    userId, clientId: null, categoryId: null, startAt: fin - 3600000, endAt: fin, status: "completed",
    clientFirstName: "Jeanne", clientLastName: "Dupont", clientEmail: "jeanne@example.invalid", clientPhone: null,
    notesBefore: null, location: null, source: "manual",
  } as any);

  const cibles = await storage.listAppointmentsForReviewRequest(userId, Date.now() - 2 * J);
  assert.deepEqual(cibles.map((c) => c.source), ["manual"]);
});

test("invalid_grant : le jeton est marqué, Google n'est plus interrogé, une reconnexion n'est pas écrasée", async () => {
  const refus = async () => { throw new Error("invalid_grant"); };

  const nouveau = JSON.stringify({ refresh_token: "nouveau" });
  await importFromGoogleForUser(userId, async () => {
    await storage.updateUser(userId, { googleCalendarToken: nouveau } as any); // reconnexion pendant l'appel
    return refus();
  });
  assert.equal((await storage.getUserById(userId))!.googleCalendarToken, nouveau);

  assert.equal((await importFromGoogleForUser(userId, refus)).status, "acces_refuse");
  assert.equal(jetonGoogleActif((await storage.getUserById(userId))!.googleCalendarToken), null);

  const lister = mock.fn(async () => []);
  await importFromGoogleForUser(userId, lister);
  assert.equal(lister.mock.callCount(), 0);
});

test("l'événement envoyé à Google ne porte aucune note : la cliente y est invitée", async () => {
  const google = createRequire(import.meta.url)("googleapis/build/src/apis/calendar");
  const envois: any[] = [];
  const espion = mock.method(google, "calendar", () => ({
    events: { insert: async (args: any) => { envois.push(args.requestBody); return { data: { id: "evt-notes" } }; } },
  }));
  const env = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  process.env.GOOGLE_CLIENT_ID = "test"; process.env.GOOGLE_CLIENT_SECRET = "test";
  try {
    await storage.updateUser(userId, { googleCalendarToken: JSON.stringify({ refresh_token: "r" }) } as any);
    const client = await storage.createClient(userId, {
      firstName: "Jeanne", lastName: "Dupont", email: "jeanne@example.invalid", phone: "0600000000",
    } as any);
    const rdv = await storage.createAppointment({
      userId, clientId: client.id, categoryId: null, startAt: Date.now() + J, endAt: Date.now() + J + 3600000,
      status: "completed", clientFirstName: "Jeanne", clientLastName: "Dupont", clientEmail: client.email, clientPhone: null,
      notesBefore: "MESSAGE PRIVE", location: "Cabinet", source: "manual", paymentStatus: "unpaid",
    } as any);
    await storage.createNote({
      userId, appointmentId: rdv.id, clientId: client.id, motif: "MOTIF PRIVE", bilan: "BILAN PRIVE", suivi: "SUIVI PRIVE",
      createdAt: Date.now(), updatedAt: Date.now(),
    } as any);

    await syncApptToGoogle("create", userId, rdv);
    assert.equal(envois.length, 1);
    assert.deepEqual(envois[0].attendees, [{ email: "jeanne@example.invalid" }]);
    assert.doesNotMatch(envois[0].description, /PRIVE|payé|\/app\/clients/i);
    assert.ok(envois[0].description.includes(NATURO_DESC_MARKER), "marqueur perdu : l'événement serait réimporté");
  } finally {
    espion.mock.restore();
    for (const [k, v] of [["GOOGLE_CLIENT_ID", env.id], ["GOOGLE_CLIENT_SECRET", env.secret]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

test("un événement effacé dans Google garde le rendez-vous s'il porte une note écrite", async () => {
  await importFromGoogleForUser(userId, async () => [evenement("note"), evenement("vide")]);
  const [avecNote, vide] = await Promise.all(["note", "vide"].map((id) => storage.getAppointmentByGoogleEventId(userId, id)));
  await storage.createNote({ appointmentId: avecNote!.id, clientId: null, userId, motif: "Fatigue", createdAt: 1, updatedAt: 1 } as any);
  await importFromGoogleForUser(userId, async () => []);
  assert.equal((await storage.getAppointment(avecNote!.id))!.status, "cancelled");
  assert.equal(await storage.getAppointment(vide!.id), undefined);
});
