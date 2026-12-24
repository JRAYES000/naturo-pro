/**
 * server/routes/anamnese.ts — domaine Anamnèse (questionnaires d'intake)
 *
 * CRUD des templates (authentifié, filtré par userId) +
 * endpoints publics par token pour que les clientes remplissent le questionnaire.
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { notifyPractitioner } from "./helpers/practitioner-notice";
import { requireAuth, type AuthedRequest } from "../auth";
import { parseScoring, scoreAnswers } from "../portal";
import { genToken } from "./helpers/tokens";
import { SYSTEM_PROMPT, completeText, AI_DAILY_LIMIT } from "../mistral";
import { programmeFromMarkdown } from "./helpers/programme-bridge";
import { recordEvent } from "../analytics";
import { sendEmail, getSystemEmailConfig } from "../email";
import { getEmailConfigForUser } from "./helpers/email-sending";

// ── Schémas de validation ─────────────────────────────────────────────────────

const questionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(["text", "textarea", "choice", "multi", "scale"]),
  options: z.array(z.string()).optional(),
  required: z.boolean().optional(),
  // Lot 3a — bilan noté : une échelle « inversée » compte à rebours (10 = mauvais).
  reverse: z.boolean().optional(),
});

// Lot 3a — bilan noté : sens du score et paliers d'interprétation (score 0-100).
const scoringSchema = z.object({
  higherIsBetter: z.boolean(),
  bands: z.array(z.object({ upTo: z.number().int().min(0).max(100), label: z.string().trim().min(1).max(120) })).min(1).max(6),
});

const createTemplateSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  questions: z.array(questionSchema).default([]),
  isActive: z.boolean().optional(),
  scoring: scoringSchema.nullable().optional(),
});

const patchTemplateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  questions: z.array(questionSchema).optional(),
  isActive: z.boolean().optional(),
  scoring: scoringSchema.nullable().optional(),
}).strict();

const createResponseSchema = z.object({
  templateId: z.number().int().positive(),
  clientId: z.number().int().positive().optional(),
  appointmentId: z.number().int().positive().optional(),
});

const submitAnswersSchema = z.object({
  answers: z.record(z.union([z.string(), z.array(z.string()), z.number()])),
});

// Miroir de isAnswerEmpty côté client (AnamnesePublic.tsx) : le serveur ne peut
// pas faire confiance à la validation du navigateur, un POST direct pouvait
// jusqu'ici soumettre des réponses vides malgré des questions "required".
function isAnswerEmpty(ans: string | string[] | number | undefined): boolean {
  return ans === undefined || ans === "" || (Array.isArray(ans) && ans.length === 0);
}

export function findMissingRequiredAnswers(
  questions: { id: string; required?: boolean }[],
  answers: Record<string, string | string[] | number>,
): string[] {
  return questions
    .filter(q => q.required && isAnswerEmpty(answers[q.id]))
    .map(q => q.id);
}

/**
 * Prompt de génération de programme depuis une anamnèse soumise (Lot 2, action 15).
 * Fonction PURE (testée) : questions + réponses → consigne markdown structurée.
 * Le cadre de sécurité (pas de diagnostic, pas de prescription) vient du
 * SYSTEM_PROMPT commun, envoyé en message system à côté de ce prompt.
 */
export function buildProgrammePrompt(opts: {
  templateName: string;
  questions: Array<{ id: string; label: string }>;
  answers: Record<string, string | string[] | number>;
  clientFirstName?: string | null;
}): string {
  const labelById = new Map(opts.questions.map((q) => [q.id, q.label]));
  const lines: string[] = [];
  for (const [id, ans] of Object.entries(opts.answers)) {
    const val = Array.isArray(ans) ? ans.join(", ") : String(ans);
    if (!val.trim()) continue;
    lines.push(`- ${labelById.get(id) || id} : ${val}`);
  }
  const pour = opts.clientFirstName ? ` pour ${opts.clientFirstName}` : "";
  return [
    `Voici les réponses au questionnaire d'anamnèse « ${opts.templateName} »${pour} :`,
    "",
    ...lines,
    "",
    "À partir de cette anamnèse, rédige un PROGRAMME D'HYGIÈNE DE VIE personnalisé, directement exploitable par la praticienne.",
    "Format STRICT : 4 à 6 sections markdown (## Titre de section), chacune avec 3 à 6 puces courtes, concrètes et actionnables.",
    "Sections attendues (adapte selon l'anamnèse) : alimentation, hygiène de vie/sommeil, activité physique, gestion du stress, plantes et compléments (avec prudence), suivi.",
    "Pas d'introduction ni de conclusion hors sections, pas de diagnostic, pas de prescription médicamenteuse.",
    "Pas de posologie chiffrée pour les plantes et compléments : nomme-les avec leurs précautions, la praticienne fixe elle-même les dosages.",
  ].join("\n");
}

