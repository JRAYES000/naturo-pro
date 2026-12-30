// ─────────────────────────────────────────────────────────────────────────────
// Email module — Emailit (système) + Resend (clés des praticiennes) + templates HTML pour Naturo Pro
// Phase 0.7 — Rappels J-1 + récap quotidien praticienne
// ─────────────────────────────────────────────────────────────────────────────
import { Resend } from "resend";
import { TRIAL_DAYS } from "@shared/plan-access";
import { formatDateHeureCabinet, formatHeureCabinet, formatTarif } from "@shared/format";
import { APP_TZ } from "./timezone";
import { escapeHtml } from "./html-shell";
import { emailButtons, emailShell, FOOTER_REPLY, FOOTER_SYSTEM } from "./email-templates/defaults";
import { subjectText } from "./email-templates/render";
import { errorSummary } from "./errors";

// Cache des instances Resend par clé (une praticienne = une clé)
const resendCache = new Map<string, Resend>();

function getResend(apiKey: string): Resend {
  let inst = resendCache.get(apiKey);
  if (!inst) {
    inst = new Resend(apiKey);
    resendCache.set(apiKey, inst);
  }
  return inst;
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

export interface EmailConfig {
  apiKey: string;
  /** Transport : « emailit » pour la config système, « resend » (défaut) pour la clé d'une praticienne. */
  provider?: "emailit" | "resend";
  fromAddress: string;
  fromName?: string | null;
  replyTo?: string | null;
  /** Praticienne au nom de qui part l'e-mail : ses échecs d'envoi sont notés sur son compte. */
  ownerId?: number;
  /** Ne jamais repartir par le domaine de Naturo Pro si celui de la praticienne n'est pas vérifié. */
  noSystemFallback?: boolean;
}

/** Expéditeur affiché. Virgule, chevrons ou guillemets dans un nom faisaient refuser l'envoi. */
function fromHeader(cfg: EmailConfig): string {
  const name = subjectText(cfg.fromName ?? "").replace(/[<>",;:\\]/g, " ").replace(/\s+/g, " ").trim();
  return name ? `${name} <${cfg.fromAddress}>` : cfg.fromAddress;
}

/**
 * Échec d'envoi dit à la praticienne : quoi faire, sans recopier la réponse du prestataire.
 * `ownKey` : l'envoi passait par sa propre clé Resend, donc par des réglages à elle.
 */
export function sendErrorMessage(error: string, ownKey: boolean): string {
  if (/invalid.{0,40}(`?to`?\b|recipient)|recipient.{0,40}(invalid|reject)/i.test(error)) {
    return "L'adresse e-mail d'une cliente a été refusée. Vérifiez-la dans sa fiche.";
  }
  if (!ownKey) return "Le service d'envoi de Naturo Pro n'a pas répondu. Les prochains e-mails seront envoyés dès son retour.";
  if (/domain is not verified|testing emails/i.test(error)) {
    return "Votre adresse d'expéditeur n'est pas validée chez Resend. Validez votre domaine sur resend.com, ou retirez votre clé pour envoyer avec l'adresse de Naturo Pro.";
  }
  if (/api key|unauthori[sz]ed|forbidden|restricted/i.test(error)) {
    return "Resend refuse votre clé d'envoi. Créez une nouvelle clé sur resend.com, puis collez-la dans Paramètres.";
  }
  if (/quota|rate limit|too many|limit/i.test(error)) {
    return "La limite d'envoi de votre compte Resend est atteinte. Les envois reprendront quand elle sera levée.";
  }
  if (/fetch|network|timeout|timed out|socket|ECONN|ENOTFOUND|resolve/i.test(error)) {
    return "Resend n'a pas répondu au dernier envoi.";
  }
  return "Resend a refusé le dernier envoi. Vérifiez votre clé et votre adresse d'expéditeur dans Paramètres.";
}

/** Note le résultat sur le compte. Un problème ici ne doit pas faire croire à un e-mail non parti. */
async function noteResult(cfg: EmailConfig, res: SendResult): Promise<void> {
  if (!cfg.ownerId) return;
  try {
    const { storage } = await import("./storage");
    await storage.recordEmailResult(cfg.ownerId, res.ok ? null : sendErrorMessage(res.error, cfg.provider !== "emailit"));
  } catch (e: any) {
    console.error(`[email] état d'envoi non noté user=${cfg.ownerId} :`, errorSummary(e));
  }
}

export interface EmailAttachment {
  filename: string;
  content: Buffer | string; // Buffer ou base64
  contentType?: string;
}

/**
 * Config de repli quand la clé Resend d'une praticienne refuse son adresse
 * d'expédition (« The gmail.com domain is not verified »). Cas type : une adresse
 * Gmail ou Orange, domaine qu'elle ne pourra jamais vérifier chez Resend — tous ses
 * emails échouaient en silence (confirmations, rappels, récap).
 *
 * On renvoie alors par la clé système, sous le nom de la praticienne, avec son
 * adresse en réponse : la cliente voit « Céline <noreply@…> » et lui répond à elle.
 * `null` si l'erreur est d'une autre nature, si la config est déjà la config
 * système, ou si aucune clé système n'est définie.
 */
export function unverifiedDomainFallback(
  cfg: EmailConfig,
  error: string,
  system: EmailConfig | null,
): EmailConfig | null {
  if (!system || !/domain is not verified/i.test(error)) return null;
  if (cfg.apiKey === system.apiKey && cfg.fromAddress === system.fromAddress) return null;
  return {
    ...(system.provider ? { provider: system.provider } : {}),
    apiKey: system.apiKey,
    fromAddress: system.fromAddress,
    fromName: cfg.fromName || system.fromName || null,
    replyTo: cfg.replyTo || cfg.fromAddress,
  };
}

/**
 * Au-delà de deux messages par seconde, tous comptes confondus, Emailit refuse l'envoi : une réservation en
 * envoie déjà deux d'un coup. On attend son tour au lieu de perdre l'e-mail. Le quota du jour, lui, reste un refus.
 */
const TOO_FAST = /too many requests/i;
const RETRY_WAITS_MS = [1_100, 2_200, 4_400];

async function sendInTurn(...args: Parameters<typeof sendEmailOnce>): Promise<SendResult> {
  let res = await sendEmailOnce(...args);
  for (const ms of RETRY_WAITS_MS) {
    if (res.ok || !TOO_FAST.test(res.error)) break;
    // Un écart au hasard : deux messages refusés ensemble ne reviennent pas ensemble.
    await new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 500));
    res = await sendEmailOnce(...args);
  }
  return res;
}

/**
 * Envoi bas-niveau d'un email via Resend (avec pièces jointes optionnelles).
 * Si le domaine d'expédition de la praticienne n'est pas vérifié, renvoie par la
 * config système (voir `unverifiedDomainFallback`), sauf avec `noSystemFallback`.
 */
export async function sendEmail(
  cfg: EmailConfig,
  to: string,
  subject: string,
  html: string,
  text?: string,
  attachments?: EmailAttachment[],
  headers?: Record<string, string>,
): Promise<SendResult> {
  let res = await sendInTurn(cfg, to, subject, html, text, attachments, headers);
  const fallback = res.ok || cfg.noSystemFallback ? null : unverifiedDomainFallback(cfg, res.error, getSystemEmailConfig());
  if (fallback) {
    console.warn(`[email] domaine non vérifié chez Resend user=${cfg.ownerId ?? "?"} : envoi par la configuration système`);
    res = await sendInTurn(fallback, to, subject, html, text, attachments, headers);
  }
  await noteResult(cfg, res);
  return res;
}

/** Domaines réservés aux essais (RFC 2606) : ils n'ont pas de boîte, chaque envoi compte comme un rebond. */
const TEST_ADDRESS = /(@|\.)(invalid|test|example|localhost|example\.(com|net|org))>?\s*$/i;

async function sendEmailOnce(
  cfg: EmailConfig,
  to: string,
  subject: string,
  html: string,
  text?: string,
  attachments?: EmailAttachment[],
  headers?: Record<string, string>,
): Promise<SendResult> {
  if (!cfg.apiKey || !cfg.fromAddress) {
    return { ok: false, error: "Configuration email incomplète" };
  }
  // Le 24/12/2026, 38 envois de `test:e2e` ont fait passer ecole-naturo.fr à 2,6 % de rebonds (pause à 5 %).
  // Les tests unitaires simulent l'envoi et comptent les messages : `test-support.ts` lève la garde pour eux.
  if (TEST_ADDRESS.test(to) && process.env.EMAIL_ALLOW_TEST_ADDRESSES !== "1") {
    console.log("[email] adresse d'essai, rien n'est envoyé");
    return { ok: true, id: "essai" };
  }
  if (cfg.provider === "emailit") {
    return sendViaEmailit(cfg, to, subject, html, text, attachments, headers);
  }
  try {
    const resend = getResend(cfg.apiKey);
    const from = fromHeader(cfg);
    const payload: any = { from, to, subject, html, text };
    if (cfg.replyTo) payload.replyTo = cfg.replyTo;
    if (headers && Object.keys(headers).length) payload.headers = headers;
    if (attachments && attachments.length > 0) {
      payload.attachments = attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : a.content,
        contentType: a.contentType,
      }));
    }
    const res = await resend.emails.send(payload);
    if ((res as any)?.error) {
      return { ok: false, error: String((res as any).error.message || (res as any).error) };
    }
    const id = (res as any)?.data?.id || "ok";
    return { ok: true, id };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * Envoi par l'API Emailit (https://api.emailit.com/v2/emails), sans dépendance.
 * Sert la config système (confirmation d'inscription, mot de passe, diffusions) ;
 * les clés Resend des praticiennes restent sur Resend.
 */
async function sendViaEmailit(
  cfg: EmailConfig,
  to: string,
  subject: string,
  html: string,
  text?: string,
  attachments?: EmailAttachment[],
  headers?: Record<string, string>,
): Promise<SendResult> {
  try {
    const from = fromHeader(cfg);
    const payload: any = { from, to, subject, html };
    if (text) payload.text = text;
    if (cfg.replyTo) payload.reply_to = cfg.replyTo;
    if (headers && Object.keys(headers).length) payload.headers = headers;
    if (attachments && attachments.length > 0) {
      payload.attachments = attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : a.content,
        content_type: a.contentType || "application/octet-stream",
      }));
    }
    const r = await fetch("https://api.emailit.com/v2/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = body?.message || body?.error?.message || body?.error || `HTTP ${r.status}`;
      return { ok: false, error: String(msg) };
    }
    return { ok: true, id: String(body?.id || body?.data?.id || "ok") };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers de formatage
