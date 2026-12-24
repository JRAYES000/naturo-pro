/**
 * client/src/lib/template-vars.ts — informations insérables dans un modèle d'e-mail, et leur
 * affichage en étiquettes dans l'éditeur.
 *
 * Les noms acceptés par le serveur sont dans server/email-templates/render.ts
 * (TEMPLATE_VAR_NAMES) : le test compare les deux listes.
 */
export type EmailKind = "confirmation" | "reminder_d1" | "cancellation" | "relance";

export interface TemplateVariable {
  /** Texte exact du modèle, ex. {{client.name}} */
  placeholder: string;
  /** Nom français de l'information. */
  label: string;
  example: string;
  /** E-mails où l'information existe ; partout si absent. */
  kinds?: EmailKind[];
  /** Lien : inséré sous forme de bouton portant ce texte. */
  button?: string;
}

const RDV: EmailKind[] = ["confirmation", "reminder_d1", "cancellation"];
const A_VENIR: EmailKind[] = ["confirmation", "reminder_d1"];

export const TEMPLATE_VARS: TemplateVariable[] = [
  { placeholder: "{{client.firstName}}", label: "Prénom de la cliente", example: "Marie" },
  { placeholder: "{{client.name}}", label: "Nom de la cliente", example: "Marie Dupont" },
  { placeholder: "{{client.email}}", label: "E-mail de la cliente", example: "marie@exemple.fr" },
  { placeholder: "{{appointment.date}}", label: "Date et heure", example: "samedi 9 mai 2026 à 14:30", kinds: RDV },
  { placeholder: "{{appointment.day}}", label: "Date seule", example: "samedi 9 mai 2026", kinds: RDV },
  { placeholder: "{{appointment.time}}", label: "Heure", example: "14:30", kinds: RDV },
  { placeholder: "{{appointment.when}}", label: "Quand (demain, le lundi…)", example: "demain", kinds: RDV },
  { placeholder: "{{appointment.duration}}", label: "Durée", example: "1 h", kinds: RDV },
  { placeholder: "{{appointment.category}}", label: "Prestation", example: "Consultation de naturopathie", kinds: RDV },
  { placeholder: "{{appointment.address}}", label: "Lieu", example: "Au cabinet, 12 rue de la Paix, Paris", kinds: RDV },
  { placeholder: "{{appointment.meetLink}}", label: "Lien de la visio", example: "https://meet.google.com/abc-defg-hij", kinds: A_VENIR },
  { placeholder: "{{appointment.payment}}", label: "Règlement déjà fait", example: "Acompte de 20 € payé, reste 50 € à régler", kinds: A_VENIR },
  { placeholder: "{{practitioner.name}}", label: "Votre nom", example: "Camille Martin" },
  { placeholder: "{{practitioner.email}}", label: "Votre e-mail", example: "contact@moncabinet.fr" },
  { placeholder: "{{confirmLink}}", label: "Bouton de confirmation", example: "lien rempli à l'envoi", kinds: ["reminder_d1"], button: "Je confirme ma venue" },
  { placeholder: "{{cancelLink}}", label: "Bouton de gestion du rendez-vous", example: "lien rempli à l'envoi", kinds: A_VENIR, button: "Déplacer ou annuler" },
  { placeholder: "{{bookingLink}}", label: "Bouton de réservation", example: "votre page de réservation", kinds: ["confirmation", "cancellation", "relance"], button: "Reprendre rendez-vous" },
];

export const varName = (placeholder: string) => placeholder.replace(/[{}\s]/g, "");
export const varsForKind = (kind: EmailKind) => TEMPLATE_VARS.filter((v) => !v.kinds || v.kinds.includes(kind));

const LABELS = new Map(TEMPLATE_VARS.map((v) => [varName(v.placeholder), v.label]));

/** Étiquette non modifiable d'une variable. Vide si le nom est inconnu : la faute doit se voir. */
function chip(name: string): string {
  const label = LABELS.get(name);
  return label ? `<span contenteditable="false" data-var="${name}">${label}</span>` : "";
}

/** Modèle → éditeur : chaque {{variable}} du texte devient une étiquette ; les adresses de lien ne bougent pas. */
export function withChips(html: string): string {
  return html.split(/(<[^>]*>)/).map((part) => (part.startsWith("<") ? part
    : part.replace(/\{\{\s*([^{}#/\s]+)\s*\}\}/g, (raw, name: string) => chip(name) || raw))).join("");
}

/** Éditeur → modèle. */
export function withoutChips(html: string): string {
  return html.replace(/<span\b[^>]*\bdata-var="([^"]+)"[^>]*>[\s\S]*?<\/span>/gi, "{{$1}}");
}

/** Objet → champ de saisie : « {{appointment.date}} » y devient « [Date et heure] ». */
export function subjectWithLabels(subject: string): string {
  return subject.replace(/\{\{\s*([^{}#/\s]+)\s*\}\}/g, (raw, name: string) => (LABELS.has(name) ? `[${LABELS.get(name)}]` : raw));
}

/** Champ de saisie → objet. */
export function subjectFromLabels(text: string): string {
  return TEMPLATE_VARS.reduce((out, v) => out.replaceAll(`[${v.label}]`, v.placeholder), text);
}

/** Code à insérer dans l'éditeur ou dans le HTML : une étiquette, ou un bouton pour un lien. */
export function insertHtml(v: TemplateVariable, visual: boolean): string {
  if (v.button) return `<a href="${v.placeholder}" class="btn ${v.placeholder === "{{cancelLink}}" ? "btn-secondary" : "btn-primary"}">${v.button}</a>`;
  return visual ? `${chip(varName(v.placeholder))}&nbsp;` : v.placeholder;
}

/** Ajoute le bouton de confirmation à un rappel enregistré avant qu'il existe. */
export function addConfirmButton(html: string): string {
  const button = insertHtml(TEMPLATE_VARS.find((v) => v.placeholder === "{{confirmLink}}")!, false);
  if (/<div class="btn-row">/.test(html)) return html.replace(/<div class="btn-row">/, (row) => `${row}${button} `);
  const row = `<div class="btn-row">${button}</div>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, (end) => row + end) : html + row;
}
