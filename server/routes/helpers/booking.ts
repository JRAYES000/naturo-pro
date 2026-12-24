/**
 * server/routes/helpers/booking.ts — ce que devient un rendez-vous pris en ligne.
 *
 * Réserver, déplacer et annuler sortent de routes/public.ts pour être testés sans navigateur.
 * Règle commune : contrôle et écriture se font dans `serialiserParUser`, Google et les e-mails
 * après, hors de la file (elle n'est pas réentrante, et un service lent la bloquerait).
 */
import { storage, serialiserParUser } from "../../storage";
import { renderClientCancellationEmail, formatRdvDate, sendEmail } from "../../email";
import { emailShell } from "../../email-templates/defaults";
import { renderUserTemplate } from "../../email-templates/render-user";
import { zonedTimeKey } from "../../timezone";
import { escapeHtml } from "../../html-shell";
import { appointmentPlace } from "@shared/appointment-place";
import { formatPrice } from "@shared/format";
import type { Appointment, AppointmentCategory, Client } from "@shared/schema-active";
import { bookingRules, creneauProposable } from "./booking-slots";
import { syncApptToGoogle } from "./google-sync";
import { retirerDeGoogle } from "./google-retrait";
import {
  getEmailConfigOrSystem, sendBookingConfirmationEmail, sendBookingPendingEmail,
} from "./email-sending";

const motCle = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Fiche de la cliente qui réserve. L'adresse e-mail ne suffit pas : une mère et sa fille partagent
 * parfois la même, et la note de santé partirait dans la mauvaise fiche. Le prénom doit concorder
 * (les deux champs sont essayés, prénom et nom étant souvent inversés). Dans le doute, aucune fiche.
 */
export async function ficheConcordante(
  userId: number, saisie: { email?: string | null; firstName?: string | null; lastName?: string | null },
): Promise<Client | null> {
  const fiche = saisie.email ? await storage.findClientByEmail(userId, saisie.email) : undefined;
  const prenom = motCle(fiche?.firstName);
  if (!fiche || !prenom) return null;
  return [motCle(saisie.firstName), motCle(saisie.lastName)].includes(prenom) ? fiche : null;
}

/** Durée du rendez-vous lui-même ; celle de la prestation n'est qu'un repli. */
export function dureeRdv(
  appt: { startAt: number; endAt?: number | null }, cat?: { durationMinutes: number } | null,
): number {
  const propre = Math.round(((appt.endAt ?? 0) - appt.startAt) / 60000);
  return propre > 0 ? propre : cat?.durationMinutes ?? 60;
}

/**
 * Acompte demandé à la réservation, en centimes ; 0 s'il n'y en a pas. Une demande à valider ne se
 * paie pas d'avance : l'acompte suppose un créneau acquis.
 */
export function acompteDemande(user: any, cat: { priceCents?: number | null }): number {
  if (bookingRules(user).requiresApproval || !user?.stripeSecretKey) return 0;
  const percent = user.stripeDepositPercent || 0;
  return percent > 0 && cat.priceCents ? Math.round((cat.priceCents * percent) / 100) : 0;
}

export const estAnnule = (appt: { status?: string | null; clientCancelledAt?: number | null }) =>
  appt.status === "cancelled" || !!appt.clientCancelledAt;

/** Acompte réellement encaissé sur ce rendez-vous. */
export const acompteEncaisse = (appt: { paymentStatus?: string | null; depositAmountCents?: number | null }) =>
  appt.paymentStatus === "paid" || appt.paymentStatus === "partial" ? appt.depositAmountCents || 0 : 0;

/** Coordonnées à jour : celles de la fiche, sinon celles saisies à la réservation. */
async function coordonnees(appt: Appointment): Promise<{ nom: string; email: string }> {
  const fiche = appt.clientId ? await storage.getClient(appt.clientId) : undefined;
  const nom = fiche ? `${fiche.firstName || ""} ${fiche.lastName || ""}` : `${appt.clientFirstName || ""} ${appt.clientLastName || ""}`;
  return { nom: nom.trim() || "(cliente inconnue)", email: fiche?.email || appt.clientEmail || "" };
}

export type ResultatReport =
  | { statut: "deplace"; appt: Appointment }
  /** Second clic sur le même créneau : rien à refaire, aucun nouvel e-mail. */
  | { statut: "inchange"; appt: Appointment }
  | { statut: "annule" }
  | { statut: "creneau_pris" };

