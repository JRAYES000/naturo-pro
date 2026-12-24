/**
 * server/routes/anamnese.ts — domaine Anamnèse (questionnaires d'intake)
 *
 * CRUD des templates (authentifié, filtré par userId) +
 * endpoints publics par token pour que les clientes remplissent le questionnaire.
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage, serialiserParUser } from "../storage";
import { notifyPractitioner } from "./helpers/practitioner-notice";
import { requireAuth, type AuthedRequest } from "../auth";
import { scoreAnswers } from "../portal";
import { genToken } from "./helpers/tokens";
import { SYSTEM_PROMPT, completeText } from "../mistral";
import { AI_LIMIT_MESSAGE, reserveAiCredit, type AiCredit } from "./helpers/ai-credit";
import { programmeFromMarkdown } from "./helpers/programme-bridge";
import { recordEvent } from "../analytics";
import { sendEmail, sendErrorMessage } from "../email";
import { emailButtons, emailShell } from "../email-templates/defaults";
import { getClientEmailConfig } from "./helpers/email-sending";
import { escapeHtml } from "../html-shell";
import { appUrl } from "../app-url";
import { errorSummary } from "../errors";
import { APP_TZ } from "../timezone";
import { zodMessage } from "../zod-message";
import { formatHeureCabinet } from "@shared/format";
import { ageFromBirthDate } from "@shared/solutions";
import {
  answerRows, answerText, cleanQuestions, findMissingRequiredAnswers, parseAnswers, parseQuestions, parseScoring,
  questionsOfResponse, templateProblem, DELETED_QUESTION_LABEL, type AnswerRow, type Answers, type Question,
} from "@shared/questionnaire";
import type { AnamnesisResponse, AnamnesisTemplate, Client, User } from "@shared/schema";

// ── Schémas de validation ─────────────────────────────────────────────────────

const questionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: z.enum(["text", "textarea", "choice", "multi", "scale"]),
  options: z.array(z.string()).optional(),
  required: z.boolean().optional(),
  // Lot 3a — bilan noté : une échelle « inversée » compte à rebours (10 = mauvais).
  reverse: z.boolean().optional(),
});

// Lot 3a — bilan noté : sens du score et paliers d'interprétation (score 0-100).
// Noms vides et paliers manquants passent ici : `templateProblem` les refuse avec un message clair.
const scoringSchema = z.object({
  higherIsBetter: z.boolean(),
  bands: z.array(z.object({ upTo: z.number().int().min(0).max(100), label: z.string().trim().max(120) })).max(6),
});

const createTemplateSchema = z.object({
  name: z.string().trim().max(255),
  description: z.string().nullable().optional(),
  questions: z.array(questionSchema),
  isActive: z.boolean().optional(),
  scoring: scoringSchema.nullable().optional(),
});

const patchTemplateSchema = createTemplateSchema.partial().strict();

const LABELS = { name: "Nom du questionnaire", label: "Question", bands: "Paliers", respondentName: "Votre nom", answers: "Réponses" };

const createResponseSchema = z.object({
  templateId: z.number().int().positive(),
  clientId: z.number().int().positive().optional(),
  appointmentId: z.number().int().positive().optional(),
});

const attachSchema = z.object({ clientId: z.number().int().positive() }).strict();

const submitAnswersSchema = z.object({
  answers: z.record(z.union([z.string(), z.array(z.string()), z.number()])),
  respondentName: z.string().trim().max(160).optional(),
});

/** Une colonne `text` de MariaDB s'arrête à 65 535 octets, accents comptés double. */
const MAX_JSON_BYTES = 60_000;
const tooLong = (json: string) => Buffer.byteLength(json) > MAX_JSON_BYTES;

/** Contrôle commun à la création et à la modification d'un modèle. */
function checkTemplate(data: { name?: string; questions?: Question[]; scoring?: z.infer<typeof scoringSchema> | null }): string | null {
  const problem = templateProblem(data);
  if (problem) return problem.message;
  if (data.questions && tooLong(JSON.stringify(data.questions))) {
    return "Ce questionnaire est trop long pour être enregistré : raccourcissez des questions ou répartissez-les sur deux modèles.";
  }
  return null;
}

