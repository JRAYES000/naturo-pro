/**
 * E-mail à la cliente quand la praticienne annule ou déplace un rendez-vous.
 * Ne part que si la praticienne a coché « Prévenir la cliente par e-mail » (notifyClient).
 */
import type { Appointment, User } from "@shared/schema-active";
import { noticePossible } from "@shared/booking";
import { storage } from "../../storage";
import { sendEmail, formatRdvDate } from "../../email";
import { errorSummary } from "../../errors";
import { escapeHtml } from "../../html-shell";
import { isLockedDemoUser } from "../../demo-guard";
import { appointmentVars, manageLink } from "../../email-templates/appointment-vars";
import { emailButtons, emailShell } from "../../email-templates/defaults";
import { appointmentIcsAttachment, getClientEmailConfig, sendBookingCancellationEmail } from "./email-sending";

export function renderMovedEmail(d: {
  firstName?: string; practitionerName: string; before: string; after: string;
  categoryName?: string | null; place?: string | null; manageUrl?: string | null;
}): { subject: string; html: string; text: string } {
  const hello = d.firstName ? `Bonjour ${d.firstName},` : "Bonjour,";
  const subject = `Votre rendez-vous est déplacé au ${d.after}`;
  const infos = [
    ["Nouvelle date", d.after], ["Ancienne date", d.before], ["Prestation", d.categoryName], ["Lieu", d.place],
  ].filter((l): l is [string, string] => !!l[1]);
  const html = emailShell(subject, `
    <h1>${escapeHtml(hello)}</h1>
    <p>Votre rendez-vous a changé de date.</p>
    <div class="info">${infos.map(([k, v]) => `<p><strong>${k}</strong> : ${escapeHtml(v)}</p>`).join("")}</div>
    ${d.manageUrl ? `<p>Cette date ne vous convient pas ? Vous pouvez la changer ou annuler :</p>
    ${emailButtons({ href: d.manageUrl, label: "Gérer mon rendez-vous" })}` : ""}
    <p>À bientôt,<br>${escapeHtml(d.practitionerName)}</p>`, { brand: d.practitionerName });
  const text = [
    hello, "", "Votre rendez-vous a changé de date.", "",
    ...infos.map(([k, v]) => `${k} : ${v}`), "",
    ...(d.manageUrl ? [`Pour le changer ou l'annuler : ${d.manageUrl}`, ""] : []),
    "À bientôt,", d.practitionerName,
  ].join("\n");
  return { subject, html, text };
}

/** Prévient la cliente. Rend `false` si rien n'est parti (pas d'adresse, pas d'envoi configuré, échec). */
export async function notifyClientOfChange(
  kind: "cancelled" | "moved", user: User, before: Appointment, after: Appointment,
): Promise<boolean> {
  if (isLockedDemoUser(user) || !noticePossible(kind === "moved" ? after : before)) return false;
  try {
    const cat = after.categoryId ? await storage.getCategory(after.categoryId) : null;
    // La cliente connaît l'ancienne date : c'est elle que l'annulation cite.
    if (kind === "cancelled") return await sendBookingCancellationEmail(user, { ...after, startAt: before.startAt, endAt: before.endAt }, cat);

    const client = after.clientId ? await storage.getClient(after.clientId) : null;
    const vars = appointmentVars({ appt: after, cat, user, client, cancelLink: manageLink(await storage.ensureCancelToken(after.id)) });
    const to = vars["client.email"];
    const cfg = getClientEmailConfig(user);
    if (!to || !cfg) return false;
    const mail = renderMovedEmail({
      firstName: vars["client.firstName"], practitionerName: user.name || user.email,
      before: formatRdvDate(before.startAt), after: formatRdvDate(after.startAt),
      categoryName: cat?.name, place: vars["appointment.address"], manageUrl: vars.cancelLink,
    });
    const r = await sendEmail(cfg, to, mail.subject, mail.html, mail.text, [
      appointmentIcsAttachment(user, after, cat, { attendeeName: vars["client.name"], attendeeEmail: to }),
    ]);
    if (!r.ok) console.error(`[rdv-${kind}] envoi refusé pour le RDV ${after.id} : ${r.error}`);
    return r.ok;
  } catch (e) {
    console.error(`[rdv-${kind}] RDV ${after.id} :`, errorSummary(e));
    return false;
  }
}
