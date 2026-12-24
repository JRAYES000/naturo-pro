/**
 * server/email-templates/render.ts — remplit un modèle d'e-mail.
 *
 * Les valeurs sont échappées dans le corps, jamais dans l'objet : un objet est du texte, et
 * « L'Atelier » y devenait « L&#39;Atelier ».
 */
import { escapeHtml } from "../html-shell";
import { emailShell, FOOTER_REPLY, isFullHtmlDocument, unsubscribeHtml, type TemplateOptions } from "./defaults";

/** Variables acceptées dans un modèle. La liste montrée à l'écran est dans client/src/lib/template-vars.ts. */
export const TEMPLATE_VAR_NAMES = [
  "client.name", "client.firstName", "client.email",
  "appointment.date", "appointment.day", "appointment.when", "appointment.time", "appointment.duration",
  "appointment.category", "appointment.address", "appointment.meetLink", "appointment.payment",
  "practitioner.name", "practitioner.email",
  "confirmLink", "cancelLink", "bookingLink",
] as const;
export type TemplateVars = Partial<Record<(typeof TEMPLATE_VAR_NAMES)[number], string>>;

const VAR_RE = /\{\{\s*([^}#/\s][^}]*?)\s*\}\}/g;

/** Valeur d'une variable ; undefined si le nom est inconnu, "" si elle n'a pas de valeur ici. */
function valueOf(name: string, vars: TemplateVars): string | undefined {
  if (!(TEMPLATE_VAR_NAMES as readonly string[]).includes(name)) return undefined;
  return vars[name as keyof TemplateVars]?.trim() ?? "";
}

/** Retire ce que des variables vides laisseraient derrière elles : « Lieu : », un bouton sans adresse. */
function dropEmptyParts(html: string, vars: TemplateVars): string {
  const isEmpty = (name: string) => valueOf(name, vars) === "";
  return html
    .replace(/<(p|div|li)\b[^>]*>((?:(?!<\/?(?:p|div|li|ul|ol|table|h[1-6])\b)[\s\S])*)<\/\1>\s*/gi, (block, _tag, inner: string) => {
      const names = Array.from(inner.matchAll(VAR_RE), (m) => m[1]);
      if (!names.length || !names.every(isEmpty)) return block;
      const label = inner.replace(/<[^>]*>/g, "").replace(VAR_RE, "").replace(/&nbsp;/g, " ").trim();
      return !label || label.endsWith(":") ? "" : block;
    })
    .replace(/<a\b[^>]*\bhref\s*=\s*["']\s*\{\{\s*([^}\s]+)\s*\}\}\s*["'][^>]*>[\s\S]*?<\/a>/gi, (link, name: string) => (isEmpty(name) ? "" : link))
    .replace(/<div class="btn-row">\s*<\/div>\s*/gi, "");
}

function interpolate(template: string, vars: TemplateVars, format: (value: string) => string): string {
  // Une variable inconnue reste visible : c'est une faute de frappe à corriger, pas à cacher.
  let out = template.replace(/\{\{#if\s+([^}\s]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, name: string, body: string) => (valueOf(name, vars) ? body : ""));
  // La date porte déjà l'heure : à côté de {{appointment.time}}, elle ne la répète pas.
  const day = /\{\{\s*appointment\.time\s*\}\}/.test(out) ? vars["appointment.day"] : undefined;
  out = out.replace(VAR_RE, (match, name: string) => {
    const value = name === "appointment.date" && day ? day : valueOf(name, vars);
    return value === undefined ? match : format(value);
  });
  return out.replace(/Bonjour\s+,/g, "Bonjour,");
}

/** Objet d'un e-mail : du texte, sans les caractères de contrôle qui permettraient d'y glisser un en-tête. */
export function subjectText(v: string): string {
  return Array.from(String(v ?? "")).filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join("").trim();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: "\u00a0", eacute: "é", egrave: "è", agrave: "à" };

/** Version texte d'un corps d'e-mail : même contenu, l'adresse des liens entre parenthèses. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|head|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/a>\s*(?=<a\b)/gi, "</a><br>")
    .replace(/<a\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const label = inner.replace(/<[^>]*>/g, "").trim();
      return !label || href === label || href === `mailto:${label}` ? label || href : `${label} (${href})`;
    })
    .replace(/\s*\n\s*/g, " ")
    .replace(/<br\s*\/?>\s*/gi, "\n")
    .replace(/<\/(div|h[1-6]|table|ul|ol)>\s*/gi, "\n\n")
    .replace(/<\/(p|li|tr)>\s*/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp|eacute|egrave|agrave);/g, (_m, e: string) => ENTITIES[e])
    .split("\n").map((l) => l.trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface RenderedTemplate {
  subject: string;
  html: string;
  text: string;
}

/** Remplit l'objet et le corps d'un modèle, puis l'habille. */
export function renderTemplate(
  template: { subject: string; bodyHtml: string },
  vars: TemplateVars,
  opts: TemplateOptions = {},
): RenderedTemplate {
  const subject = subjectText(interpolate(template.subject, vars, (v) => v));
  const { note, ...shell } = opts;
  const extra = note ? `<p>${escapeHtml(note)}</p>` : "";
  let body = interpolate(dropEmptyParts(template.bodyHtml, vars), vars, escapeHtml);
  body = /<\/body>/i.test(body) ? body.replace(/<\/body>/i, (end) => extra + end) : body + extra;
  const { unsubscribeUrl } = shell;
  let html: string;
  if (!isFullHtmlDocument(template.bodyHtml)) {
    html = emailShell(subject, body, { brand: vars["practitioner.name"], ...shell });
  } else if (unsubscribeUrl) {
    // Ancien modèle en page complète : il garde sa présentation, avec le lien obligatoire.
    const link = `<p style="text-align:center;font-size:13px;">${unsubscribeHtml(unsubscribeUrl)}</p>`;
    html = /<\/body>/i.test(body) ? body.replace(/<\/body>/i, (end) => link + end) : body + link;
  } else {
    html = body;
  }
  const text = [htmlToText(body), "", shell.footer ?? FOOTER_REPLY, unsubscribeUrl ? `Ne plus recevoir ces messages : ${unsubscribeUrl}` : ""]
    .join("\n").trim();
  return { subject, html, text };
}
