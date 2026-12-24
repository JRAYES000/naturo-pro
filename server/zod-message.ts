/**
 * Première erreur d'un corps refusé par Zod, dite à l'écran : « Téléphone : 50 caractères au plus. »
 * Remplace « Invalide », qui ne nommait aucun champ.
 */
import type { ZodError, ZodIssue } from "zod";

/** Messages que Zod écrit en anglais quand le schéma n'en donne pas. */
const DEFAULT_MESSAGE = /^(Required|Invalid|Expected|String must|Number must|Array must|Unrecognized)/;

function describe(issue: ZodIssue): string {
  if (!DEFAULT_MESSAGE.test(issue.message)) return issue.message;
  switch (issue.code) {
    case "too_big":
      return issue.type === "string" ? `${issue.maximum} caractères au plus.`
        : issue.type === "number" ? `${issue.maximum} au plus.` : "trop d'éléments.";
    case "too_small":
      return issue.type === "string" ? (issue.minimum === 1 ? "à remplir." : `${issue.minimum} caractères au moins.`)
        : issue.type === "number" ? `${issue.minimum} au moins.` : "à remplir.";
    case "invalid_string":
      return issue.validation === "email" ? "adresse e-mail invalide."
        : issue.validation === "url" ? "lien invalide, il commence par https://." : "format invalide.";
    case "invalid_type":
      return issue.received === "undefined" || issue.received === "null" ? "à remplir." : "valeur invalide.";
    case "unrecognized_keys":
      return "champ inconnu.";
    default:
      return "valeur invalide.";
  }
}

/** Corps de la réponse 400 : le message, le champ en cause et le détail que lisent déjà certains écrans. */
export function zodMessage(
  error: ZodError,
  labels: Record<string, string> = {},
): { message: string; field: string | null; errors: ZodIssue[] } {
  const issue = error.errors[0];
  const field = issue?.path.length ? String(issue.path[issue.path.length - 1]) : null;
  const written = issue && !DEFAULT_MESSAGE.test(issue.message);
  const label = (field && labels[field]) ?? null;
  const text = issue ? describe(issue) : "Vérifiez les champs saisis.";
  const message = written ? text : label ? `${label} : ${text}` : "Un des champs n'est pas valide. Vérifiez votre saisie.";
  return { message, field, errors: error.errors };
}