// ─────────────────────────────────────────────────────────────────────────────
/** « vendredi 8 mai 2026 à 14:30 », à l'heure du cabinet. */
export function formatRdvDate(startAtMs: number, tz = APP_TZ): string {
  return formatDateHeureCabinet(startAtMs, tz);
}

/** « 14:30 », à l'heure du cabinet. */
export function formatRdvTime(startAtMs: number, tz = APP_TZ): string {
  return formatHeureCabinet(startAtMs, tz);
}

/**
 * Un message à une praticienne dont l'adresse n'est pas confirmée ne dit rien de ses clientes : mal
 * tapée, elle peut être celle d'une inconnue.
 */
export const UNCONFIRMED_ADDRESS_NOTE =
  "Votre adresse n'est pas encore confirmée : confirmez-la depuis le bandeau en haut de l'application pour recevoir le détail par e-mail.";

// ─── Template : Récap quotidien praticienne ─────────────────────────────────
export interface RecapAppointmentRow {
  startAtMs: number;
  endAtMs: number;
  clientName: string;
  categoryName?: string | null;
  location?: string | null;
  status: "confirmed" | "blocked" | "cancelled" | "completed" | string;
  clientConfirmed: boolean;
  clientCancelled: boolean;
}

export interface RecapTemplateData {
  practitionerFirstName: string;
  dateText: string;        // "jeudi 7 mai 2026"
  rows: RecapAppointmentRow[];
  appUrl: string;          // pour lien "Ouvrir mon agenda"
  note?: string;           // phrase ajoutée sous le bouton
}

