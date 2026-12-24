/**
 * server/routes/programmes.ts — domaine Programmes d'hygiène de vie
 *
 * CRUD + génération PDF (PDFKit, même librairie que les factures).
 * Ownership : toutes les mutations vérifient que le programme appartient au user connecté.
 */

import type { Express } from "express";
import { z } from "zod";
import PDFDocument from "pdfkit";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { APP_TZ } from "../timezone";
import { contentDisposition } from "../content-disposition";
import { invoiceFonts } from "../einvoicing/fonts";
import { errorSummary } from "../errors";
import { pdfText } from "../pdf-text";
import { programStages, type ProgramSection, type ProgramStage } from "../portal";
import { validationMessage } from "../validation-message";

// ── Schéma d'une section de programme ────────────────────────────────────────
const programSectionSchema = z.object({
  section: z.string().min(1).max(255),
  items: z.array(z.string().min(1).max(2000)),
  // Lot 3a — programme par étapes : durée de la section en jours (vide = tout du long).
  durationDays: z.number().int().min(1).max(365).nullable().optional(),
});
const startDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

const programContentSchema = z.array(programSectionSchema);

// ── Schéma de création ────────────────────────────────────────────────────────
const createProgramSchema = z.object({
  title: z.string().min(1).max(255),
  clientId: z.number().int().positive().optional().nullable(),
  appointmentId: z.number().int().positive().optional().nullable(),
  content: programContentSchema.default([]),
  status: z.enum(["draft", "sent"]).default("draft"),
  startDate: startDateSchema,
});

// ── Schéma de modification ────────────────────────────────────────────────────
const patchProgramSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  clientId: z.number().int().positive().nullable().optional(),
  appointmentId: z.number().int().positive().nullable().optional(),
  content: programContentSchema.optional(),
  status: z.enum(["draft", "sent"]).optional(),
  startDate: startDateSchema,
}).strict();

// ── Helpers PDF ───────────────────────────────────────────────────────────────
const COLOR_GREEN  = "#1b4332";
const COLOR_ACCENT = "#186749";
const COLOR_BG     = "#f7faf9";
const COLOR_HEADER = "#e3f1ea";
const COLOR_BORDER = "#d6e0dc";
const COLOR_TEXT   = "#1a1a1a";
const COLOR_MUTED  = "#5b6a66";

function formatDateLocalFR(ms: number): string {
  return new Date(ms).toLocaleDateString("fr-FR", {
    day: "2-digit", month: "long", year: "numeric",
    timeZone: APP_TZ,
  });
}

/** « 2026-10-01 » → « 1er octobre ». Une date civile n'a pas de fuseau. */
function civilDay(day: string, withMonth: boolean, withYear = false): string {
  const d = new Date(`${day}T12:00:00Z`);
  const n = d.getUTCDate();
  const rest = withMonth ? ` ${d.toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })}${withYear ? ` ${d.getUTCFullYear()}` : ""}` : "";
  return `${n === 1 ? "1er" : n}${rest}`;
}

/** « Du 1er au 7 octobre », « Du 28 décembre 2026 au 3 janvier 2027 ». */
export function periodText(start: string, end: string, withYear = false): string {
  if (start === end) return `Le ${civilDay(start, true, withYear)}`;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `Du ${civilDay(start, start.slice(0, 7) !== end.slice(0, 7), !sameYear)} au ${civilDay(end, true, withYear || !sameYear)}`;
}

/** Durée d'une étape, avec ses dates quand le programme a un début. Vide pour des conseils sans durée. */
export function stageText(stage: Pick<ProgramStage, "durationDays" | "start" | "end">): string {
  const days = stage.durationDays && stage.durationDays > 0 ? Math.floor(stage.durationDays) : 0;
  if (!days) return "";
  const duration = `${days} jour${days > 1 ? "s" : ""}`;
  return stage.start && stage.end ? `${periodText(stage.start, stage.end)} (${duration})` : `Pendant ${duration}`;
}

