/**
 * server/routes/helpers/stripe-booking.ts
 *
 * Création du rendez-vous à partir d'une Checkout Session Stripe PAYÉE.
 *
 * Cette logique vivait uniquement dans le handler `success_url`. Conséquence : si
 * le client payait puis fermait son onglet, perdait sa connexion ou que la
 * redirection échouait, l'acompte était encaissé et AUCUN rendez-vous n'était créé
 * — sans que ni le client ni le praticien en soient informés.
 *
 * Elle est désormais partagée entre deux appelants :
 *   - GET /api/public/pay/success   (chemin nominal, immédiat)
 *   - reconcilierPaiementsStripe()  (rattrapage périodique, cf. routes/cron.ts)
 *
 * ⚠️ L'idempotence NE repose PAS sur l'existence du rendez-vous. La suppression d'un
 * RDV est physique (storage.deleteAppointment) : si la praticienne supprimait un
 * rendez-vous réglé par acompte — doublon, no-show, ou client remboursé depuis le
 * tableau de bord Stripe —, la ligne disparaissait, le rattrapage ne voyait plus la
 * session comme traitée et RECRÉAIT le rendez-vous, avec un nouvel événement Google
 * Agenda et un second email au client, toutes les 30 minutes pendant 48 h. Un
 * remboursement Stripe ne repasse pas `payment_status` à autre chose que « paid »,
 * donc rien ne l'arrêtait.
 *
 * Le marqueur durable est la table `stripe_processed_sessions`, jamais purgée avec le
 * rendez-vous : une session traitée le reste, même si son RDV est supprimé ensuite.
 *
 * Le marqueur se pose APRÈS l'écriture du rendez-vous, le tout dans la file de la praticienne :
 * posé avant, une création en échec laissait un acompte encaissé que plus rien ne reprenait.
 */

import { storage, serialiserParUser } from "../../storage";
import { listRecentPaidSessions } from "../../stripe";
import { formatRdvDate, sendEmail } from "../../email";
import { emailShell, FOOTER_SYSTEM } from "../../email-templates/defaults";
import { escapeHtml } from "../../html-shell";
import { formatTarif } from "@shared/format";
import { BOOKING_LIMITS } from "@shared/booking-form";
import type { Appointment, AppointmentCategory } from "@shared/schema-active";
import { ficheConcordante } from "./booking";
import { syncApptAndSave } from "./google-sync";
import { getClientEmailConfig, sendBookingConfirmationEmail, sendNewBookingNotificationEmail, sendToPractitioner } from "./email-sending";
import { isInvoiceSession, reglerFactureDepuisSession } from "./stripe-invoice";
import { background } from "../../background";
import { errorSummary } from "../../errors";

export type ResultatSessionPayee =
  | { statut: "cree"; appointmentId: number }
  | { statut: "deja_traitee" }
  /** Créneau occupé, ou déjà passé au moment du paiement. */
  | { statut: "creneau_pris" }
  | { statut: "donnees_invalides" };

/** Coupe sans casser un caractère composé : une valeur trop longue ferait échouer chaque reprise. */
function couper(s: unknown, max: number): string {
  let out = "";
  for (const c of Array.from(String(s ?? "").trim())) {
    if (out.length + c.length > max) break;
    out += c;
  }
  return out;
}

const acompteDe = (session: any) => Number(session.metadata?.depositCents) || Number(session.amount_total) || 0;

/**
 * Acompte encaissé sans rendez-vous : la praticienne et la cliente l'apprennent par e-mail.
 * Aucun remboursement n'est lancé ni promis, c'est à la praticienne d'en décider.
 */