/** État d'un rendez-vous du jour, dit à la praticienne. */
function recapStatus(r: RecapAppointmentRow): { label: string; color: string } {
  if (r.status === "blocked") return { label: "Bloqué", color: "#526f5d" };
  if (r.status === "cancelled" || r.clientCancelled) return { label: "Annulé", color: "#b42318" };
  if (r.status === "pending") return { label: "Demande à valider", color: "#7a5600" };
  if (r.clientConfirmed) return { label: "Venue confirmée", color: "#186749" };
  return { label: "Pas encore confirmé par la cliente", color: "#526f5d" };
}

export function renderRecapEmail(d: RecapTemplateData): { subject: string; html: string; text: string } {
  const subject = `Vos rendez-vous du jour — ${d.dateText}`;
  const hours = (r: RecapAppointmentRow) => `${formatRdvTime(r.startAtMs)} – ${formatRdvTime(r.endAtMs)}`;
  // Une fiche par rendez-vous : quatre colonnes ne tiennent pas sur un téléphone.
  const rows = d.rows.map((r) => {
    const status = recapStatus(r);
    const detail = [r.categoryName, r.location].filter(Boolean).map((v) => escapeHtml(v)).join(" · ");
    return `<div style="padding:12px 0;border-top:1px solid #cff2da;">
<div style="font-size:16px;"><strong>${hours(r)}</strong> ${escapeHtml(r.clientName)}</div>
${detail ? `<div style="font-size:14px;color:#526f5d;">${detail}</div>` : ""}<div style="font-size:14px;color:${status.color};">${status.label}</div></div>`;
  }).join("");

  const html = emailShell(subject, `
    <h1>Bonjour ${escapeHtml(d.practitionerFirstName)},</h1>
    <p>Voici votre planning pour <strong>${escapeHtml(d.dateText)}</strong>.</p>
    ${rows || `<p class="muted">Aucun rendez-vous prévu aujourd'hui.</p>`}
    ${emailButtons({ href: `${d.appUrl}/#/app/agenda`, label: "Ouvrir mon agenda" })}
    ${d.note ? `<p>${escapeHtml(d.note)}</p>` : ""}
  `, { footer: FOOTER_SYSTEM });

  const text = [
    `Bonjour ${d.practitionerFirstName},`,
    ``,
    `Voici votre planning pour ${d.dateText}.`,
    ``,
    ...d.rows.map((r) => [hours(r), r.clientName, r.categoryName, r.location, recapStatus(r).label].filter(Boolean).join(" · ")),
    ...(d.rows.length === 0 ? ["Aucun rendez-vous prévu aujourd'hui."] : []),
    ``,
    `Ouvrir mon agenda : ${d.appUrl}/#/app/agenda`,
    ...(d.note ? [``, d.note] : []),
  ].join("\n");

  return { subject, html, text };
}

