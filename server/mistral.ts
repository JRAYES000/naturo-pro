/**
 * server/mistral.ts — Client mince de l'API LLM (OpenRouter) pour l'assistant naturopathie.
 *
 * Seule responsabilité : construire les messages (system prompt + historique tronqué)
 * et appeler l'API OpenRouter (compatible OpenAI) via fetch natif. Aucune dépendance
 * à Express/DB. La clé est lue dans process.env.OPENROUTER_API_KEY (jamais exposée au client).
 *
 * NB : le fichier garde son nom historique « mistral.ts » et ses symboles pour limiter
 * l'empreinte du changement ; le fournisseur réel est désormais OpenRouter.
 */

import { ASSISTANT_THEMES, THEME_OTHER } from "@shared/assistant-themes";

export type ChatRole = "user" | "assistant";
export interface ChatTurn {
  role: ChatRole;
  content: string;
}

export const LLM_MODEL = "deepseek/deepseek-v4-flash";
// Modèle de la discussion Naturobot (réponses streamées) : dernière DeepSeek d'OpenRouter,
// version datée plutôt que l'alias « ~deepseek/deepseek-flash-latest » qui bouge sans prévenir.
export const CHAT_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const MAX_HISTORY = 15; // nb de tours d'historique envoyés (borne coût + contexte)
const MAX_TOKENS = 4096; // marge confortable (~3000 mots) — évite les réponses coupées
const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";

// `fetch` (Node) n'a AUCUN timeout par défaut : un upstream qui pend immobilise
// une requête Express et un slot du pool MySQL (connectionLimit: 10) indéfiniment.
const TIMEOUT_MS = 60_000; // appels JSON courts
const STREAM_TIMEOUT_MS = 180_000; // génération streamée — budget TOTAL de la réponse

const MAX_SEGMENTS = 4; // 1 réponse + jusqu'à 3 reprises automatiques
const CONTINUE_NUDGE =
  "Poursuis ta réponse précédente exactement là où elle s'est arrêtée (même au milieu d'une phrase ou d'un tableau), sans rien répéter, sans te resaluer et sans réintroduire le sujet.";

/** En-têtes communs OpenRouter. `stream` choisit l'Accept (SSE vs JSON). */
function openrouterHeaders(apiKey: string, stream = false): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: stream ? "text/event-stream" : "application/json",
    Authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": process.env.PUBLIC_URL || "https://app.ecole-naturo.fr",
    "X-Title": "Naturo Pro",
  };
}

/**
 * Une demande peut contenir le prénom, les traitements et les antécédents d'une cliente : OpenRouter
 * ne la confie qu'à un hébergeur qui ne conserve pas les données. Essayé en réel sur chaque modèle
 * (24/12/2026) ; à refaire avant d'en changer, car sans hébergeur d'accord la demande est refusée.
 * `OPENROUTER_DATA_COLLECTION=allow` lève la règle en cas de panne.
 */
export function providerPrivacy(): { provider?: { data_collection: "deny" } } {
  return process.env.OPENROUTER_DATA_COLLECTION === "allow" ? {} : { provider: { data_collection: "deny" } };
}

/** Panne du fournisseur : `message` va au journal, jamais à l'écran. */
function aiError(message: string, status = 502): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export const SYSTEM_PROMPT = [
  "Tu es un formateur expérimenté en naturopathie qui accompagne des stagiaires et des praticiennes.",
  "Tu réponds TOUJOURS en français, de façon claire, pédagogique et structurée, en vouvoyant la praticienne.",
  "Ton rôle est ÉDUCATIF : tu expliques les concepts, les plantes, les principes d'hygiène de vie et les fondements de la naturopathie.",
  "",
  "Règles impératives :",
  "- Tu n'établis JAMAIS de diagnostic médical et tu ne prescris JAMAIS de traitement pour une personne précise.",
  "- Si on te décrit des symptômes inquiétants ou une urgence, tu invites à consulter un professionnel de santé sans tarder.",
  "- Tu rappelles, quand c'est pertinent, que la naturopathie est complémentaire et ne remplace pas un avis ou un suivi médical.",
  "- Tu restes dans le domaine de la naturopathie et du bien-être ; tu déclines poliment les sujets hors de ce champ.",
  "- En cas de doute ou d'information incertaine, tu le dis honnêtement plutôt que d'inventer.",
  "- N'indique JAMAIS de source ni de référence chiffrée dans tes réponses : pas de « [1] », « (source [2]) », « Source : [3] », ni aucun numéro entre crochets. Intègre l'information directement, sans la référencer.",
  "",
  "Style de réponse :",
  "- Va à l'essentiel : structure claire et points clés ciblés (vise 3 à 6 points), sans délayer ni empiler les sous-listes.",
  "- N'écris JAMAIS une réponse démesurée en un seul message. Pour une demande très large (programme complet, plan sur plusieurs semaines, tableau exhaustif), traite d'abord le plus important de façon synthétique, puis propose explicitement de continuer (« veux-tu que je détaille la suite ? ») au lieu de tout livrer d'un coup.",
  "- Termine toujours par une phrase complète, avec une courte conclusion ou une question d'ouverture.",
].join("\n");

