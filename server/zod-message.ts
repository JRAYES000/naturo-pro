/**
 * Corps refusé par Zod, dit à l'écran : « Téléphone : 50 caractères au maximum. »
 * Remplace « Données invalides », qui ne nommait aucun champ. La valeur saisie n'y figure jamais.
 */
import type { ZodError, ZodIssue } from "zod";

/** Nom des champs communs à plusieurs routes. Une route passe les siens, qui l'emportent. */
const LABELS: Record<string, string> = {
  firstName: "Prénom", lastName: "Nom", email: "E-mail", phone: "Téléphone", dateOfBirth: "Date de naissance",
  address: "Adresse", postalCode: "Code postal", city: "Ville", allergies: "Allergies", antecedents: "Antécédents",
  currentTreatments: "Traitements en cours", lifestyleNotes: "Hygiène de vie", penseBete: "Pense-bête",
  companyName: "Raison sociale", companySiret: "SIREN ou SIRET", companyVatNumber: "N° de TVA",
  heightCm: "Taille", weightKg: "Poids", name: "Nom", title: "Titre", description: "Description", notes: "Notes",
  theme: "Thème", content: "Texte", text: "Texte", body: "Texte", section: "Titre de section", items: "Conseil",
  durationDays: "Durée", durationMinutes: "Durée", startDate: "Date de début", filename: "Nom du fichier",
  startAt: "Heure de début", endAt: "Heure de fin", priceCents: "Tarif", category: "Catégorie",
};

/** Textes que Zod écrit lui-même, en anglais, quand le schéma n'en donne pas. */
const ZOD_TEXT = /^(Required$|Invalid\b|Expected |(String|Number|Array|Date|BigInt) must |Unrecognized key|Intersection results)/;
const written = (issue: ZodIssue) => !ZOD_TEXT.test(issue.message);

/** Une union (adresse valide ou vide) range la vraie cause dans ses sous-erreurs. */
function cause(issue: ZodIssue): ZodIssue {
  if (issue.code !== "invalid_union") return issue;
  const inner = issue.unionErrors.flatMap((e) => e.errors);
  return inner.find((i) => i.code !== "invalid_literal" && i.code !== "invalid_type") ?? inner[0] ?? issue;
}

function reason(issue: ZodIssue): string {
  switch (issue.code) {
    case "too_big":
      return issue.type === "string" ? `${issue.maximum} caractères au maximum` : `${issue.maximum} au maximum`;
    case "too_small":
      if (issue.type === "string") return Number(issue.minimum) <= 1 ? "à remplir" : `${issue.minimum} caractères au minimum`;
      return issue.type === "array" || !issue.inclusive ? "à remplir" : `${issue.minimum} au minimum`;
    case "invalid_string":
      if (issue.validation === "email") return "adresse incomplète ou mal écrite";
      return issue.validation === "url" ? "lien incomplet, il doit commencer par https://" : "valeur à corriger";
    case "invalid_type":
      return issue.received === "undefined" || issue.received === "null" ? "à remplir" : "valeur à corriger";
    default:
      return "valeur à corriger";
  }
}

/**
 * Corps de la réponse 400. Un message écrit dans le schéma passe tel quel ; s'il commence par une
 * minuscule, le nom du champ le précède. `field` désigne le champ à l'écran.
 */
export function zodMessage(
  error: ZodError, labels: Record<string, string> = {},
): { message: string; field: string | null; errors: ZodIssue[] } {
  const labelOf = (issue: ZodIssue) =>
    [...issue.path].reverse().map((key) => labels[key] ?? LABELS[key]).find((l) => typeof l === "string");
  const issues = error.errors.map(cause);
  const issue = issues.find((i) => written(i) || labelOf(i)) ?? issues[0];
  const label = labelOf(issue);
  const field = [...issue.path].reverse().find((key): key is string => typeof key === "string") ?? null;
  const text = written(issue) ? issue.message : reason(issue);
  const message = written(issue) && !/^[a-zà-ÿ]/.test(text) ? text
    : label ? `${label} : ${text}` : "Un des champs n'est pas valide. Vérifiez votre saisie.";
  return { message: /[.!?…]$/.test(message) ? message : `${message}.`, field, errors: error.errors };
}
