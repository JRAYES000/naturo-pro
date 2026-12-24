/**
 * Cycle de vie d'un rendez-vous entre l'application et Google Agenda, contre un agenda Google
 * simulé en mémoire : ce qui part, ce qui revient, et ce qui survit au passage suivant.
 */
import { test, before, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import express from "express";
import { storage } from "../../storage";
import { estAccesRefuse, getOAuth2Client, horsAgenda, instantGoogle, laisseLibre, type GoogleEventLite } from "../../google";
import { zonedTimeToUtc } from "../../timezone";
import { importFromGoogleForUser, syncApptAndSave, detacherAncienAgenda } from "./google-sync";
import { registerAppointmentRoutes } from "../appointments";

const J = 86400000, H = 3600000;
const google = createRequire(import.meta.url)("googleapis/build/src/apis/calendar");
const env = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
const agenda = new Map<string, any>();
let appels: { op: string; args: any }[] = [];
let panne: Error | null = null;
let userId: number;
let n = 0;

const erreur = (code: number) => Object.assign(new Error(String(code)), { response: { status: code } });
const events = {
  insert: async (args: any) => {
    appels.push({ op: "insert", args });
    if (panne) throw panne;
    const id = `evt-${++n}`;
    agenda.set(id, { id, ...args.requestBody });
    return { data: agenda.get(id) };
  },
  patch: async (args: any) => {
    appels.push({ op: "patch", args });
    if (panne) throw panne;
    if (!agenda.has(args.eventId)) throw erreur(404);
    Object.assign(agenda.get(args.eventId), args.requestBody);
    return { data: agenda.get(args.eventId) };
  },
  delete: async (args: any) => {
    appels.push({ op: "delete", args });
    if (panne) throw panne;
    if (!agenda.delete(args.eventId)) throw erreur(410);
    return {};
  },
};

before(async () => {
  mock.method(google, "calendar", () => ({ events }));
  process.env.GOOGLE_CLIENT_ID = "test"; process.env.GOOGLE_CLIENT_SECRET = "test";
  const now = Date.now();
  userId = (await storage.createUser({
    email: `google-cycle-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Cycle", slug: `google-cycle-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: "12 rue des Plantes", city: "Lyon", createdAt: now, plan: "trial",
  } as any)).id;
});
beforeEach(async () => {
  agenda.clear(); appels = []; panne = null;
  for (const a of await storage.listAllAppointments(userId)) await storage.deleteAppointment(a.id);
  await storage.updateUser(userId, { googleCalendarToken: JSON.stringify({ refresh_token: "r" }), plan: "active", bookingMaxDaysAhead: null } as any);
});
after(async () => {
  mock.restoreAll();
  for (const [k, v] of [["GOOGLE_CLIENT_ID", env.id], ["GOOGLE_CLIENT_SECRET", env.secret]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  await storage.deleteUserCascade(userId);
});

const rdv = (extra: Record<string, unknown> = {}) => storage.createAppointment({
  userId, clientId: null, categoryId: null, startAt: Date.now() + 3 * J, endAt: Date.now() + 3 * J + H, status: "confirmed",
  clientFirstName: "Jeanne", clientLastName: "Dupont", clientEmail: "jeanne@example.invalid", clientPhone: null,
  notesBefore: null, location: "cabinet", source: "manual", ...extra,
} as any);
const evenement = (id: string, extra: Partial<GoogleEventLite> = {}): GoogleEventLite => ({
  id, summary: "Dentiste", description: null, location: null, startAt: Date.now() + 5 * J, endAt: Date.now() + 5 * J + H,
  attendees: [], status: "confirmed", isAllDay: false, isCreatedByNaturo: false, updatedAtMs: Date.now(), ...extra,
});
const importer = (...evs: GoogleEventLite[]) => importFromGoogleForUser(userId, async () => evs);
const relire = async (id: number) => (await storage.getAppointment(id))!;

test("annuler retire l'événement de Google, réactiver le recrée", async () => {
  let a = await syncApptAndSave("create", await rdv());
  assert.ok(a.googleEventId && agenda.has(a.googleEventId));
  a = await syncApptAndSave("update", (await storage.updateAppointment(a.id, { status: "cancelled" }))!);
  assert.equal(agenda.size, 0, "l'événement restait dans l'agenda de la praticienne et de sa cliente");
  assert.equal(a.googleEventId, null);
  a = await syncApptAndSave("update", (await storage.updateAppointment(a.id, { status: "confirmed" }))!);
  assert.ok(a.googleEventId && agenda.has(a.googleEventId));
});

test("modifier garde ce qui a été réglé dans Google, et n'écrit à personne", async () => {
  const a = await syncApptAndSave("create", await rdv());
  const ev = agenda.get(a.googleEventId!);
  Object.assign(ev, { colorId: "5", attendees: [{ email: "jeanne@example.invalid", responseStatus: "accepted" }] });
  await syncApptAndSave("update", (await storage.updateAppointment(a.id, { startAt: a.startAt + J, endAt: a.endAt + J }))!);
  assert.equal(ev.colorId, "5");
  assert.equal(ev.attendees[0].responseStatus, "accepted", "la réponse de la cliente était effacée");
  assert.match(ev.location, /12 rue des Plantes, Lyon/);
  assert.ok(appels.every((c) => c.args.sendUpdates === "none"));
  // Adresse corrigée : l'ancienne invitée laisse la place à la nouvelle.
  await syncApptAndSave("update", (await storage.updateAppointment(a.id, { clientEmail: "autre@example.invalid" }))!);
  assert.deepEqual(ev.attendees, [{ email: "autre@example.invalid" }]);
});

test("un événement effacé à la main dans Google est recréé à la modification suivante", async () => {
  const a = await syncApptAndSave("create", await rdv());
  agenda.clear();
  const b = await syncApptAndSave("update", a);
  assert.notEqual(b.googleEventId, a.googleEventId);
  assert.equal(agenda.size, 1);
});

test("deux visios sur le même créneau n'ont pas le même identifiant de demande", async () => {
  await syncApptAndSave("create", await rdv({ location: "visio" }));
  await syncApptAndSave("create", await rdv({ location: "visio" }));
  const ids = appels.map((c) => c.args.requestBody.conferenceData.createRequest.requestId);
  assert.equal(new Set(ids).size, 2);
});

test("une demande à valider ne part pas chez Google ; un accès retiré est signalé dès l'envoi", async () => {
  await syncApptAndSave("create", await rdv({ status: "pending" }));
  assert.equal(appels.length, 0);
  panne = new Error("invalid_grant");
  await syncApptAndSave("create", await rdv());
  assert.ok(JSON.parse((await storage.getUserById(userId))!.googleCalendarToken!).revoked_at);
});

test("après une panne, le passage suivant envoie les manquants et retire les annulés", async () => {
  const annule = await syncApptAndSave("create", await rdv());
  panne = erreur(500);
  await syncApptAndSave("update", (await storage.updateAppointment(annule.id, { status: "cancelled" }))!);
  const manque = await syncApptAndSave("create", await rdv());
  assert.equal(manque.googleEventId, null);
  assert.equal(agenda.size, 1);
  panne = null;
  await importer();
  assert.deepEqual([...agenda.keys()], [(await relire(manque.id)).googleEventId]);
  assert.equal((await relire(annule.id)).googleEventId, null);
});

test("un déplacement que Google n'a pas reçu repart au passage suivant, à la dernière heure connue", async () => {
  const a = await syncApptAndSave("create", await rdv());
  const bloque = await syncApptAndSave("create", await rdv({ status: "blocked" }));
  panne = erreur(500);
  const rate = await syncApptAndSave("update", (await storage.updateAppointment(a.id, { startAt: a.startAt + H, endAt: a.endAt + H }))!);
  assert.equal(rate.googleEventId, a.googleEventId);
  assert.equal(rate.googleOutdated, true, "la panne passait pour un succès");
  await syncApptAndSave("update", (await storage.updateAppointment(bloque.id, { startAt: a.startAt + 2 * H, endAt: a.endAt + 2 * H }))!);
  assert.equal(agenda.size, 2);
  panne = null;
  await importer();
  assert.equal(agenda.size, 2, "déplacé, pas recréé");
  assert.equal(agenda.get(a.googleEventId!).start.dateTime, new Date(a.startAt + H).toISOString());
  assert.equal(agenda.get(bloque.googleEventId!).start.dateTime, new Date(a.startAt + 2 * H).toISOString());
  assert.equal((await relire(a.id)).googleOutdated, null);
  appels = [];
  await importer();
  assert.equal(appels.length, 0, "rien à renvoyer une fois rattrapé");
});

test("accès refusé pendant un déplacement : noté aussi, et oublié si un autre agenda est relié", async () => {
  const a = await syncApptAndSave("create", await rdv());
  panne = new Error("invalid_grant");
  await syncApptAndSave("update", (await storage.updateAppointment(a.id, { startAt: a.startAt + H, endAt: a.endAt + H }))!);
  assert.equal((await relire(a.id)).googleOutdated, true);
  await detacherAncienAgenda(userId);
  assert.deepEqual([(await relire(a.id)).googleOutdated, (await relire(a.id)).googleEventId], [null, null]);
});

async function route(method: string, chemin: string, body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = userId; next(); });
  registerAppointmentRoutes(app);
  const server = app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/appointments/${chemin}`, {
      method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json() as any };
  } finally { server.close(); }
}

test("supprimer pendant une panne : annulé ici, retiré de Google au passage suivant", async () => {
  const a = await syncApptAndSave("create", await rdv({ clientEmail: null }));
  panne = erreur(500);
  assert.equal((await route("DELETE", String(a.id))).data.googlePending, true);
  assert.equal((await relire(a.id)).status, "cancelled");
  assert.equal(agenda.size, 1);
  panne = null;
  await importer();
  assert.equal(agenda.size, 0, "l'événement restait dans Google pour toujours");
  assert.equal((await route("DELETE", String(a.id))).data.googlePending, false);
  assert.equal(await storage.getAppointment(a.id), undefined);
});

test("supprimer efface comme avant quand aucune reprise ne passera, ou que rien n'est chez Google", async () => {
  const supprime = async (extra: Record<string, unknown> = {}) => {
    const a = await rdv(extra);
    const r = await route("DELETE", String(a.id));
    assert.equal(r.data.googlePending, false);
    assert.equal(await storage.getAppointment(a.id), undefined);
  };
  panne = erreur(500);
  await supprime();
  await supprime({ googleEventId: "g1", source: "google" });
  await supprime({ googleEventId: "g2", startAt: Date.now() - 2 * H, endAt: Date.now() - H });
  await storage.updateUser(userId, { plan: "free" } as any);
  await supprime({ googleEventId: "g3" });
  await storage.updateUser(userId, { plan: "active", googleCalendarToken: null } as any);
  await supprime({ googleEventId: "g4" });
});

test("le repère de reprise ne s'écrit pas depuis le navigateur", async () => {
  const a = await rdv();
  assert.equal((await route("PATCH", String(a.id), { googleOutdated: true })).status, 400);
  const cree = await route("POST", "", { startAt: Date.now() + 9 * J, endAt: Date.now() + 9 * J + H, googleOutdated: true });
  assert.equal(cree.data.googleOutdated, null);
});

test("accepter un report dont l'ancien événement est resté dans Google le déplace, sans en créer un second", async () => {
  const a = await syncApptAndSave("create", await rdv({ clientEmail: null }));
  await storage.updateAppointment(a.id, { status: "pending", startAt: a.startAt + J, endAt: a.endAt + J });
  assert.equal((await route("POST", `${a.id}/accept`)).status, 200);
  assert.deepEqual([...agenda.keys()], [a.googleEventId]);
  assert.equal(agenda.get(a.googleEventId!).start.dateTime, new Date(a.startAt + J).toISOString());
  // Jamais envoyée : la même acceptation crée l'événement.
  const neuve = await rdv({ status: "pending", clientEmail: null });
  const { data } = await route("POST", `${neuve.id}/accept`);
  assert.ok(data.googleEventId && agenda.has(data.googleEventId));
});

test("l'import va aussi loin que la réservation en ligne", async () => {
  const jusqua = async (bookingMaxDaysAhead: number | null) => {
    await storage.updateUser(userId, { bookingMaxDaysAhead } as any);
    let bornes: number[] = [];
    await importFromGoogleForUser(userId, async (_t, de, a) => { bornes = [de, a]; return []; });
    assert.equal(Math.round((Date.now() - bornes[0]) / J), 90);
    return (bornes[1] - Date.now()) / J;
  };
  assert.ok(await jusqua(null) >= 364.9, "des congés notés à quatre mois étaient proposés aux clientes");
  assert.ok(await jusqua(180) >= 179.9);
  const court = await jusqua(30);
  assert.ok(court >= 89.9 && court < 100);
});

test("supprimé dans Google puis restauré : le rendez-vous revient, une seule fois", async () => {
  const mia = await storage.createClient(userId, { firstName: "Mia", lastName: "Blanc", email: "mia@example.invalid" } as any);
  const ev = evenement("mia", { attendees: [{ email: "mia@example.invalid" }] });
  const actifs = async () => (await storage.listAllAppointments(userId)).filter((a) => a.status !== "cancelled");
  await importer(ev);
  await importer();
  assert.equal((await actifs()).length, 0);
  await importer(ev);
  await importer(ev);
  assert.deepEqual((await actifs()).map((a) => [a.googleEventId, a.status]), [["mia", "confirmed"]]);
  assert.equal((await storage.listAllAppointments(userId)).length, 2, "l'annulé garde sa trace");
  assert.equal(appels.length, 0, "rien n'est renvoyé à Google");
  await storage.deleteClient(mia.id);
});

test("accès retiré avant l'expiration du jeton : le 401 devient un refus, pas une panne", async () => {
  const client = getOAuth2Client();
  client.setCredentials({ access_token: "a", refresh_token: "r", expiry_date: Date.now() + H });
  const vus: string[] = [];
  client.transporter.request = async (opts: any) => {
    vus.push(String(opts.url));
    if (String(opts.url).includes("oauth2")) throw Object.assign(new Error("invalid_grant"), { response: { status: 400, data: { error: "invalid_grant" }, config: {} } });
    throw Object.assign(new Error("Invalid Credentials"), { response: { status: 401, config: {} } });
  };
  await assert.rejects(client.request({ url: "https://calendar.invalid/events" }), estAccesRefuse);
  assert.equal(vus.length, 2);
});

test("un événement sans cliente connue bloque le créneau, sans créer de fiche", async () => {
  const connue = await storage.createClient(userId, { firstName: "Léa", lastName: "Martin", email: "lea@example.invalid" } as any);
  await importer(
    evenement("collegue", { attendees: [{ email: "collegue@example.invalid", displayName: "Une collègue" }] }),
    evenement("cliente", { attendees: [{ email: "collegue@example.invalid" }, { email: "Lea@example.invalid" }] }),
  );
  assert.equal((await storage.listClients(userId)).length, 1, "une fiche était créée pour chaque invitée");
  const parId = new Map((await storage.listAllAppointments(userId)).map((a) => [a.googleEventId, a]));
  assert.equal(parId.get("collegue")!.status, "blocked");
  assert.equal(parId.get("collegue")!.clientFirstName, "Dentiste");
  assert.equal(parId.get("cliente")!.clientId, connue.id);
  assert.equal(parId.get("cliente")!.status, "confirmed");
});

test("terminé ou annulé ici reste terminé ou annulé, sauf si Google le replace plus tard", async () => {
  const debut = Date.now() + 2 * J;
  const ev = evenement("x", { startAt: debut, endAt: debut + H });
  await importer(ev);
  const { id } = (await storage.getAppointmentByGoogleEventId(userId, "x"))!;
  await storage.updateAppointment(id, { status: "cancelled", clientCancelledAt: 1 });
  assert.equal((await importer(ev)).updated, 0);
  assert.equal((await relire(id)).status, "cancelled", "le passage suivant le rétablissait");
  await importer({ ...ev, startAt: debut + J, endAt: debut + J + H });
  const deplace = await relire(id);
  assert.equal(deplace.status, "blocked");
  assert.equal(deplace.clientCancelledAt, null);
});

test("disparu de Google : le passé et les notes restent, un blocage à venir libère le créneau", async () => {
  const hier = Date.now() - 2 * J;
  await storage.createClient(userId, { firstName: "Eva", lastName: "Roux", email: "eva@example.invalid" } as any);
  await importer(
    evenement("passe", { startAt: hier, endAt: hier + H }),
    evenement("bloque"),
    evenement("eva", { attendees: [{ email: "eva@example.invalid" }] }),
  );
  await importer(evenement("autre"));
  const restants = new Map((await storage.listAllAppointments(userId)).map((a) => [a.googleEventId ?? a.clientFirstName, a.status]));
  assert.deepEqual(Object.fromEntries(restants), { passe: "blocked", Eva: "cancelled", autre: "blocked" });
});

test("deux imports simultanés n'en font qu'un", async () => {
  let lectures = 0;
  const lister = async () => { lectures++; await new Promise((r) => setTimeout(r, 20)); return [evenement("unique")]; };
  await Promise.all([importFromGoogleForUser(userId, lister), importFromGoogleForUser(userId, lister)]);
  assert.equal(lectures, 1);
  assert.equal((await storage.listAllAppointments(userId)).length, 1);
});

test("changer de compte Google garde les rendez-vous à venir de l'ancien", async () => {
  await storage.createClient(userId, { firstName: "Zoé", lastName: "Petit", email: "zoe@example.invalid" } as any);
  await importer(evenement("zoe", { attendees: [{ email: "zoe@example.invalid" }] }));
  const [avant] = await storage.listAllAppointments(userId);
  await detacherAncienAgenda(userId);
  await importer();
  const apres = await relire(avant.id);
  assert.equal(apres.status, "confirmed");
  assert.equal(apres.source, "manual");
  assert.ok(apres.googleEventId && agenda.has(apres.googleEventId), "envoyé au nouvel agenda");
});

test("journée entière au fuseau du cabinet, et bloquante même marquée « Disponible » d'office par Google", () => {
  assert.equal(instantGoogle({ date: "2026-07-14" }), zonedTimeToUtc(2026, 7, 14, 0, 0));
  assert.equal(instantGoogle({ dateTime: "2026-07-14T10:00:00+02:00" }), Date.UTC(2026, 6, 14, 8));
  assert.equal(instantGoogle({}), null);
  assert.equal(laisseLibre({ transparency: "transparent", start: { date: "2026-07-14" } }), false, "des congés ne fermaient plus rien");
  assert.ok(laisseLibre({ transparency: "transparent", start: { dateTime: "2026-07-14T10:00:00+02:00" } }));
  assert.ok(horsAgenda({ eventType: "birthday" }));
  assert.ok(horsAgenda({ attendees: [{ self: true, responseStatus: "declined" }] }));
  assert.equal(horsAgenda({ attendees: [{ email: "x", responseStatus: "declined" }] }), false);
});

test("passé à « Disponible » dans Google : un blocage libère son créneau, le rendez-vous d'une cliente tient", async () => {
  await storage.createClient(userId, { firstName: "Lou", lastName: "Faure", email: "lou@example.invalid" } as any);
  const bloc = evenement("bloc");
  const seance = evenement("lou", { attendees: [{ email: "lou@example.invalid" }] });
  await importer(bloc, seance);
  assert.equal((await storage.listAllAppointments(userId)).length, 2);
  await importer(...[bloc, seance, evenement("neuf")].map((ev) => ({ ...ev, leavesFree: true })));
  assert.deepEqual((await storage.listAllAppointments(userId)).map((a) => [a.googleEventId, a.status]), [["lou", "confirmed"]]);
});