/**
 * Lot 5 (action P19) — mapping heuristique des réponses d'anamnèse vers les
 * champs santé de la fiche client. Fonction PURE (testée) : à chaque champ cible,
 * les blocs « Question / Réponse » dont le libellé matche les mots-clés du champ.
 * ponytail: heuristique par mots-clés sur le libellé, pas de NLP — suffisant pour
 * les modèles fournis et transparent pour la praticienne (elle relit avant d'accepter).
 */
export function mapAnswersToClientFields(
  questions: Array<{ id: string; label: string }>,
  answers: Record<string, string | string[] | number>,
): { allergies: string | null; antecedents: string | null; lifestyleNotes: string | null } {
  const RULES: Array<{ field: "allergies" | "antecedents" | "lifestyleNotes"; re: RegExp }> = [
    { field: "allergies", re: /allergi|intol[ée]ran/i },
    { field: "antecedents", re: /ant[ée]c[ée]dent|m[ée]dical|traitement|pathologie|maladie|hormon|thyro/i },
    { field: "lifestyleNotes", re: /alimenta|digest|sommeil|stress|activit[ée]|sport|tabac|alcool|hygi[èe]ne|[ée]nergie|transit|cycle|[ée]monctoire/i },
  ];
  const out: Record<string, string[]> = { allergies: [], antecedents: [], lifestyleNotes: [] };
  for (const q of questions) {
    const ans = answers[q.id];
    const val = Array.isArray(ans) ? ans.join(", ") : ans == null ? "" : String(ans);
    if (!val.trim()) continue;
    const rule = RULES.find((r) => r.re.test(q.label));
    if (!rule) continue;
    out[rule.field].push(`${q.label}\n→ ${val.trim()}`);
  }
  return {
    allergies: out.allergies.length ? out.allergies.join("\n\n") : null,
    antecedents: out.antecedents.length ? out.antecedents.join("\n\n") : null,
    lifestyleNotes: out.lifestyleNotes.length ? out.lifestyleNotes.join("\n\n") : null,
  };
}

// ── Enregistrement des routes ─────────────────────────────────────────────────

