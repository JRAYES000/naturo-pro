/**
 * server/errors.ts — ce qu'une erreur dit au journal, et ce qu'elle dit à l'écran.
 *
 * Drizzle recopie la requête SQL et ses paramètres dans le message de l'erreur : renvoyé au
 * navigateur ou journalisé tel quel, il y publie les données saisies, santé comprise.
 */

export const GENERIC_ERROR_MESSAGE = "Une erreur est survenue, réessayez dans un instant.";

type AnyError = {
  message?: unknown; code?: unknown; errno?: unknown; sqlMessage?: unknown; query?: unknown; cause?: unknown;
  stack?: unknown; type?: unknown; status?: unknown; statusCode?: unknown;
};

const asError = (e: unknown): AnyError => (e && typeof e === "object" ? (e as AnyError) : { message: e });

function isDatabaseError(e: AnyError): boolean {
  return (
    typeof e.query === "string" ||
    typeof e.sqlMessage === "string" ||
    String(e.code ?? "").startsWith("SQLITE_") ||
    String(e.message ?? "").startsWith("Failed query")
  );
}

/** Erreur de base telle que le pilote l'a levée : Drizzle l'enveloppe et la range dans `cause`. */
const driverError = (err: AnyError): AnyError => (err.cause ? asError(err.cause) : err);

/** Ligne refusée parce qu'elle existe déjà (index unique ou clé primaire). */
export function isDuplicateKeyError(e: unknown): boolean {
  const { code, errno } = driverError(asError(e));
  return code === "ER_DUP_ENTRY" || errno === 1062 || /^SQLITE_CONSTRAINT_(UNIQUE|PRIMARYKEY)$/.test(String(code));
}

/** Valeur que la colonne ne peut pas contenir : trop longue, hors bornes, mal formée. */
export function isRejectedValueError(e: unknown): boolean {
  return /^(ER_DATA_TOO_LONG|ER_TRUNCATED_WRONG_VALUE\w*|ER_WARN_DATA_OUT_OF_RANGE|WARN_DATA_TRUNCATED)$/.test(String(driverError(asError(e)).code));
}

/** MariaDB recopie parfois la valeur refusée : seuls les noms de colonne et d'index restent. */
const maskValues = (message: string) =>
  message.replace(/entry '.*' for key/i, "entry '…' for key").replace(/value: '.*' for/i, "value: '…' for");

/** Résumé pour le journal. Une erreur de base est réduite à son code et à sa cause. */
export function errorSummary(e: unknown): string {
  const err = asError(e);
  if (!isDatabaseError(err)) return String(err.stack || err.message || e);
  const cause = driverError(err);
  const text = String(cause.sqlMessage ?? cause.message ?? "");
  const detail = text.startsWith("Failed query") ? "" : maskValues(text);
  return ["Erreur de base de données", cause.code ?? err.code, detail].filter(Boolean).join(" · ");
}

/** Message métier d'une erreur, ou le repli si elle vient de la base ou n'en porte pas. */
export function messageForUser(e: unknown, fallback = GENERIC_ERROR_MESSAGE): string {
  const err = asError(e);
  return !isDatabaseError(err) && typeof err.message === "string" && err.message ? err.message : fallback;
}

/** Réponse HTTP d'une erreur que la route n'a pas traitée. */
export function errorResponse(e: unknown): { status: number; message: string } {
  const err = asError(e);
  if (err.type === "entity.too.large") return { status: 413, message: "Fichier trop volumineux." };
  if (err.type === "entity.parse.failed") return { status: 400, message: "Requête illisible." };
  if (e instanceof URIError) return { status: 400, message: "Adresse invalide." };
  const refusal = isDatabaseError(err) ? driverError(err).code : undefined;
  // Second code : le texte dépasse la colonne et la coupe tombe au milieu d'une lettre accentuée.
  if (refusal === "ER_DATA_TOO_LONG" || refusal === "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD") {
    return { status: 400, message: "Un des textes saisis est trop long. Raccourcissez-le, puis réessayez." };
  }
  if (refusal === "ER_WARN_DATA_OUT_OF_RANGE") {
    return { status: 400, message: "Un des nombres saisis est trop grand. Corrigez-le, puis réessayez." };
  }
  const declared = Number(err.status ?? err.statusCode);
  const status = declared >= 400 && declared <= 599 ? declared : 500;
  return { status, message: status >= 500 ? GENERIC_ERROR_MESSAGE : messageForUser(e) };
}

type ZodIssueLike = {
  path: (string | number)[]; code: string; type?: string; validation?: unknown;
  minimum?: unknown; maximum?: unknown; message: string;
};

function issueReason(i: ZodIssueLike): string {
  if (i.code === "too_big" && i.type === "string") return `${i.maximum} caractères au maximum`;
  if (i.code === "too_small" && i.type === "string") {
    return Number(i.minimum) <= 1 ? "à remplir" : `${i.minimum} caractères au minimum`;
  }
  if (i.code === "too_big") return `${i.maximum} au maximum`;
  if (i.code === "too_small") return `${i.minimum} au minimum`;
  if (i.validation === "email") return "adresse e-mail incomplète ou mal écrite";
  if (i.validation === "url") return "lien incomplet, il doit commencer par https://";
  return "valeur à corriger";
}

/**
 * Première erreur de saisie, en français et nommée : « Lien d'avis Google : lien incomplet… ».
 * La valeur saisie n'y figure jamais. `field` permet à l'écran de désigner le champ.
 */
export function validationError(
  issues: ZodIssueLike[], labels: Record<string, string>, fallback = "Données invalides",
): { message: string; field?: string } {
  const issue = issues.find((i) => labels[String(i.path[0])]);
  if (!issue) return { message: fallback };
  const field = String(issue.path[0]);
  return { message: `${labels[field]} : ${issue.code === "custom" ? issue.message : issueReason(issue)}.`, field };
}