/** Santé et âge tels que la fiche les donne. Le pense-bête reste privé : il ne part pas à l'IA. */
export function clientHealthLines(c: Pick<Client, "dateOfBirth" | "allergies" | "antecedents" | "currentTreatments">): string[] {
  const age = ageFromBirthDate(c.dateOfBirth);
  return [
    ...(age !== null ? [`- Âge : ${age} ans`] : []),
    `- Allergies : ${c.allergies?.trim() || "non renseignées dans la fiche"}`,
    `- Antécédents : ${c.antecedents?.trim() || "non renseignés dans la fiche"}`,
    `- Traitements en cours : ${c.currentTreatments?.trim() || "non renseignés dans la fiche"}`,
  ];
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
  answers: Answers;
  clientFirstName?: string | null;
  /** Lignes de la fiche cliente, voir `clientHealthLines`. */
  clientHealth?: string[];
}): string {
  const lines = answerRows(opts.questions, opts.answers)
    .filter((r) => r.answer !== undefined)
    .map((r) => `- ${r.label} : ${answerText(r.answer!)}`);
  const pour = opts.clientFirstName ? ` pour ${opts.clientFirstName}` : "";
  return [
    `Voici les réponses au questionnaire d'anamnèse « ${opts.templateName} »${pour} :`,
    "",
    ...lines,
    "",
    ...(opts.clientHealth?.length ? [
      "Ce que contient déjà sa fiche (confidentiel) :",
      ...opts.clientHealth,
      "",
      "Écarte toute plante et tout complément incompatible avec ces allergies, antécédents et traitements. En cas de doute, dis-le au lieu de le proposer.",
      "",
    ] : []),
    "À partir de cette anamnèse, rédige un PROGRAMME D'HYGIÈNE DE VIE personnalisé, directement exploitable par la praticienne.",
    "Format STRICT : 4 à 6 sections markdown (## Titre de section), chacune avec 3 à 6 puces courtes, concrètes et actionnables.",
    "Sections attendues (adapte selon l'anamnèse) : alimentation, hygiène de vie/sommeil, activité physique, gestion du stress, plantes et compléments (avec prudence), suivi.",
    "Pas d'introduction ni de conclusion hors sections, pas de diagnostic, pas de prescription médicamenteuse.",
    "Pas de posologie chiffrée pour les plantes et compléments : nomme-les avec leurs précautions, la praticienne fixe elle-même les dosages.",
  ].join("\n");
}

type HealthField = "allergies" | "antecedents" | "currentTreatments" | "lifestyleNotes";

/** Première règle qui reconnaît le libellé. Les antécédents passent avant les traitements : la question fournie d'office demande les deux. */
const FIELD_RULES: Array<{ field: HealthField; re: RegExp }> = [
  { field: "allergies", re: /allergi|intol[ée]ran/i },
  { field: "antecedents", re: /ant[ée]c[ée]dent|grossesse|m[ée]nopause/i },
  { field: "currentTreatments", re: /m[ée]dicament|traitement|pilule|contracepti/i },
  { field: "antecedents", re: /m[ée]dical|pathologie|maladie|hormon|thyro/i },
  { field: "lifestyleNotes", re: /alimenta|digest|sommeil|stress|activit[ée]|sport|tabac|alcool|hygi[èe]ne|[ée]nergie|transit|cycle|[ée]monctoire|compl[ée]ment/i },
];

/**
 * Lot 5 (action P19) — réponses d'anamnèse vers les champs santé de la fiche. Fonction PURE
 * (testée) : à chaque champ cible, les blocs « Question / → Réponse » dont le libellé contient ses mots.
 * ponytail: heuristique par mots-clés sur le libellé, pas de NLP — suffisant pour les modèles
 * fournis et transparent pour la praticienne, à qui `skipped` signale ce qui reste à reprendre.
 */