// ─── Template : Notification praticienne — annulation client ────────────────
export function renderClientCancellationEmail(opts: {
  practitionerFirstName: string;
  clientName: string;
  rdvDateText: string;
  appUrl: string;
  /** Acompte encaissé en ligne : la praticienne décide de ce qu'il devient. */
  depositCents?: number | null;
  /** Rendez-vous venu de Google Agenda : l'application ne peut pas l'y effacer. */
  fromGoogle?: boolean;
}): { subject: string; html: string; text: string } {
  const subject = `Annulation : ${opts.clientName} — ${opts.rdvDateText}`;
  const deposit = opts.depositCents
    ? `Acompte de ${formatTarif(opts.depositCents)} encaissé : à rembourser ou à conserver selon vos conditions.` : "";
  const slot = opts.fromGoogle
    ? "Supprimez-le aussi dans Google Agenda : sans cela, le créneau y reste bloqué."
    : "Le créneau est désormais libre dans votre agenda.";
  const body = `
    <h1>Annulation reçue</h1>
    <p>Bonjour ${escapeHtml(opts.practitionerFirstName)},</p>
    <p><strong>${escapeHtml(opts.clientName)}</strong> vient d'annuler son rendez-vous du <strong>${escapeHtml(opts.rdvDateText)}</strong> en ligne.</p>
    <p>${slot}</p>
    ${deposit ? `<p><strong>${escapeHtml(deposit)}</strong></p>` : ""}
    ${emailButtons({ href: `${opts.appUrl}/#/app/agenda`, label: "Ouvrir mon agenda" })}
  `;
  const html = emailShell(subject, body, { footer: FOOTER_SYSTEM });
  const text = `${opts.clientName} a annulé son rendez-vous du ${opts.rdvDateText}. ${slot}${deposit ? ` ${deposit}` : ""}`;
  return { subject, html, text };
}

// ─── Template : Demande d'avis Google ────────────────────────────────────────
export interface ReviewRequestTemplateData {
  clientFirstName: string;
  practitionerName: string;
  googleReviewUrl: string;
}

export function renderReviewRequestEmail(d: ReviewRequestTemplateData): { subject: string; html: string; text: string } {
  const subject = `Votre avis compte beaucoup pour ${subjectText(d.practitionerName)}`;
  const hello = d.clientFirstName.trim() ? `Bonjour ${d.clientFirstName.trim()},` : "Bonjour,";
  const lines = [
    "Merci d'avoir pris le temps de me consulter. J'espère que notre séance vous a été utile.",
    "Si vous en avez envie, un avis Google m'aiderait vraiment à faire connaître mon cabinet.",
    "Cela ne prend que deux minutes. Merci !",
  ];
  const html = emailShell(subject, `
    <h1>${escapeHtml(hello)}</h1>
    ${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}
    ${emailButtons({ href: d.googleReviewUrl, label: "Laisser un avis Google" })}
    <p>À bientôt,<br>${escapeHtml(d.practitionerName)}</p>
  `, { brand: d.practitionerName });
  const text = [hello, "", ...lines, "", `Laisser un avis Google : ${d.googleReviewUrl}`, "", "À bientôt,", d.practitionerName, "", FOOTER_REPLY].join("\n");
  return { subject, html, text };
}

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM EMAILS — Phase 3 Lot 1 (signup confirmation, password reset)
// Utilise EMAILIT_API_KEY système (repli RESEND_API_KEY) (pas la clé personnelle de la praticienne).
// ─────────────────────────────────────────────────────────────────────────────
export function getSystemEmailConfig(): EmailConfig | null {
  const fromAddress = process.env.MAIL_FROM || process.env.SYSTEM_FROM_EMAIL || "noreply@ecole-naturo.fr";
  const fromName = process.env.MAIL_FROM_NAME || process.env.SYSTEM_FROM_NAME || "Naturo Pro";
  const emailitKey = process.env.EMAILIT_API_KEY || "";
  if (emailitKey) return { provider: "emailit", apiKey: emailitKey, fromAddress, fromName };
  // Repli : ancienne clé système Resend, tant qu'Emailit n'est pas posé.
  const apiKey = process.env.RESEND_API_KEY || "";
  if (!apiKey) return null;
  return { provider: "resend", apiKey, fromAddress, fromName };
}

export function renderWelcomeVerifyEmail(opts: {
  firstName: string;
  verifyUrl: string;
  appUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = "Bienvenue sur Naturo Pro — confirmez votre e-mail";
  const html = emailShell(subject, `
    <h1>Bienvenue ${escapeHtml(opts.firstName)},</h1>
    <p>Votre compte <strong>Naturo Pro</strong> est créé et votre essai gratuit de <strong>${TRIAL_DAYS} jours</strong> a démarré.</p>
    <p>Pour l'activer, confirmez votre adresse e-mail :</p>
    ${emailButtons({ href: opts.verifyUrl, label: "Confirmer mon e-mail" })}
    <p class="muted">Ou copiez ce lien dans votre navigateur :<br><span style="word-break:break-all;">${escapeHtml(opts.verifyUrl)}</span></p>
    <p>Pendant l'essai, vous avez accès à toutes les fonctions : agenda, fiches clients, page de réservation, factures et rappels par e-mail.</p>
    <p>À très vite,<br>L'équipe Naturo Pro</p>
  `, { footer: FOOTER_SYSTEM });
  const text = [
    `Bienvenue ${opts.firstName},`, "",
    `Votre compte Naturo Pro est créé et votre essai gratuit de ${TRIAL_DAYS} jours a démarré.`,
    `Pour l'activer, confirmez votre adresse e-mail : ${opts.verifyUrl}`, "",
    "À très vite,", "L'équipe Naturo Pro",
  ].join("\n");
  return { subject, html, text };
}