/**
 * Déplace un rendez-vous à la demande de la cliente, sur LA MÊME ligne : l'acompte, la facture, la
 * note et le lien de gestion suivent. L'ancienne version annulait puis recréait, et l'acompte payé
 * disparaissait. Si la praticienne valide ses rendez-vous, le nouvel horaire repasse par elle.
 */
export async function deplacerRdv(user: any, apptId: number, newStartMs: number, appUrl: string): Promise<ResultatReport> {
  type EnFile = Exclude<ResultatReport, { statut: "deplace" }> | { statut: "deplace"; appt: Appointment; avant: Appointment };
  const r = await serialiserParUser<EnFile>(user.id, async () => {
    const avant = await storage.getAppointment(apptId);
    if (!avant || estAnnule(avant)) return { statut: "annule" };
    if (avant.startAt === newStartMs) return { statut: "inchange", appt: avant };
    const cat = avant.categoryId ? await storage.getCategory(avant.categoryId) : null;
    const duree = dureeRdv(avant, cat);
    if (!(await creneauProposable(user, newStartMs, duree, avant.id))) return { statut: "creneau_pris" };

    const aValider = bookingRules(user).requiresApproval || avant.status === "pending";
    const appt = await storage.updateAppointment(avant.id, {
      startAt: newStartMs, endAt: newStartMs + duree * 60000,
      status: aValider ? "pending" : "confirmed",
      // L'expiration d'une demande sans réponse se compte à partir du nouvel horaire demandé.
      ...(aValider ? { createdAt: Date.now() } : {}),
      confirmToken: null, clientConfirmedAt: null,
      reminderSent: false, reminderSentAt: null, smsReminderSentAt: null,
    });
    return appt ? { statut: "deplace", appt, avant } : { statut: "annule" };
  });
  if (r.statut !== "deplace") return r;

  const aValider = r.appt.status === "pending";
  if (aValider) {
    // Rien dans Google Agenda tant que la demande n'est pas acceptée.
    await retirerDeGoogle(user.id, r.appt);
  } else {
    const eventId = await syncApptToGoogle("update", user.id, r.appt);
    if (eventId && eventId !== r.appt.googleEventId) await storage.updateAppointment(r.appt.id, { googleEventId: eventId });
  }
  // Relu après Google : le lien de visio vient d'y être écrit, l'e-mail doit le porter.
  const appt = (await storage.getAppointment(r.appt.id)) ?? r.appt;
  const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;

  if (appt.clientEmail) {
    const envoi = aValider ? sendBookingPendingEmail(user, appt, cat) : sendBookingConfirmationEmail(user, appt, cat);
    void envoi.catch((e) => console.error("[reschedule][confirm]", e?.message || e));
  }
  try {
    const cfg = getEmailConfigOrSystem(user);
    if (cfg && user.email) {
      const { nom } = await coordonnees(appt);
      const sujet = aValider ? `Report à valider — ${nom}` : `Rendez-vous reporté — ${nom}`;
      const lien = `${appUrl}/#/app${aValider ? "" : "/agenda"}`;
      const ancien = formatRdvDate(r.avant.startAt), nouveau = formatRdvDate(appt.startAt);
      const phrase = aValider ? "demande à déplacer son rendez-vous." : "a déplacé son rendez-vous.";
      const suite = aValider ? "Sans réponse de votre part sous 48 h, la demande expire. L'ancien créneau est déjà libéré." : "";
      await sendEmail(
        cfg, user.email, sujet,
        emailShell(escapeHtml(sujet), `<h1>${aValider ? "Report à valider" : "Rendez-vous reporté"}</h1>` +
          `<p><strong>${escapeHtml(nom)}</strong> ${phrase}</p>` +
          `<div class="info"><p><strong>Nouveau créneau</strong> : ${escapeHtml(nouveau)}</p><p><strong>Ancien créneau</strong> : ${escapeHtml(ancien)}</p></div>` +
          (suite ? `<p>${suite}</p>` : "") +
          `<div class="btn-row"><a href="${escapeHtml(lien)}" class="btn btn-primary">${aValider ? "Voir la demande" : "Ouvrir mon agenda"}</a></div>`),
        `${nom} ${phrase}\nNouveau créneau : ${nouveau}\nAncien créneau : ${ancien}\n${suite ? `${suite}\n` : ""}${lien}`,
      );
    }
  } catch (e: any) {
    console.error("[reschedule][email]", e?.message || e);
  }
  return { statut: "deplace", appt };
}

