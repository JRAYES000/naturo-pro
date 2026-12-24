import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { streamNaturoAssistant, generateDiscussionMeta, AI_DAILY_LIMIT, type ChatTurn } from "../mistral";
import { retrieveRelevantChunks } from "../rag";
import { programmeFromMarkdown } from "./helpers/programme-bridge";
import {
  buildClientContext, buildSources, feedbackByMessage, ragQuery, searchSnippet, truncateUtf8, NATUROBOT_FEEDBACK_EVENT,
} from "../naturobot";
import { errorSummary } from "../errors";
import { aiUsageDay, takeAiCredit } from "./helpers/ai-credit";
import { zodMessage } from "../zod-message";
import { CHAT_MAX_CHARS, CHAT_TOO_LONG_MESSAGE, DISCUSSION_DEFAULT_TITLE, REGENERATION_FAILED } from "@shared/naturobot";
import type { AiDiscussion } from "@shared/schema";

const CONTEXT_LIMIT = 30;
/** Attente du titre proposé par l'IA, une fois la réponse finie. Au-delà, il arrive tout seul ensuite. */
const TITLE_WAIT_MS = 1500;
const INTERRUPTED_NOTE = "\n\n> Réponse interrompue avant la fin. Relancez-la avec « Régénérer ».";
const createSchema = z.object({
  clientId: z.number().int().positive().nullable().optional(),
  theme: z.string().max(120).nullable().optional(),
});
const patchSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  theme: z.string().max(120).nullable().optional(),
  clientId: z.number().int().positive().nullable().optional(),
});
const messageSchema = z.object({ message: z.string().trim().min(1, "Écrivez votre question.").max(CHAT_MAX_CHARS, CHAT_TOO_LONG_MESSAGE) });
const feedbackSchema = z.object({ value: z.union([z.literal(1), z.literal(-1), z.literal(0)]) });

// Vérifie que la discussion existe et appartient à la praticienne.
async function ownDiscussion(req: AuthedRequest, id: number) {
  const d = await storage.getDiscussion(id);
  if (!d || d.userId !== req.userId) return null;
  return d;
}

