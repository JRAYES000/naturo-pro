/**
 * E-mail à la cliente quand la praticienne annule ou déplace un rendez-vous.
 * Ne part que si la praticienne a coché « Prévenir la cliente par e-mail » (notifyClient).
 */
import type { Appointment, User } from "@shared/schema-active";
import { appointmentPlace } from "@shared/appointment-place";
import { storage } from "../../storage";
import { sendEmail, formatRdvDate } from "../../email";
import { emailShell } from "../../email-templates/defaults";
import { renderUserTemplate } from "../../email-templates/render-user";
import { zonedTimeKey } from "../../timezone";
import { getEmailConfigOrSystem } from "./email-sending";
import { buildReminderContext } from "./reminders";

const esc = (s: string | null | undefined) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Un blocage, un import Google ou un rendez-vous passé ne concernent pas la cliente. */
export const noticePossible = (a: Pick<Appointment, "status" | "source" | "startAt">, now = Date.now()): boolean =>
  a.status !== "blocked" && a.source !== "google" && a.startAt > now;

export function renderMovedEmail(d: {
  firstName: string; practitionerName: string; before: string; after: string;
  categoryName?: string | null; place?: string | null; manageUrl?: string | null;
}): { subject: string; html: string; text: string } {
  const hello = d.firstName ? `Bonjour ${d.firstName},` : "Bonjour,";
  const subject = `Votre rendez-vous est déplacé au ${d.after}`;
  const infos = [
    ["Nouvelle date", d.after], ["Ancienne date", d.before], ["Prestation", d.categoryName], ["Lieu", d.place],
  ].filter((l): l is [string, string] => !!l[1]);
  const html = emailShell(subject, `
    <h1>${esc(hello)}</h1>
    <p>Votre rendez-vous a changé de date.</p>
    <div class="info">${infos.map(([k, v]) => `<p><strong>${k}</strong> : ${esc(v)}</p>`).join("")}</div>
    ${d.manageUrl ? `<p>Cette date ne vous convient pas ? Vous pouvez la changer ou annuler :</p>
    <div class="btn-row"><a href="${esc(d.manageUrl)}" class="btn btn-primary">Gérer mon rendez-vous</a></div>` : ""}
    <p>À bientôt,<br>${esc(d.practitionerName)}</p>`);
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
  if (!noticePossible(kind === "moved" ? after : before)) return false;
  try {
    const cfg = getEmailConfigOrSystem(user);
    const ctx = await buildReminderContext(after, user);
    if (!cfg || !ctx.clientEmail) return false;
    const practitionerName = user.name || user.email;
    const place = appointmentPlace(after.location || ctx.cat?.location, user).label;

    let mail: { subject: string; html: string; text?: string } | null;
    if (kind === "cancelled") {
      mail = await renderUserTemplate(user.id, "cancellation", {
        "client.name": `${ctx.clientFirstName} ${ctx.clientLastName}`.trim(),
        "client.email": ctx.clientEmail,
        "appointment.date": formatRdvDate(before.startAt),
        "appointment.time": zonedTimeKey(before.startAt),
        "appointment.duration": `${Math.round((before.endAt - before.startAt) / 60000)} min`,
        "appointment.category": ctx.cat?.name || "",
        "appointment.address": place,
        "practitioner.name": practitionerName,
        "practitioner.email": user.email,
        "cancelLink": "",
      });
    } else {
      const base = process.env.APP_URL || "https://app.ecole-naturo.fr";
      mail = renderMovedEmail({
        firstName: ctx.clientFirstName || "", practitionerName,
        before: formatRdvDate(before.startAt), after: formatRdvDate(after.startAt),
        categoryName: ctx.cat?.name, place,
        manageUrl: `${base}/#/manage/${await storage.ensureCancelToken(after.id)}`,
      });
    }
    if (!mail) return false;
    const r = await sendEmail(cfg, ctx.clientEmail, mail.subject, mail.html, mail.text);
    if (!r.ok) console.error(`[rdv-${kind}] envoi refusé pour le RDV ${after.id} : ${r.error}`);
    return r.ok;
  } catch (e: any) {
    console.error(`[rdv-${kind}] RDV ${after.id} :`, e?.message || e);
    return false;
  }
}
