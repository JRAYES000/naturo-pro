/**
 * Naturobot et Studio contenu, de la route jusqu'à la base, avec un faux OpenRouter : ce qui est
 * enregistré, ce qui est rendu au quota et ce que l'écran reçoit quand l'IA se coupe ou est arrêtée.
 * Crée et supprime son propre compte.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { storage } from "../storage";
import { registerDiscussionRoutes } from "./discussions";
import { registerContentRoutes } from "./content";
import { registerAssistantAdminRoutes } from "./assistant-admin";
import { aiUsageDay, reserveAiCredit } from "./helpers/ai-credit";
import { AI_DAILY_LIMIT } from "../mistral";
import { retrieveRelevantChunks, invalidateVectorCache } from "../rag";
import { ASSISTANT_THEMES } from "@shared/assistant-themes";
import { DISCUSSION_DEFAULT_TITLE, REGENERATION_FAILED } from "@shared/naturobot";

const realFetch = globalThis.fetch;
const realKey = process.env.OPENROUTER_API_KEY;
let server: Server;
let base = "";
let userId = 0;
/** Compte de la session, quand un test en a besoin. */
let sessionUser: Record<string, unknown> | undefined;

type Reply = (body: any, init: any) => Response | Promise<Response>;
let chat: Reply;
let json: Reply;
let embed: Reply;
let sent: any[] = [];

const sse = (...lines: unknown[]) => new Response(lines.map((l) => `data: ${typeof l === "string" ? l : JSON.stringify(l)}\n\n`).join(""), { status: 200 });
const delta = (content: string, finish_reason?: string) => ({ choices: [{ delta: { content }, finish_reason }] });
const answer = (content: string) => () => sse(delta(content), delta("", "stop"), "[DONE]");
const meta = (title: string, theme: string) => () =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title, theme }) } }] }), { status: 200 });

before(async () => {
  process.env.OPENROUTER_API_KEY = "test";
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).startsWith("https://openrouter.ai/")) return realFetch(url, init);
    const body = JSON.parse(init.body);
    sent.push(body);
    if (String(url).endsWith("/embeddings")) return embed(body, init);
    return body.stream ? chat(body, init) : json(body, init);
  }) as any;
  const now = Date.now();
  userId = (await storage.createUser({
    email: `ia-${now}@example.invalid`, passwordHash: "x", googleId: null, name: "Essai IA", slug: `ia-${now}`, bio: "",
    photoUrl: null, phone: null, specialties: "[]", address: null, city: null, createdAt: now, plan: "trial",
  } as any)).id;
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use((req: any, _res, next) => { req.userId = userId; req.user = sessionUser; next(); });
  registerDiscussionRoutes(app);
  registerContentRoutes(app);
  registerAssistantAdminRoutes(app);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = realKey;
  server.close();
  await storage.deleteUserCascade(userId);
});

beforeEach(() => {
  sent = [];
  chat = answer("Réponse complète.");
  json = meta("Sommeil léger", ASSISTANT_THEMES[0]);
  embed = (body) => new Response(JSON.stringify({ data: body.input.map((_: string, index: number) => ({ index, embedding: [1, 0] })) }), { status: 200 });
});

const call = (method: string, path: string, body?: unknown, signal?: AbortSignal) =>
  fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal });
const used = async () => (await storage.getAiChatUsageSummary(userId, aiUsageDay().slice(0, 7), aiUsageDay())).today;
const until = async (ok: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail("rien n'est arrivé en 2 s");
};
const newDiscussion = (extra: Partial<{ clientId: number; theme: string }> = {}) =>
  storage.createDiscussion({ userId, clientId: null, theme: null, ...extra });

