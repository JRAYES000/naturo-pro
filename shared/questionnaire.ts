/**
 * shared/questionnaire.ts — questionnaires envoyés aux clientes : lecture tolérante de ce qui est
 * en base, contrôle d'un modèle avant enregistrement, réponses lues avec leurs questions d'origine.
 * Mêmes règles dans l'éditeur, sur la page de la cliente et sur le serveur.
 */

export type QuestionType = "text" | "textarea" | "choice" | "multi" | "scale";

export interface Question {
  id: string;
  label: string;
  type: QuestionType;
  options?: string[];
  required?: boolean;
  /** Bilan noté : échelle comptée à rebours (10 = défavorable). */
  reverse?: boolean;
}

/** Bilan noté : score 0-100 tiré des questions « échelle », interprété par paliers. */
export interface Scoring {
  higherIsBetter: boolean;
  /** Paliers croissants : le premier dont `upTo` ≥ score donne l'interprétation. */
  bands: Array<{ upTo: number; label: string }>;
}

export type AnswerValue = string | string[] | number;
export type Answers = Record<string, AnswerValue>;

function parseJson(raw: string | null | undefined): unknown {
  try { return JSON.parse(raw || "null"); } catch { return null; }
}

export function parseQuestions(raw: string | null | undefined): Question[] {
  const v = parseJson(raw);
  return Array.isArray(v) ? v : [];
}

export function parseAnswers(raw: string | null | undefined): Answers {
  const v = parseJson(raw);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Answers) : {};
}

export function parseScoring(raw: string | null | undefined): Scoring | null {
  const v = parseJson(raw) as any;
  if (!v || !Array.isArray(v.bands)) return null;
  const bands = v.bands
    .filter((b: any) => typeof b?.upTo === "number" && typeof b?.label === "string" && b.label.trim())
    .map((b: any) => ({ upTo: Math.max(0, Math.min(100, Math.round(b.upTo))), label: String(b.label).trim().slice(0, 120) }))
    .sort((a: any, b: any) => a.upTo - b.upTo);
  return { higherIsBetter: v.higherIsBetter !== false, bands };
}

// ── Réponses ─────────────────────────────────────────────────────────────────

const hasOptions = (type: string | undefined) => type === "choice" || type === "multi";

export function isAnswerEmpty(ans: AnswerValue | undefined): boolean {
  return ans === undefined || (typeof ans === "string" && !ans.trim()) || (Array.isArray(ans) && ans.length === 0);
}

export const answerText = (ans: AnswerValue): string => (Array.isArray(ans) ? ans.join(", ") : String(ans)).trim();

type RequirableQuestion = { id: string; required?: boolean; type?: string; options?: string[] };

/** Une question à choix enregistrée sans aucun choix ne peut pas bloquer l'envoi. */
export const isRequired = (q: RequirableQuestion): boolean => !!q.required && !(hasOptions(q.type) && !q.options?.length);

export function findMissingRequiredAnswers(questions: RequirableQuestion[], answers: Answers): string[] {
  return questions.filter((q) => isRequired(q) && isAnswerEmpty(answers[q.id])).map((q) => q.id);
}

/** Questions auxquelles la cliente a répondu : copie prise à l'envoi, sinon le modèle actuel (anciennes réponses). */
export function questionsOfResponse(
  response: { questionsSnapshot?: string | null },
  template: { questions?: string | null } | null | undefined,
): Question[] {
  return parseQuestions(response.questionsSnapshot || template?.questions);
}

export const DELETED_QUESTION_LABEL = "Question supprimée du modèle";

export interface AnswerRow {
  id: string;
  label: string;
  required: boolean;
  /** `undefined` : sans réponse. */
  answer: AnswerValue | undefined;
}

/** Une ligne par question, puis les réponses dont la question n'existe plus : aucune ne disparaît. */
export function answerRows(questions: Array<Pick<Question, "id" | "label" | "required">>, answers: Answers): AnswerRow[] {
  const known = new Set(questions.map((q) => q.id));
  const value = (id: string) => (isAnswerEmpty(answers[id]) ? undefined : answers[id]);
  return [
    ...questions.map((q) => ({ id: q.id, label: q.label, required: !!q.required, answer: value(q.id) })),
    ...Object.keys(answers)
      .filter((id) => !known.has(id) && value(id) !== undefined)
      .map((id) => ({ id, label: DELETED_QUESTION_LABEL, required: false, answer: value(id) })),
  ];
}

