/**
 * server/routes/helpers/email-sending.ts
 *
 * Qui envoie, et les e-mails liés à un rendez-vous : confirmation, annulation, demande à valider,
 * nouvelle réservation.
 *
 * Deux destinataires, deux configurations :
 *  - à une cliente : getClientEmailConfig, au nom de la praticienne, réponse vers son adresse ;
 *  - à la praticienne elle-même : getEmailConfigOrSystem.
 */
import { storage } from "../../storage";
import { escapeHtml } from "../../html-shell";
import { sendEmail, getSystemEmailConfig, formatRdvDate, UNCONFIRMED_ADDRESS_NOTE, type EmailConfig, type EmailAttachment } from "../../email";
import { buildIcsForAppointment } from "../../ics";
import { emailButtons, emailShell, FOOTER_REPLY, FOOTER_SYSTEM } from "../../email-templates/defaults";
import { renderUserTemplate } from "../../email-templates/render-user";
import { appUrl } from "../../app-url";
import { appointmentMinutes, appointmentVars, bookingLink, manageLink } from "../../email-templates/appointment-vars";
import { appointmentPlace } from "@shared/appointment-place";
import { formatTarif } from "@shared/format";
import { errorSummary } from "../../errors";

/** Clé Resend de la praticienne, si elle en a une. */
export function getEmailConfigForUser(u: any): EmailConfig | null {
  if (!u?.resendApiKey || !u?.emailFromAddress) return null;
  return {
    apiKey: u.resendApiKey,
    fromAddress: u.emailFromAddress,
    fromName: u.emailFromName || u.name || null,
    replyTo: u.emailReplyTo || u.email || null,
    ownerId: u.id,
  };
}

/** E-mail à une cliente : sa clé, sinon l'envoi système, toujours au nom de la praticienne. */
export function getClientEmailConfig(u: any): EmailConfig | null {
  const own = getEmailConfigForUser(u);
  if (own) return own;
  const sys = getSystemEmailConfig();
  if (!sys || !u) return null;
  return { ...sys, fromName: u.emailFromName || u.name || sys.fromName, replyTo: u.emailReplyTo || u.email || null, ownerId: u.id };
}

/** E-mail à la praticienne : sa clé, sinon l'envoi système tel quel. */
export function getEmailConfigOrSystem(u: any): EmailConfig | null {
  return getEmailConfigForUser(u) ?? getSystemEmailConfig();
}

/** Avis envoyé à la place d'un message qui nomme une cliente, tant que l'adresse n'est pas confirmée. */
function renderUnconfirmedNotice(): { subject: string; html: string; text: string } {
  const subject = "Du nouveau dans Naturo Pro";
  const phrase = "Une de vos clientes a fait quelque chose qui vous attend dans l'application.";
  const lien = `${appUrl()}/#/app`;
  const html = emailShell(subject, `
    <p>Bonjour,</p>
    <p>${phrase}</p>
    ${emailButtons({ href: lien, label: "Ouvrir Naturo Pro" })}
    <p>${UNCONFIRMED_ADDRESS_NOTE}</p>
  `, { footer: FOOTER_SYSTEM });
  return { subject, html, text: `${phrase}\n${lien}\n\n${UNCONFIRMED_ADDRESS_NOTE}` };
}

/**
 * E-mail à la praticienne. Un échec est journalisé, jamais bloquant ; rien sans adresse ni configuration.
 * `cfg` : `getSystemEmailConfig()` pour un message de l'application elle-même.
 * `anonymous` : le message ne dit rien d'une cliente, il part tel quel même à une adresse pas encore confirmée.
 */
export async function sendToPractitioner(
  user: any, mail: { subject: string; html: string; text: string }, tag: string, cfg = getEmailConfigOrSystem(user), { anonymous = false } = {},
): Promise<void> {
  if (!user?.email) return;
  if (!cfg) return console.warn(`[${tag}] aucune configuration d'envoi, user=${user.id}`);
  const { subject, html, text } = user.emailVerifiedAt || anonymous ? mail : renderUnconfirmedNotice();
  const r = await sendEmail(cfg, user.email, subject, html, text);
  if (!r.ok) console.error(`[${tag}] échec user=${user.id} : ${r.error}`);
}