export function registerAnamneseRoutes(app: Express): void {

  // ── CRUD templates (auth requis) ──────────────────────────────────────────

  app.get("/api/anamnesis-templates", requireAuth, async (req: AuthedRequest, res) => {
    const list = await storage.listAnamnesisTemplates(req.userId!);
    res.json(list);
  });

  app.get("/api/anamnesis-templates/:id", requireAuth, async (req: AuthedRequest, res) => {
    const tpl = await storage.getAnamnesisTemplate(Number(req.params.id));
    if (!tpl || tpl.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(tpl);
  });

  app.post("/api/anamnesis-templates", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = createTemplateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    const tpl = await storage.createAnamnesisTemplate({
      ...parsed.data,
      userId: req.userId!,
      questions: JSON.stringify(parsed.data.questions),
      description: parsed.data.description ?? null,
      isActive: parsed.data.isActive ?? true,
      scoring: parsed.data.scoring ? JSON.stringify(parsed.data.scoring) : null,
    } as any);
    res.json(tpl);
  });

  app.patch("/api/anamnesis-templates/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const tpl = await storage.getAnamnesisTemplate(id);
    if (!tpl || tpl.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = patchTemplateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.questions !== undefined) {
      patch.questions = JSON.stringify(parsed.data.questions);
    }
    if (parsed.data.scoring !== undefined) {
      patch.scoring = parsed.data.scoring ? JSON.stringify(parsed.data.scoring) : null;
    }
    const updated = await storage.updateAnamnesisTemplate(id, patch as any);
    res.json(updated);
  });

  app.delete("/api/anamnesis-templates/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const tpl = await storage.getAnamnesisTemplate(id);
    if (!tpl || tpl.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    // Lot 5 (QC Anamnèse) — supprimer un modèle dont des réponses ont été soumises
    // rendait ces réponses illisibles (plus de questions à afficher en face).
    // On propose la désactivation à la place.
    const responses = await storage.listAnamnesisResponses(req.userId!);
    const soumises = responses.filter((r) => r.templateId === id && r.submittedAt).length;
    if (soumises > 0) {
      return res.status(409).json({
        message: `${soumises} réponse${soumises > 1 ? "s" : ""} reçue${soumises > 1 ? "s" : ""} utilise${soumises > 1 ? "nt" : ""} ce modèle : `
          + `supprimez-le et elles deviendraient illisibles. Passez plutôt le modèle en « Inactif » pour l'archiver.`,
      });
    }
    await storage.deleteAnamnesisTemplate(id);
    res.json({ ok: true });
  });

  // ── Création d'un lien de partage (auth requis) ───────────────────────────

  app.post("/api/anamnesis-responses", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = createResponseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    // Vérifier ownership du template
    const tpl = await storage.getAnamnesisTemplate(parsed.data.templateId);
    if (!tpl || tpl.userId !== req.userId) return res.status(404).json({ message: "Template introuvable" });
    const token = genToken();
    const resp = await storage.createAnamnesisResponse({
      userId: req.userId!,
      templateId: parsed.data.templateId,
      clientId: parsed.data.clientId ?? null,
      appointmentId: parsed.data.appointmentId ?? null,
      token,
      answers: null,
      submittedAt: null,
    });
    const APP_URL = process.env.PUBLIC_URL || "http://localhost:5000";
    res.json({ ...resp, link: `${APP_URL}/#/anamnese/${token}` });
  });

  // ── Envoi direct du lien par email (Lot 4, action P7) ─────────────────────
  // Le lien existait déjà (copier-coller manuel) : on automatise juste l'envoi,
  // vers l'email de la fiche cliente rattachée ou un email saisi à la volée.
  app.post("/api/anamnesis-responses/:id/send-email", requireAuth, async (req: AuthedRequest, res) => {
    const resp = await storage.getAnamnesisResponse(Number(req.params.id));
    if (!resp || resp.userId !== req.userId) return res.status(404).json({ message: "Lien introuvable" });
    if (resp.submittedAt) return res.status(400).json({ message: "Ce questionnaire a déjà été rempli." });

    const bodySchema = z.object({ email: z.string().email().optional() });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Email invalide" });

    let to = parsed.data.email || null;
    let clientFirstName = "";
    if (!to && resp.clientId) {
      const c = await storage.getClient(resp.clientId);
      if (c && c.userId === req.userId) { to = c.email || null; clientFirstName = c.firstName || ""; }
    }
    if (!to) return res.status(400).json({ message: "Aucune adresse email : renseignez l'email de la cliente ou saisissez-en un." });

    const user = await storage.getUserById(req.userId!);
    const cfg = getEmailConfigForUser(user) || getSystemEmailConfig();
    if (!cfg) return res.status(400).json({ message: "Configuration email manquante (clé Resend + adresse expéditeur)" });

    const tpl = resp.templateId ? await storage.getAnamnesisTemplate(resp.templateId) : null;
    const APP_URL = process.env.PUBLIC_URL || "http://localhost:5000";
    const link = `${APP_URL}/#/anamnese/${resp.token}`;
    const praticienne = user?.name || "votre praticienne";
    const subject = `Questionnaire à remplir avant votre consultation — ${praticienne}`;
    const html = `<p>Bonjour${clientFirstName ? ` ${clientFirstName}` : ""},</p>
<p>${praticienne} vous invite à remplir le questionnaire « <strong>${tpl?.name || "Anamnèse"}</strong> » avant votre consultation.</p>
<p><a href="${link}" style="display:inline-block;padding:12px 24px;background:#186749;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;">Remplir le questionnaire</a></p>
<p style="font-size:13px;color:#666;">Ou copiez ce lien : ${link}</p>`;
    const r = await sendEmail(cfg, to, subject, html, `Bonjour, merci de remplir ce questionnaire avant votre consultation : ${link}`);
    if (!r.ok) return res.status(502).json({ message: r.error || "Erreur envoi" });
    res.json({ ok: true, to });
  });

  // ── Liste des réponses reçues (auth requis) ────────────────────────────────

  app.get("/api/anamnesis-responses", requireAuth, async (req: AuthedRequest, res) => {
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;
    const list = await storage.listAnamnesisResponses(req.userId!, clientId);
    res.json(list);
  });

  // ── Lot 5 (action P19) — report des réponses vers la fiche client ─────────
  // Ajoute (sans écraser) les réponses pertinentes dans Allergies / Antécédents /
  // Hygiène de vie de la fiche liée. Déclenché par la praticienne après relecture.
  app.post("/api/anamnesis-responses/:id/apply-to-client", requireAuth, async (req: AuthedRequest, res) => {
    const resp = await storage.getAnamnesisResponse(Number(req.params.id));
    if (!resp || resp.userId !== req.userId) return res.status(404).json({ message: "Réponse introuvable" });
    if (!resp.submittedAt || !resp.answers) return res.status(400).json({ message: "Ce questionnaire n'a pas encore été rempli." });
    if (!resp.clientId) return res.status(400).json({ message: "Cette réponse n'est rattachée à aucune fiche cliente." });
    const client = await storage.getClient(resp.clientId);
    if (!client || client.userId !== req.userId) return res.status(404).json({ message: "Fiche cliente introuvable" });

    const tpl = resp.templateId ? await storage.getAnamnesisTemplate(resp.templateId) : null;
    let questions: Array<{ id: string; label: string }> = [];
    try { questions = JSON.parse(tpl?.questions || "[]"); } catch { questions = []; }
    let answers: Record<string, string | string[] | number> = {};
    try { answers = JSON.parse(resp.answers); } catch { answers = {}; }

    const mapped = mapAnswersToClientFields(questions, answers);
    if (!mapped.allergies && !mapped.antecedents && !mapped.lifestyleNotes) {
      return res.status(400).json({ message: "Aucune réponse ne correspond aux champs Allergies, Antécédents ou Hygiène de vie." });
    }

    const dateStr = new Date(resp.submittedAt).toLocaleDateString("fr-FR");
    const entete = `— Importé de l'anamnèse du ${dateStr} —`;
    const append = (existant: string | null | undefined, ajout: string | null) =>
      ajout ? [existant?.trim(), `${entete}\n${ajout}`].filter(Boolean).join("\n\n") : existant ?? null;

    const updated = await storage.updateClient(client.id, {
      allergies: append(client.allergies, mapped.allergies),
      antecedents: append(client.antecedents, mapped.antecedents),
      lifestyleNotes: append(client.lifestyleNotes, mapped.lifestyleNotes),
    } as any);
    res.json({ ok: true, client: updated, applied: {
      allergies: !!mapped.allergies, antecedents: !!mapped.antecedents, lifestyleNotes: !!mapped.lifestyleNotes,
    } });
  });

  // ── Génération IA d'un programme depuis une anamnèse soumise (action 15) ──
  // Le programme est créé en BROUILLON : la praticienne relit et ajuste avant
  // tout envoi (même logique de validation humaine que le pont Naturobot).
  app.post("/api/anamnesis-responses/:id/generate-programme", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const resp = await storage.getAnamnesisResponse(Number(req.params.id));
      if (!resp || resp.userId !== req.userId) return res.status(404).json({ message: "Réponse introuvable" });
      if (!resp.submittedAt || !resp.answers) {
        return res.status(400).json({ message: "Ce questionnaire n'a pas encore été rempli par la cliente." });
      }

      const day = new Date().toISOString().slice(0, 10);
      if ((await storage.incrementAiChatUsage(req.userId!, day)) > AI_DAILY_LIMIT) {
        return res.status(429).json({ message: `Limite quotidienne atteinte (${AI_DAILY_LIMIT} générations/jour). Réessaie demain.` });
      }

      const tpl = resp.templateId ? await storage.getAnamnesisTemplate(resp.templateId) : null;
      let questions: Array<{ id: string; label: string }> = [];
      try { questions = JSON.parse(tpl?.questions || "[]"); } catch { questions = []; }
      let answers: Record<string, string | string[] | number> = {};
      try { answers = JSON.parse(resp.answers); } catch { answers = {}; }

      let clientFirstName: string | null = null;
      let clientName: string | null = null;
      if (resp.clientId) {
        const c = await storage.getClient(resp.clientId);
        if (c && c.userId === req.userId) {
          clientFirstName = c.firstName;
          clientName = `${c.firstName} ${c.lastName}`.trim();
        }
      }

      const prompt = buildProgrammePrompt({
        templateName: tpl?.name || "Anamnèse",
        questions,
        answers,
        clientFirstName,
      });
      const markdown = await completeText([
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ]);
      const sections = programmeFromMarkdown(markdown);
      if (!sections.length) return res.status(502).json({ message: "La génération n'a rien produit d'exploitable, réessaie." });

      const prog = await storage.createProgram({
        userId: req.userId!,
        clientId: resp.clientId ?? null,
        appointmentId: resp.appointmentId ?? null,
        title: `Programme proposé — ${clientName || tpl?.name || "anamnèse"}`.slice(0, 255),
        content: JSON.stringify(sections),
        status: "draft",
      });
      recordEvent(req.userId!, "programme_ia_genere", { anamnesisResponseId: resp.id, programId: prog.id });
      res.json(prog);
    } catch (e: any) {
      if (e?.status === 503) return res.status(503).json({ message: "La génération IA n'est pas disponible (clé API absente)." });
      console.error("[anamnese generate-programme]", e?.message || e);
      res.status(502).json({ message: "La génération a échoué, réessaie dans un instant." });
    }
  });

  // ── Endpoints publics par token (sans auth) ───────────────────────────────

  // GET /api/public/anamnese/:token — retourne le template (nom + questions) si non soumis
  app.get("/api/public/anamnese/:token", async (req, res) => {
    const resp = await storage.getAnamnesisResponseByToken(req.params.token);
    if (!resp) return res.status(404).json({ message: "Questionnaire introuvable" });
    if (resp.submittedAt) return res.status(410).json({ message: "Ce questionnaire a déjà été soumis." });
    if (!resp.templateId) return res.status(404).json({ message: "Questionnaire sans modèle" });
    const tpl = await storage.getAnamnesisTemplate(resp.templateId);
    if (!tpl) return res.status(404).json({ message: "Modèle introuvable" });
    let questions: unknown[] = [];
    try { questions = JSON.parse(tpl.questions || "[]"); } catch { questions = []; }
    res.json({ name: tpl.name, description: tpl.description ?? null, questions });
  });

  // POST /api/public/anamnese/:token — enregistre les réponses
  app.post("/api/public/anamnese/:token", async (req, res) => {
    const resp = await storage.getAnamnesisResponseByToken(req.params.token);
    if (!resp) return res.status(404).json({ message: "Questionnaire introuvable" });
    if (resp.submittedAt) return res.status(410).json({ message: "Ce questionnaire a déjà été soumis." });
    const parsed = submitAnswersSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });

    let scored: { score: number; label: string | null } | null = null;
    if (resp.templateId) {
      const tpl = await storage.getAnamnesisTemplate(resp.templateId);
      let questions: { id: string; type: string; required?: boolean; reverse?: boolean }[] = [];
      try { questions = JSON.parse(tpl?.questions || "[]"); } catch { questions = []; }
      const missingIds = findMissingRequiredAnswers(questions, parsed.data.answers);
      if (missingIds.length > 0) {
        return res.status(400).json({
          message: "Certaines réponses obligatoires sont manquantes",
          missingQuestionIds: missingIds,
        });
      }
      // Lot 3a — bilan noté : score figé à la soumission (le modèle peut changer ensuite).
      const scoring = parseScoring((tpl as any)?.scoring);
      if (scoring) scored = scoreAnswers(questions, parsed.data.answers, scoring);
    }

    const updated = await storage.updateAnamnesisResponse(resp.id, {
      answers: JSON.stringify(parsed.data.answers),
      submittedAt: Date.now(),
      ...(scored ? { score: scored.score, scoreLabel: scored.label } : {}),
    } as any);
    notifyPractitioner(resp.userId, resp.clientId, "questionnaire");
    res.json({ ok: true, submittedAt: updated?.submittedAt });
  });
}
