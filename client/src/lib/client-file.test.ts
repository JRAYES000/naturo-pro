import { test } from "node:test";
import assert from "node:assert/strict";
import { appointmentSummary, clientChanges, clientForm, clientSince, noteAppointment, noteDate, splitByNow } from "./client-file";

const NOW = Date.UTC(2026, 11, 24, 12), DAY = 86400000;
const client = (extra: object = {}) => ({ id: 1, firstName: "Léa", lastName: "Roux", email: null, phone: null, clientType: "particulier", allergies: "Arachide", createdAt: NOW, ...extra }) as any;
const appt = (id: number, days: number, status = "confirmed") => ({ id, startAt: NOW + days * DAY, status });

test("rien n'est envoyé quand rien ne change, champ vidé compris", () => {
  assert.deepEqual(clientChanges(client(), {}, true), {});
  assert.deepEqual(clientChanges(client(), { email: "", phone: "  ", clientType: "particulier", weightKg: null }, true), {});
  assert.deepEqual(clientChanges(client({ weightKg: 63 }), { weightKg: 62.5 }, true), {});
});

test("seul le champ touché part : une allergie ajoutée ailleurs reste", () => {
  assert.deepEqual(clientChanges(client({ allergies: "Arachide, gluten" }), { phone: "0611" }, true), { phone: "0611" });
  assert.equal(clientForm(client({ allergies: "Arachide, gluten" }), { phone: "0611" }).allergies, "Arachide, gluten");
});

test("redevenue particulière, la fiche perd ses mentions d'entreprise", () => {
  const pro = client({ clientType: "entreprise", companyName: "Zen", companySiret: "123", companyVatNumber: null });
  assert.deepEqual(clientChanges(pro, { clientType: "particulier" }, true), { clientType: "particulier", companyName: null, companySiret: null });
});

test("sans accès complet, aucune donnée de santé ne part", () => {
  assert.deepEqual(clientChanges(client(), { allergies: "x", phone: "06" }, false), { phone: "06" });
});

test("un prénom vidé part vide, pour que le serveur le refuse avec son nom", () => {
  assert.deepEqual(clientChanges(client(), { firstName: "" }, true), { firstName: "" });
});

test("dernier et prochain rendez-vous : ni annulé, ni bloqué, ni en attente", () => {
  const appts = [appt(1, 20), appt(2, 5), appt(3, 1, "pending"), appt(4, -1, "cancelled"), appt(5, -35, "completed"), appt(6, -90, "completed")];
  const s = appointmentSummary(appts, NOW);
  assert.deepEqual([s.last?.id, s.next?.id, s.count], [5, 2, 4]);
});

test("ancienneté : premier rendez-vous, sinon création de la fiche", () => {
  assert.equal(clientSince(client(), [appt(1, -90, "completed")]), "sept. 2026");
  assert.equal(clientSince(client(), [appt(1, -90, "cancelled")]), "déc. 2026");
});

test("la note du moment : rendez-vous du jour, sinon le dernier passé", () => {
  assert.equal(noteAppointment([appt(1, -7), appt(2, 0.1)], NOW)?.id, 2);
  assert.equal(noteAppointment([appt(1, -7), appt(2, 3)], NOW)?.id, 1);
  assert.equal(noteAppointment([appt(2, 3)], NOW), null);
});

test("une note porte la date de sa consultation", () => {
  assert.equal(noteDate({ appointmentId: 1, createdAt: NOW }, [appt(1, -30)]), NOW - 30 * DAY);
  assert.equal(noteDate({ appointmentId: 9, createdAt: NOW }, []), NOW);
});

test("à venir croissant, passé décroissant", () => {
  const { upcoming, past } = splitByNow([3, 1, -1, -5].map((d) => ({ at: NOW + d * DAY })), NOW);
  assert.deepEqual(upcoming.map((i) => (i.at - NOW) / DAY), [1, 3]);
  assert.deepEqual(past.map((i) => (i.at - NOW) / DAY), [-1, -5]);
});
