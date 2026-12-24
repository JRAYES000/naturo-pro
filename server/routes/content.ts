import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { ASSISTANT_THEMES, THEME_OTHER } from "@shared/assistant-themes";
import { retrieveRelevantChunks } from "../rag";
import { streamContentStudio, streamContentRewrite, REWRITE_ACTIONS, suggestContentAngles, structureCarouselSlides, buildBackgroundPrompt, type Channel, type ContentFormat } from "../social-content";
import { errorSummary } from "../errors";
import { generateBackgroundImage } from "../openrouter-image";
import { AI_LIMIT_MESSAGE, reserveAiCredit, type AiCredit } from "./helpers/ai-credit";
import { zodMessage } from "../zod-message";
import type { User } from "@shared/schema";

const CHANNELS = ["instagram", "facebook"] as const;
const FORMATS = ["carrousel", "reel", "story", "post_groupe", "legende"] as const;
const THEME_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

const generateSchema = z.object({
  channel: z.enum(CHANNELS),
  format: z.enum(FORMATS),
  topicType: z.enum(["client_theme", "theme", "libre"]),
  topic: z.string().trim().min(1).max(200),
});
const suggestSchema = z.object({ themes: z.array(z.string().min(1).max(120)).min(1).max(10) });
const slidesSchema = z.object({
  channel: z.enum(CHANNELS),
  format: z.literal("carrousel"),
  topic: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(20000),
});
const savePostSchema = z.object({
  channel: z.enum(CHANNELS),
  format: z.enum(FORMATS),
  theme: z.string().max(200).nullable().optional(),
  title: z.string().min(1).max(255),
  body: z.string().min(1),
  slidesJson: z.string().max(64_000).nullable().optional(),       // JSON CarouselDeck (visuels carrousel)
  backgroundImage: z.string().max(4_000_000).nullable().optional(), // data-URL base64 du fond
});
const patchPostSchema = z.object({
  body: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(255).optional(),
  status: z.enum(["brouillon", "a_publier", "publie"]).optional(),
  publishedAt: z.number().int().positive().nullable().optional(),
  slidesJson: savePostSchema.shape.slidesJson,
  backgroundImage: savePostSchema.shape.backgroundImage,
});
const rewriteSchema = z.object({
  channel: z.enum(CHANNELS),
  format: z.enum(FORMATS),
  action: z.enum(REWRITE_ACTIONS),
  text: z.string().trim().min(1).max(20000),
});
const profileSchema = z.object({
  marketingTone: z.string().max(64).nullable().optional(),
  marketingAudience: z.string().max(255).nullable().optional(),
});

const LABELS = {
  topic: "Sujet", themes: "Thèmes", slidesJson: "Visuels", backgroundImage: "Image de fond", publishedAt: "Date de publication",
  marketingTone: "Ton", marketingAudience: "Public visé",
};

const voiceOf = (user: User) => ({
  name: user.name, specialties: user.specialties, city: user.city,
  marketingTone: user.marketingTone, marketingAudience: user.marketingAudience,
  slug: user.slug, publicPageEnabled: user.publicPageEnabled,
});

/** « Arrêter », onglet fermé : coupe aussi l'appel à l'IA, payé jusqu'au bout sinon. À poser en tête de route. */
function abortOnClose(res: Response): AbortSignal {
  const abort = new AbortController();
  res.on("close", () => { if (!res.writableEnded) abort.abort(); });
  return abort.signal;
}

/**
 * Envoie le texte au fil de l'eau. Rien produit : crédit rendu et message d'erreur. Coupé en route :
 * la réponse est rompue pour que l'écran le dise, sans rien ajouter à un texte destiné à être publié.
 */
