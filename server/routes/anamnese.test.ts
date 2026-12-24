/**
 * Questionnaires, de la création du lien au report dans la fiche, par les vraies routes.
 * Crée et supprime ses propres praticiennes : n'altère pas les données existantes.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { storage } from "../storage";
import { attachUser, createSessionFor, SESSION_COOKIE } from "../auth";
import { registerAnamneseRoutes } from "./anamnese";

let server: Server;
let base = "";
const comptes: number[] = [];

async function praticienne(nom: string) {
  const slug = `anamnese-${nom.toLowerCase()}-${Date.now()}`;
  const u = await storage.createUser({
    email: `${slug}@example.invalid`, passwordHash: "x", googleId: null, name: nom, slug, bio: "", photoUrl: null,
    phone: null, specialties: "[]", address: null, city: null, createdAt: Date.now(), plan: "trial",
  } as any);
  comptes.push(u.id);
  const session: any = await createSessionFor(u.id);
  const cookie = `${SESSION_COOKIE}=${typeof session === "string" ? session : session.token ?? session.id}`;
  return { id: u.id, appel: (method: string, path: string, body?: unknown) => appel(method, path, body, cookie) };
}

async function appel(method: string, path: string, body?: unknown, cookie?: string) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) as any };
}

const fiche = (userId: number, firstName: string) => storage.createClient(userId, {
  firstName, lastName: "Essai", email: null, phone: null, dateOfBirth: null, address: null,
  allergies: null, antecedents: null, lifestyleNotes: null, penseBete: null,
} as any);

let lea: Awaited<ReturnType<typeof praticienne>>;
let autre: Awaited<ReturnType<typeof praticienne>>;
let anne: any;
let modele: any;
const QUESTIONS = [
  { id: "q1", label: "Fumez-vous ?", type: "text", required: true },
  { id: "q2", label: "Avez-vous des allergies ?", type: "text" },
];

before(async () => {
  const app = express();
  app.use(express.json(), cookieParser(), attachUser);
  registerAnamneseRoutes(app);
  server = app.listen(0);
  await new Promise<void>((ok) => server.once("listening", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  lea = await praticienne("Lea");
  autre = await praticienne("Autre");
  anne = await fiche(lea.id, "Anne");
  modele = (await lea.appel("POST", "/api/anamnesis-templates", { name: "Bilan", questions: QUESTIONS })).data;
});

after(async () => {
  for (const id of comptes) await storage.deleteUserCascade(id);
  server.close();
});

const lien = async (body: object = {}) =>
  (await lea.appel("POST", "/api/anamnesis-responses", { templateId: modele.id, ...body })).data;

test("modifier le modèle ne change pas une réponse déjà reçue", async () => {
  const l = await lien({ clientId: anne.id });
  assert.equal((await appel("POST", `/api/public/anamnese/${l.token}`, { answers: { q1: "Oui", q2: "Pollen" } })).status, 200);
  await lea.appel("PATCH", `/api/anamnesis-templates/${modele.id}`, { questions: [{ ...QUESTIONS[0], label: "Êtes-vous non-fumeuse ?" }] });
  const recue = (await lea.appel("GET", "/api/anamnesis-responses")).data.find((r: any) => r.id === l.id);
  assert.deepEqual(JSON.parse(recue.questionsSnapshot).map((q: any) => q.label), ["Fumez-vous ?", "Avez-vous des allergies ?"]);
  // Le report lit la même copie : la question « allergies » n'existe plus dans le modèle.
  const report = await lea.appel("POST", `/api/anamnesis-responses/${l.id}/apply-to-client`, {});
  assert.equal(report.status, 200);
  assert.match(report.data.client.allergies, /→ Pollen/);
  assert.deepEqual(report.data.skipped.map((s: any) => s.label), ["Fumez-vous ?"]);
  const encore = await lea.appel("POST", `/api/anamnesis-responses/${l.id}/apply-to-client`, {});
  assert.equal(encore.status, 400);
  assert.match(encore.data.message, /déjà reportées/);
  await lea.appel("PATCH", `/api/anamnesis-templates/${modele.id}`, { questions: QUESTIONS });
});

test("brouillon : gardé pour un lien personnel, jamais montré à la praticienne, vidé à l'envoi", async () => {
  const l = await lien({ clientId: anne.id });
  const url = `/api/public/anamnese/${l.token}`;
  assert.equal((await appel("PUT", `${url}/draft`, { answers: { q2: "Noix" } })).status, 200);
  assert.deepEqual((await appel("GET", url)).data.draft, { q2: "Noix" });
  assert.doesNotMatch(JSON.stringify((await lea.appel("GET", "/api/anamnesis-responses")).data), /Noix|draftAnswers/);
  assert.equal((await appel("POST", url, { answers: { q1: "Non" } })).status, 200);
  assert.equal((await storage.getAnamnesisResponse(l.id))!.draftAnswers, null);
  assert.equal((await appel("PUT", `${url}/draft`, { answers: { q1: "Tard" } })).status, 410);
  assert.equal((await appel("POST", url, { answers: { q1: "Encore" } })).status, 410);
});

test("lien sans fiche : pas de brouillon, un nom gardé, puis rattachement à la bonne cliente", async () => {
  const l = await lien();
  const url = `/api/public/anamnese/${l.token}`;
  assert.equal((await appel("GET", url)).data.personal, false);
  assert.equal((await appel("PUT", `${url}/draft`, { answers: { q1: "Oui" } })).status, 409);
  await appel("POST", url, { answers: { q1: "Oui" }, respondentName: "Jeanne Martin" });
  const recue = (await lea.appel("GET", "/api/anamnesis-responses")).data.find((r: any) => r.id === l.id);
  assert.equal(recue.respondentName, "Jeanne Martin");

  const chezLautre = await fiche(autre.id, "Zoé");
  assert.equal((await lea.appel("PATCH", `/api/anamnesis-responses/${l.id}`, { clientId: chezLautre.id })).status, 404);
  assert.equal((await autre.appel("PATCH", `/api/anamnesis-responses/${l.id}`, { clientId: chezLautre.id })).status, 404);
  assert.equal((await lea.appel("PATCH", `/api/anamnesis-responses/${l.id}`, { clientId: anne.id, answers: "{}" })).status, 400);
  assert.equal((await lea.appel("PATCH", `/api/anamnesis-responses/${l.id}`, { clientId: anne.id })).data.clientId, anne.id);
});

test("un lien ne se rattache ni à la fiche ni au rendez-vous d'une autre praticienne", async () => {
  const chezLautre = await fiche(autre.id, "Zoé");
  assert.equal((await lea.appel("POST", "/api/anamnesis-responses", { templateId: modele.id, clientId: chezLautre.id })).status, 400);
  assert.equal((await lea.appel("POST", "/api/anamnesis-responses", { templateId: modele.id, appointmentId: 999999999 })).status, 400);
});

test("renvoyer le même questionnaire à la même cliente reprend son lien ; sans fiche, jamais", async () => {
  const [a, b] = await Promise.all([lien({ clientId: anne.id }), lien({ clientId: anne.id })]);
  assert.equal(a.token, b.token);
  assert.match(a.link, new RegExp(`/#/anamnese/${a.token}$`));
  assert.notEqual((await lien()).token, (await lien()).token);
});

test("suppression : réservée à sa propriétaire, et une réponse tout juste arrivée n'est pas annulée", async () => {
  const l = await lien();
  assert.equal((await autre.appel("DELETE", `/api/anamnesis-responses/${l.id}`)).status, 404);
  await appel("POST", `/api/public/anamnese/${l.token}`, { answers: { q1: "Oui" } });
  assert.equal((await lea.appel("DELETE", `/api/anamnesis-responses/${l.id}?pending=1`)).status, 409);
  assert.equal((await lea.appel("DELETE", `/api/anamnesis-responses/${l.id}`)).status, 200);
  assert.equal((await appel("GET", `/api/public/anamnese/${l.token}`)).status, 404);
});

test("modèle : enregistrement refusé avec le numéro de la question, suppression qui prévient des liens en attente", async () => {
  const vide = await lea.appel("POST", "/api/anamnesis-templates", { name: "X", questions: [{ id: "a", label: "Sommeil", type: "choice", options: [] }] });
  assert.equal(vide.status, 400);
  assert.match(vide.data.message, /question 1 /);

  const m = (await lea.appel("POST", "/api/anamnesis-templates", { name: "À jeter", questions: QUESTIONS })).data;
  const l = (await lea.appel("POST", "/api/anamnesis-responses", { templateId: m.id })).data;
  const refus = await lea.appel("DELETE", `/api/anamnesis-templates/${m.id}`);
  assert.equal(refus.status, 409);
  assert.equal(refus.data.pending, 1);
  await lea.appel("PATCH", `/api/anamnesis-templates/${m.id}`, { isActive: false });
  assert.equal((await lea.appel("POST", "/api/anamnesis-responses", { templateId: m.id })).status, 400);
  // Un lien déjà envoyé reste valable quand le modèle est désactivé.
  assert.equal((await appel("GET", `/api/public/anamnese/${l.token}`)).status, 200);
  assert.equal((await lea.appel("DELETE", `/api/anamnesis-templates/${m.id}?force=1`)).status, 200);
  assert.equal(await storage.getAnamnesisResponse(l.id), undefined);
});