/** Fichier agenda d'un rendez-vous, ou son retrait. `manageUrl` : le lien pour déplacer ou annuler, réservé à la cliente. */
export function appointmentIcs(
  user: any, appt: any, cat: any, opts: { cancelled?: boolean; attendeeName?: string; attendeeEmail?: string; manageUrl?: string } = {},
): string {
  const practitioner = user?.name || user?.email || "Votre naturopathe";
  const place = appointmentPlace(appt.location || cat?.location, user ?? {});
  const meet: string = appt.googleMeetLink || "";
  return buildIcsForAppointment({
    uid: `${appt.id}@app.ecole-naturo.fr`,
    sequence: (Date.now() - (appt.createdAt || 0)) / 1000,
    cancelled: opts.cancelled,
    startMs: appt.startAt,
    durationMin: appointmentMinutes(appt, cat),
    summary: `${practitioner} — ${cat?.name || "Consultation"}`,
    description: [cat?.name || "Consultation", `Avec ${practitioner}`, meet ? `Rejoindre la visio : ${meet}` : "", opts.manageUrl ? `Déplacer ou annuler : ${opts.manageUrl}` : ""].filter(Boolean).join("\n"),
    location: place.kind === "visio" && meet ? meet : place.label,
    organizerName: practitioner,
    organizerEmail: user?.email || "",
    attendeeName: opts.attendeeName || `${appt.clientFirstName || ""} ${appt.clientLastName || ""}`.trim() || "Cliente",
    attendeeEmail: opts.attendeeEmail || appt.clientEmail || user?.email || "",
  });
}

/** Le même fichier, en pièce jointe : la messagerie met l'agenda de la cliente à jour. */
export function appointmentIcsAttachment(...args: Parameters<typeof appointmentIcs>): EmailAttachment {
  return {
    filename: "rdv.ics",
    content: Buffer.from(appointmentIcs(...args)).toString("base64"),
    contentType: `text/calendar; charset=utf-8; method=${args[3]?.cancelled ? "CANCEL" : "REQUEST"}`,
  };
}

/**
 * Confirmation ou annulation envoyée à la cliente, avec le fichier agenda. Un échec est
 * journalisé et noté sur le compte de la praticienne. Rend `false` si rien n'est parti.
 */
async function sendAppointmentMail(kind: "confirmation" | "cancellation", user: any, given: any, cat: any, note?: string): Promise<boolean> {
  const cancelled = kind === "cancellation";
  // Relu en base : le lien de visio y est écrit après la création, l'objet reçu ne l'a pas encore.
  // Une annulation garde l'objet reçu : la ligne peut déjà être supprimée.
  const appt = (cancelled ? undefined : await storage.getAppointment(given.id).catch(() => undefined)) ?? given;
  const client = appt.clientId ? await storage.getClient(appt.clientId) : null;
  const vars = appointmentVars({ appt, cat, user, client });
  const to = vars["client.email"];
  if (!to) return false;
  const cfg = getClientEmailConfig(user);
  if (!cfg) {
    console.warn(`[booking-${kind}] aucune configuration d'envoi, rdv=${appt.id}`);
    return false;
  }
  if (!cancelled) {
    try {
      vars.cancelLink = manageLink(await storage.ensureCancelToken(appt.id));
    } catch (e: any) {
      console.warn(`[booking-${kind}] lien de gestion absent, rdv=${appt.id} :`, errorSummary(e));
    }
  }
  const mail = await renderUserTemplate(user.id, kind, vars, { note });
  const r = await sendEmail(cfg, to, mail.subject, mail.html, mail.text, [
    appointmentIcsAttachment(user, appt, cat, { cancelled, attendeeName: vars["client.name"], attendeeEmail: to, manageUrl: vars.cancelLink }),
  ]);
  if (!r.ok) console.error(`[booking-${kind}] échec user=${user.id} rdv=${appt.id} : ${r.error}`);
  return r.ok;
}

/** Rendez-vous réservé, accepté ou déplacé : la même confirmation, qui remplace l'événement d'agenda. */
export const sendBookingConfirmationEmail = (user: any, appt: any, cat: any) => sendAppointmentMail("confirmation", user, appt, cat);
/** Rendez-vous annulé : retire aussi l'événement de l'agenda de la cliente. `note` : phrase propre à ce rendez-vous. */
export const sendBookingCancellationEmail = (user: any, appt: any, cat: any, note?: string) => sendAppointmentMail("cancellation", user, appt, cat, note);

// ─── Notification à la praticienne : nouvelle réservation en ligne ───────────