export function mapAnswersToClientFields(
  questions: Array<{ id: string; label: string }>,
  answers: Answers,
): Record<HealthField, string | null> & { skipped: Pick<AnswerRow, "id" | "label">[] } {
  const out: Record<HealthField, string[]> = { allergies: [], antecedents: [], currentTreatments: [], lifestyleNotes: [] };
  const skipped: Pick<AnswerRow, "id" | "label">[] = [];
  for (const row of answerRows(questions, answers)) {
    if (row.answer === undefined) continue;
    const rule = row.label !== DELETED_QUESTION_LABEL && FIELD_RULES.find((r) => r.re.test(row.label));
    // Libellé sur une seule ligne : la lecture des risques reconnaît la question à la ligne qui précède « → ».
    if (rule) out[rule.field].push(`${row.label.replace(/\s+/g, " ").trim()}\n→ ${answerText(row.answer)}`);
    else skipped.push({ id: row.id, label: row.label });
  }
  const text = (field: HealthField) => (out[field].length ? out[field].join("\n\n") : null);
  return {
    allergies: text("allergies"), antecedents: text("antecedents"),
    currentTreatments: text("currentTreatments"), lifestyleNotes: text("lifestyleNotes"), skipped,
  };
}

/** Taille acceptée ensuite par le formulaire de la fiche (routes/clients.ts). */
const MAX_FIELD_LENGTH: Partial<Record<HealthField, number>> = { currentTreatments: 5000 };

// ── Aides des routes ─────────────────────────────────────────────────────────

const questionnaireLink = (token: string) => `${appUrl()}/#/anamnese/${token}`;

/**
 * Réponse telle que la praticienne la reçoit : le brouillon de la cliente n'en sort jamais, et le
 * lien n'accompagne qu'un questionnaire encore à remplir.
 */
function forPractitioner({ draftAnswers: _draft, ...resp }: AnamnesisResponse) {
  return { ...resp, link: resp.submittedAt ? null : questionnaireLink(resp.token) };
}

/** Ce que la cliente voit de sa praticienne : de quoi la reconnaître et retrouver sa page. */
const practitionerCard = (user: User | undefined) => ({
  name: user?.name || "Votre naturopathe",
  photoUrl: user?.photoUrl ?? null,
  slug: user?.publicPageEnabled ? user.slug : null,
});

async function ownResponse(req: AuthedRequest): Promise<AnamnesisResponse | null> {
  const resp = await storage.getAnamnesisResponse(Number(req.params.id));
  return resp && resp.userId === req.userId ? resp : null;
}

async function ownClient(userId: number, clientId: number | null): Promise<Client | null> {
  const c = clientId ? await storage.getClient(clientId) : undefined;
  return c && c.userId === userId ? c : null;
}