async function signalerAcompteSansRdv(user: any, session: any, statut: "creneau_pris" | "donnees_invalides"): Promise<void> {
  const clientCfg = getClientEmailConfig(user);
  if (!clientCfg) {
    console.warn(`[stripe-booking] aucune config e-mail — acompte sans rendez-vous non signalé, session=${session.id}`);
    return;
  }
  const m = session.metadata || {};
  const montant = formatTarif(acompteDe(session));
  const date = formatRdvDate(Number(m.startAt));
  // Adresse pas encore confirmée : elle peut être celle d'une inconnue, rien sur la cliente n'y part.
  const confirmee = !!user.emailVerifiedAt;
  const nom = (confirmee && `${couper(m.firstName, 100)} ${couper(m.lastName, 100)}`.trim()) || "Une cliente";
  const prestation = couper(m.categoryName, 255);
  const cause = statut === "creneau_pris" ? "Le créneau n'était plus libre quand le paiement est arrivé." : "La prestation a été supprimée pendant le paiement.";

  if (user.email) {
    const sujet = `Acompte reçu sans rendez-vous — ${nom}`;
    const lignes = [
      `Montant : ${montant}`, `Date demandée : ${date}`,
      ...(prestation ? [`Prestation : ${prestation}`] : []),
      ...(confirmee && m.email ? [`E-mail : ${m.email}`] : []), ...(confirmee && m.phone ? [`Téléphone : ${m.phone}`] : []),
      `Référence Stripe : ${session.payment_intent || session.id}`,
    ];
    const suite = "Aucun rendez-vous n'a été créé et aucun remboursement n'est lancé. Contactez votre cliente pour lui proposer un autre créneau, ou remboursez-la depuis votre tableau de bord Stripe."
      + (confirmee ? "" : " Son adresse e-mail se trouve dans Stripe, avec cette référence : elle ne figure pas ici tant que la vôtre n'est pas confirmée.");
    await sendToPractitioner(user, {
      subject: sujet,
      html: emailShell(sujet, `<h1>Acompte reçu sans rendez-vous</h1><p><strong>${escapeHtml(nom)}</strong> a payé un acompte. ${cause}</p>` +
        `<div class="info">${lignes.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}</div><p>${suite}</p>`, { footer: FOOTER_SYSTEM }),
      text: [`${nom} a payé un acompte. ${cause}`, ...lignes, suite].join("\n"),
    }, `stripe-booking session=${session.id}`, undefined, { anonymous: !confirmee });
  }
  if (m.email) {
    const praticienne = user.name || "Votre naturopathe";
    const sujet = "Votre acompte est reçu, mais le rendez-vous n'est pas réservé";
    const phrases = [
      `Votre paiement de ${montant} pour le ${date} est bien arrivé, mais ce créneau n'a pas pu être réservé.`,
      `${praticienne} vient d'être prévenue : elle revient vers vous pour un autre horaire ou pour votre acompte. Ne payez pas une seconde fois.`,
    ];
    const bonjour = `Bonjour${m.firstName ? ` ${couper(m.firstName, 100)}` : ""},`;
    const r = await sendEmail(clientCfg, m.email, sujet,
      emailShell(sujet, `<h1>${escapeHtml(bonjour)}</h1>${phrases.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}<p>${escapeHtml(praticienne)}</p>`, { brand: praticienne }),
      [bonjour, ...phrases, praticienne].join("\n\n"));
    if (!r.ok) console.error(`[stripe-booking] signalement cliente, session=${session.id} : ${r.error}`);
  }
}

/**
 * Crée le rendez-vous correspondant à une session Stripe payée.
 * `session` doit déjà avoir payment_status === "paid" (vérifié par l'appelant).
 */
