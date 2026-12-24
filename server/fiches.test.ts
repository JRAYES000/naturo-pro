/**
 * Fiches clientes, notes, programmes et espace cliente, par les routes telles que l'écran les
 * appelle : chaque test tient un défaut qui a perdu, montré ou envoyé des données à tort.
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { attachUser, createSessionFor, SESSION_COOKIE } from "./auth";
import { contentDisposition } from "./content-disposition";
import { decodeText, extractText } from "./pdf";
import { pdfText } from "./pdf-text";
import { hashPortalToken, newPortalToken, PORTAL_COOKIE } from "./portal";
import { registerAppointmentRoutes } from "./routes/appointments";
import { registerClientRoutes } from "./routes/clients";
import { noteLines } from "./routes/compte-rendu";
import { registerDocumentRoutes } from "./routes/documents";
import { renderClientActivityNotice } from "./routes/helpers/practitioner-notice";
import { registerNotesImportRoutes } from "./routes/notes-import";
import { registerPortalRoutes, renderPortalLinkEmail } from "./routes/portal";
import { generateProgramPdf, periodText, registerProgrammeRoutes, stageText } from "./routes/programmes";
import { storage } from "./storage";

const JOUR = 86400000;
let server: Server, base = "", userId = 0, cookie = "";

before(async () => {
  const now = Date.now();
  const u = await storage.createUser({
    email: `fiches-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Fiches Test", slug: `fiches-${now}`,
    bio: "", photoUrl: null, phone: null, specialties: "[]", address: "12 rue des Plantes", city: "Lyon", createdAt: now, plan: "active",
  } as any);
  userId = u.id;
  cookie = `${SESSION_COOKIE}=${await createSessionFor(u.id)}`;
  const app = express();
  app.use(express.json({ limit: "8mb" }), cookieParser(), attachUser);
  registerAppointmentRoutes(app); registerClientRoutes(app); registerDocumentRoutes(app);
  registerNotesImportRoutes(app); registerPortalRoutes(app); registerProgrammeRoutes(app);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  mock.restoreAll();
  await new Promise((r) => server.close(r));
  if (userId) await storage.deleteUserCascade(userId);
});

async function api(method: string, path: string, body?: unknown, jar = cookie) {
  const res = await fetch(base + path, {
    method, headers: { cookie: jar, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text.startsWith("{") || text.startsWith("[") || text === "null" ? JSON.parse(text) : text };
}
let n = 0;
const newClient = (extra: Record<string, unknown> = {}) =>
  storage.createClient(userId, { firstName: "Léa", lastName: `Test${++n}`, email: `lea${n}-${userId}@example.invalid`, ...extra } as any);
const newAppt = (clientId: number | null, extra: Record<string, unknown> = {}) =>
  storage.createAppointment({ userId, clientId, startAt: Date.now() - JOUR, endAt: Date.now() - JOUR + 3600000, status: "completed", ...extra } as any);
async function openPortal(clientId: number) {
  const token = newPortalToken();
  await storage.createPortalToken({ userId, clientId, tokenHash: hashPortalToken(token), kind: "session", expiresAt: Date.now() + JOUR });
  return `${PORTAL_COOKIE}=${token}`;
}

test("note : un envoi partiel ne touche pas aux autres rubriques", async () => {
  const c = await newClient(), a = await newAppt(c.id);
  await api("POST", `/api/appointments/${a.id}/note`, { motif: "Fatigue", bilan: "Terrain" });
  await api("POST", `/api/appointments/${a.id}/note`, { suivi: "Dans un mois" });
  const note = (await api("GET", `/api/appointments/${a.id}/note`)).body;
  assert.deepEqual([note.motif, note.bilan, note.suivi], ["Fatigue", "Terrain", "Dans un mois"]);
});

test("rendez-vous supprimé : annulé et gardé s'il porte une note écrite, effacé si la note est vide", async () => {
  const c = await newClient(), a = await newAppt(c.id), vide = await newAppt(c.id);
  const note = (await api("POST", `/api/appointments/${a.id}/note`, { motif: "Fatigue" })).body;
  await api("POST", `/api/appointments/${vide.id}/note`, { motif: " " });
  assert.equal((await api("DELETE", `/api/appointments/${a.id}`)).body.kept, true);
  assert.equal((await storage.getAppointment(a.id))!.status, "cancelled");
  assert.equal((await api("DELETE", `/api/appointments/${vide.id}`)).body.kept, false);
  assert.equal(await storage.getAppointment(vide.id), undefined);
  assert.equal((await api("GET", `/api/notes/${note.id}`)).body.motif, "Fatigue");
  assert.equal((await api("PATCH", `/api/notes/${note.id}`, { suivi: "x" })).body.motif, "Fatigue");
});

test("fiche : poids à virgule arrondi, champ fautif nommé", async () => {
  const c = await newClient();
  const ok = await api("PATCH", `/api/clients/${c.id}`, { weightKg: 62.5, heightCm: 165 });
  assert.equal(ok.body.weightKg, 63);
  const ko = await api("PATCH", `/api/clients/${c.id}`, { postalCode: "97400 Saint-Denis de la Réunion" });
  assert.equal(ko.status, 400);
  assert.equal(ko.body.message, "Code postal : 20 caractères au maximum.");
  assert.match((await api("PATCH", `/api/clients/${c.id}`, { email: "pas-une-adresse" })).body.message, /^E-mail : adresse incomplète ou mal écrite/);
});

test("fiche sans abonnement : une donnée de santé modifiée est refusée, une correction de téléphone passe", async () => {
  const c = await newClient({ allergies: "Arachide" });
  await storage.updateUser(userId, { plan: "free" } as any);
  try {
    assert.equal((await api("PATCH", `/api/clients/${c.id}`, { phone: "0611", allergies: "Arachide", antecedents: null })).status, 200, "valeur inchangée tolérée");
    const refus = await api("PATCH", `/api/clients/${c.id}`, { phone: "0622", allergies: "Arachide, gluten" });
    assert.equal(refus.status, 402);
    assert.equal(refus.body.code, "PLAN_UPGRADE_REQUIRED");
    assert.equal((await storage.getClient(c.id))!.phone, "0611", "rien n'est enregistré à moitié");
    for (const allergies of [null, " "]) {
      assert.equal((await api("PATCH", `/api/clients/${c.id}`, { allergies })).status, 402, "un champ vidé est une modification");
    }
    assert.equal((await storage.getClient(c.id))!.allergies, "Arachide");
    assert.equal((await api("PATCH", `/api/clients/${c.id}`, { phone: "0633" })).status, 200);
    assert.equal((await api("POST", "/api/clients", { firstName: "A", lastName: "B", dateOfBirth: null, allergies: "" })).status, 200, "création, champs vides");
    assert.equal((await api("POST", "/api/clients", { firstName: "A", lastName: "B", dateOfBirth: "1990-01-01" })).status, 402);
  } finally {
    await storage.updateUser(userId, { plan: "active" } as any);
  }
});

test("import : un fichier rejoué ne recrée rien, chaque ligne écartée est nommée", async () => {
  const csv = `Prénom;Nom;Email\nMarie;Import${userId};a${userId}@ex.fr\nMarie;Import${userId};b${userId}@ex.fr\nZoé;Import${userId};a${userId}@ex.fr\nLuc;;\n`;
  const un = (await api("POST", "/api/clients/import", { csv })).body;
  assert.equal(un.crees, 3, "homonymes et adresse partagée créés");
  assert.deepEqual(un.ignorees, [{ ligne: 5, nom: "", motif: "prénom ou nom manquant" }]);
  assert.match(un.avertissements[0].motif, /déjà utilisé/);
  const deux = (await api("POST", "/api/clients/import", { csv })).body;
  assert.equal(deux.crees, 0);
  assert.equal(deux.doublons, 3);
  assert.equal(deux.ignorees[0].nom, `Marie Import${userId}`);
});

test("import : l'aperçu annonce le même résultat sans rien créer", async () => {
  const csv = `Prénom;Nom;Email\nHélène;Apercu${userId};h${userId}@ex.fr\nLuc;;\n`;
  const apercu = (await api("POST", "/api/clients/import", { csv, apercu: true })).body;
  assert.equal(apercu.crees, 1);
  assert.equal(apercu.exemples[0].firstName, "Hélène");
  const connue = await newClient();
  const mixte = `Prénom;Nom;Email
${connue.firstName};${connue.lastName};${connue.email}
Hélène;Apercu${userId};h${userId}@ex.fr
`;
  const retenues = (await api("POST", "/api/clients/import", { csv: mixte, apercu: true })).body;
  assert.deepEqual(retenues.exemples.map((r: any) => r.firstName), ["Hélène"], "un doublon laissé de côté n'est pas montré parmi les fiches à créer");
  assert.equal(apercu.ignorees.length, 1);
  assert.equal((await storage.listClients(userId)).some((c) => c.lastName === `Apercu${userId}`), false);
  assert.equal((await api("POST", "/api/clients/import", { csv })).body.crees, 1, "l'aperçu n'a pas fait de doublon");
});

test("import : une ligne refusée n'arrête pas les suivantes, une panne oui", async () => {
  const vrai = storage.createClient.bind(storage);
  const espion = mock.method(storage, "createClient", async (id: number, d: any) => {
    if (d.firstName.startsWith("Ko")) throw new Error("Failed query");
    return vrai(id, d);
  });
  const lignes = (noms: string[]) => `Prénom;Nom\n${noms.map((p) => `${p};Panne${userId}`).join("\n")}\n`;
  assert.equal((await api("POST", "/api/clients/import", { csv: lignes(["Ko1", "Ok1", "Ko2", "Ok2"]) })).body.crees, 2);
  const panne = (await api("POST", "/api/clients/import", { csv: lignes(["Ko3", "Ko4", "Ko5", "Ok3"]) })).body;
  espion.mock.restore();
  assert.equal(panne.crees, 0);
  assert.match(panne.ignorees[3].motif, /interrompu/);
});

test("espace cliente : l'accès tombe quand l'adresse change ou que la fiche est archivée", async () => {
  const c = await newClient(), jar = await openPortal(c.id);
  assert.equal((await api("GET", "/api/portal/me", undefined, jar)).status, 200);
  assert.equal((await api("PATCH", `/api/clients/${c.id}`, { phone: "0611", email: c.email!.toUpperCase() })).body.portalClosed, false);
  assert.equal((await api("GET", "/api/portal/me", undefined, jar)).status, 200, "même adresse, autre casse : session gardée");
  assert.equal((await api("PATCH", `/api/clients/${c.id}`, { email: `corrigee${userId}@example.invalid` })).body.portalClosed, true);
  assert.equal((await api("GET", "/api/portal/me", undefined, jar)).status, 401);

  const autre = await openPortal(c.id);
  await storage.updateClient(c.id, { archivedAt: Date.now() } as any);
  const refus = await api("GET", "/api/portal/me", undefined, autre);
  assert.equal(refus.status, 401);
  assert.equal(refus.body.practitioner.name, "Fiches Test", "la page peut proposer un nouveau lien chez elle");
  await storage.updateClient(c.id, { archivedAt: null } as any);
  assert.equal((await api("DELETE", `/api/clients/${c.id}/portal-access`)).body.closed, 1);
  assert.equal((await api("GET", "/api/portal/me", undefined, autre)).status, 401);
});

test("espace cliente : lien déjà servi, la session ouverte reste utilisable", async () => {
  const c = await newClient(), token = newPortalToken();
  await storage.createPortalToken({ userId, clientId: c.id, tokenHash: hashPortalToken(token), kind: "link", expiresAt: Date.now() + JOUR });
  const un = await api("POST", "/api/public/portal/exchange", { token }, "");
  assert.equal(un.status, 200);
  const jar = un.headers.get("set-cookie")!.split(";")[0];
  const deux = await api("POST", "/api/public/portal/exchange", { token }, jar);
  assert.equal(deux.status, 410);
  assert.ok(deux.body.practitioner.slug);
  assert.equal((await api("GET", "/api/portal/me", undefined, jar)).body.client.firstName, "Léa");
});

test("espace cliente : lieu, acompte et échéance prêts à lire", async () => {
  const c = await newClient(), jar = await openPortal(c.id);
  await newAppt(c.id, { startAt: Date.now() + JOUR, endAt: Date.now() + JOUR + 3600000, status: "confirmed", location: "cabinet", paymentStatus: "paid", paymentAmountCents: 2000, depositAmountCents: 2000 });
  const [rdv] = (await api("GET", "/api/portal/me", undefined, jar)).body.upcoming;
  assert.equal(rdv.place, "Au cabinet, 12 rue des Plantes, Lyon");
  assert.match(rdv.payment.label, /Acompte de 20\s€/);
});

test("programme : les relevés d'une cliente ne passent pas à une autre", async () => {
  const lea = await newClient(), anne = await newClient();
  const p = (await api("POST", "/api/programmes", { title: "Cure", content: [], status: "sent" })).body;
  assert.equal((await api("PATCH", `/api/programmes/${p.id}`, { clientId: lea.id })).status, 200, "sans cliente : libre");
  await storage.upsertProgramCheckin({ userId, programId: p.id, clientId: lea.id, day: "2026-10-19", adherence: 2, energy: 4, note: "Intime" });
  assert.equal((await api("PATCH", `/api/programmes/${p.id}`, { clientId: anne.id })).status, 409);
  assert.equal((await api("PATCH", `/api/programmes/${p.id}`, { clientId: lea.id, title: "Cure 2" })).status, 200);
  // Programme déjà changé de cliente avant cette règle : elle ne lit que ses propres relevés.
  await storage.updateProgram(p.id, { clientId: anne.id } as any);
  assert.deepEqual((await api("GET", `/api/portal/programmes/${p.id}`, undefined, await openPortal(anne.id))).body.checkins, []);
});

test("relevé : refusé avec une explication quand personne ne peut le lire", async () => {
  const c = await newClient(), jar = await openPortal(c.id);
  const p = await storage.createProgram({ userId, clientId: c.id, title: "Cure", content: "[]", status: "sent" } as any);
  assert.equal((await api("POST", `/api/portal/programmes/${p.id}/checkins`, { adherence: 2, note: "Mieux" }, jar)).status, 200);
  await storage.updateUser(userId, { plan: "free" } as any);
  const lu = (await api("GET", `/api/portal/programmes/${p.id}`, undefined, jar)).body;
  const refus = await api("POST", `/api/portal/programmes/${p.id}/checkins`, { adherence: 2 }, jar);
  await storage.updateUser(userId, { plan: "active" } as any);
  assert.equal(lu.practitionerActive, false);
  assert.equal(refus.status, 409);
  assert.doesNotMatch(refus.body.message, /abonn|essai|payé/i, "la raison ne regarde pas la cliente");
});

test("anciennes notes : ni demande d'avis, ni date future", async () => {
  const c = await newClient();
  const vide = { motif: "", anamnese: "", bilan: "", conseilsAlimentaires: "", hygieneDeVie: "", suivi: "", notesLibres: "" };
  const futur = await api("POST", `/api/clients/${c.id}/import-notes/save`, { consultations: [{ ...vide, date: "2024-03-01", motif: "A" }, { ...vide, date: "2999-01-01", motif: "B" }] });
  assert.equal(futur.status, 400);
  assert.match(futur.body.message, /^Consultation 2 : /);
  const ok = await api("POST", `/api/clients/${c.id}/import-notes/save`, { consultations: [{ ...vide, date: "2024-03-01", motif: "A" }, { ...vide, date: null }] });
  assert.deepEqual(ok.body, { created: 1, total: 1 });
  assert.ok(!(await storage.listAppointmentsForReviewRequest(userId, Date.now())).some((a) => a.clientId === c.id));
  await newAppt(c.id, { source: "import", clientEmail: c.email });
  assert.ok(!(await storage.listAppointmentsForReviewRequest(userId, Date.now())).some((a) => a.clientId === c.id), "imports d'avant la correction");
});

test("dernier et prochain rendez-vous : ni annulé, ni bloqué, ni en attente", async () => {
  const c = await newClient();
  const at = (days: number, status: string) => newAppt(c.id, { startAt: Date.now() + days * JOUR, endAt: Date.now() + days * JOUR + 1, status });
  const last = await at(-10, "completed"); await at(-2, "cancelled"); await at(-1, "blocked");
  await at(1, "pending"); const next = await at(5, "confirmed");
  const row = (await storage.mapClientLastAppointment(userId)).find((r) => r.clientId === c.id)!;
  assert.deepEqual([row.lastApptAt, row.nextApptAt], [last.startAt, next.startAt]);
});

test("suppression d'une fiche : aucune donnée de santé ne reste, Google signalé", async () => {
  const c = await newClient(), a = await newAppt(c.id, { googleEventId: "ev-1" });
  // Note écrite avant que le rendez-vous soit relié à la fiche.
  const seule = await storage.createNote({ appointmentId: a.id, clientId: null, userId, motif: "Seule", createdAt: 1, updatedAt: 1 } as any);
  const doc = (await api("POST", `/api/clients/${c.id}/documents`, { filename: "bilan.pdf", mimeType: "application/pdf", dataBase64: "QUJD" })).body;
  await storage.createProgram({ userId, clientId: c.id, title: "P", content: "[]", status: "draft" } as any);
  const res = await api("DELETE", `/api/clients/${c.id}`);
  assert.deepEqual(res.body, { ok: true, googleRestants: 1, rdvGardes: 0 }, "Google non relié : l'événement y est encore");
  assert.equal(await storage.getNote(seule.id), undefined);
  assert.equal(await storage.getClientDocument(doc.id), undefined);
  assert.equal((await storage.listPrograms(userId, c.id)).length, 0);
  assert.equal((await storage.getAppointment(a.id))!.clientId, null);
});

test("suppression d'une fiche : une réservation jamais reliée quitte aussi Google, celle d'un autre prénom est annoncée", async () => {
  const email = `marie-christine-${userId}@example.invalid`;
  const c = await newClient({ firstName: "Marie-Christine", email });
  const enLigne = (clientFirstName: string, googleEventId: string) =>
    newAppt(null, { clientFirstName, clientLastName: "Test", clientEmail: email.toUpperCase(), googleEventId, source: "public" });
  const sienne = await enLigne("Marie Christine", "ev-2"), autre = await enLigne("Marie", "ev-3");
  const res = await api("DELETE", `/api/clients/${c.id}`);
  assert.deepEqual(res.body, { ok: true, googleRestants: 1, rdvGardes: 1 });
  assert.equal((await storage.getAppointment(sienne.id))!.clientEmail, null);
  assert.equal((await storage.getAppointment(autre.id))!.clientFirstName, "Marie", "dans le doute, rien n'est effacé");
});

test("suppression d'une fiche : adresse partagée avec une autre fiche ou absente, rien d'autre n'est touché", async () => {
  const email = `famille-${userId}@example.invalid`;
  const mere = await newClient({ email }), fille = await newClient({ email }), sans = await newClient({ email: null });
  const libre = await newAppt(null, { clientFirstName: "Léa", clientEmail: email });
  await newAppt(null, { clientFirstName: "Léa", clientEmail: email, status: "cancelled" }); // l'agenda ne le montre pas : rien à annoncer
  assert.deepEqual((await api("DELETE", `/api/clients/${mere.id}`)).body, { ok: true, googleRestants: 0, rdvGardes: 1 });
  assert.deepEqual((await api("DELETE", `/api/clients/${sans.id}`)).body, { ok: true, googleRestants: 0, rdvGardes: 0 });
  assert.equal((await storage.getAppointment(libre.id))!.clientFirstName, "Léa");
  assert.ok(await storage.getClient(fille.id));
});

test("documents : nom accentué rendu entier, type mal formé neutralisé, contenu jamais renvoyé à l'envoi", async () => {
  const c = await newClient();
  const envoi = await api("POST", `/api/clients/${c.id}/documents`, { filename: 'Bilan "été".pdf', mimeType: "text/html\r\nX: y", dataBase64: "QUJD" });
  assert.equal(envoi.status, 201);
  assert.equal(envoi.body.dataBase64, undefined);
  const lu = await api("GET", `/api/documents/${envoi.body.id}/download`);
  assert.equal(lu.body, "ABC");
  assert.match(lu.headers.get("content-type")!, /octet-stream/);
  assert.equal(lu.headers.get("content-disposition"), `attachment; filename="Bilan _ete_.pdf"; filename*=UTF-8''Bilan%20%22%C3%A9t%C3%A9%22.pdf`);
  assert.doesNotMatch(contentDisposition("inline", 'a"\r\nSet-Cookie: x'), /[\r\n]/);
  assert.equal((await api("DELETE", `/api/documents/${envoi.body.id}`)).status, 200);
});

test("fichier texte Windows : les accents survivent", () => {
  assert.equal(decodeText(Buffer.from([0x48, 0xe9, 0x6c, 0xe8, 0x6e, 0x65])), "Hélène");
  assert.equal(decodeText(Buffer.from("Hélène", "utf8")), "Hélène");
});

test("compte rendu : une ligne écrite reste une ligne, l'intertitre aussi", () => {
  assert.deepEqual(
    noteLines("Matin : jus de citron tiède\nMidi : légumes verts\n\n**Compléments**\n1. Magnésium\n- *Zinc*\n## Soir\n---\n• Tisane"),
    ["Matin : jus de citron tiède", "Midi : légumes verts", "Compléments", "Magnésium", "Zinc", "Soir", "Tisane"],
  );
});

const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g) || []).length;

test("PDF : une page pour un programme court, dates des étapes, signes lisibles", async () => {
  const pdf = await generateProgramPdf({
    title: "Cure d'automne", createdAt: Date.UTC(2026, 9, 1, 10), practitionerName: "Marie Dupont", clientName: "Léa", startDate: "2026-10-01",
    content: [
      { section: "Détox douce", durationDays: 7, items: ["Légumes verts → chaque jour", "Eau ≥ 1,5 L 💧"] },
      { section: "Reminéralisation", durationDays: 14, items: ["✓ 2 g d'algues"] },
      { section: "Toujours", items: ["Marche"] },
    ],
  });
  assert.equal(pages(pdf), 1, "le pied de page n'ouvre plus une page de plus");
  const text = (await extractText(pdf, "application/pdf", "x.pdf")).replace(/\s+/g, " ");
  for (const attendu of ["→ chaque jour", ">= 1,5 L", "Du 1er au 7 octobre (7 jours)", "Du 8 au 21 octobre (14 jours)", "du 1er au 21 octobre 2026", "2 g d'algues"]) {
    assert.ok(text.includes(attendu), `« ${attendu} » absent de : ${text}`);
  }
});

test("PDF : un paragraphe plus long qu'une page reste entier, sans page vide", async () => {
  const long = Array.from({ length: 1400 }, (_, i) => `mot${i}`).join(" ");
  const pdf = await generateProgramPdf({ title: "T".repeat(255), createdAt: 0, practitionerName: "Marie", content: [{ section: "S".repeat(200), items: [long, "Fin du programme"] }] });
  const text = (await extractText(pdf, "application/pdf", "x.pdf")).replace(/\s+/g, " ");
  assert.ok(text.includes("mot1399") && text.includes("Fin du programme"));
  assert.match(text, new RegExp(`Page ${pages(pdf)} sur ${pages(pdf)}`));
  assert.ok(pages(pdf) <= 4, `${pages(pdf)} pages`);
});

test("PDF : signes hors police remplacés, période et durée écrites", () => {
  assert.equal(pdfText("Eau ≥ 1,5 L · CO₂ · Dvořák 🌿 fin"), "Eau >= 1,5 L · CO2 · Dvorák fin");
  assert.equal(periodText("2026-12-28", "2027-01-03"), "Du 28 décembre 2026 au 3 janvier 2027");
  assert.equal(stageText({ durationDays: 1, start: null, end: null }), "Pendant 1 jour");
  assert.equal(stageText({ durationDays: null, start: null, end: null }), "", "rien pour un compte rendu");
});

test("e-mails : adresse durable dans l'invitation, aucun contenu de santé dans l'avis", () => {
  const mail = renderPortalLinkEmail({ practitionerName: "Marie", url: "https://a/x", loginUrl: "https://a/#/espace/connexion/marie", invite: true, validity: "7 jours" });
  assert.match(mail.text, /espace\/connexion\/marie/);
  const avis = renderClientActivityNotice("releve", "Léa <b>", "https://a/#/app/clients/1");
  assert.match(avis.html, /Léa &lt;b&gt;/);
  assert.match(avis.text, /se lit seulement dans Naturo Pro/);
});