/** Rendu pur de la notification (testé) — sujet + HTML + texte. */
export function renderNewBookingNotification(opts: {
  clientName: string;
  rdvDateText: string;
  categoryName?: string | null;
  clientEmail?: string | null;
  clientPhone?: string | null;
  depositCents?: number | null;
  /** Lieu lu par la praticienne (« En visio », « Au cabinet, … »). */
  place?: string | null;
  /** Visio sans lien : c'est à elle de l'envoyer. */
  visioLinkMissing?: boolean;
  appUrl?: string;
  /** Demande à valider (validation manuelle des réservations). */
  pending?: boolean;
  /** Stripe n'a pas ouvert le paiement : la réservation est passée sans l'acompte prévu. */
  depositNotRequested?: boolean;
}): { subject: string; html: string; text: string } {
  const nom = opts.clientName.trim() || "(cliente inconnue)";
  const subject = opts.pending
    ? `Demande de rendez-vous à valider — ${nom}, ${opts.rdvDateText}`
    : `Nouvelle réservation — ${nom}, ${opts.rdvDateText}`;
  const phrase = opts.pending ? "demande un rendez-vous le" : "vient de réserver un rendez-vous le";
  const lignes = [
    opts.categoryName ? `Prestation : ${opts.categoryName}` : "",
    opts.place ? `Lieu : ${opts.place}` : "",
    opts.visioLinkMissing ? "Pensez à envoyer le lien de connexion à votre cliente." : "",
    opts.clientEmail ? `E-mail : ${opts.clientEmail}` : "",
    opts.clientPhone ? `Téléphone : ${opts.clientPhone}` : "",
    opts.depositCents && opts.depositCents > 0 ? `Acompte réglé en ligne : ${formatTarif(opts.depositCents)}` : "",
    opts.depositNotRequested ? "Acompte non demandé : le paiement en ligne n'a pas répondu. Voyez directement avec votre cliente." : "",
  ].filter(Boolean);
  const consigne = opts.pending ? "Acceptez ou refusez la demande dans votre agenda : sans réponse sous 48 h, elle expire." : "";
  const lien = `${opts.appUrl || appUrl()}/#/app/agenda`;
  const label = opts.pending ? "Valider la demande" : "Voir mon agenda";
  const html = emailShell(subject, `
    <p>Bonjour,</p>
    <p><strong>${escapeHtml(nom)}</strong> ${phrase} <strong>${escapeHtml(opts.rdvDateText)}</strong>.</p>
    ${lignes.length ? `<div class="info"><p>${lignes.map(escapeHtml).join("<br>")}</p></div>` : ""}
    ${consigne ? `<p>${consigne}</p>` : ""}
    ${emailButtons({ href: lien, label })}
  `, { footer: FOOTER_SYSTEM });
  const text = [`${nom} ${phrase} ${opts.rdvDateText}.`, ...lignes, ...(consigne ? [consigne] : []), "", `${label} : ${lien}`].join("\n");
  return { subject, html, text };
}

/** Envoie la notification à la praticienne. Échec journalisé, jamais bloquant. */
export async function sendNewBookingNotificationEmail(
  user: any,
  appt: any,
  cat: any,
  opts?: { depositCents?: number | null; depositNotRequested?: boolean },
): Promise<void> {
  const place = appointmentPlace(appt.location || cat?.location, user, "praticienne");
  const mail = !user.emailVerifiedAt ? renderUnverifiedBookingNotification({
    rdvDateText: formatRdvDate(appt.startAt), pending: appt.status === "pending",
  }) : renderNewBookingNotification({
    place: place.label,
    visioLinkMissing: place.kind === "visio" && !appt.googleMeetLink && appt.status !== "pending",
    clientName: `${appt.clientFirstName || ""} ${appt.clientLastName || ""}`.trim(),
    rdvDateText: formatRdvDate(appt.startAt),
    categoryName: cat?.name || null,
    clientEmail: appt.clientEmail || null,
    clientPhone: appt.clientPhone || null,
    depositCents: opts?.depositCents ?? appt.depositAmountCents ?? null,
    pending: appt.status === "pending",
    depositNotRequested: opts?.depositNotRequested,
  });
  await sendToPractitioner(user, mail, `booking-notif rdv=${appt.id}`, undefined, { anonymous: !user.emailVerifiedAt });
}

/**
 * Notification tant que l'adresse de la praticienne n'est pas confirmée : la date et le lien.
 * Une adresse mal tapée peut être celle d'une inconnue : rien sur la cliente ne lui parvient.
 */
export function renderUnverifiedBookingNotification(opts: { rdvDateText: string; pending?: boolean; appUrl?: string }): { subject: string; html: string; text: string } {
  const quoi = opts.pending ? "Demande de rendez-vous à valider" : "Nouvelle réservation";
  const subject = `${quoi} — ${opts.rdvDateText}`;
  const lien = `${opts.appUrl || appUrl()}/#/app/agenda`;
  const suite = "Confirmez votre adresse e-mail pour recevoir le nom et les coordonnées de vos clientes dans ces messages.";
  const html = emailShell(subject, `
    <p>Bonjour,</p>
    <p>${quoi} : <strong>${escapeHtml(opts.rdvDateText)}</strong>.</p>
    ${emailButtons({ href: lien, label: "Voir le rendez-vous" })}
    <p>${suite}</p>
  `, { footer: FOOTER_SYSTEM });
  return { subject, html, text: `${quoi} : ${opts.rdvDateText}.\n${lien}\n\n${suite}` };
}

