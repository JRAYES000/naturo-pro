/**
 * Rappels, demandes d'avis et état affiché, sur la vraie base ; l'envoi est remplacé.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { affectedRows, storage } from "../../storage";
import { sendErrorMessage } from "../../email";
import { reminderStatus } from "../reminders";
import { buildReminder, getLocalDayBounds, sendDailyRecapForUser, sendRemindersForUser, sendReviewRequestsForUser } from "./reminders";

const H = 3_600_000;
const J = 24 * H;
let user: any;
let demain = 0;
const envois: Array<{ to: string; subject: string; html: string; text: string }> = [];
let refuse: string | null = null;
const send: any = async (_cfg: any, to: string, subject: string, html: string, text: string) => {
  envois.push({ to, subject, html, text });
  return refuse ? { ok: false, error: refuse } : { ok: true, id: "x" };
};
const deps = { send, pause: async () => undefined };

before(async () => {
  const now = Date.now();
  const u = await storage.createUser({
    email: `rappel-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Marie Test", slug: `rappel-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: null, city: null, createdAt: now, plan: "active", emailVerifiedAt: now,
  } as any);
  user = await storage.updateUser(u.id, { resendApiKey: "re_test", emailFromAddress: "a@b.fr" } as any);
  demain = getLocalDayBounds(1).from + 10 * H;
});
after(async () => { if (user) await storage.deleteUserCascade(user.id); });

const rdv = (over: object) => storage.createAppointment({ userId: user.id, startAt: demain, endAt: demain + H, status: "confirmed", clientFirstName: "Léa", ...over } as any);

test("rappel de la veille : un refus est retenté, un succès n'est pas doublé, l'annulé est sauté", async (t) => {
  t.mock.method(console, "error", () => {});
  const a = await rdv({ clientEmail: "lea@example.invalid" });
  await rdv({ startAt: demain + H, endAt: demain + 2 * H, clientEmail: "annule@example.invalid", status: "cancelled" });
  await rdv({ startAt: demain + 2 * H, endAt: demain + 3 * H, clientEmail: "demande@example.invalid", status: "pending" });
  // Réservé sans adresse, mais la fiche en a une.
  const c = await storage.createClient(user.id, { firstName: "Zoé", lastName: "Z", email: "zoe@example.invalid" } as any);
  await rdv({ startAt: demain + 3 * H, endAt: demain + 4 * H, clientId: c.id, clientEmail: null });

  refuse = "délai dépassé";
  assert.deepEqual(await sendRemindersForUser(user, deps), { sent: 0, skipped: 0, errors: 2 });
  refuse = null;
  envois.length = 0;
  assert.deepEqual(await sendRemindersForUser(user, deps), { sent: 2, skipped: 0, errors: 0 });
  assert.deepEqual(envois.map((e) => e.to).sort(), ["lea@example.invalid", "zoe@example.invalid"]);
  const lea = envois.find((e) => e.to.startsWith("lea"))!;
  assert.match(lea.subject, /demain à 10:00/);
  const apres = (await storage.getAppointment(a.id))!;
  assert.equal(apres.reminderSent, true);
  assert.ok(lea.html.includes(`/api/rdv/confirm/${apres.confirmToken}`), "bouton de confirmation");
  assert.ok(lea.html.includes(`/#/manage/${apres.cancelToken}`));
  assert.equal((await sendRemindersForUser(user, deps)).sent, 0);
});

test("rappel manuel dix jours avant : dit la date, et celui de la veille partira quand même", async () => {
  const appt = await rdv({ startAt: demain + 9 * J, endAt: demain + 9 * J + H, clientEmail: "loin@example.invalid" });
  const mail = await buildReminder(appt, user);
  assert.doesNotMatch(mail.subject + mail.html, /demain/);
  assert.equal(mail.patch.reminderSent, undefined);
  // Un modèle enregistré qui écrit « demain » en dur ne sert que la veille.
  await storage.upsertEmailTemplate(user.id, "reminder_d1", { subject: "À demain", bodyHtml: "<p>À demain</p>" });
  assert.notEqual((await buildReminder(appt, user)).subject, "À demain");
  assert.equal((await buildReminder({ ...appt, startAt: demain }, user)).subject, "À demain");
});

test("demandes d'avis : une par adresse, séances récentes seulement", async () => {
  const u = await storage.updateUser(user.id, { reviewRequestEnabled: true, googleReviewUrl: "https://g.page/x" } as any);
  const fin = (jours: number) => ({ startAt: Date.now() - jours * J - H, endAt: Date.now() - jours * J, status: "completed" });
  await rdv({ ...fin(3), clientEmail: "avis@example.invalid" });
  await rdv({ ...fin(5), clientEmail: "AVIS@example.invalid" });
  await rdv({ ...fin(40), clientEmail: "ancienne@example.invalid" });
  envois.length = 0;
  assert.equal((await sendReviewRequestsForUser(u, deps)).sent, 1);
  assert.deepEqual(envois.map((e) => e.to), ["avis@example.invalid"]);
  assert.equal((await sendReviewRequestsForUser(u, deps)).sent, 0);
});

test("récapitulatif du jour : une fois par jour, sans rien des clientes tant que l'adresse n'est pas confirmée", async () => {
  const u = await storage.updateUser(user.id, { dailyRecapEnabled: true } as any);
  const midi = getLocalDayBounds(0).from + 12 * H;
  await rdv({ startAt: midi, endAt: midi + H, clientFirstName: "Capucine", clientLastName: "Durand", location: "À domicile : 4 allée des Tilleuls" });
  envois.length = 0;
  await sendDailyRecapForUser({ ...u, emailVerifiedAt: null }, deps);
  await storage.updateUser(user.id, { recapSentAt: null } as any);
  assert.equal(envois[0].text.includes("12:00"), true);
  assert.doesNotMatch(envois[0].html + envois[0].text, /Capucine|Durand|Tilleuls/);
  assert.match(envois[0].text, /pas encore confirmée/);
  envois.length = 0;
  assert.equal((await sendDailyRecapForUser(u, deps)).ok, true);
  assert.equal((await sendDailyRecapForUser(await storage.getUserById(user.id), deps)).reason, "already-sent-today");
  assert.match(envois[0].html, /Capucine Durand/);
  assert.doesNotMatch(envois[0].html, /pas encore confirmée/);
});

test("panne d'envoi : notée sur le compte, effacée au premier succès", async () => {
  await storage.recordEmailResult(user.id, "Resend refuse votre clé d'envoi.");
  assert.match((await storage.getUserById(user.id))!.lastEmailError!, /refuse votre clé/);
  await storage.recordEmailResult(user.id, null);
  assert.equal((await storage.getUserById(user.id))!.lastEmailError, null);
  assert.match(sendErrorMessage("API key is invalid", true), /refuse votre clé/);
  assert.match(sendErrorMessage("The gmail.com domain is not verified", true), /n'est pas validée/);
  assert.match(sendErrorMessage("Invalid `to` field", true), /adresse e-mail d'une cliente/);
  assert.doesNotMatch(sendErrorMessage("API key is invalid", false), /votre clé/);
});

test("état d'un rappel : échec quand son heure est passée sans envoi", () => {
  const now = Date.UTC(2026, 11, 28, 17); // 18 h à Paris
  const a = { startAt: Date.UTC(2026, 11, 29, 9), status: "confirmed", reminderSent: false, reminderSentAt: null, clientCancelledAt: null, createdAt: now - 5 * J };
  const opts = { email: "a@b.fr", active: true, hour: 10, now };
  assert.equal(reminderStatus(a, opts), "failed");
  assert.equal(reminderStatus(a, { ...opts, now: now - 6 * H }), "pending", "rattrapage encore possible");
  assert.equal(reminderStatus({ ...a, createdAt: now - H }, opts), "late", "pris après l'heure d'envoi");
  assert.equal(reminderStatus(a, { ...opts, active: false }), "pending");
  assert.equal(reminderStatus({ ...a, reminderSentAt: now - 4 * J }, opts), "sent", "envoyé à la main");
  assert.equal(reminderStatus({ ...a, status: "cancelled" }, opts), "cancelled");
  assert.equal(reminderStatus({ ...a, clientCancelledAt: now }, opts), "cancelled");
  assert.equal(reminderStatus(a, { ...opts, email: null }), "disabled");
  assert.equal(reminderStatus({ ...a, startAt: now - 3 * J }, opts), "past");
});

test("demande expirée : une demande acceptée entre-temps reste acceptée", async () => {
  const enAttente = await rdv({ startAt: demain + 20 * J, endAt: demain + 20 * J + H, status: "pending" });
  const acceptee = await rdv({ startAt: demain + 21 * J, endAt: demain + 21 * J + H });
  assert.equal(await storage.expirePendingAppointment(enAttente.id), true);
  assert.equal(await storage.expirePendingAppointment(acceptee.id), false);
  assert.equal((await storage.getAppointment(acceptee.id))!.status, "confirmed");
  assert.equal(affectedRows([{ affectedRows: 1 }]), 1, "réponse de MariaDB");
});