/** Annulation par la cliente. `false` si le rendez-vous l'était déjà. */
export async function annulerRdvParCliente(user: any, apptId: number, appUrl: string): Promise<boolean> {
  const appt = await serialiserParUser(user.id, async () => {
    const actuel = await storage.getAppointment(apptId);
    if (!actuel || estAnnule(actuel)) return null;
    return (await storage.updateAppointment(apptId, { status: "cancelled", clientCancelledAt: Date.now() })) ?? null;
  });
  if (!appt) return false;
  await retirerDeGoogle(user.id, appt);

  try {
    const cfg = getEmailConfigOrSystem(user);
    if (!cfg) return true;
    const { nom, email } = await coordonnees(appt);
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    const rdvDateText = formatRdvDate(appt.startAt);
    const acompte = acompteEncaisse(appt);

    if (email) {
      const tpl = await renderUserTemplate(user.id, "cancellation", {
        "client.name": nom,
        "client.email": email,
        "appointment.date": rdvDateText,
        "appointment.time": zonedTimeKey(appt.startAt),
        "appointment.duration": `${dureeRdv(appt, cat)} min`,
        "appointment.category": cat?.name || "",
        "appointment.address": appointmentPlace(appt.location || cat?.location, user).label,
        "appointment.meetLink": "",
        "practitioner.name": user.name || user.email || "",
        "practitioner.email": user.email || "",
        "cancelLink": "",
      }, acompte
        ? `<p>Vous aviez versé un acompte de ${formatPrice(acompte)}. Pour savoir ce qu'il devient, contactez ${escapeHtml(user.name || "votre praticienne")}.</p>`
        : "");
      if (tpl) await sendEmail(cfg, email, tpl.subject, tpl.html);
    }
    if (user.email) {
      const notif = renderClientCancellationEmail({
        practitionerFirstName: (user.name || user.email).split(" ")[0],
        clientName: nom, rdvDateText, appUrl, depositCents: acompte,
      });
      await sendEmail(cfg, user.email, notif.subject, notif.html, notif.text);
    }
  } catch (e: any) {
    console.error("[manage/cancel-notify]", e?.message || e);
  }
  return true;
}

export type DemandeReservation = {
  startAt: number; firstName: string; lastName: string; email: string; phone: string;
  notes?: string | null; location: string | null;
};

/** Crée le rendez-vous. `null` si le créneau vient d'être pris. */
export async function reserver(user: any, cat: AppointmentCategory, d: DemandeReservation): Promise<Appointment | null> {
  const aValider = bookingRules(user).requiresApproval;
  const fiche = await ficheConcordante(user.id, d);
  // Contrôle ET insertion dans la file : deux réservations simultanées sur le dernier créneau
  // passaient toutes les deux.
  const cree = await serialiserParUser(user.id, async () => {
    if (!(await creneauProposable(user, d.startAt, cat.durationMinutes))) return null;
    return storage.createAppointment({
      userId: user.id, clientId: fiche?.id ?? null, categoryId: cat.id,
      startAt: d.startAt, endAt: d.startAt + cat.durationMinutes * 60000,
      status: aValider ? "pending" : "confirmed",
      clientFirstName: d.firstName, clientLastName: d.lastName, clientEmail: d.email, clientPhone: d.phone,
      notesBefore: d.notes || null, location: d.location, googleEventId: null, reminderSent: false,
    });
  });
  if (!cree) return null;
  // Le lien de gestion existe dès la réservation, même si aucun e-mail ne peut partir.
  await storage.ensureCancelToken(cree.id).catch((e) => console.warn("[booking] ensureCancelToken:", e?.message || e));
  // Une demande à valider n'apparaît dans Google Agenda qu'une fois acceptée.
  const eventId = aValider ? null : await syncApptToGoogle("create", user.id, cree);
  if (eventId) await storage.updateAppointment(cree.id, { googleEventId: eventId });
  return (await storage.getAppointment(cree.id)) ?? cree;
}