/** Changement d'adresse de connexion : le lien prouve que la nouvelle adresse est bien la sienne. */
export function renderEmailChangeEmail(opts: { firstName: string; verifyUrl: string }): { subject: string; html: string; text: string } {
  const subject = "Confirmez votre nouvelle adresse e-mail Naturo Pro";
  const html = emailShell(subject, `
    <h1>Confirmez votre nouvelle adresse</h1>
    <p>Bonjour ${escapeHtml(opts.firstName)},</p>
    <p>Vous avez demandé à utiliser cette adresse pour vous connecter à Naturo Pro. Elle remplacera l'ancienne dès que vous l'aurez confirmée :</p>
    ${emailButtons({ href: opts.verifyUrl, label: "Confirmer cette adresse" })}
    <p>Ce lien expire dans <strong>24 heures</strong>. Si la demande ne vient pas de vous, ignorez cet e-mail : rien ne changera.</p>
    <p class="muted">Ou copiez ce lien dans votre navigateur :<br><span style="word-break:break-all;">${escapeHtml(opts.verifyUrl)}</span></p>
  `, { footer: FOOTER_SYSTEM });
  const text = [
    `Bonjour ${opts.firstName},`, "",
    `Pour vous connecter à Naturo Pro avec cette adresse, confirmez-la : ${opts.verifyUrl}`,
    "Ce lien expire dans 24 heures. Si la demande ne vient pas de vous, ignorez cet e-mail : rien ne changera.",
  ].join("\n");
  return { subject, html, text };
}