async function sendStream(
  res: Response, credit: AiCredit, signal: AbortSignal, generated: AsyncGenerator<string>, messages: { failed: string; unavailable: string },
): Promise<void> {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  let produced = false;
  let error: any = null;
  try {
    for await (const delta of generated) {
      produced = true;
      res.write(delta);
    }
  } catch (e) {
    error = e;
    if (!signal.aborted) console.error("[studio]", errorSummary(e));
  }
  if (!produced) await credit.refund();
  if (signal.aborted) return;
  if (!produced) {
    const unavailable = error?.status === 503;
    res.statusCode = unavailable ? 503 : 502;
    res.end(unavailable ? messages.unavailable : messages.failed);
  } else if (error) res.destroy();
  else res.end();
}

export function registerContentRoutes(app: Express): void {
  // Sources d'idées : thèmes réels des clientes (agrégés) + thèmes prédéfinis.
  app.get("/api/content/idea-sources", requireAuth, async (req: AuthedRequest, res) => {
    const clientThemes = await storage.getClientThemeStats(req.userId!, Date.now() - THEME_WINDOW_MS);
    res.json({ clientThemes: clientThemes.filter((t) => t.theme !== THEME_OTHER), predefinedThemes: ASSISTANT_THEMES.filter((t) => t !== THEME_OTHER) });
  });

  // Suggestions d'angles (Feature 2).
  app.post("/api/content/suggest", requireAuth, async (req: AuthedRequest, res) => {
    const p = suggestSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(404).json({ message: "Compte introuvable" });
    const credit = await reserveAiCredit(req.userId!);
    if (!credit.ok) return res.status(429).json({ message: AI_LIMIT_MESSAGE });
    const { angles, generated } = await suggestContentAngles(p.data.themes, { name: user.name });
    if (!generated) await credit.refund();
    res.json({ angles });
  });

  // Génération streamée d'un contenu (plain-text stream, comme les discussions).
  app.post("/api/content/generate", requireAuth, async (req: AuthedRequest, res) => {
    const p = generateSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    // topicType est validé mais non utilisé côté serveur : la génération est pilotée par `topic` ;
    // il est conservé dans le contrat pour l'intention côté client (UX) et la compatibilité future.
    const { channel, format, topic } = p.data;
    const signal = abortOnClose(res);
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(404).json({ message: "Compte introuvable" });
    const credit = await reserveAiCredit(user.id);
    if (!credit.ok) return res.status(429).json({ message: AI_LIMIT_MESSAGE });

    const contextChunks = await retrieveRelevantChunks(topic).then((found) => found.map((r) => r.content), (e) => {
      console.warn("[rag]", errorSummary(e));
      return [];
    });
    if (signal.aborted) return credit.refund();

    await sendStream(res, credit, signal, streamContentStudio({
      channel: channel as Channel, format: format as ContentFormat, topic, voice: voiceOf(user), contextChunks, signal,
    }), {
      failed: "La génération a échoué, réessayez dans un instant.",
      unavailable: "Le Studio contenu n'est pas disponible pour le moment. Réessayez plus tard.",
    });
  });

  // Retouche rapide d'un contenu déjà généré (plus court, plus chaleureux…), streamée.
  app.post("/api/content/rewrite", requireAuth, async (req: AuthedRequest, res) => {
    const p = rewriteSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    const signal = abortOnClose(res);
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(404).json({ message: "Compte introuvable" });
    const credit = await reserveAiCredit(user.id);
    if (!credit.ok) return res.status(429).json({ message: AI_LIMIT_MESSAGE });

    await sendStream(res, credit, signal, streamContentRewrite({
      channel: p.data.channel as Channel, format: p.data.format as ContentFormat,
      action: p.data.action, text: p.data.text, voice: voiceOf(user), signal,
    }), {
      failed: "La retouche a échoué, réessayez dans un instant.",
      unavailable: "Le Studio contenu n'est pas disponible pour le moment. Réessayez plus tard.",
    });
  });

  // Carrousel en images : structure le texte en slides + génère 1 fond IA (hybride).
  app.post("/api/content/slides", requireAuth, async (req: AuthedRequest, res) => {
    const p = slidesSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));

    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(404).json({ message: "Compte introuvable" });
    const credit = await reserveAiCredit(user.id);
    if (!credit.ok) return res.status(429).json({ message: AI_LIMIT_MESSAGE });

    const [deck, background] = await Promise.all([
      structureCarouselSlides(p.data.text),
      generateBackgroundImage(buildBackgroundPrompt(p.data.topic, { specialties: user.specialties, marketingTone: user.marketingTone })),
    ]);
    if (!deck.generated && !background) await credit.refund();
    res.json({ slides: deck.slides, caption: deck.caption, hashtags: deck.hashtags, background });
  });

  // Bibliothèque « Mes contenus ».
  app.get("/api/content/posts", requireAuth, async (req: AuthedRequest, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    res.json(await storage.listContentPosts(req.userId!, status));
  });
  app.post("/api/content/posts", requireAuth, async (req: AuthedRequest, res) => {
    const p = savePostSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    const post = await storage.createContentPost({ userId: req.userId!, ...p.data, theme: p.data.theme ?? null });
    res.json(post);
  });
  // Fond d'image d'un carrousel, servi à la demande. La liste ne le renvoie plus :
  // c'est un LONGTEXT de plusieurs Mo par post, qui faisait exploser /api/content/posts.
  app.get("/api/content/posts/:id/background", requireAuth, async (req: AuthedRequest, res) => {
    const row = await storage.getContentPostBackground(Number(req.params.id));
    if (!row || row.userId !== req.userId) return res.status(404).json({ message: "Contenu introuvable" });
    res.json({ backgroundImage: row.backgroundImage ?? null });
  });

  app.patch("/api/content/posts/:id", requireAuth, async (req: AuthedRequest, res) => {
    const existing = await storage.getContentPost(Number(req.params.id));
    if (!existing || existing.userId !== req.userId) return res.status(404).json({ message: "Contenu introuvable" });
    const p = patchPostSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    const patch = p.data;
    // Marquer « Publié » garde la date prévue quand elle est passée ; sinon c'est aujourd'hui.
    if (patch.status === "publie" && patch.publishedAt === undefined && existing.publishedAt && existing.publishedAt <= Date.now()) {
      patch.publishedAt = existing.publishedAt;
    }
    // Un jour de marge : la date vient du navigateur, à midi heure locale.
    if ((patch.status ?? existing.status) === "publie" && patch.publishedAt && patch.publishedAt > Date.now() + 86_400_000) {
      return res.status(400).json({ message: "Un contenu publié ne peut pas porter une date à venir." });
    }
    res.json(await storage.updateContentPost(existing.id, patch));
  });
  app.delete("/api/content/posts/:id", requireAuth, async (req: AuthedRequest, res) => {
    const existing = await storage.getContentPost(Number(req.params.id));
    if (!existing || existing.userId !== req.userId) return res.status(404).json({ message: "Contenu introuvable" });
    await storage.deleteContentPost(existing.id);
    res.json({ ok: true });
  });

  // Profil « Ma voix » (ton + audience).
  app.get("/api/content/profile", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(404).json({ message: "Compte introuvable" });
    res.json({ marketingTone: user.marketingTone ?? null, marketingAudience: user.marketingAudience ?? null, introSeen: !!user.studioIntroSeenAt });
  });
  app.put("/api/content/profile", requireAuth, async (req: AuthedRequest, res) => {
    const p = profileSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, LABELS));
    await storage.updateUserMarketing(req.userId!, {
      marketingTone: p.data.marketingTone ?? null,
      marketingAudience: p.data.marketingAudience ?? null,
    });
    res.json({ ok: true });
  });

  // Onboarding — marque le bandeau d'intro du Studio comme vu (1re fois).
  app.post("/api/content/intro-seen", requireAuth, async (req: AuthedRequest, res) => {
    await storage.markStudioIntroSeen(req.userId!);
    res.json({ ok: true });
  });
}