/**
 * Brouillon relu à l'ouverture : le modèle a pu changer depuis. On ne garde que ce que la page sait
 * encore afficher, sinon la cliente enverrait une réponse qu'elle ne voit pas.
 */
export function usableDraft(questions: Question[], draft: Answers): Answers {
  const out: Answers = {};
  for (const q of questions) {
    const value = draft[q.id];
    const options = hasOptions(q.type) ? q.options ?? [] : [];
    if (q.type === "scale") {
      if (typeof value === "number" && value >= 1 && value <= 10) out[q.id] = value;
    } else if (q.type === "multi" && options.length) {
      const kept = Array.isArray(value) ? value.filter((v) => options.includes(v)) : [];
      if (kept.length) out[q.id] = kept;
    } else if (typeof value === "string" && (!options.length || options.includes(value))) {
      out[q.id] = value;
    }
  }
  return out;
}

// ── Modèle ───────────────────────────────────────────────────────────────────

/** Question en cours d'édition : `pendingOption` est la réponse tapée mais pas encore ajoutée. */
export type DraftQuestion = Question & { pendingOption?: string };

/** Ajoute le choix en cours de frappe à la liste, sans doublon. */
export function commitPendingOption(q: DraftQuestion): DraftQuestion {
  const { pendingOption, ...rest } = q;
  const option = pendingOption?.trim();
  if (!option || !hasOptions(q.type) || q.options?.includes(option)) return rest;
  return { ...rest, options: [...(q.options ?? []), option] };
}

/** Questions telles qu'elles s'enregistrent : l'éditeur garde les choix d'un type à l'autre, pas la base. */
export function cleanQuestions(questions: DraftQuestion[]): Question[] {
  return questions.map((draft) => {
    const { options, reverse, ...q } = commitPendingOption(draft);
    return {
      ...q,
      label: q.label.trim(),
      ...(hasOptions(q.type) ? { options: options ?? [] } : {}),
      ...(q.type === "scale" && reverse ? { reverse: true } : {}),
    };
  });
}

/** Barème en cours d'édition : la borne d'un palier peut être vide le temps de la saisie. */
export type DraftScoring = Omit<Scoring, "bands"> & { bands: Array<{ upTo: number | null; label: string }> };

export interface TemplateProblem {
  message: string;
  /** Champ à corriger, pour y conduire la praticienne. */
  field: "name" | "questions" | "label" | "options" | "scoring" | "band" | "bandLimit";
  /** Rang de la question ou du palier concerné. */
  index?: number;
}

/** Premier défaut qui rendrait le questionnaire inutilisable, ou `null`. Ne contrôle que ce qui est fourni. */
export function templateProblem(tpl: { name?: string; questions?: Question[]; scoring?: DraftScoring | null }): TemplateProblem | null {
  const { name, questions, scoring } = tpl;
  if (name !== undefined && !name.trim()) return { field: "name", message: "Donnez un nom au modèle." };
  if (questions && !questions.length) return { field: "questions", message: "Ajoutez au moins une question." };
  for (const [index, q] of Array.from((questions ?? []).entries())) {
    if (!q.label.trim()) return { field: "label", index, message: `La question ${index + 1} n'a pas d'intitulé.` };
    if (q.type === "choice" && (q.options?.length ?? 0) < 2) {
      return { field: "options", index, message: `La question ${index + 1} est à choix unique : ajoutez au moins deux réponses possibles.` };
    }
    if (q.type === "multi" && !q.options?.length) {
      return { field: "options", index, message: `La question ${index + 1} est à choix multiple : ajoutez au moins une réponse possible.` };
    }
  }
  if (!scoring) return null;
  if (!scoring.bands.length) return { field: "scoring", message: "Ajoutez au moins un palier au bilan noté." };
  for (const [index, b] of Array.from(scoring.bands.entries())) {
    if (!b.label.trim()) return { field: "band", index, message: `Donnez un nom au palier ${index + 1}.` };
    if (b.upTo === null || b.upTo > 100) return { field: "bandLimit", index, message: `Indiquez jusqu'à quel score va le palier ${index + 1}, de 0 à 100.` };
    if (scoring.bands.findIndex((x) => x.upTo === b.upTo) < index) {
      return { field: "bandLimit", index, message: `Deux paliers s'arrêtent à ${b.upTo} : changez l'un des deux.` };
    }
  }
  if (questions && !questions.some((q) => q.type === "scale")) {
    return { field: "scoring", message: "Un bilan noté se calcule sur les questions « Échelle » : ajoutez-en une, ou décochez « Bilan noté »." };
  }
  return null;
}