export function registerDiscussionRoutes(app: Express): void {
  app.get("/api/discussions", requireAuth, async (req: AuthedRequest, res) => {
    res.json(await storage.listDiscussions(req.userId!));
  });

  // Lot 4 (action P4) — indicateur d'usage IA : compteurs déjà enregistrés
  // (ai_chat_usage), simple agrégation mois courant + jour courant.
  app.get("/api/ai-usage", requireAuth, async (req: AuthedRequest, res) => {
    const today = aiUsageDay();
    const { month, today: todayCount } = await storage.getAiChatUsageSummary(req.userId!, today.slice(0, 7), today);
    res.json({ month, today: todayCount, dailyLimit: AI_DAILY_LIMIT });
  });

  // ── Lot 5 (NaturoBot N4) — bibliothèque de réponses IA archivées ───────────

  app.get("/api/saved-replies", requireAuth, async (req: AuthedRequest, res) => {
    res.json(await storage.listAiSavedReplies(req.userId!));
  });

  app.post("/api/saved-replies", requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({ title: z.string().min(1).max(255), content: z.string().min(1).max(50_000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    res.status(201).json(await storage.createAiSavedReply({ ...parsed.data, userId: req.userId! }));
  });

  app.delete("/api/saved-replies/:id", requireAuth, async (req: AuthedRequest, res) => {
    const reply = await storage.getAiSavedReply(Number(req.params.id));
    if (!reply || reply.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    await storage.deleteAiSavedReply(reply.id);
    res.json({ ok: true });
  });

  app.post("/api/discussions", requireAuth, async (req: AuthedRequest, res) => {
    const p = createSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error));
    let clientId = p.data.clientId ?? null;
    if (clientId != null) {
      const c = await storage.getClient(clientId);
      if (!c || c.userId !== req.userId) return res.status(403).json({ message: "Cliente introuvable" });
    }
    const disc = await storage.createDiscussion({ userId: req.userId!, clientId, theme: p.data.theme ?? null });
    res.json(disc);
  });

  app.patch("/api/discussions/:id", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    const p = patchSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error));
    if (p.data.clientId != null) {
      const c = await storage.getClient(p.data.clientId);
      if (!c || c.userId !== req.userId) return res.status(403).json({ message: "Cliente introuvable" });
    }
    res.json(await storage.updateDiscussion(d.id, p.data));
  });

  app.delete("/api/discussions/:id", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    await storage.deleteDiscussion(d.id);
    res.json({ ok: true });
  });

  // Lot 1 (action 10) — pont Naturobot → Programme : la dernière réponse de
  // l'assistant devient un Programme pré-rempli (brouillon), éditable dans la
  // page Programmes et exportable via la route PDF existante.
  app.post("/api/discussions/:id/create-programme", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    const messages = await storage.listDiscussionMessages(d.id);
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant" && m.content?.trim());
    if (!lastAssistant) {
      return res.status(400).json({ message: "Cette discussion ne contient pas encore de réponse de Naturobot à transformer en programme." });
    }
    const sections = programmeFromMarkdown(lastAssistant.content);
    if (!sections.length) {
      return res.status(400).json({ message: "La réponse de Naturobot ne contient aucun conseil exploitable en programme." });
    }
    const prog = await storage.createProgram({
      userId: req.userId!,
      clientId: d.clientId ?? null,
      appointmentId: null,
      title: d.title?.trim() ? d.title : "Programme issu de Naturobot",
      content: JSON.stringify(sections),
      status: "draft",
    } as any);
    res.json(prog);
  });

  app.get("/api/discussions/:id/messages", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    res.json(await storage.listDiscussionMessages(d.id));
  });

  app.post("/api/discussions/:id/messages", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    const p = messageSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error));
    await streamReply(req, res, d, p.data.message);
  });

  // Régénère la dernière réponse : rejoue la dernière question, puis remplace
  // l'ancien échange une fois la nouvelle réponse obtenue (rien n'est perdu en cas d'échec).
  app.post("/api/discussions/:id/regenerate", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    const last = await storage.listDiscussionMessages(d.id, 2);
    if (last.length < 2 || last[0].role !== "user" || last[1].role !== "assistant") {
      return res.status(400).json({ message: "Aucune réponse à régénérer." });
    }
    await streamReply(req, res, d, last[0].content, [last[0].id, last[1].id]);
  });

  // Avis sur une réponse (pouce haut / bas) : journalisé en événement analytics. La question et la
  // réponse n'y sont recopiées que pour un pouce bas, le seul cas relu par l'administration ; un nouvel
  // avis efface le précédent, copie comprise.
  app.post("/api/discussions/:id/messages/:messageId/feedback", requireAuth, async (req: AuthedRequest, res) => {
    const d = await ownDiscussion(req, Number(req.params.id));
    if (!d) return res.status(404).json({ message: "Discussion introuvable" });
    const p = feedbackSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error));
    const msgs = await storage.listDiscussionMessages(d.id);
    const i = msgs.findIndex((m) => m.id === Number(req.params.messageId));
    if (i < 0 || msgs[i].role !== "assistant") return res.status(404).json({ message: "Réponse introuvable" });
    const question = [...msgs.slice(0, i)].reverse().find((m) => m.role === "user")?.content ?? "";
    await storage.deleteNaturobotFeedback(req.userId!, { messageId: msgs[i].id });
    if (p.data.value !== 0) {
      await storage.createAnalyticsEvent(req.userId!, NATUROBOT_FEEDBACK_EVENT, {
        messageId: msgs[i].id,
        discussionId: d.id,
        value: p.data.value,
        ...(p.data.value === -1 ? { question: question.slice(0, 1000), answer: msgs[i].content.slice(0, 3000) } : {}),
      });
    }
    res.json({ ok: true });
  });

  app.get("/api/naturobot/feedback", requireAuth, async (req: AuthedRequest, res) => {
    res.json(feedbackByMessage(await storage.listUserAnalyticsEvents(req.userId!, NATUROBOT_FEEDBACK_EVENT)));
  });

  // Recherche dans le contenu de toutes les discussions de la praticienne.
  app.get("/api/naturobot/search", requireAuth, async (req: AuthedRequest, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 100);
    if (q.length < 2) return res.json([]);
    const rows = await storage.searchDiscussionMessages(req.userId!, q);
    res.json(rows.map((m) => ({
      discussionId: m.discussionId,
      messageId: m.id,
      role: m.role,
      createdAt: m.createdAt,
      snippet: searchSnippet(m.content, q),
    })));
  });
}

/** Dernière régénération lancée, par discussion : relancée après une coupure du réseau, c'est elle que l'écran affiche. */
const latestRegeneration = new Map<number, symbol>();

/**
 * Génère et streame une réponse (texte brut, puis `@@SOURCES@@:` + JSON des sources).
 * `replaceIds` : échange remplacé (régénération), exclu du contexte et supprimé
 * seulement si une nouvelle réponse entière a été produite.
 */
