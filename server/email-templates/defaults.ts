/**
 * server/email-templates/defaults.ts
 *
 * Habillage commun à tous les e-mails, et textes d'origine des quatre e-mails que la
 * praticienne peut personnaliser.
 *
 * Un modèle est un fragment (contenu de la carte, sans <html>) : l'habillage est ajouté au
 * rendu. Les anciens modèles enregistrés en page complète restent rendus tels quels.
 * Les variables {{x.y}} sont remplacées à l'envoi par render.ts.
 */
import { escapeHtml } from "../html-shell";

export type EmailKind = "confirmation" | "reminder_d1" | "cancellation" | "relance";

export interface EmailTemplateDefault {
  subject: string;
  bodyHtml: string;
}

/** La réponse arrive à la praticienne. */
export const FOOTER_REPLY = "Une question ? Répondez à cet e-mail.";
/** E-mail du service à la praticienne : personne ne lit les réponses. */
export const FOOTER_SYSTEM = "E-mail automatique de Naturo Pro.";

export interface ShellOptions {
  /** Nom affiché au-dessus de la carte : celui que la cliente connaît. */
  brand?: string | null;
  footer?: string;
  /** Lien de désinscription, pour tout message qui n'est pas lié à un rendez-vous. */
  unsubscribeUrl?: string | null;
}

/** Réglages d'un e-mail tiré d'un modèle. */
export interface TemplateOptions extends ShellOptions {
  /** Phrase propre à cet envoi (acompte versé), ajoutée sous le texte du modèle. Texte simple. */
  note?: string | null;
}

// Écrits dans chaque balise : plusieurs messageries retirent la balise <style>.
const TAG_STYLES: Record<string, string> = {
  h1: "margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#1b4332",
  h2: "margin:24px 0 8px;font-size:17px;line-height:1.35;font-weight:700;color:#1b4332",
  p: "margin:0 0 12px;font-size:16px;line-height:1.55",
};
const BUTTON = "display:inline-block;margin:0 6px 10px 0;padding:12px 22px;border-radius:10px;font-size:16px;line-height:20px;font-weight:700;text-decoration:none";
const CLASS_STYLES: Record<string, string> = {
  info: "margin:16px 0;padding:14px 16px 2px;border:1px solid #cff2da;border-radius:10px;background:#faf8f4",
  "btn-row": "margin:24px 0 8px",
  btn: BUTTON,
  "btn-primary": "background:#186749;color:#ffffff;border:1px solid #186749",
  "btn-secondary": "background:#ffffff;color:#186749;border:1px solid #749a85",
  muted: "font-size:14px;color:#526f5d",
};

/** Pose les styles dans les balises ; un style déjà écrit l'emporte. */
function inlineStyles(html: string): string {
  return html.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (tag, name: string, attrs: string) => {
    const classes = /\bclass\s*=\s*"([^"]*)"/i.exec(attrs)?.[1].split(/\s+/) ?? [];
    const added = [TAG_STYLES[name.toLowerCase()], ...classes.map((c) => CLASS_STYLES[c])].filter(Boolean).join(";");
    if (!added) return tag;
    const own = /\sstyle\s*=\s*"([^"]*)"/i.exec(attrs);
    return own
      ? `<${name}${attrs.replace(own[0], ` style="${added};${own[1]}"`)}>`
      : `<${name}${attrs} style="${added}">`;
  });
}

/** Lien de désinscription, en HTML. */
export const unsubscribeHtml = (url: string) =>
  `<a href="${escapeHtml(url)}" style="color:#526f5d;">Ne plus recevoir ces messages</a>`;