const templateOf = async (resp: AnamnesisResponse): Promise<AnamnesisTemplate | undefined> =>
  resp.templateId ? storage.getAnamnesisTemplate(resp.templateId) : undefined;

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
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const questions = cleanQuestions(parsed.data.questions);
    const refus = checkTemplate({ ...parsed.data, questions });
    if (refus) return res.status(400).json({ message: refus });
    const tpl = await storage.createAnamnesisTemplate({
      ...parsed.data,
      userId: req.userId!,
      questions: JSON.stringify(questions),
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
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const questions = parsed.data.questions && cleanQuestions(parsed.data.questions);
    const refus = checkTemplate({ ...parsed.data, questions });
    if (refus) return res.status(400).json({ message: refus });
    const patch: Record<string, unknown> = { ...parsed.data };
    if (questions) patch.questions = JSON.stringify(questions);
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
    // Lot 5 (QC Anamnèse) — un modèle dont des réponses ont été reçues ne se supprime pas : les
    // plus anciennes n'ont pas leur propre copie des questions. On propose la mise de côté.
    const responses = (await storage.listAnamnesisResponses(req.userId!)).filter((r) => r.templateId === id);
    const recues = responses.filter((r) => r.submittedAt).length;
    if (recues > 0) {
      return res.status(409).json({
        message: `${recues} réponse${recues > 1 ? "s" : ""} reçue${recues > 1 ? "s" : ""} utilise${recues > 1 ? "nt" : ""} ce modèle. `
          + "Désactivez-le plutôt : il ne sera plus proposé, et les réponses restent lisibles.",
      });
    }
    if (responses.length && req.query.force !== "1") {
      const n = responses.length;
      return res.status(409).json({
        code: "PENDING_LINKS",
        pending: n,
        message: n > 1
          ? `${n} liens de ce questionnaire attendent une réponse : ils ne fonctionneront plus.`
          : "Un lien de ce questionnaire attend une réponse : il ne fonctionnera plus.",
      });
    }
    for (const r of responses) await storage.deleteAnamnesisResponse(r.id);
    await storage.deleteAnamnesisTemplate(id);
    res.json({ ok: true });
  });

  // ── Création d'un lien de partage (auth requis) ───────────────────────────

  app.post("/api/anamnesis-responses", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = createResponseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const { templateId, clientId = null, appointmentId = null } = parsed.data;
    const userId = req.userId!;
    const tpl = await storage.getAnamnesisTemplate(templateId);
    if (!tpl || tpl.userId !== userId) return res.status(404).json({ message: "Questionnaire introuvable" });
    if (tpl.isActive === false) return res.status(400).json({ message: "Ce modèle est désactivé : réactivez-le pour l'envoyer." });
    if (clientId && !(await ownClient(userId, clientId))) return res.status(400).json({ message: "Cette fiche cliente n'existe pas." });
    if (appointmentId && (await storage.getAppointment(appointmentId))?.userId !== userId) {
      return res.status(400).json({ message: "Ce rendez-vous n'existe pas." });
    }
    const resp = await serialiserParUser(userId, async () => {
      // Même questionnaire, même cliente, pas encore rempli : son lien reste le bon. Un lien sans
      // fiche peut viser une autre personne, on n'en reprend jamais un.
      const waiting = clientId
        ? (await storage.listAnamnesisResponses(userId, clientId)).find((r) => r.templateId === templateId && !r.submittedAt)
        : undefined;
      return waiting ?? storage.createAnamnesisResponse({
        userId, templateId, clientId, appointmentId, token: genToken(), answers: null, submittedAt: null,
      });
    });
    res.json(forPractitioner(resp));
  });

  // ── Envoi direct du lien par email (Lot 4, action P7) ─────────────────────
  // Le lien existait déjà (copier-coller manuel) : on automatise juste l'envoi,
  // vers l'email de la fiche cliente rattachée ou un email saisi à la volée.
  app.post("/api/anamnesis-responses/:id/send-email", requireAuth, async (req: AuthedRequest, res) => {
    const resp = await ownResponse(req);
    if (!resp) return res.status(404).json({ message: "Lien introuvable" });
    if (resp.submittedAt) return res.status(400).json({ message: "Ce questionnaire a déjà été rempli." });

    const bodySchema = z.object({ email: z.string().email().optional() });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Cette adresse e-mail n'est pas valide." });

    let to = parsed.data.email || null;
    let clientFirstName = "";
    if (!to) {
      const c = await ownClient(req.userId!, resp.clientId);
      to = c?.email || null;
      clientFirstName = c?.firstName || "";
    }
    if (!to) return res.status(400).json({ message: "Cette cliente n'a pas d'adresse e-mail dans sa fiche : ajoutez-la, ou copiez le lien." });

    const user = await storage.getUserById(req.userId!);
    const cfg = getClientEmailConfig(user);
    if (!cfg) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas configuré : copiez le lien et envoyez-le vous-même." });

    const tpl = await templateOf(resp);
    const link = questionnaireLink(resp.token);
    const praticienne = user?.name || "votre naturopathe";
    const subject = `Questionnaire à remplir avant votre consultation avec ${praticienne}`;
    const html = emailShell("Questionnaire à remplir", `
  <h1>Bonjour${clientFirstName ? ` ${escapeHtml(clientFirstName)}` : ""},</h1>
  <p>${escapeHtml(praticienne)} vous invite à remplir le questionnaire « <strong>${escapeHtml(tpl?.name || "Anamnèse")}</strong> » avant votre consultation.</p>
  ${emailButtons({ href: link, label: "Remplir le questionnaire" })}
  <p class="muted">Si le bouton ne s'ouvre pas, copiez cette adresse : ${escapeHtml(link)}</p>`, { brand: praticienne });
    const r = await sendEmail(cfg, to, subject, html, `Bonjour, merci de remplir ce questionnaire avant votre consultation : ${link}`);
    if (!r.ok) return res.status(502).json({ message: sendErrorMessage(r.error, cfg.provider !== "emailit") });
    res.json({ ok: true, to });
  });

  // ── Liste des réponses reçues (auth requis) ────────────────────────────────

  app.get("/api/anamnesis-responses", requireAuth, async (req: AuthedRequest, res) => {
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;
    const list = await storage.listAnamnesisResponses(req.userId!, clientId);
    res.json(list.map(forPractitioner));
  });

  // Rattachement après coup : réponse arrivée par un lien sans fiche, ou rangée dans la mauvaise.
  app.patch("/api/anamnesis-responses/:id", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = attachSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Choisissez la fiche d'une cliente.", errors: parsed.error.errors });
    const resp = await ownResponse(req);
    if (!resp) return res.status(404).json({ message: "Réponse introuvable" });
    const client = await ownClient(req.userId!, parsed.data.clientId);
    if (!client) return res.status(404).json({ message: "Fiche cliente introuvable" });
    if (!resp.submittedAt) return res.status(400).json({ message: "Ce questionnaire n'a pas encore été rempli." });
    const updated = await storage.updateAnamnesisResponse(resp.id, { clientId: client.id });
    res.json(forPractitioner(updated!));
  });

  // Suppression d'une réponse, ou annulation d'un envoi (`?pending=1`) : une réponse arrivée entre
  // l'affichage de la liste et le clic n'est alors pas effacée.
  app.delete("/api/anamnesis-responses/:id", requireAuth, async (req: AuthedRequest, res) => {
    const deleted = await serialiserParUser(req.userId!, async () => {
      const resp = await ownResponse(req);
      if (!resp) return null;
      if (req.query.pending === "1" && resp.submittedAt) return false;
      await storage.deleteAnamnesisResponse(resp.id);
      return true;
    });
    if (deleted === null) return res.status(404).json({ message: "Réponse introuvable" });
    if (!deleted) return res.status(409).json({ message: "Ce questionnaire vient d'être rempli : ses réponses sont gardées." });
    res.json({ ok: true });
  });

  // ── Lot 5 (action P19) — report des réponses vers la fiche client ─────────
  // Ajoute (sans écraser) les réponses pertinentes dans les champs santé de la
  // fiche liée. Déclenché par la praticienne après relecture.
  app.post("/api/anamnesis-responses/:id/apply-to-client", requireAuth, async (req: AuthedRequest, res) => {
    const resp = await ownResponse(req);
    if (!resp) return res.status(404).json({ message: "Réponse introuvable" });
    if (!resp.submittedAt || !resp.answers) return res.status(400).json({ message: "Ce questionnaire n'a pas encore été rempli." });
    if (!resp.clientId) return res.status(400).json({ message: "Cette réponse n'est rattachée à aucune fiche cliente." });
    const client = await ownClient(req.userId!, resp.clientId);
    if (!client) return res.status(404).json({ message: "Fiche cliente introuvable" });

    const tpl = await templateOf(resp);
    const { skipped, ...mapped } = mapAnswersToClientFields(questionsOfResponse(resp, tpl), parseAnswers(resp.answers));

    const jour = new Date(resp.submittedAt).toLocaleDateString("fr-FR", { timeZone: APP_TZ });
    const entete = `— Questionnaire « ${(tpl?.name || "Anamnèse").replace(/\s+/g, " ")} » du ${jour} à ${formatHeureCabinet(resp.submittedAt)} —`;
    const patch: Partial<Client> = {};
    const applied: Partial<Record<HealthField, boolean>> = {};
    const full: HealthField[] = [];
    for (const [field, ajout] of Object.entries(mapped) as [HealthField, string | null][]) {
      const existant = client[field]?.trim() || "";
      // Déjà reporté : même en-tête, ou même texte pour un report d'avant cet en-tête.
      if (!ajout || existant.includes(entete) || existant.includes(ajout)) continue;
      const texte = [existant, `${entete}\n${ajout}`].filter(Boolean).join("\n\n");
      if (texte.length > (MAX_FIELD_LENGTH[field] ?? Infinity)) { full.push(field); continue; }
      patch[field] = texte;
      applied[field] = true;
    }
    if (full.length) {
      return res.status(400).json({ message: "Le champ « Traitements en cours » de la fiche est trop rempli pour recevoir ces réponses : raccourcissez-le, puis recommencez." });
    }
    if (!Object.keys(applied).length) {
      const rien = Object.values(mapped).every((v) => !v);
      return res.status(400).json({
        message: rien
          ? "Aucune réponse ne correspond aux champs de la fiche : reprenez à la main ce qui compte."
          : "Ces réponses sont déjà reportées dans la fiche.",
      });
    }
    const updated = await storage.updateClient(client.id, patch as any);
    res.json({ ok: true, client: updated, applied, skipped });
  });

  // ── Génération IA d'un programme depuis une anamnèse soumise (action 15) ──
  // Le programme est créé en BROUILLON : la praticienne relit et ajuste avant
  // tout envoi (même logique de validation humaine que le pont Naturobot).
  app.post("/api/anamnesis-responses/:id/generate-programme", requireAuth, async (req: AuthedRequest, res) => {
    let credit: AiCredit | undefined;
    try {
      const resp = await ownResponse(req);
      if (!resp) return res.status(404).json({ message: "Réponse introuvable" });
      if (!resp.submittedAt || !resp.answers) {
        return res.status(400).json({ message: "Ce questionnaire n'a pas encore été rempli par la cliente." });
      }

      credit = await reserveAiCredit(req.userId!);
      if (!credit.ok) return res.status(429).json({ message: AI_LIMIT_MESSAGE });

      const tpl = await templateOf(resp);
      const client = await ownClient(req.userId!, resp.clientId);
      const prompt = buildProgrammePrompt({
        templateName: tpl?.name || "Anamnèse",
        questions: questionsOfResponse(resp, tpl),
        answers: parseAnswers(resp.answers),
        clientFirstName: client?.firstName,
        clientHealth: client ? clientHealthLines(client) : undefined,
      });
      const markdown = await completeText([
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ]);
      const sections = programmeFromMarkdown(markdown);
      if (!sections.length) {
        await credit.refund();
        return res.status(502).json({ message: "La génération n'a rien produit d'exploitable, réessayez." });
      }

      const prog = await storage.createProgram({
        userId: req.userId!,
        clientId: client?.id ?? null,
        appointmentId: resp.appointmentId ?? null,
        title: `Programme proposé — ${client ? `${client.firstName} ${client.lastName}`.trim() : tpl?.name || "anamnèse"}`.slice(0, 255),
        content: JSON.stringify(sections),
        status: "draft",
      });
      recordEvent(req.userId!, "programme_ia_genere", { anamnesisResponseId: resp.id, programId: prog.id });
      res.json(prog);
    } catch (e: any) {
      await credit?.refund();
      if (e?.status === 503) return res.status(503).json({ message: "La génération n'est pas disponible pour le moment. Réessayez plus tard." });
      console.error("[anamnese generate-programme]", errorSummary(e));
      res.status(502).json({ message: "La génération a échoué, réessayez dans un instant." });
    }
  });

  // ── Endpoints publics par token (sans auth) ───────────────────────────────

  // GET /api/public/anamnese/:token — questionnaire à remplir, avec le brouillon d'un lien personnel
  app.get("/api/public/anamnese/:token", async (req, res) => {
    const resp = await storage.getAnamnesisResponseByToken(req.params.token);
    if (!resp) return res.status(404).json({ message: "Questionnaire introuvable" });
    const practitioner = practitionerCard(await storage.getUserById(resp.userId));
    if (resp.submittedAt) return res.status(410).json({ message: "Ce questionnaire a déjà été soumis.", practitioner });
    const tpl = await templateOf(resp);
    if (!tpl) return res.status(404).json({ message: "Questionnaire introuvable" });
    res.json({
      name: tpl.name,
      description: tpl.description ?? null,
      questions: parseQuestions(tpl.questions),
      practitioner,
      // Sans fiche, le lien peut changer de mains : on demande qui répond et on ne garde aucun brouillon.
      personal: !!resp.clientId,
      draft: resp.clientId ? parseAnswers(resp.draftAnswers) : {},
    });
  });

  /** Lit et contrôle un envoi public. Répond elle-même en cas de refus. */
  async function readPublicAnswers(req: Request<{ token: string }>, res: Response) {
    const resp = await storage.getAnamnesisResponseByToken(req.params.token);
    if (!resp) { res.status(404).json({ message: "Questionnaire introuvable" }); return null; }
    const parsed = submitAnswersSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json(zodMessage(parsed.error, LABELS)); return null; }
    const answers = JSON.stringify(parsed.data.answers);
    if (tooLong(answers)) {
      res.status(400).json({ message: "Vos réponses sont trop longues pour être envoyées : raccourcissez les plus détaillées." });
      return null;
    }
    return { resp, answers, data: parsed.data };
  }

  const ALREADY_SUBMITTED = { message: "Ce questionnaire a déjà été soumis." };

  // PUT /api/public/anamnese/:token/draft — réponses en cours, gardées pour un lien personnel
  app.put("/api/public/anamnese/:token/draft", async (req, res) => {
    const input = await readPublicAnswers(req, res);
    if (!input) return;
    if (!input.resp.clientId) return res.status(409).json({ message: "Ce lien ne garde pas les réponses en cours." });
    // Relu dans la file : un brouillon parti juste avant l'envoi ne doit pas se poser sur la réponse.
    const saved = await serialiserParUser(input.resp.userId, async () => {
      const current = await storage.getAnamnesisResponse(input.resp.id);
      if (!current || current.submittedAt) return false;
      await storage.updateAnamnesisResponse(current.id, { draftAnswers: input.answers });
      return true;
    });
    if (!saved) return res.status(410).json(ALREADY_SUBMITTED);
    res.json({ ok: true });
  });

  // POST /api/public/anamnese/:token — enregistre les réponses
  app.post("/api/public/anamnese/:token", async (req, res) => {
    const input = await readPublicAnswers(req, res);
    if (!input) return;
    const { answers, data } = input;
    const outcome = await serialiserParUser(input.resp.userId, async () => {
      const resp = await storage.getAnamnesisResponse(input.resp.id);
      if (!resp || resp.submittedAt) return { status: 410, body: ALREADY_SUBMITTED };
      const tpl = await templateOf(resp);
      const questions = parseQuestions(tpl?.questions);
      const missingIds = findMissingRequiredAnswers(questions, data.answers);
      if (missingIds.length > 0) {
        return { status: 400, body: { message: "Certaines réponses obligatoires sont manquantes", missingQuestionIds: missingIds } };
      }
      // Lot 3a — bilan noté : score figé à la soumission (le modèle peut changer ensuite), comme les questions.
      const scoring = parseScoring(tpl?.scoring);
      const scored = scoring && scoreAnswers(questions, data.answers, scoring);
      const updated = await storage.updateAnamnesisResponse(resp.id, {
        answers,
        questionsSnapshot: JSON.stringify(questions),
        draftAnswers: null,
        // Le formulaire l'exige ; une page ouverte avant sa mise en place ne l'envoie pas et ne doit pas rester bloquée.
        respondentName: resp.clientId ? null : data.respondentName || null,
        submittedAt: Date.now(),
        ...(scored ? { score: scored.score, scoreLabel: scored.label } : {}),
      });
      return { status: 200, body: { ok: true, submittedAt: updated?.submittedAt } };
    });
    if (outcome.status === 200) notifyPractitioner(input.resp.userId, input.resp.clientId, "questionnaire");
    res.status(outcome.status).json(outcome.body);
  });
}