export function renderPasswordResetEmail(opts: {
  firstName: string;
  resetUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = "Réinitialisation de votre mot de passe Naturo Pro";
  const html = emailShell(subject, `
    <h1>Réinitialisation du mot de passe</h1>
    <p>Bonjour ${escapeHtml(opts.firstName)},</p>
    <p>Vous avez demandé à changer votre mot de passe Naturo Pro. Cliquez sur le bouton pour en choisir un nouveau :</p>
    ${emailButtons({ href: opts.resetUrl, label: "Choisir un nouveau mot de passe" })}
    <p>Ce lien expire dans <strong>1 heure</strong>. Si la demande ne vient pas de vous, ignorez cet e-mail : votre mot de passe ne change pas.</p>
    <p class="muted">Ou copiez ce lien dans votre navigateur :<br><span style="word-break:break-all;">${escapeHtml(opts.resetUrl)}</span></p>
  `, { footer: FOOTER_SYSTEM });
  const text = [
    `Bonjour ${opts.firstName},`, "",
    `Pour choisir un nouveau mot de passe Naturo Pro : ${opts.resetUrl}`,
    "Ce lien expire dans 1 heure. Si la demande ne vient pas de vous, ignorez cet e-mail.",
  ].join("\n");
  return { subject, html, text };
}