/**
 * E-mails à la cliente pour une réservation soumise à validation : demande reçue, refusée (avec
 * le message de la praticienne) ou expirée sans réponse. Rendu pur, testé.
 */
export function renderBookingDecisionEmail(opts: {
  kind: "pending" | "refused" | "expired";
  firstName?: string | null;
  practitionerName: string;
  rdvDateText: string;
  categoryName?: string | null;
  message?: string | null;
  bookingUrl?: string | null;
  /** Report à valider : date du rendez-vous confirmé que la demande remplace. */
  releasedDateText?: string | null;
}): { subject: string; html: string; text: string } {
  const quoi = opts.categoryName ? `${opts.categoryName} le ${opts.rdvDateText}` : `le ${opts.rdvDateText}`;
  const lignes: string[] = opts.kind === "pending"
    ? [`Votre demande de rendez-vous (${quoi}) est bien arrivée.`, `${opts.practitionerName} va la valider : vous recevrez un e-mail de confirmation dès son acceptation.`]
    : opts.kind === "refused"
      ? [`${opts.practitionerName} ne peut malheureusement pas vous recevoir ${quoi}.`]
      : [`Votre demande de rendez-vous (${quoi}) n'a pas pu être validée à temps et a expiré.`];
  if (opts.kind === "pending" && opts.releasedDateText) lignes.push(`Votre rendez-vous du ${opts.releasedDateText} est libéré en attendant la réponse.`);
  if (opts.kind === "refused" && opts.message) lignes.push(`Son message : « ${opts.message} »`);
  const lien = opts.kind !== "pending" && opts.bookingUrl ? opts.bookingUrl : null;
  if (lien) lignes.push("Vous pouvez choisir un autre créneau.");
  const subject = opts.kind === "pending"
    ? `Demande de rendez-vous reçue — ${opts.practitionerName}`
    : opts.kind === "refused"
      ? `Votre demande de rendez-vous — ${opts.practitionerName}`
      : `Demande de rendez-vous expirée — ${opts.practitionerName}`;
  const bonjour = `Bonjour${opts.firstName ? ` ${opts.firstName}` : ""},`;
  const html = emailShell(subject, `
    <h1>${escapeHtml(bonjour)}</h1>
    ${lignes.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}
    ${lien ? emailButtons({ href: lien, label: "Choisir un autre créneau" }) : ""}
    <p>Bien cordialement,<br>${escapeHtml(opts.practitionerName)}</p>
  `, { brand: opts.practitionerName });
  const text = [
    bonjour, "", ...lignes, ...(lien ? ["", `Choisir un autre créneau : ${lien}`] : []),
    "", "Bien cordialement,", opts.practitionerName, "", FOOTER_REPLY,
  ].join("\n");
  return { subject, html, text };
}

async function sendBookingDecision(user: any, appt: any, cat: any, kind: "pending" | "refused" | "expired", opts: { message?: string | null; avant?: any } = {}): Promise<void> {
  if (!appt?.clientEmail) return;
  const cfg = getClientEmailConfig(user);
  if (!cfg) return;
  const { subject, html, text } = renderBookingDecisionEmail({
    kind,
    firstName: appt.clientFirstName,
    practitionerName: user.emailFromName || user.name,
    rdvDateText: formatRdvDate(appt.startAt),
    categoryName: cat?.name || null,
    message: opts.message || null,
    releasedDateText: opts.avant ? formatRdvDate(opts.avant.startAt) : null,
    bookingUrl: bookingLink(user) || null,
  });
  const r = await sendEmail(cfg, appt.clientEmail, subject, html, text,
    opts.avant ? [appointmentIcsAttachment(user, opts.avant, cat, { cancelled: true })] : undefined);
  if (!r.ok) console.error(`[booking-${kind}] échec user=${user.id} rdv=${appt.id} : ${r.error}`);
}

/** `avant` : le rendez-vous confirmé que la cliente déplace. Son ancienne date quitte son agenda, l'acceptation y remettra la nouvelle. */
export const sendBookingPendingEmail = (user: any, appt: any, cat: any, avant?: any) => sendBookingDecision(user, appt, cat, "pending", { avant });
export const sendBookingRefusedEmail = (user: any, appt: any, cat: any, message?: string | null) => sendBookingDecision(user, appt, cat, "refused", { message });
export const sendBookingExpiredEmail = (user: any, appt: any, cat: any) => sendBookingDecision(user, appt, cat, "expired");