test("premier échange : question, réponse, titre et thème enregistrés, même pour une cliente", async (t) => {
  t.mock.method(console, "error", () => {});
  const client = await storage.createClient(userId, { firstName: "Léa", lastName: "QA", penseBete: "privé-privé", currentTreatments: "Levothyrox" } as any);
  const d = await newDiscussion({ clientId: client.id });
  const r = await call("POST", `/api/discussions/${d.id}/messages`, { message: "Comment améliorer son sommeil le soir ?" });
  assert.match(await r.text(), /^Réponse complète\./);
  const fresh = await storage.getDiscussion(d.id);
  assert.equal(fresh?.title, "Sommeil léger");
  assert.equal(fresh?.theme, ASSISTANT_THEMES[0]);
  assert.equal((await storage.listDiscussionMessages(d.id)).length, 2);
  const system = sent.find((b) => b.stream).messages[0].content;
  assert.match(system, /Traitements en cours : Levothyrox/);
  assert.match(system, /Allergies : non renseignées dans la fiche/);
  assert.doesNotMatch(system, /privé-privé/);
});

test("flux coupé : la réponse partielle est gardée, et le dit", async (t) => {
  t.mock.method(console, "error", () => {});
  chat = () => sse(delta("Début de réponse"));
  const d = await newDiscussion();
  const text = await (await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" })).text();
  assert.match(text, /^Début de réponse[\s\S]*Réponse interrompue avant la fin/);
  const [, saved] = await storage.listDiscussionMessages(d.id);
  assert.match(saved.content, /interrompue/);
});

test("régénération coupée par l'IA : l'écran l'apprend, l'ancienne réponse reste", async (t) => {
  t.mock.method(console, "error", () => {});
  const d = await newDiscussion();
  await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }).then((r) => r.text());
  chat = () => sse(delta("Moitié"), { error: { message: "surcharge" } });
  assert.ok((await (await call("POST", `/api/discussions/${d.id}/regenerate`)).text()).endsWith(REGENERATION_FAILED));
  const rows = await storage.listDiscussionMessages(d.id);
  assert.deepEqual(rows.map((m) => m.content), ["Une question assez longue", "Réponse complète."]);

  chat = answer("Nouvelle réponse.");
  await call("POST", `/api/discussions/${d.id}/regenerate`).then((r) => r.text());
  assert.deepEqual((await storage.listDiscussionMessages(d.id)).map((m) => m.content), ["Une question assez longue", "Nouvelle réponse."]);
});

test("régénération relancée avant la fin de la première : un seul échange reste", async () => {
  const d = await newDiscussion();
  await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }).then((r) => r.text());
  let release = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  chat = async () => { await slow; return answer("Première.")(); };
  const already = sent.filter((b) => b.stream).length;
  const first = call("POST", `/api/discussions/${d.id}/regenerate`).then((r) => r.text());
  await until(async () => sent.filter((b) => b.stream).length > already);
  chat = answer("Seconde.");
  await call("POST", `/api/discussions/${d.id}/regenerate`).then((r) => r.text());
  release();
  await first;
  assert.deepEqual((await storage.listDiscussionMessages(d.id)).map((m) => m.content), ["Une question assez longue", "Seconde."]);
});

test("régénération relancée, la première finit d'abord : la réponse lue à l'écran est gardée", async () => {
  const d = await newDiscussion();
  await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }).then((r) => r.text());
  const launch = async (text: string) => {
    let release = () => {};
    const slow = new Promise<void>((r) => { release = r; });
    chat = async () => { await slow; return answer(text)(); };
    const already = sent.filter((b) => b.stream).length;
    const done = call("POST", `/api/discussions/${d.id}/regenerate`).then((r) => r.text());
    await until(async () => sent.filter((b) => b.stream).length > already);
    return () => { release(); return done; };
  };
  const finishFirst = await launch("Première.");
  const finishSecond = await launch("Seconde.");
  await finishFirst();
  await finishSecond();
  assert.deepEqual((await storage.listDiscussionMessages(d.id)).map((m) => m.content), ["Une question assez longue", "Seconde."]);
});

