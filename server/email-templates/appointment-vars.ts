/**
 * server/email-templates/appointment-vars.ts — ce qu'un e-mail dit d'un rendez-vous.
 *
 * Une seule fonction pour la confirmation, les rappels, l'annulation et l'aperçu : la durée, le
 * lieu et le lien de visio y étaient calculés chacun à leur façon.
 */
import { appointmentPayment } from "@shared/appointment-payment";
import { clientPlaceLabel } from "@shared/appointment-place";
import { durationLabel, formatDateHeureCabinet, formatHeureCabinet, formatJourCabinet, formatTarif } from "@shared/format";
import { zonedDateKey, zonedParts, zonedTimeToUtc } from "../timezone";
import type { TemplateVars } from "./render";

export const appUrl = () => process.env.APP_URL || process.env.PUBLIC_URL || "https://app.ecole-naturo.fr";

type Appt = {
  startAt: number; endAt?: number | null; location?: string | null; googleMeetLink?: string | null;
  paymentStatus?: string | null; paymentAmountCents?: number | null; depositAmountCents?: number | null;
  clientFirstName?: string | null; clientLastName?: string | null; clientEmail?: string | null;
};
type Category = { name?: string | null; durationMinutes?: number | null; priceCents?: number | null; location?: string | null } | null | undefined;
type Practitioner = {
  name?: string | null; email?: string | null; address?: string | null; city?: string | null;
  slug?: string | null; publicPageEnabled?: boolean | null;
};

/** Jours civils du cabinet entre aujourd'hui et le rendez-vous : 0 aujourd'hui, 1 demain. */
export function daysUntil(startAt: number, now = Date.now()): number {
  const day = (ms: number) => { const p = zonedParts(ms); return Date.UTC(p.year, p.month - 1, p.day); };
  return Math.round((day(startAt) - day(now)) / 86_400_000);
}

/** « aujourd'hui », « demain », sinon « le lundi 28 décembre ». */
export function whenLabel(startAt: number, now = Date.now()): string {
  const days = daysUntil(startAt, now);
  if (days === 0) return "aujourd'hui";
  if (days === 1) return "demain";
  const sameYear = zonedDateKey(startAt).slice(0, 4) === zonedDateKey(now).slice(0, 4);
  const label = formatJourCabinet(startAt);
  return `le ${sameYear ? label.replace(/ \d{4}$/, "") : label}`;
}

/** Durée réelle du rendez-vous, qui peut différer de celle de la prestation. */
export function appointmentMinutes(appt: { startAt: number; endAt?: number | null }, cat: Category): number {
  const real = appt.endAt ? Math.round((appt.endAt - appt.startAt) / 60_000) : 0;
  return real > 0 ? real : cat?.durationMinutes || 60;
}

/** Page de réservation en ligne, vide si elle n'est pas publiée. */
export const bookingLink = (user: Practitioner): string => (user.publicPageEnabled && user.slug ? `${appUrl()}/p/${user.slug}` : "");
export const manageLink = (cancelToken: string | null | undefined): string => (cancelToken ? `${appUrl()}/#/manage/${cancelToken}` : "");

/**
 * Ce qui est déjà réglé. Rien quand rien n'est payé : l'application ne sait pas si la séance est
 * couverte par un forfait ou un tarif convenu, l'e-mail ne réclame donc pas d'argent.
 */
function paymentText(appt: Appt, cat: Category): string {
  const p = appointmentPayment(appt, cat?.priceCents);
  if (p.kind === "free" || p.kind === "unpaid" || (p.kind !== "paid" && !p.paidCents)) return "";
  if (p.kind === "paid") return "Payé";
  const paid = p.kind === "deposit" ? `Acompte de ${formatTarif(p.paidCents)} payé` : `${formatTarif(p.paidCents)} déjà réglés`;
  return p.dueCents ? `${paid}, reste ${formatTarif(p.dueCents)} à régler` : paid;
}

export function appointmentVars(opts: {
  appt: Appt;
  cat: Category;
  user: Practitioner;
  /** Fiche liée : ses coordonnées priment sur celles saisies à la réservation. */
  client?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  confirmLink?: string;
  cancelLink?: string;
  now?: number;
}): TemplateVars {
  const { appt, cat, user, client } = opts;
  const firstName = (client?.firstName || appt.clientFirstName || "").trim();
  const lastName = (client?.lastName || appt.clientLastName || "").trim();
  return {
    "client.firstName": firstName || lastName,
    "client.name": `${firstName} ${lastName}`.trim(),
    "client.email": client?.email || appt.clientEmail || "",
    "appointment.date": formatDateHeureCabinet(appt.startAt),
    "appointment.day": formatJourCabinet(appt.startAt),
    "appointment.when": whenLabel(appt.startAt, opts.now),
    "appointment.time": formatHeureCabinet(appt.startAt),
    "appointment.duration": durationLabel(appointmentMinutes(appt, cat)),
    "appointment.category": cat?.name || "",
    "appointment.address": clientPlaceLabel(appt.location || cat?.location, appt.googleMeetLink, user),
    "appointment.meetLink": appt.googleMeetLink || "",
    "appointment.payment": paymentText(appt, cat),
    "practitioner.name": user.name || user.email || "",
    "practitioner.email": user.email || "",
    confirmLink: opts.confirmLink ?? "",
    cancelLink: opts.cancelLink ?? "",
    bookingLink: bookingLink(user),
  };
}

/** Instant d'envoi du rappel : la veille du rendez-vous, à l'heure choisie. */
export function reminderSendAt(startAt: number, hour: number): number {
  const p = zonedParts(startAt);
  const eve = new Date(Date.UTC(p.year, p.month - 1, p.day) - 86_400_000);
  return zonedTimeToUtc(eve.getUTCFullYear(), eve.getUTCMonth() + 1, eve.getUTCDate(), hour, 0);
}
