/**
 * server/naturobot.ts — fonctions pures de la discussion Naturobot (sources, avis,
 * extraits de recherche). Aucune dépendance Express/DB : testées unitairement.
 */

import { clientContextLines } from "@shared/naturobot";
import type { Client } from "@shared/schema";

/** Bloc « fiche cliente » ajouté au contexte de l'IA. */
export const buildClientContext = (c: Client): string =>
  `Fiche de la cliente concernée (confidentiel, à prendre en compte) :\n${clientContextLines(c).map((l) => `- ${l}`).join("\n")}`;

/**
 * Texte à chercher dans les supports de cours. « Et pour les enfants ? » ne veut rien dire seul : une
 * relance courte emporte la question précédente. `null` quand il n'y a rien à chercher (« Bonjour »).
 */
export function ragQuery(prior: Array<{ role: string; content: string }>, message: string): string | null {
  if (message.length >= 80) return message;
  const previous = [...prior].reverse().find((m) => m.role === "user")?.content;
  if (previous) return `${previous.slice(0, 300)}\n${message}`;
  return message.length < 15 ? null : message;
}

/** Coupe à `maxBytes` octets sans casser un caractère : la colonne MySQL en accepte 65 535. */
export function truncateUtf8(text: string, maxBytes = 60_000): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  while ((bytes[end] & 0xc0) === 0x80) end--;
  return bytes.toString("utf8", 0, end);
}

export const NATUROBOT_FEEDBACK_EVENT = "naturobot_feedback";

export type FeedbackValue = 1 | -1 | 0;
export interface ChatSource { title: string; excerpt: string }

/**
 * Sources affichées sous une réponse : un document par entrée, avec le passage
 * réellement transmis au modèle (le premier extrait retenu pour ce document).
 */
export function buildSources(
  retrieved: Array<{ content: string; documentId: number }>,
  docs: Array<{ id: number; title: string }>,
  maxExcerpt = 400,
): ChatSource[] {
  const out: ChatSource[] = [];
  const seen = new Set<number>();
  for (const r of retrieved) {
    if (seen.has(r.documentId)) continue;
    const doc = docs.find((d) => d.id === r.documentId);
    if (!doc) continue;
    seen.add(r.documentId);
    const text = r.content.replace(/\s+/g, " ").trim();
    out.push({ title: doc.title, excerpt: text.length > maxExcerpt ? `${text.slice(0, maxExcerpt).trimEnd()}…` : text });
  }
  return out;
}

/** Dernier avis connu par message (1, -1) ; un avis 0 annule le précédent. */
export function feedbackByMessage(events: Array<{ metadata: string | null }>): Record<number, 1 | -1> {
  const map: Record<number, 1 | -1> = {};
  for (const e of events) {
    let m: any;
    try { m = e.metadata ? JSON.parse(e.metadata) : null; } catch { continue; }
    const id = Number(m?.messageId);
    if (!Number.isInteger(id)) continue;
    if (m.value === 1 || m.value === -1) map[id] = m.value;
    else delete map[id];
  }
  return map;
}

export interface NegativeFeedback { messageId: number; question: string; answer: string; createdAt: number }

/** Bilan des avis pour l'administration. `events` va du plus récent au plus ancien : le premier vu par message compte. */
export function reviewFeedback(events: Array<{ metadata: string | null; createdAt: number }>): { negative: NegativeFeedback[]; total: number } {
  const seen = new Set<number>();
  const negative: NegativeFeedback[] = [];
  let total = 0;
  for (const e of events) {
    let m: any;
    try { m = JSON.parse(e.metadata || "{}"); } catch { continue; }
    const id = Number(m.messageId);
    if (!Number.isInteger(id) || seen.has(id)) continue;
    seen.add(id);
    if (m.value !== 1 && m.value !== -1) continue; // avis annulé
    total++;
    if (m.value === -1) negative.push({ messageId: id, question: String(m.question ?? ""), answer: String(m.answer ?? ""), createdAt: e.createdAt });
  }
  return { negative, total };
}

/** Extrait centré sur la première occurrence de `q` (insensible à la casse). */
export function searchSnippet(content: string, q: string, radius = 60): string {
  const text = content.replace(/\s+/g, " ").trim();
  const i = text.toLowerCase().indexOf(q.trim().toLowerCase());
  if (i < 0) return text.length > radius * 2 ? `${text.slice(0, radius * 2).trimEnd()}…` : text;
  const start = Math.max(0, i - radius);
  const end = Math.min(text.length, i + q.trim().length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}