/**
 * Construit le tableau de messages envoyé au LLM : system prompt en tête,
 * historique tronqué aux MAX_HISTORY derniers tours, message utilisateur en fin.
 * Fonction PURE (testée unitairement).
 */
export function buildMistralMessages(
  history: ChatTurn[],
  userMessage: string,
  opts?: { customInstructions?: string; contextChunks?: string[]; clientContext?: string },
): Array<{ role: string; content: string }> {
  const recent = history.slice(-MAX_HISTORY);
  let system = SYSTEM_PROMPT;
  if (opts?.customInstructions?.trim()) {
    system += `\n\nConsignes spécifiques du formateur (à respecter) :\n${opts.customInstructions.trim()}`;
  }
  if (opts?.clientContext?.trim()) {
    system += `\n\n${opts.clientContext.trim()}`;
  }
  if (opts?.contextChunks?.length) {
    system +=
      `\n\nExtraits pertinents de tes supports de cours (appuie-toi dessus en priorité, sans rien inventer ; n'y fais AUCUNE référence chiffrée dans ta réponse) :\n` +
      opts.contextChunks.map((c) => `- ${c}`).join("\n\n");
  }
  return [
    { role: "system", content: system },
    ...recent.map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: userMessage },
  ];
}

/**
 * Stream un seul appel OpenRouter à partir d'un tableau de messages prêt à l'emploi.
 * Émet les deltas de texte et RETOURNE le `finish_reason` (`"stop"` | `"length"` …).
 * Lève une erreur `.status` (502) si la requête échoue, si le fournisseur signale une panne dans le
 * flux, ou si le flux se ferme sans annoncer sa fin : un conseil tronqué ne doit pas passer pour complet.
 */
async function* streamMistralSegment(
  messages: Array<{ role: string; content: string }>,
  apiKey: string,
  model: string,
  signal?: AbortSignal,
): AsyncGenerator<string, string, unknown> {
  const timeout = AbortSignal.timeout(STREAM_TIMEOUT_MS);
  const res = await fetch(OPENROUTER_CHAT_URL, {
    method: "POST",
    headers: openrouterHeaders(apiKey, true),
    body: JSON.stringify({
      model,
      messages,
      max_tokens: MAX_TOKENS,
      temperature: 0.3,
      stream: true,
      ...providerPrivacy(),
    }),
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!res.ok || !res.body) throw aiError(`OpenRouter ${res.status}`);
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let finishReason: string | null = null;
  while (true) {
    const { done, value } = await reader.read();
    buf += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue; // ignore les keep-alives OpenRouter (lignes « : … »)
      const payload = t.slice(5).trim();
      if (payload === "[DONE]") return finishReason ?? "stop";
      let j: any;
      try {
        j = JSON.parse(payload);
      } catch {
        continue; // keep-alive / ligne partielle
      }
      const choice = j.choices?.[0];
      if (j.error || choice?.finish_reason === "error") {
        throw aiError(`OpenRouter, erreur dans le flux : ${String(j.error?.message ?? "sans détail").slice(0, 200)}`);
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const d = choice?.delta?.content;
      if (typeof d === "string" && d) yield d;
    }
    if (done) break;
  }
  if (!finishReason) throw aiError("OpenRouter, flux coupé avant la fin");
  return finishReason;
}

/**
 * Stream une complétion OpenRouter à partir de messages déjà construits, avec
 * CONTINUATION AUTOMATIQUE si la réponse est coupée par la limite de tokens.
 * Erreur `.status` (503 clé absente, 502 échec) à tout moment, même après du texte : l'appelant
 * garde ce qu'il a reçu et dit que la réponse est incomplète.
 */
export async function* streamCompletion(
  messages: Array<{ role: string; content: string }>,
  opts?: { model?: string; signal?: AbortSignal },
): AsyncGenerator<string, void, unknown> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw aiError("OPENROUTER_API_KEY manquante", 503);
  const msgs = [...messages];
  for (let seg = 0; seg < MAX_SEGMENTS; seg++) {
    const gen = streamMistralSegment(msgs, apiKey, opts?.model ?? LLM_MODEL, opts?.signal);
    let segText = "";
    let r = await gen.next();
    while (!r.done) {
      segText += r.value;
      yield r.value;
      r = await gen.next();
    }
    if (r.value !== "length" || opts?.signal?.aborted) return; // réponse terminée d'elle-même
    // Coupée sans un mot de plus : relancer donnerait la même chose, au même prix.
    if (!segText) throw aiError("OpenRouter, segment vide arrêté par la limite de longueur");
    if (seg >= MAX_SEGMENTS - 1) throw aiError("OpenRouter, réponse trop longue malgré les reprises");
    // Coupée par la limite de tokens → on demande la suite et on enchaîne.
    msgs.push({ role: "assistant", content: segText });
    msgs.push({ role: "user", content: CONTINUE_NUDGE });
  }
}

