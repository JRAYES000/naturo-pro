/**
 * server/routes/compte-rendu.ts — compte-rendu de consultation PDF (Lot 2, action 14)
 *
 * Génère un PDF client à partir d'une note de consultation existante, puis
 * l'envoie par email au client APRÈS validation de la praticienne : le PDF se
 * prévisualise via GET, l'envoi est un POST séparé, déclenché explicitement.
 *
 * Réutilise le rendu PDF des programmes (generateProgramPdf). Chemins /api/notes/... → couverts
 * par PAID_PATH_RE (donnée de santé, réservée à l'abonnement).
 */

import type { Express } from "express";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { generateProgramPdf } from "./programmes";
import type { ProgramSection } from "./helpers/programme-bridge";
import { getClientEmailConfig } from "./helpers/email-sending";
import { sendEmail } from "../email";
import { emailShell } from "../email-templates/defaults";
import { errorSummary } from "../errors";
import { escapeHtml } from "../html-shell";
import { recordEvent } from "../analytics";
import { APP_TZ } from "../timezone";

// Champs de la note retenus dans le compte-rendu CLIENT, dans l'ordre du document.
// notesLibres est volontairement exclu : ce sont les notes internes de la praticienne.
const SECTIONS_COMPTE_RENDU: Array<{ field: string; label: string }> = [
  { field: "motif", label: "Motif de consultation" },
  { field: "anamnese", label: "Anamnèse" },
  { field: "bilan", label: "Bilan naturopathique" },
  { field: "conseilsAlimentaires", label: "Conseils alimentaires" },
  { field: "hygieneDeVie", label: "Hygiène de vie" },
  { field: "suivi", label: "Suivi proposé" },
];

/**
 * Une ligne écrite = une ligne du document : « Matin… », « Midi… », « Soir… » restent séparées et
 * un intertitre garde sa place. Seuls les signes de mise en forme disparaissent.
 */
export function noteLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/)
    .map((l) => l.trim()
      .replace(/^(?:[-*•–]|\d+[.)])\s+/, "")
      .replace(/^#{1,6}\s+|\s+#+$/g, "")
      .replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\s)\*(\S[^*]*)\*/g, "$1$2")
      .trim())
    .filter((l) => l && !/^[-*_=]{3,}$/.test(l));
}

/** Transforme une note en sections PDF — champs vides omis. Fonction pure (testée). */
export function compteRenduSections(note: Record<string, unknown>): ProgramSection[] {
  const out: ProgramSection[] = [];
  for (const { field, label } of SECTIONS_COMPTE_RENDU) {
    const raw = note[field];
    if (typeof raw !== "string" || !raw.trim()) continue;
    const items = noteLines(raw);
    if (items.length) out.push({ section: label, items });
  }
  return out;
}

function formatDateFR(ms: number): string {
  return new Date(ms).toLocaleDateString("fr-FR", {
    day: "2-digit", month: "long", year: "numeric", timeZone: APP_TZ,
  });
}

async function buildCompteRenduPdf(req: AuthedRequest, noteId: number): Promise<
  | { ok: true; pdf: Buffer; dateText: string; client: { email: string | null; firstName: string } | null; user: any }
  | { ok: false; status: number; message: string }
> {
  const note = await storage.getNote(noteId);
  if (!note || note.userId !== req.userId) return { ok: false, status: 404, message: "Note introuvable" };
  const user = await storage.getUserById(req.userId!);
  if (!user) return { ok: false, status: 404, message: "Utilisateur introuvable" };

  let clientName: string | null = null;
  let client: { email: string | null; firstName: string } | null = null;
  if (note.clientId) {
    const c = await storage.getClient(note.clientId);
    if (c && c.userId === req.userId) {
      clientName = `${c.firstName} ${c.lastName}`.trim();
      client = { email: c.email ?? null, firstName: c.firstName };
    }
  }

  // Date de la consultation : celle du RDV lié si possible, sinon celle de la note.
  let dateMs = note.createdAt;
  if (note.appointmentId) {
    const appt = await storage.getAppointment(note.appointmentId);
    if (appt && (appt as any).userId === req.userId) dateMs = appt.startAt;
  }
  const dateText = formatDateFR(dateMs);

  const pdf = await generateProgramPdf({
    bannerTitle: "Compte-rendu de consultation",
    title: `Consultation du ${dateText}`,
    content: compteRenduSections(note as any),
    createdAt: dateMs,
    clientName,
    practitionerName: user.name,
  });
  return { ok: true, pdf, dateText, client, user };
}

export function registerCompteRenduRoutes(app: Express): void {
  // GET /api/notes/:id/compte-rendu.pdf — prévisualisation (validation praticienne)
  app.get("/api/notes/:id/compte-rendu.pdf", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const r = await buildCompteRenduPdf(req, Number(req.params.id));
      if (!r.ok) return res.status(r.status).json({ message: r.message });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="compte-rendu.pdf"`);
      res.send(r.pdf);
    } catch (e: any) {
      console.error("[compte-rendu pdf]", errorSummary(e));
      res.status(500).json({ message: "Le PDF n'a pas pu être créé, réessayez dans un instant." });
    }
  });

  // POST /api/notes/:id/compte-rendu/envoyer — envoi au client (action explicite)
  app.post("/api/notes/:id/compte-rendu/envoyer", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const r = await buildCompteRenduPdf(req, Number(req.params.id));
      if (!r.ok) return res.status(r.status).json({ message: r.message });
      if (!r.client?.email) {
        return res.status(400).json({ message: "Ajoutez d'abord l'adresse e-mail de la cliente à sa fiche." });
      }
      const cfg = getClientEmailConfig(r.user);
      if (!cfg) {
        return res.status(503).json({ message: "L'envoi d'e-mails est indisponible pour le moment. Téléchargez le PDF pour le lui remettre." });
      }
      const subject = `Votre compte-rendu de consultation du ${r.dateText}`;
      const lines = [
        `Bonjour ${r.client.firstName},`,
        `Veuillez trouver ci-joint le compte-rendu de votre consultation du ${r.dateText}.`,
        "Pour toute question, répondez à cet e-mail.",
        "À bientôt,",
        r.user.name,
      ];
      const html = emailShell(subject, lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""), { brand: r.user.name });
      const sent = await sendEmail(cfg, r.client.email, subject, html, lines.join("\n\n"), [
        { filename: `compte-rendu-${r.dateText.replace(/\s+/g, "-")}.pdf`, content: r.pdf, contentType: "application/pdf" },
      ]);
      if (!sent.ok) {
        console.error(`[compte-rendu envoi] user=${req.userId} : ${sent.error}`);
        return res.status(502).json({ message: "L'e-mail n'est pas parti. Vérifiez l'adresse de la cliente, ou réessayez dans un instant." });
      }
      recordEvent(req.userId!, "compte_rendu_envoye", { noteId: Number(req.params.id) });
      res.json({ ok: true, to: r.client.email });
    } catch (e: any) {
      console.error("[compte-rendu envoi]", errorSummary(e));
      res.status(500).json({ message: "Le compte-rendu n'est pas parti, réessayez dans un instant." });
    }
  });
}