// Exporté : réutilisé par compte-rendu.ts (action 14) avec un bandeau différent.
export async function generateProgramPdf(opts: {
  title: string;
  content: ProgramSection[];
  createdAt: number;
  clientName?: string | null;
  practitionerName: string;
  bannerTitle?: string;
  startDate?: string | null;
}): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, info: { Title: opts.title, Author: opts.practitionerName } });
      const chunks: Buffer[] = [];
      doc.on("data", (c) => chunks.push(c as Buffer));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const fonts = invoiceFonts();
      doc.registerFont("Regular", fonts.regular);
      doc.registerFont("Bold", fonts.bold);
      const regular = (size: number) => doc.font("Regular").fontSize(size);
      const bold = (size: number) => doc.font("Bold").fontSize(size);

      const { left: leftX, right, top } = doc.page.margins;
      const pageWidth = doc.page.width - leftX - right;
      const bottom = doc.page.height - doc.page.margins.bottom - 10; // le pied de page s'écrit dessous
      const practitioner = pdfText(opts.practitionerName);
      const title = pdfText(opts.title);

      // ── Bandeau vert ──
      doc.rect(0, 0, doc.page.width, 80).fill(COLOR_GREEN);
      bold(20).fillColor("#ffffff").text(opts.bannerTitle ?? "Programme d'hygiène de vie", leftX, 18, { width: pageWidth });
      regular(11).text(practitioner, leftX, 48, { width: pageWidth, height: 16, ellipsis: true });

      // ── Titre + méta ──
      let y = 100;
      bold(16).fillColor(COLOR_GREEN).text(title, leftX, y, { width: pageWidth });
      y = doc.y + 6;

      const stages = programStages(opts.content, opts.startDate);
      const dated = stages.filter((s) => s.start && s.end);
      const meta = [`Établi le ${formatDateLocalFR(opts.createdAt)}`];
      if (opts.clientName) meta.push(`Pour : ${pdfText(opts.clientName)}`);
      if (dated.length) meta.push(`Programme : ${periodText(dated[0].start!, dated[dated.length - 1].end!, true).replace(/^\w/, (c) => c.toLowerCase())}`);
      regular(10).fillColor(COLOR_MUTED).text(meta.join("   •   "), leftX, y, { width: pageWidth });
      y = doc.y + 8;
      doc.rect(leftX, y, pageWidth, 1).fill(COLOR_BORDER);
      y += 16;

      const textWidth = pageWidth - 28;
      const itemHeight = (text: string) => regular(10).heightOfString(text, { width: textWidth }) + 10;
      const newPage = () => { doc.addPage(); y = top; };

      // ── Sections ──
      for (const stage of stages) {
        const name = pdfText(stage.section);
        const when = stageText(stage);
        const items = stage.items.map((it) => pdfText(it).replace(/^[•-]\s+/, "")).filter(Boolean).map((it) => `•  ${it}`);

        const nameHeight = bold(12).heightOfString(name, { width: pageWidth - 24 });
        const headHeight = nameHeight + (when ? 15 : 0) + 12;
        // Un titre ne reste pas seul en bas de page, séparé de son premier conseil.
        if (y + headHeight + (items[0] ? Math.min(itemHeight(items[0]), 120) : 0) > bottom) newPage();

        doc.rect(leftX, y, pageWidth, headHeight).fill(COLOR_HEADER);
        doc.rect(leftX, y, 4, headHeight).fill(COLOR_ACCENT);
        bold(12).fillColor(COLOR_GREEN).text(name, leftX + 12, y + 6, { width: pageWidth - 24 });
        if (when) regular(9.5).fillColor(COLOR_MUTED).text(when, leftX + 12, y + 6 + nameHeight, { width: pageWidth - 24 });
        y += headHeight + 3;

        for (const item of items) {
          const height = itemHeight(item);
          if (height > bottom - top) {
            // Plus long qu'une page : sans fond, il se coupe où il faut.
            regular(10).fillColor(COLOR_TEXT).text(item, leftX + 14, y + 5, { width: textWidth });
            y = doc.y + 8;
            continue;
          }
          if (y + height > bottom) newPage();
          doc.rect(leftX, y, pageWidth, height).fill(COLOR_BG);
          regular(10).fillColor(COLOR_TEXT).text(item, leftX + 14, y + 5, { width: textWidth });
          y += height + 2;
        }
        y += 12;
      }

      if (opts.content.length === 0) {
        regular(10).fillColor(COLOR_MUTED).text("Aucune section dans ce programme.", leftX, y);
      }

      // ── Pied de page, sur toutes les pages ──
      const { start, count } = doc.bufferedPageRange();
      for (let i = start; i < start + count; i++) {
        doc.switchToPage(i);
        doc.page.margins.bottom = 0; // sinon écrire sous la marge ouvre une page de plus
        const page = count > 1 ? `   •   Page ${i - start + 1} sur ${count}` : "";
        regular(8).fillColor(COLOR_MUTED).text(`${practitioner}${page}`, leftX, doc.page.height - 38, { width: pageWidth, align: "center", lineBreak: false });
      }

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────