/** Habillage d'un e-mail. `title` est du texte ; `bodyHtml` est inséré tel quel : échapper les données avant. */
export function emailShell(title: string, bodyHtml: string, opts: ShellOptions = {}): string {
  const footer = [escapeHtml(opts.footer ?? FOOTER_REPLY), opts.unsubscribeUrl ? unsubscribeHtml(opts.unsubscribeUrl) : ""];
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#faf8f4;font-family:Nunito,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#33373d;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;">
${opts.brand ? `<div style="margin:0 0 12px;font-size:16px;font-weight:700;color:#186749;">${escapeHtml(opts.brand)}</div>\n` : ""}<div style="background:#ffffff;border:1px solid #cff2da;border-radius:12px;padding:24px 20px;overflow-wrap:break-word;">${inlineStyles(bodyHtml)}</div>
<div style="margin-top:20px;font-size:13px;line-height:1.5;color:#526f5d;text-align:center;">${footer.filter(Boolean).join("<br>")}</div>
</div>
</body></html>`;
}

/** Ligne de boutons ; le premier est le bouton plein. */
export function emailButtons(...links: Array<{ href: string; label: string }>): string {
  return `<div class="btn-row">${links
    .map((l, i) => `<a href="${escapeHtml(l.href)}" class="btn ${i ? "btn-secondary" : "btn-primary"}">${escapeHtml(l.label)}</a>`)
    .join("")}</div>`;
}

/** Page complète (ancien format) plutôt que fragment ? */
export function isFullHtmlDocument(bodyHtml: string): boolean {
  return /<html[\s>]/i.test(bodyHtml) || /<!doctype/i.test(bodyHtml);
}

// ─── Textes d'origine ────────────────────────────────────────────────────────
// Pas de condition {{#if}} : une ligne dont la variable est vide disparaît au rendu.

const APPOINTMENT_LINES = `<p><strong>Date</strong> : {{appointment.date}}</p>
<p><strong>Durée</strong> : {{appointment.duration}}</p>
<p><strong>Prestation</strong> : {{appointment.category}}</p>
<p><strong>Lieu</strong> : {{appointment.address}}</p>
<p><strong>Lien de la visio</strong> : <a href="{{appointment.meetLink}}">{{appointment.meetLink}}</a></p>
<p><strong>Règlement</strong> : {{appointment.payment}}</p>`;

const SIGNATURE = `<p>À bientôt,<br>{{practitioner.name}}<br><a href="mailto:{{practitioner.email}}">{{practitioner.email}}</a></p>`;

export const DEFAULT_TEMPLATES: Record<EmailKind, EmailTemplateDefault> = {
  confirmation: {
    subject: "Confirmation de votre rendez-vous du {{appointment.date}}",
    bodyHtml: `<h1>Bonjour {{client.firstName}},</h1>
<p>Votre rendez-vous est confirmé.</p>
<div class="info">
${APPOINTMENT_LINES}
</div>
<p>Ouvrez le fichier joint pour l'ajouter à votre agenda.</p>
<p>Un empêchement ? Vous pouvez déplacer ou annuler votre rendez-vous en ligne.</p>
<div class="btn-row"><a href="{{cancelLink}}" class="btn btn-secondary">Gérer mon rendez-vous</a></div>
${SIGNATURE}`,
  },
  reminder_d1: {
    subject: "Rappel : votre rendez-vous {{appointment.when}} à {{appointment.time}}",
    bodyHtml: `<h1>Bonjour {{client.firstName}},</h1>
<p>Petit rappel : vous avez rendez-vous <strong>{{appointment.when}}</strong>.</p>
<div class="info">
${APPOINTMENT_LINES}
</div>
<p>Merci de confirmer votre venue en un clic.</p>
<div class="btn-row"><a href="{{confirmLink}}" class="btn btn-primary">Je confirme ma venue</a> <a href="{{cancelLink}}" class="btn btn-secondary">Déplacer ou annuler</a></div>
${SIGNATURE}`,
  },
  cancellation: {
    subject: "Annulation de votre rendez-vous du {{appointment.date}}",
    bodyHtml: `<h1>Bonjour {{client.firstName}},</h1>
<p>Votre rendez-vous a bien été annulé.</p>
<div class="info">
<p><strong>Date</strong> : {{appointment.date}}</p>
<p><strong>Prestation</strong> : {{appointment.category}}</p>
</div>
<p>Vous pouvez reprendre rendez-vous quand vous le souhaitez.</p>
<div class="btn-row"><a href="{{bookingLink}}" class="btn btn-primary">Reprendre rendez-vous</a></div>
${SIGNATURE}`,
  },
  // Envoyée RELANCE_DAYS jours après le dernier rendez-vous d'une cliente qui n'en a pas repris,
  // si la praticienne a allumé l'interrupteur de l'onglet Relance.
  relance: {
    subject: "Comment allez-vous depuis votre dernière consultation ?",
    bodyHtml: `<h1>Bonjour {{client.firstName}},</h1>
<p>Un petit mot pour prendre de vos nouvelles depuis notre dernière consultation.</p>
<p>Les changements d'hygiène de vie portent leurs fruits dans la durée : un point de suivi permet d'ajuster vos conseils et de consolider vos progrès.</p>
<div class="btn-row"><a href="{{bookingLink}}" class="btn btn-primary">Reprendre rendez-vous</a></div>
${SIGNATURE}`,
  },
};

export function getDefaultTemplate(kind: EmailKind): EmailTemplateDefault {
  return DEFAULT_TEMPLATES[kind];
}
