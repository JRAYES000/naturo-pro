import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, requireAdmin, type AuthedRequest } from "../auth";
import { extractText } from "../pdf";
import { chunkText, embedTexts, invalidateVectorCache } from "../rag";
import { errorSummary } from "../errors";
import { NATUROBOT_FEEDBACK_EVENT, reviewFeedback } from "../naturobot";
import { zodMessage } from "../zod-message";

const MAX_BASE64 = 28_000_000; // ~20 Mo de fichier (base64 ≈ ×1,34)
const instrSchema = z.object({ instructions: z.string().max(20000) });
const docSchema = z.object({
  title: z.string().min(1).max(255),
  filename: z.string().max(255).nullable().optional(),
  mimeType: z.string().max(127).nullable().optional(),
  dataBase64: z.string().max(MAX_BASE64).optional(),
  text: z.string().max(2_000_000).optional(),
  folder: z.string().max(255).nullable().optional(), // rangement (arborescence Google Drive)
});

export function registerAssistantAdminRoutes(app: Express): void {
  app.get("/api/admin/assistant/instructions", requireAuth, requireAdmin, async (_req, res) => {
    res.json({ instructions: await storage.getAssistantInstructions() });
  });
  app.put("/api/admin/assistant/instructions", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const p = instrSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, { instructions: "Consignes" }));
    await storage.setAssistantInstructions(p.data.instructions);
    res.json({ ok: true });
  });
  app.get("/api/admin/assistant/documents", requireAuth, requireAdmin, async (_req, res) => {
    res.json(await storage.listKbDocuments());
  });
  app.post("/api/admin/assistant/documents", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const p = docSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json(zodMessage(p.error, { folder: "Dossier", dataBase64: "Fichier" }));
    const { title, filename, mimeType, dataBase64, text, folder } = p.data;
    if (!text && !dataBase64) return res.status(400).json({ message: "Fournir un texte ou un fichier." });
    const file = { title, filename: filename ?? null, mimeType: mimeType ?? null, folder: folder ?? null };
    // Un support refusé reste dans la liste, avec la raison.
    const refuse = async (status: number, message: string, charCount = 0) => {
      const doc = await storage.createKbDocument({ ...file, charCount, status: "error", error: message });
      return res.status(status).json({ message, document: doc });
    };

    let raw = text ?? "";
    if (!raw) {
      try {
        raw = await extractText(Buffer.from(dataBase64!, "base64"), file.mimeType, filename ?? title);
      } catch (e) {
        console.error("[kb] lecture", errorSummary(e));
        return refuse(422, "Aucun texte lisible dans ce fichier. S'il est scanné, copiez-collez plutôt le texte.");
      }
    }
    const chunks = chunkText(raw);
    if (!chunks.length) return refuse(422, "Ce support ne contient aucun texte.");

    let vectors: number[][];
    try {
      vectors = await embedTexts(chunks);
    } catch (e) {
      console.error("[kb] indexation", errorSummary(e));
      return refuse(502, "L'indexation a échoué. Supprimez ce support, puis ajoutez-le de nouveau.", raw.length);
    }

    // « Prêt » seulement quand tous les passages sont enregistrés.
    const doc = await storage.createKbDocument({ ...file, charCount: raw.length, status: "processing", error: null });
    try {
      await storage.insertKbChunks(chunks.map((c, i) => ({ documentId: doc.id, chunkIndex: i, content: c, embedding: JSON.stringify(vectors[i]) })));
      const ready = await storage.updateKbDocument(doc.id, { status: "ready", error: null });
      invalidateVectorCache();
      res.json({ document: ready, chunks: chunks.length });
    } catch (e) {
      console.error("[kb] enregistrement", errorSummary(e));
      const message = "L'enregistrement a échoué. Supprimez ce support, puis ajoutez-le de nouveau.";
      await storage.deleteKbChunks(doc.id);
      await storage.updateKbDocument(doc.id, { status: "error", error: message });
      res.status(500).json({ message });
    }
  });
  app.delete("/api/admin/assistant/documents/:id", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    await storage.deleteKbDocument(Number(req.params.id));
    invalidateVectorCache();
    res.json({ ok: true });
  });

  // Réponses Naturobot jugées décevantes (dernier avis « pouce bas » par réponse).
  app.get("/api/admin/assistant/feedback", requireAuth, requireAdmin, async (_req, res) => {
    const { negative, total } = reviewFeedback(await storage.listAnalyticsEventsByName(NATUROBOT_FEEDBACK_EVENT, 500));
    res.json({ negative: negative.slice(0, 30), negativeTotal: negative.length, total });
  });
}
