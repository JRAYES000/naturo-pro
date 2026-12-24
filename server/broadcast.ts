/**
 * server/broadcast.ts — message groupé à toutes les clientes (lot 2b, parité naturooo).
 *
 * Fermeture du cabinet, nouvel atelier, changement d'adresse : la praticienne écrit
 * une fois, chaque cliente reçoit son email personnalisé ({prenom}). Chaque envoi
 * porte un lien de désinscription (et l'en-tête List-Unsubscribe en un clic) :
 * une cliente désinscrite ne reçoit plus les messages groupés, mais toujours les
 * emails de ses rendez-vous. Fonctions pures, testées ; l'envoi est dans
 * routes/broadcasts.ts.
 */

import { escapeHtml as esc } from "./html-shell";
import { emailShell } from "./email-templates/defaults";

export const BROADCAST_LIMITS = {
  /** Messages groupés par praticienne sur 24 h glissantes. */
  maxPerDay: 2,
  maxRecipients: 1000,
  subjectMax: 150,
  bodyMax: 10_000,
  /** Destinataires au plus pendant la première semaine d'un compte non abonné, sur l'envoi de Naturo Pro. */
  newAccountRecipients: 50,
  /** Pause entre deux envois : Resend limite le débit par compte. */
  pauseMs: 600,
};

type ClientLike = {
  id: number;
  firstName: string;
  lastName: string;
  email?: string | null;
  archivedAt?: number | null;
  emailOptOutAt?: number | null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Clientes destinataires : email valide, ni archivée ni désinscrite, une fois par adresse. */
export function broadcastRecipients<T extends ClientLike>(clients: T[]): T[] {
  const vues = new Set<string>();
  const out: T[] = [];
  for (const c of clients) {
    const email = (c.email || "").trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email) || c.archivedAt || c.emailOptOutAt || vues.has(email)) continue;
    vues.add(email);
    out.push(c);
  }
  return out;
}

/** Remplace {prenom} et {nom} (insensible à la casse, accents tolérés). */
export function personalize(text: string, c: { firstName?: string | null; lastName?: string | null }): string {
  return text
    .replace(/\{\s*pr[ée]nom\s*\}/gi, (c.firstName || "").trim())
    .replace(/\{\s*nom\s*\}/gi, (c.lastName || "").trim());
}

/**
 * Garde-fous de l'envoi par Naturo Pro, dont toutes les praticiennes partagent l'adresse : un
 * compte pas encore abonné doit avoir confirmé son e-mail, et reste sous un plafond la première
 * semaine. Rend le motif du refus, ou null.
 */
export function broadcastRefusal(
  user: { plan?: string | null; emailVerifiedAt?: number | null; createdAt: number },
  recipients: number,
  usesOwnKey: boolean,
  now = Date.now(),
): string | null {
  if (usesOwnKey || user.plan === "active") return null;
  if (!user.emailVerifiedAt) return "Confirmez d'abord votre adresse e-mail : le bandeau en haut de l'application permet de recevoir un nouveau lien.";
  if (now - user.createdAt < 7 * 86_400_000 && recipients > BROADCAST_LIMITS.newAccountRecipients) {
    return `Pendant les 7 premiers jours, un message groupé est limité à ${BROADCAST_LIMITS.newAccountRecipients} clientes.`;
  }
  return null;
}

/** Texte brut → HTML : paragraphes, retours à la ligne et liens cliquables. */
export function textToHtml(text: string): string {
  return text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((para) => {
    const html = esc(para.trim())
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>')
      .replace(/\n/g, "<br>");
    return html ? `<p style="font-size:15px;line-height:1.6;margin:0 0 14px">${html}</p>` : "";
  }).join("");
}

export function renderBroadcastEmail(opts: {
  subject: string;
  body: string;
  client: { firstName?: string | null; lastName?: string | null };
  practitionerName: string;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = personalize(opts.subject, opts.client).trim();
  const body = personalize(opts.body, opts.client).trim();
  const pied = `Vous recevez ce message en tant que cliente de ${opts.practitionerName}. Une question ? Répondez à cet e-mail.`;
  const html = emailShell(subject, textToHtml(body), { brand: opts.practitionerName, footer: pied, unsubscribeUrl: opts.unsubscribeUrl });
  const text = `${body}\n\n--\n${pied}\nNe plus recevoir ces messages : ${opts.unsubscribeUrl}`;
  return { subject, html, text };
}

/** En-têtes de désinscription en un clic (RFC 8058), attendus par Gmail et Yahoo. */
export function unsubscribeHeaders(url: string): Record<string, string> {
  return { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

export function unsubscribeUrl(token: string, appUrl = process.env.APP_URL || "https://app.ecole-naturo.fr"): string {
  return `${appUrl}/api/public/unsubscribe/${token}`;
}
