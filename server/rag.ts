import { providerPrivacy } from "./mistral";
import { storage } from "./storage";

export const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 120;
const EMBED_MODEL = "mistralai/mistral-embed-2312"; // même modèle/espace vectoriel que l'historique « mistral-embed » (1024 dim), routé via OpenRouter
const EMBED_BATCH = 64; // chunks par requête embeddings (≤ 96, limite OpenRouter par requête)

export function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= CHUNK_SIZE) return clean ? [clean] : [];
  const chunks: string[] = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(i + CHUNK_SIZE, clean.length);
    if (end < clean.length) {
      const slice = clean.slice(i, end);
      const br = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "), slice.lastIndexOf("\n"));
      if (br > CHUNK_SIZE * 0.5) end = i + br + 1;
    }
    chunks.push(clean.slice(i, end).trim());
    if (end >= clean.length) break;
    i = end - CHUNK_OVERLAP;
  }
  return chunks.filter(Boolean);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Produit scalaire normalisé quand la norme du vecteur stocké est déjà connue. */
function cosineAvecNorme(q: number[], v: number[], normeV: number, normeQ: number): number {
  if (normeV === 0 || normeQ === 0) return 0;
  let dot = 0;
  for (let i = 0; i < q.length; i++) dot += q[i] * v[i];
  return dot / (normeV * normeQ);
}

function norme(v: number[]): number {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  return Math.sqrt(n);
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY manquante");
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const res = await fetch("https://openrouter.ai/api/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": process.env.PUBLIC_URL || "https://app.ecole-naturo.fr",
        "X-Title": "Naturo Pro",
      },
      body: JSON.stringify({ model: EMBED_MODEL, input: batch, ...providerPrivacy() }),
      // `fetch` (Node) n'a aucun timeout par défaut : sans ça, un upstream qui pend
      // immobilise la requête Express et un slot du pool MySQL indéfiniment.
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Embeddings OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data: any = await res.json();
    const vecs = [...data.data].sort((x: any, y: any) => x.index - y.index).map((d: any) => d.embedding as number[]);
    if (vecs.length !== batch.length) throw new Error(`Embeddings OpenRouter : ${vecs.length} vecteurs reçus pour ${batch.length} passages`);
    out.push(...vecs);
  }
  return out;
}

// Cache mémoire des vecteurs, avec leur norme précalculée.
//
// ponytail: tout tient en RAM et chaque question trie l'ensemble. Suffisant tant que la
// base de connaissances reste de l'ordre du millier de chunks ; au-delà, passer à un
// index vectoriel (pgvector, sqlite-vec) plutôt que d'optimiser cette boucle.
type ChunkCache = { id: number; documentId: number; content: string; vec: number[]; norme: number };
let cache: ChunkCache[] | null = null;
// La PROMESSE est mémorisée, pas seulement le résultat : deux questions simultanées sur
// un cache froid déclenchaient deux chargements complets et deux parsings JSON.
let chargement: Promise<ChunkCache[]> | null = null;

// Un chargement commencé avant l'ajout d'un support ne doit pas être gardé après : il l'ignore.
let version = 0;

export function invalidateVectorCache() { cache = null; chargement = null; version++; }

async function loadCache(): Promise<ChunkCache[]> {
  if (cache) return cache;
  if (chargement) return chargement;
  const depart = version;
  const enCours = (async () => {
    const rows = await storage.listAllKbChunks();
    const lus = rows.map((r) => {
      const vec = JSON.parse(r.embedding) as number[];
      return { id: r.id, documentId: r.documentId, content: r.content, vec, norme: norme(vec) };
    });
    if (version === depart) cache = lus;
    return lus;
  })().finally(() => { if (chargement === enCours) chargement = null; });
  chargement = enCours;
  return enCours;
}

export interface RetrievedChunk { content: string; documentId: number; score: number; }
export async function retrieveRelevantChunks(question: string, topK = 5): Promise<RetrievedChunk[]> {
  const all = await loadCache();
  if (all.length === 0) return [];
  const [qVec] = await embedTexts([question]);
  const normeQ = norme(qVec);
  return all
    .map((c) => ({ content: c.content, documentId: c.documentId, score: cosineAvecNorme(qVec, c.vec, c.norme, normeQ) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter((c) => c.score > 0.2);
}