export async function creerRdvDepuisSessionPayee(
  user: any,
  session: any,
): Promise<ResultatSessionPayee> {
  const sessionId = String(session?.id || "");
  const m = session?.metadata || {};
  const categoryId = Number(m.categoryId);
  const startAt = Number(m.startAt);
  // La clé Stripe de la praticienne sert parfois à d'autres ventes : ni marquées, ni signalées.
  if (!sessionId || Number(m.userId) !== user.id || !categoryId || !startAt) return { statut: "donnees_invalides" };

  type EnFile =
    | { statut: "cree"; appt: Appointment; cat: AppointmentCategory }
    | { statut: "deja_traitee" } | { statut: "creneau_pris" } | { statut: "donnees_invalides" };
  const r = await serialiserParUser<EnFile>(user.id, async () => {
    if (await storage.isStripeSessionProcessed(sessionId)) return { statut: "deja_traitee" };
    const existant = await storage.getAppointmentByStripeSessionId(sessionId);
    if (existant) {
      await storage.markStripeSessionProcessed(user.id, sessionId, existant.id);
      return { statut: "deja_traitee" };
    }
    const cat = await storage.getCategory(categoryId);
    if (!cat || cat.userId !== user.id) {
      await storage.markStripeSessionProcessed(user.id, sessionId, null);
      return { statut: "donnees_invalides" };
    }
    const endAt = startAt + cat.durationMinutes * 60000;
    if (startAt < Date.now() || (await storage.listOverlapping(user.id, startAt, endAt)).length) {
      await storage.markStripeSessionProcessed(user.id, sessionId, null);
      return { statut: "creneau_pris" };
    }
    const saisie = {
      firstName: couper(m.firstName, BOOKING_LIMITS.name), lastName: couper(m.lastName, BOOKING_LIMITS.name),
      email: couper(m.email, BOOKING_LIMITS.email),
    };
    const depositCents = acompteDe(session);
    const appt = await storage.createAppointment({
      userId: user.id, clientId: (await ficheConcordante(user.id, saisie))?.id ?? null, categoryId,
      startAt, endAt, status: "confirmed",
      clientFirstName: saisie.firstName, clientLastName: saisie.lastName,
      clientEmail: saisie.email || null, clientPhone: couper(m.phone, BOOKING_LIMITS.phone) || null,
      notesBefore: couper(m.notes, 2000) || null,
      location: couper(m.location, 512) || cat.location, googleEventId: null, reminderSent: false,
      // Un acompte n'est un paiement complet que s'il couvre le prix de la séance.
      paymentStatus: depositCents < cat.priceCents ? "partial" : "paid", paymentAmountCents: depositCents,
      stripeSessionId: sessionId, depositAmountCents: depositCents,
    });
    // Marqueur en échec : le rendez-vous existe, le prochain passage le retrouve et marque la session.
    await storage.markStripeSessionProcessed(user.id, sessionId, appt.id)
      .catch((e) => console.error(`[stripe-booking] marqueur non posé, session=${sessionId}:`, errorSummary(e)));
    return { statut: "cree", appt, cat };
  });

  if (r.statut === "creneau_pris" || r.statut === "donnees_invalides") {
    console.error(`[stripe-booking] acompte encaissé sans rendez-vous (${r.statut}) — praticien=${user.id} session=${sessionId}`);
    await signalerAcompteSansRdv(user, session, r.statut)
      .catch((e) => console.error("[stripe-booking] signalement:", errorSummary(e)));
    return { statut: r.statut };
  }
  if (r.statut !== "cree") return { statut: "deja_traitee" };

  await syncApptAndSave("create", r.appt);
  // Relu après Google : le lien de visio vient d'y être écrit, l'e-mail doit le porter.
  const appt = (await storage.getAppointment(r.appt.id)) ?? r.appt;
  if (appt.clientEmail) {
    background("stripe-booking confirmation", sendBookingConfirmationEmail(user, appt, r.cat));
  }
  // Y compris pour les rendez-vous repêchés par le rattrapage périodique.
  background("stripe-booking notification", sendNewBookingNotificationEmail(user, appt, r.cat, { depositCents: appt.depositAmountCents }));
  return { statut: "cree", appointmentId: appt.id };
}

/**
 * Rattrapage : repêche les acomptes payés dont le rendez-vous n'a jamais été créé
 * (client qui ferme son onglet avant la redirection, réseau coupé, etc.).
 *
 * Fenêtre volontairement large (48 h par défaut) et sans état : l'idempotence par
 * stripe_session_id rend le passage rejouable autant de fois qu'on veut.
 * Best-effort de bout en bout — une panne Stripe ne doit jamais faire tomber le cron.
 */
export async function reconcilierPaiementsStripe(
  fenetreMs = 48 * 3600 * 1000,
): Promise<{ examines: number; crees: number; conflits: number; factures: number }> {
  const bilan = { examines: 0, crees: 0, conflits: 0, factures: 0 };
  const depuis = Date.now() - fenetreMs;

  let praticiens: any[] = [];
  try {
    praticiens = await storage.listUsersWithStripeKey();
  } catch (e: any) {
    console.error("[stripe-reconcile] lecture des praticiens:", errorSummary(e));
    return bilan;
  }

  for (const u of praticiens) {
    try {
      for (const session of await listRecentPaidSessions(u.stripeSecretKey, depuis)) {
        bilan.examines++;
        // Lot 2b — paiement d'une facture par son lien public (pas un acompte de RDV).
        if (isInvoiceSession(session)) {
          const paidAt = Number(session.created) ? Number(session.created) * 1000 : Date.now();
          if ((await reglerFactureDepuisSession(u, session, paidAt)) === "reglee") {
            bilan.factures++;
            console.warn(`[stripe-reconcile] facture réglée en ligne rattrapée — praticien=${u.id} session=${session.id}`);
          }
          continue;
        }
        const r = await creerRdvDepuisSessionPayee(u, session);
        if (r.statut === "cree") {
          bilan.crees++;
          console.warn(
            `[stripe-reconcile] acompte payé sans RDV rattrapé — praticien=${u.id} ` +
              `session=${session.id} rdv=${r.appointmentId}`,
          );
        } else if (r.statut === "creneau_pris") {
          bilan.conflits++; // déjà journalisé et signalé par creerRdvDepuisSessionPayee
        }
      }
    } catch (e: any) {
      console.error(`[stripe-reconcile] praticien=${u.id}:`, errorSummary(e));
    }
  }
  return bilan;
}