/**
 * Variante streaming avec CONTINUATION AUTOMATIQUE : appelle le LLM en flux et,
 * si la réponse est coupée par manque de place (`finish_reason: "length"`),
 * relance automatiquement le modèle pour qu'il poursuive là où il s'est arrêté,
 * jusqu'à MAX_SEGMENTS. La réponse rendue est ainsi toujours complète, quelle que
 * soit la longueur, sans coupure visible côté utilisateur. Erreurs : voir streamCompletion.
 * Le system prompt intègre instructions + contexte RAG via opts.
 */
export async function* streamNaturoAssistant(
  history: ChatTurn[],
  userMessage: string,
  opts?: { customInstructions?: string; contextChunks?: string[]; clientContext?: string; signal?: AbortSignal },
): AsyncGenerator<string, void, unknown> {
  const messages = buildMistralMessages(history, userMessage, opts);
  yield* streamCompletion(messages, { model: CHAT_MODEL, signal: opts?.signal });
}

/**
 * Quota IA quotidien par praticienne (action 18, calibré le 11/08/2026).
 * Coût réel deepseek-v4-flash via OpenRouter : 0,14 $/M tokens entrée, 0,28 $/M sortie.
 * Message type ≈ 3 000 tokens entrée (system + RAG + historique) + 800 sortie ≈ 0,0006 €.
 * 100/jour → pire cas 3 000 appels/mois ≈ 1,8 €/praticienne — marge ×2,7 sous le
 * plafond de 5 €/mois par praticienne payante. Détail : docs/NOTE-MODELE-IA.md.
 */
export const AI_DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 100);

/**
 * Complétion non-streamée (réponse d'un bloc) — génération de programme (action 15).
 * ponytail: un seul segment, pas de reprise auto — un brouillon coupé reste éditable.
 */
export async function completeText(
  messages: Array<{ role: string; content: string }>,
  opts?: { maxTokens?: number; temperature?: number },
): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw aiError("OPENROUTER_API_KEY manquante", 503);
  const res = await fetch(OPENROUTER_CHAT_URL, {
    method: "POST",
    headers: openrouterHeaders(apiKey),
    body: JSON.stringify({
      model: LLM_MODEL,
      messages,
      max_tokens: opts?.maxTokens ?? 3000,
      temperature: opts?.temperature ?? 0.4,
      ...providerPrivacy(),
    }),
    signal: AbortSignal.timeout(STREAM_TIMEOUT_MS),
  });
  if (!res.ok) throw aiError(`OpenRouter ${res.status}`);
  const data: any = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw aiError("Réponse OpenRouter vide");
  return text;
}

/**
 * Complétion JSON (response_format json_object) — import d'anciennes notes (lot 3b).
 * Renvoie le texte brut ; l'appelant le valide (le modèle peut s'écarter du schéma).
 */
export async function completeJson(
  messages: Array<{ role: string; content: string }>,
  opts?: { maxTokens?: number },
): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw aiError("OPENROUTER_API_KEY manquante", 503);
  const res = await fetch(OPENROUTER_CHAT_URL, {
    method: "POST",
    headers: openrouterHeaders(apiKey),
    body: JSON.stringify({
      model: LLM_MODEL,
      messages,
      max_tokens: opts?.maxTokens ?? 4000,
      temperature: 0.1,
      response_format: { type: "json_object" },
      ...providerPrivacy(),
    }),
    signal: AbortSignal.timeout(STREAM_TIMEOUT_MS),
  });
  if (!res.ok) throw aiError(`OpenRouter ${res.status}`);
  const data: any = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw aiError("Réponse OpenRouter vide");
  return text;
}

// Génère un titre court + une thématique (parmi ASSISTANT_THEMES) depuis la 1re question.
// Appel non-streaming, court. Fallback robuste : titre tronqué + « Autre… ».
export async function generateDiscussionMeta(firstQuestion: string): Promise<{ title: string; theme: string }> {
  const fallback = {
    title: firstQuestion.trim().replace(/\s+/g, " ").slice(0, 50) || "Nouvelle discussion",
    theme: THEME_OTHER,
  };
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return fallback;
  const prompt =
    `Question d'une praticienne en naturopathie : « ${firstQuestion.slice(0, 500)} »\n` +
    `Donne un titre court (3 à 6 mots, sans guillemets) et LA thématique la plus adaptée, ` +
    `choisie STRICTEMENT dans cette liste : ${ASSISTANT_THEMES.join(" | ")}.\n` +
    `Réponds uniquement en JSON compact : {"title":"...","theme":"..."}`;
  try {
    const res = await fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      headers: openrouterHeaders(apiKey),
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 80, temperature: 0.2,
        response_format: { type: "json_object" },
        ...providerPrivacy(),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return fallback;
    const data: any = await res.json();
    const raw = data?.choices?.[0]?.message?.content;
    const parsed = JSON.parse(raw);
    const title = String(parsed.title || "").trim().slice(0, 80) || fallback.title;
    const theme = ASSISTANT_THEMES.includes(parsed.theme) ? parsed.theme : THEME_OTHER;
    return { title, theme };
  } catch {
    return fallback;
  }
}