async function streamReply(req: AuthedRequest, res: Response, d: AiDiscussion, userMessage: string, replaceIds: number[] = []) {
  // Bouton « Arrêter » ou onglet fermé : on coupe aussi l'appel OpenRouter (tokens payés). Posé dès la
  // première ligne : un arrêt pendant la préparation passait sinon inaperçu.
  const abort = new AbortController();
  res.on("close", () => { if (!res.writableEnded) abort.abort(); });

  const userId = req.userId!;
  const credit = await takeAiCredit(req, res);
  if (!credit) return;
  const turn = Symbol();
  if (replaceIds.length) latestRegeneration.set(d.id, turn);

  const prior = (await storage.listDiscussionMessages(d.id, CONTEXT_LIMIT)).filter((m) => !replaceIds.includes(m.id));
  const history: ChatTurn[] = prior.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
  const isFirstExchange = prior.length === 0 && replaceIds.length === 0;
  // Démarre la génération titre/thème EN PARALLÈLE du streaming (1er échange) :
  // elle se termine pendant la réponse, donc sans rallonger le temps perçu.
  const metaPromise = isFirstExchange ? generateDiscussionMeta(userMessage).catch(() => null) : null;
  // Préparation en parallèle (consignes, fiche cliente, RAG) : le RAG appelle une API
  // d'embedding, l'attendre en série retardait d'autant le premier mot affiché.
  const query = ragQuery(prior, userMessage);
  const [instructions, client, retrieved] = await Promise.all([
    storage.getAssistantInstructions(),
    d.clientId != null ? storage.getClient(d.clientId) : Promise.resolve(undefined),
    query ? retrieveRelevantChunks(query).catch((e) => { console.warn("[rag]", errorSummary(e)); return []; }) : Promise.resolve([]),
  ]);
  if (abort.signal.aborted) return credit.refund();
  const clientContext = client && client.userId === userId ? buildClientContext(client) : undefined;

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");

  let full = "";
  let failure: any = null;
  try {
    for await (const delta of streamNaturoAssistant(history, userMessage, {
      customInstructions: instructions,
      contextChunks: retrieved.map((r) => r.content),
      clientContext,
      signal: abort.signal,
    })) {
      full += delta;
      res.write(delta);
    }
  } catch (e) {
    // Jamais la question ni la fiche dans le journal.
    if (!abort.signal.aborted) {
      failure = e;
      console.error("[naturobot]", errorSummary(e));
    }
  }
  const stopped = abort.signal.aborted;

  if (!full.trim()) {
    await credit.refund(); // rien produit : l'appel ne compte pas dans le quota du jour
    if (stopped) return;
    const unavailable = failure?.status === 503;
    res.statusCode = unavailable ? 503 : 502;
    return res.end(unavailable
      ? "Naturobot n'est pas disponible pour le moment. Réessayez plus tard."
      : "Naturobot n'a pas pu répondre. Réessayez dans un instant.");
  }

  // Régénération interrompue : la réponse complète d'avant vaut mieux qu'un morceau de la nouvelle.
  // Sur une panne, l'écran doit le savoir : sans marque, il la prenait pour une réponse reçue.
  if (replaceIds.length && failure) return res.end(REGENERATION_FAILED);
  if (replaceIds.length && stopped) return res.end();
  // Discussion supprimée pendant la réponse : rien à enregistrer.
  if (!(await storage.getDiscussion(d.id))) return res.end();
  // Une régénération plus récente est à l'écran : celle-ci, personne ne l'a lue. Ou l'échange n'est plus le
  // dernier du fil (question envoyée entre-temps) : le remplacer doublerait la question.
  if (replaceIds.length) {
    const [question] = await storage.listDiscussionMessages(d.id, 2);
    if (latestRegeneration.get(d.id) !== turn || question?.id !== replaceIds[0]) return res.end();
    latestRegeneration.delete(d.id);
  }

  if (failure) {
    full += INTERRUPTED_NOTE;
    res.write(INTERRUPTED_NOTE);
  }
  if (retrieved.length && !stopped) {
    const sources = buildSources(retrieved, await storage.listKbDocuments());
    if (sources.length) res.write(`\n@@SOURCES@@:${JSON.stringify(sources)}`);
  }

  await storage.createDiscussionMessage({ discussionId: d.id, userId, role: "user", content: userMessage });
  await storage.createDiscussionMessage({ discussionId: d.id, userId, role: "assistant", content: truncateUtf8(full) });
  if (replaceIds.length) await storage.deleteDiscussionMessages(d.id, replaceIds);
  await storage.touchDiscussion(d.id);

  // Titre et thème : appliqués avant de clore la réponse s'ils sont prêts, pour que la liste des
  // discussions les affiche aussitôt. Un titre choisi entre-temps par la praticienne est gardé.
  if (metaPromise) {
    const applied = metaPromise.then(async (meta) => {
      const fresh = await storage.getDiscussion(d.id);
      if (!meta || !fresh) return;
      await storage.updateDiscussion(d.id, {
        title: fresh.title === DISCUSSION_DEFAULT_TITLE ? meta.title : fresh.title,
        theme: fresh.theme || meta.theme,
      });
    }).catch((e) => console.error("[naturobot] titre", errorSummary(e)));
    await Promise.race([applied, new Promise((r) => setTimeout(r, TITLE_WAIT_MS).unref())]);
  }
  res.end();
}