test("rien produit : message lisible, crédit rendu, rien d'enregistré", async (t) => {
  t.mock.method(console, "error", () => {});
  chat = () => sse(delta("", "stop"), "[DONE]");
  const d = await newDiscussion();
  const before = await used();
  const r = await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" });
  assert.equal(r.status, 502);
  assert.match(await r.text(), /n'a pas pu répondre/);
  assert.equal(await used(), before);
  assert.equal((await storage.listDiscussionMessages(d.id)).length, 0);
});

test("arrêt pendant la préparation : l'IA n'est pas appelée et le crédit est rendu", async () => {
  let release = () => {};
  const preparing = new Promise<void>((r) => { release = r; });
  const original = storage.getAssistantInstructions.bind(storage);
  storage.getAssistantInstructions = async () => { await preparing; return original(); };
  try {
    const d = await newDiscussion();
    const before = await used();
    const stop = new AbortController();
    const pending = call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }, stop.signal).catch(() => null);
    await until(async () => (await used()) === before + 1);
    stop.abort();
    await pending;
    await new Promise((r) => setTimeout(r, 50));
    release();
    await until(async () => (await used()) === before);
    assert.equal(sent.some((b) => b.stream), false);
    assert.equal((await storage.listDiscussionMessages(d.id)).length, 0);
  } finally {
    storage.getAssistantInstructions = original;
  }
});

test("discussion supprimée pendant la réponse : aucun message orphelin", async () => {
  const d = await newDiscussion();
  chat = async () => { await storage.deleteDiscussion(d.id); return answer("Trop tard.")(); };
  const r = await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" });
  assert.equal(await r.text(), "Trop tard.");
  assert.equal((await storage.listDiscussionMessages(d.id)).length, 0);
});

test("titre lent : la réponse n'attend pas plus de 1,5 s, le titre arrive ensuite", async () => {
  json = async () => { await new Promise((r) => setTimeout(r, 2200)); return meta("Titre tardif", ASSISTANT_THEMES[0])(); };
  const d = await newDiscussion();
  const start = Date.now();
  await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }).then((r) => r.text());
  assert.ok(Date.now() - start < 2150, `${Date.now() - start} ms`);
  assert.equal((await storage.getDiscussion(d.id))?.title, DISCUSSION_DEFAULT_TITLE);
  await until(async () => (await storage.getDiscussion(d.id))?.title === "Titre tardif");
});

test("question trop longue : refusée avec la limite", async () => {
  const d = await newDiscussion();
  const r = await call("POST", `/api/discussions/${d.id}/messages`, { message: "a".repeat(4001) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).message, /4 000 caractères/);
});

test("avis : texte recopié pour un pouce bas seulement, effacé avec l'avis ou la discussion", async () => {
  const d = await newDiscussion();
  await call("POST", `/api/discussions/${d.id}/messages`, { message: "Une question assez longue" }).then((r) => r.text());
  const [, reply] = await storage.listDiscussionMessages(d.id);
  const vote = (value: number) => call("POST", `/api/discussions/${d.id}/messages/${reply.id}/feedback`, { value });
  const events = async () => (await storage.listUserAnalyticsEvents(userId, "naturobot_feedback")).map((e) => JSON.parse(e.metadata!));
  await vote(1);
  assert.deepEqual(await events(), [{ messageId: reply.id, discussionId: d.id, value: 1 }]);
  await vote(-1);
  assert.equal((await events()).length, 1);
  assert.equal((await events())[0].answer, "Réponse complète.");
  const recent = (await storage.listRecentAnalyticsEvents(50)).find((e) => e.userId === userId);
  assert.deepEqual(JSON.parse(recent!.metadata!), { messageId: reply.id, value: -1 });
  await call("DELETE", `/api/discussions/${d.id}`);
  assert.deepEqual(await events(), []);
});

test("crédit : la limite tient sous des demandes simultanées, et se rend une seule fois", async () => {
  const start = await used();
  const credits = await Promise.all(Array.from({ length: AI_DAILY_LIMIT + 5 }, () => reserveAiCredit(userId)));
  assert.equal(credits.filter((c) => c.ok).length, AI_DAILY_LIMIT - start);
  assert.equal(await used(), AI_DAILY_LIMIT);
  assert.equal((await call("POST", "/api/content/suggest", { themes: ["Sommeil"] })).status, 429);
  for (const c of credits) { await c.refund(); await c.refund(); }
  assert.equal(await used(), start);
});