export function registerProgrammeRoutes(app: Express): void {

  // GET /api/programmes?clientId=
  app.get("/api/programmes", requireAuth, async (req: AuthedRequest, res) => {
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;
    const list = await storage.listPrograms(req.userId!, clientId);
    res.json(list);
  });

  // GET /api/programmes/:id
  app.get("/api/programmes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const prog = await storage.getProgram(Number(req.params.id));
    if (!prog || prog.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(prog);
  });

  // Lot 5 (QC Programme) — même contrôle d'appartenance du client que sur la
  // génération PDF : un clientId inexistant ou d'une autre praticienne était
  // accepté sans erreur à la création comme à la modification.
  async function clientInvalide(req: AuthedRequest, clientId: number | null | undefined): Promise<boolean> {
    if (clientId == null) return false;
    const c = await storage.getClient(clientId);
    return !c || c.userId !== req.userId;
  }
  async function rendezVousInvalide(req: AuthedRequest, appointmentId: number | null | undefined): Promise<boolean> {
    if (appointmentId == null) return false;
    const a = await storage.getAppointment(appointmentId);
    return !a || a.userId !== req.userId;
  }

  // POST /api/programmes
  app.post("/api/programmes", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = createProgramSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: validationMessage(parsed.error), errors: parsed.error.errors });
    if (await clientInvalide(req, parsed.data.clientId)) return res.status(400).json({ message: "Client invalide" });
    if (await rendezVousInvalide(req, parsed.data.appointmentId)) return res.status(400).json({ message: "Rendez-vous introuvable." });
    const { content, ...rest } = parsed.data;
    const prog = await storage.createProgram({
      ...rest,
      userId: req.userId!,
      content: JSON.stringify(content),
    });
    res.json(prog);
  });

  // PATCH /api/programmes/:id
  app.patch("/api/programmes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const prog = await storage.getProgram(id);
    if (!prog || prog.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = patchProgramSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: validationMessage(parsed.error), errors: parsed.error.errors });
    if (await clientInvalide(req, parsed.data.clientId)) return res.status(400).json({ message: "Client invalide" });
    if (await rendezVousInvalide(req, parsed.data.appointmentId)) return res.status(400).json({ message: "Rendez-vous introuvable." });
    const { content, ...rest } = parsed.data;
    // Les relevés remplis par la première cliente restent attachés au programme.
    if (prog.clientId && rest.clientId !== undefined && rest.clientId !== prog.clientId && (await storage.listProgramCheckins(id)).length > 0) {
      return res.status(409).json({
        message: "Ce programme contient déjà les relevés d'une cliente. Dupliquez-le pour en faire profiter une autre.",
        code: "PROGRAM_HAS_CHECKINS",
      });
    }
    const patch: Record<string, unknown> = { ...rest };
    if (content !== undefined) patch.content = JSON.stringify(content);
    const updated = await storage.updateProgram(id, patch as any);
    res.json(updated);
  });

  // DELETE /api/programmes/:id
  app.delete("/api/programmes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const prog = await storage.getProgram(id);
    if (!prog || prog.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    await storage.deleteProgram(id);
    res.json({ ok: true });
  });

  // GET /api/programmes/:id/pdf
  app.get("/api/programmes/:id/pdf", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const prog = await storage.getProgram(Number(req.params.id));
      if (!prog || prog.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });

      const user = await storage.getUserById(req.userId!);
      if (!user) return res.status(404).json({ message: "Utilisateur introuvable" });

      let clientName: string | null = null;
      if (prog.clientId) {
        const client = await storage.getClient(prog.clientId);
        // Contrôle de propriété : sans lui, un clientId pointant vers la fiche d'une
        // autre praticienne faisait imprimer SON nom sur le PDF — de quoi énumérer les
        // carnets clients de l'instance, un nom par document généré.
        if (client && client.userId === req.userId) {
          clientName = `${client.firstName} ${client.lastName}`.trim();
        }
      }

      let content: ProgramSection[] = [];
      try {
        content = JSON.parse(prog.content || "[]");
      } catch {
        content = [];
      }

      const pdf = await generateProgramPdf({
        title: prog.title,
        content,
        createdAt: prog.createdAt,
        clientName,
        practitionerName: user.name,
        startDate: prog.startDate,
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", contentDisposition("inline", `${prog.title.slice(0, 80)}.pdf`));
      res.send(pdf);
    } catch (e: any) {
      console.error("[programme pdf]", errorSummary(e));
      res.status(500).json({ message: "Le PDF n'a pas pu être créé, réessayez dans un instant." });
    }
  });
}
