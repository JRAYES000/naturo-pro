/**
 * server/routes/helpers/relance.test.ts — relance à 30 jours
 *
 * Qui est relancée (clientsARelancer, fonction pure) : fenêtre J-30 à J-35 en jours civils, rien
 * si un rendez-vous est pris, si la fiche est archivée ou désinscrite, ou si la relance est déjà
 * partie depuis le dernier rendez-vous. Puis l'envoi, sur la vraie base.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { clientsARelancer, followupActive, RELANCE_DAYS, sendFollowupsForUser } from "./reminders";
import { storage } from "../../storage";

const J = 86400000;
const NOW = 1_750_000_000_000;
const marie = { id: 1, firstName: "Marie", lastName: "Durand", email: "marie@ex.fr" };
const sansEmail = { id: 2, firstName: "Luc", lastName: "Roy", email: null };

test("clientsARelancer — dernier RDV à J+30 pile → relancé", () => {
  const appts = [{ clientId: 1, startAt: NOW - (RELANCE_DAYS + 0.5) * J, status: "completed" }];
  const out = clientsARelancer([marie], appts, NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].client.id, 1);
});

test("clientsARelancer — fenêtre J+30 à J+35 : un arrêt de quelques jours est rattrapé", () => {
  assert.equal(clientsARelancer([marie], [{ clientId: 1, startAt: NOW - (RELANCE_DAYS - 1) * J, status: "completed" }], NOW).length, 0);
  assert.equal(clientsARelancer([marie], [{ clientId: 1, startAt: NOW - (RELANCE_DAYS + 2) * J, status: "completed" }], NOW).length, 1);
  assert.equal(clientsARelancer([marie], [{ clientId: 1, startAt: NOW - (RELANCE_DAYS + 6) * J, status: "completed" }], NOW).length, 0);
});

test("clientsARelancer — RDV futur planifié → pas de relance", () => {
  const appts = [
    { clientId: 1, startAt: NOW - (RELANCE_DAYS + 0.5) * J, status: "completed" },
    { clientId: 1, startAt: NOW + 5 * J, status: "confirmed" },
  ];
  assert.equal(clientsARelancer([marie], appts, NOW).length, 0);
});

test("clientsARelancer — RDV annulé/bloqué ignoré, client sans email filtré", () => {
  const appts = [
    { clientId: 1, startAt: NOW - (RELANCE_DAYS + 0.5) * J, status: "cancelled" },
    { clientId: 2, startAt: NOW - (RELANCE_DAYS + 0.5) * J, status: "completed" },
  ];
  assert.equal(clientsARelancer([marie, sansEmail], appts, NOW).length, 0);
});

test("clientsARelancer — c'est le DERNIER RDV qui compte, pas un ancien dans la fenêtre", () => {
  const appts = [
    { clientId: 1, startAt: NOW - (RELANCE_DAYS + 0.5) * J, status: "completed" },
    { clientId: 1, startAt: NOW - 2 * J, status: "completed" }, // revenu depuis
  ];
  assert.equal(clientsARelancer([marie], appts, NOW).length, 0);
});

const ilYA30Jours = [{ clientId: 1, startAt: NOW - RELANCE_DAYS * J, status: "completed" }];

test("clientsARelancer — archivée, désinscrite ou déjà relancée → rien", () => {
  assert.equal(clientsARelancer([{ ...marie, archivedAt: 1 }], ilYA30Jours, NOW).length, 0);
  assert.equal(clientsARelancer([{ ...marie, emailOptOutAt: 1 }], ilYA30Jours, NOW).length, 0);
  assert.equal(clientsARelancer([{ ...marie, lastFollowupSentAt: NOW - J }], ilYA30Jours, NOW).length, 0);
  // Une relance d'un suivi précédent n'empêche pas la suivante.
  assert.equal(clientsARelancer([{ ...marie, lastFollowupSentAt: NOW - 90 * J }], ilYA30Jours, NOW).length, 1);
});

test("clientsARelancer — réservation en ligne sans fiche liée, retrouvée par l'adresse", () => {
  const futur = { clientId: null, clientEmail: "MARIE@ex.fr ", startAt: NOW + 5 * J, status: "confirmed" };
  assert.equal(clientsARelancer([marie], [...ilYA30Jours, futur], NOW).length, 0);
  assert.equal(clientsARelancer([marie], [{ ...futur, startAt: NOW - RELANCE_DAYS * J }], NOW).length, 1);
});

test("clientsARelancer — deux fiches à la même adresse : un seul e-mail", () => {
  const fille = { ...marie, id: 3, firstName: "Lou" };
  const appts = [...ilYA30Jours, { ...ilYA30Jours[0], clientId: 3 }];
  assert.equal(clientsARelancer([marie, fille], appts, NOW).length, 1);
});

test("relance allumée : par l'interrupteur, sinon par un modèle enregistré avant lui", () => {
  assert.equal(followupActive({ followupEnabled: null }, true), true);
  assert.equal(followupActive({ followupEnabled: null }, false), false);
  assert.equal(followupActive({ followupEnabled: false }, true), false);
  assert.equal(followupActive({ followupEnabled: true }, false), true);
});

let userId = 0;
after(async () => { if (userId) await storage.deleteUserCascade(userId); });

test("envoi : une seule relance, avec lien de désinscription ; un échec est retenté", async (t) => {
  t.mock.method(console, "error", () => {});
  const now = Date.now();
  const u = await storage.createUser({
    email: `relance-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "L'Atelier", slug: `relance-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: null, city: null, createdAt: now, plan: "active",
  } as any);
  userId = u.id;
  const c = await storage.createClient(userId, { firstName: "Léa", lastName: "M", email: `lea-r-${now}@example.invalid` } as any);
  await storage.createAppointment({ userId, clientId: c.id, startAt: now - 30 * J, endAt: now - 30 * J + 3600000, status: "completed" } as any);
  const envois: any[] = [];
  let ok = false;
  const send: any = async (_cfg: any, to: string, subject: string, html: string, text: string, _a: any, headers: any) => {
    envois.push({ to, subject, html, text, headers });
    return ok ? { ok: true, id: "x" } : { ok: false, error: "refusé" };
  };
  const passe = async (patch: any) => sendFollowupsForUser(await storage.updateUser(userId, { resendApiKey: "re_test", emailFromAddress: "a@b.fr", ...patch } as any), { send });

  assert.deepEqual(await passe({}), { sent: 0, skipped: 0, errors: 0 }, "éteinte par défaut");
  assert.deepEqual(await passe({ followupEnabled: true, plan: "free" }), { sent: 0, skipped: 0, errors: 0 }, "compte gratuit");
  assert.deepEqual(await passe({ plan: "active" }), { sent: 0, skipped: 0, errors: 1 });
  ok = true;
  assert.deepEqual(await passe({}), { sent: 1, skipped: 0, errors: 0 });
  assert.deepEqual(await passe({}), { sent: 0, skipped: 0, errors: 0 }, "déjà relancée");
  assert.equal(envois.length, 2);
  assert.match(envois[1].html, /Ne plus recevoir ces messages/);
  assert.match(envois[1].text, /\/api\/public\/unsubscribe\/[a-f0-9]{32}/);
  assert.equal(envois[1].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});