test("compte de démonstration en production : aucun appel à l'IA, aucun crédit pris", async () => {
  const [avant, credits] = [process.env.NODE_ENV, await used()];
  sent = [];
  sessionUser = { id: userId, isDemo: true };
  process.env.NODE_ENV = "production";
  try {
    const r = await call("POST", "/api/content/suggest", { themes: ["Sommeil"] });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, "DEMO_ACCOUNT");
  } finally {
    sessionUser = undefined;
    if (avant === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = avant;
  }
  assert.deepEqual([sent.length, await used()], [0, credits]);
});

test("Studio : texte coupé en route, la connexion est rompue ; rien produit, crédit rendu", async (t) => {
  t.mock.method(console, "error", () => {});
  const body = { channel: "instagram", format: "legende", topicType: "libre", topic: "Sommeil" };
  chat = () => sse(delta("Début"));
  await assert.rejects(async () => { await (await call("POST", "/api/content/generate", body)).text(); });
  const before = await used();
  chat = () => new Response("non", { status: 500 });
  const r = await call("POST", "/api/content/rewrite", { channel: "instagram", format: "legende", action: "court", text: "Texte" });
  assert.equal(r.status, 502);
  assert.equal(await used(), before);
});

test("Studio : la mise à jour prend les visuels et ne renvoie jamais le fond", async () => {
  const post = await (await call("POST", "/api/content/posts", {
    channel: "instagram", format: "carrousel", title: "T", body: "B", backgroundImage: "data:image/jpeg;base64,AAAA",
  })).json();
  assert.equal("backgroundImage" in post, false);
  const updated = await (await call("PATCH", `/api/content/posts/${post.id}`, { body: "B2", slidesJson: "{}", backgroundImage: null })).json();
  assert.equal(updated.body, "B2");
  assert.equal(updated.slidesJson, "{}");
  assert.equal("backgroundImage" in updated, false);
  assert.equal((await storage.getContentPostBackground(post.id))?.backgroundImage, null);
});

test("Studio : « Publié » garde la date prévue passée, sinon prend aujourd'hui", async () => {
  const create = () => storage.createContentPost({ userId, channel: "instagram", format: "legende", theme: null, title: "T", body: "B" });
  const past = Date.now() - 3 * 86_400_000;
  const a = await create();
  await call("PATCH", `/api/content/posts/${a.id}`, { status: "a_publier", publishedAt: past });
  assert.equal((await (await call("PATCH", `/api/content/posts/${a.id}`, { status: "publie" })).json()).publishedAt, past);
  const b = await create();
  await call("PATCH", `/api/content/posts/${b.id}`, { status: "a_publier", publishedAt: Date.now() + 3 * 86_400_000 });
  const { publishedAt } = await (await call("PATCH", `/api/content/posts/${b.id}`, { status: "publie" })).json();
  assert.ok(Math.abs(publishedAt - Date.now()) < 5000);
  assert.equal((await call("PATCH", `/api/content/posts/${b.id}`, { publishedAt: Date.now() + 3 * 86_400_000 })).status, 400);
});

test("supports de cours : un support en cours d'indexation n'est pas cherché, un cache périmé n'est pas gardé", async () => {
  const doc = await storage.createKbDocument({ title: "QA", filename: null, mimeType: null, charCount: 5, status: "processing", error: null, folder: null });
  try {
    await storage.insertKbChunks(Array.from({ length: 150 }, (_, i) => ({ documentId: doc.id, chunkIndex: i, content: `qa-${i}`, embedding: "[1,0]" })));
    const found = async () => (await retrieveRelevantChunks("question", 1000)).filter((c) => c.documentId === doc.id).length;
    invalidateVectorCache();
    const stale = found(); // chargement lancé avant que le support soit prêt
    await storage.updateKbDocument(doc.id, { status: "ready", error: null });
    invalidateVectorCache();
    await stale;
    assert.equal(await found(), 150);
  } finally {
    await storage.deleteKbDocument(doc.id);
    invalidateVectorCache();
  }
});
