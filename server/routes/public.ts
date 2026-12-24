/**
 * server/routes/public.ts — page publique, réservation et gestion d'un rendez-vous par la cliente.
 *
 * Routes NON authentifiées :
 *   - page publique et réservation : /api/public/_self, /:slug, /:slug/availability, /:slug/book
 *   - retour de paiement (HTML)    : /api/public/pay/success, /pay/cancel
 *   - liens reçus par e-mail (HTML): /api/rdv/confirm/:token, /api/rdv/cancel/:token
 *   - gestion du rendez-vous       : /api/public/manage/:token (+ /cancel, /slots, /reschedule)
 *
 * La logique vit dans helpers/booking.ts (réserver, déplacer, annuler) et helpers/booking-slots.ts
 * (créneaux). `/api/public` est bridé par publicLimiter dans index.ts ; ce qui écrit ou part d'un
 * e-mail l'est aussi par bookingLimiter.
 */

import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { type AuthedRequest } from "../auth";
import { appUrl } from "../app-url";
import { formatRdvDate } from "../email";
import { createCheckoutSession, retrieveCheckoutSession } from "../stripe";
import { zodMessage } from "../zod-message";
import { appointmentPlace } from "@shared/appointment-place";
import { appointmentPayment } from "@shared/appointment-payment";
import { titleCase } from "@shared/display-name";
import { bookingContactSchema, homeLocation } from "@shared/booking-form";
import { formatTarif } from "@shared/format";
import type { Appointment, AppointmentCategory } from "@shared/schema-active";
import { appointmentMinutes, manageLink, managePath } from "../email-templates/appointment-vars";
import { appointmentIcs, getEmailConfigOrSystem, sendBookingConfirmationEmail, sendNewBookingNotificationEmail, sendBookingPendingEmail } from "./helpers/email-sending";
import { acompteDemande, acompteEncaisse, annulerRdvParCliente, deplacerRdv, estAnnule, reserver } from "./helpers/booking";
import { bookingRules, clampSlotWindow, creneauProposable, creneauxLibres } from "./helpers/booking-slots";
import { creerRdvDepuisSessionPayee } from "./helpers/stripe-booking";
import { escapeHtmlMin, htmlFeedbackPage, type FeedbackAction } from "./helpers/html";
import type { RouteContext } from "./_context";
import { errorSummary } from "../errors";

export { bookingRules, clampSlotWindow, computeSlotsByDay, isDateBlocked, isSlotBlocked } from "./helpers/booking-slots";

/** Stripe refuse moins de 30 minutes ; au-delà, un créneau payé en retard risque d'être déjà passé ou repris. */
const DEPOSIT_PAGE_TTL_MS = 31 * 60000;

/** Nom et ville écrits pareil sur toutes les pages d'une cliente, même saisis en majuscules. */
const nameOf = (u: { name?: string | null } | null | undefined) => titleCase(u?.name ?? "");
const cityOf = (u: { city?: string | null } | null | undefined) => (u?.city ? titleCase(u.city) : null);

/**
 * Ce que voit une visiteuse. Le montant de l'acompte et les règles de réservation sont annoncés
 * d'avance ; jamais la clé Stripe, ni le téléphone ou l'e-mail de la praticienne.
 */
export function publicProfile(u: any, categories: AppointmentCategory[]) {
  const rules = bookingRules(u);
  return {
    naturo: {
      name: nameOf(u), slug: u.slug, bio: u.bio, photoUrl: u.photoUrl,
      city: cityOf(u), address: u.address,
      specialties: JSON.parse(u.specialties || "[]"),
      primaryColor: u.primaryColor, accentColor: u.accentColor,
      instagram: u.instagram || null, facebook: u.facebook || null, websiteUrl: u.websiteUrl || null,
      requiresApproval: rules.requiresApproval,
      newClientsAllowed: rules.newClientsAllowed,
      maxDaysAhead: u.bookingMaxDaysAhead || null,
    },
    categories: categories.filter((c) => c.isActive).map((c) => ({ ...c, depositCents: acompteDemande(u, c) })),
  };
}

const placeOf = (appt: { location?: string | null }, cat: { location?: string | null } | null | undefined, u: any) =>
  appointmentPlace(appt.location || cat?.location, { address: u?.address, city: cityOf(u) });

/** Date seule sur sa ligne, avec sa majuscule. */
const dayLine = (appt: { startAt: number }) => `<strong class="day">${escapeHtmlMin(formatRdvDate(appt.startAt))}</strong>`;

const sendPage = (res: Response, status: number, ...args: Parameters<typeof htmlFeedbackPage>) =>
  res.status(status).type("html").send(htmlFeedbackPage(...args));

/** Une page de retour a toujours une issue : reprendre rendez-vous, ou à défaut trouver une autre praticienne. */
const bookAgain = (u: { slug?: string | null; publicPageEnabled?: boolean | null } | null | undefined, secondary = false): FeedbackAction =>
  u?.slug && u.publicPageEnabled
    ? { href: `/p/${u.slug}/book`, label: "Reprendre rendez-vous", secondary }
    : { href: `${appUrl()}/naturopathes`, label: "Voir l'annuaire des naturopathes", secondary: true };

export function registerPublicRoutes(app: Express, ctx: RouteContext): void {
  const APP_URL = ctx.APP_URL;

  // ---------- PUBLIC ----------
  // Sous-domaine personnel ({slug}.app.ecole-naturo.fr) : le slug est résolu par le middleware subdomainTenant.
  app.get("/api/public/_self", async (req: AuthedRequest, res) => {
    const u = !req.tenantNotFound && req.tenantUserId ? await storage.getUserById(req.tenantUserId) : undefined;
    if (!u || !u.publicPageEnabled) return res.status(404).json({ message: "Page introuvable" });
    res.json(publicProfile(u, await storage.listCategories(u.id)));
  });

  app.get("/api/public/:slug", async (req, res) => {
    const u = await storage.getUserBySlug(req.params.slug);
    if (!u || !u.publicPageEnabled) return res.status(404).json({ message: "Page introuvable" });
    res.json(publicProfile(u, await storage.listCategories(u.id)));
  });

  // Créneaux libres entre from et to (ms)
  app.get("/api/public/:slug/availability", async (req, res) => {
    const u = await storage.getUserBySlugLight(req.params.slug);
    if (!u || !u.publicPageEnabled) return res.status(404).json({ message: "Page introuvable" });
    // `?from=` (vide) vaut « absent » : Number("") donnerait 0, donc une fenêtre en 1970.
    const { from, to } = clampSlotWindow(
      req.query.from ? Number(req.query.from) : NaN,
      req.query.to ? Number(req.query.to) : NaN,
      21 * 86400000,
    );
    const durationMin = Math.max(5, Number(req.query.duration) || 60);
    res.json({
      slotsByDay: await creneauxLibres(u, { from, to, durationMin }),
      requiresApproval: bookingRules(u).requiresApproval,
    });
  });

  app.post("/api/public/:slug/book", ctx.bookingLimiter, async (req, res) => {
    const u = await storage.getUserBySlug(String(req.params.slug));
    if (!u || !u.publicPageEnabled) return res.status(404).json({ message: "Page introuvable" });

    const choix = z.object({ categoryId: z.number().int(), startAt: z.number().int() }).safeParse(req.body);
    if (!choix.success) return res.status(400).json(zodMessage(choix.error, { categoryId: "Prestation", startAt: "Créneau" }));
    const { categoryId, startAt } = choix.data;
    const cat = await storage.getCategory(categoryId);
    // Une prestation désactivée reste affichée sur une page déjà ouverte.
    if (!cat || cat.userId !== u.id || cat.isActive === false) {
      return res.status(400).json({ message: "Cette prestation n'est plus proposée. Choisissez-en une autre.", code: "SERVICE_GONE" });
    }
    const atHome = appointmentPlace(cat.location, u).kind === "domicile";
    const parsed = bookingContactSchema(atHome).safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const { firstName, lastName, email, phone, notes, address } = parsed.data;
    const location = atHome && address ? homeLocation(address) : cat.location;

    const rules = bookingRules(u);
    if (startAt < Date.now() + rules.minNoticeMs) return res.status(400).json({ message: "Ce créneau est trop proche. Choisissez-en un plus tard.", code: "SLOT_TAKEN" });
    if (!rules.newClientsAllowed && !(await storage.findClientByEmail(u.id, email))) {
      return res.status(403).json({ message: `${nameOf(u)} ne prend pas de nouvelle cliente en ligne pour le moment. Déjà suivie ? Réservez avec l'adresse e-mail qu'elle connaît.` });
    }
    const pris = () => res.status(409).json({ message: "Ce créneau n'est plus disponible", code: "SLOT_TAKEN" });
    if (!(await creneauProposable(u, startAt, cat.durationMinutes))) return pris();

    // Acompte : paiement AVANT le rendez-vous, créé au retour de Stripe ou par le rattrapage.
    const depositCents = acompteDemande(u, cat);
    let depositNotRequested = false;
    if (depositCents > 0) {
      const session = await createCheckoutSession(u.stripeSecretKey!, {
        amountCents: depositCents,
        productName: `Acompte — ${cat.name} (${u.name})`,
        customerEmail: email,
        successUrl: `${APP_URL}/api/public/pay/success?u=${u.id}&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${APP_URL}/api/public/pay/cancel?slug=${encodeURIComponent(u.slug)}&cat=${cat.id}`,
        expiresAt: Date.now() + DEPOSIT_PAGE_TTL_MS,
        metadata: {
          userId: String(u.id), categoryId: String(categoryId), startAt: String(startAt),
          firstName, lastName, email, phone, notes: notes || "", depositCents: String(depositCents),
          location: location || "", categoryName: cat.name,
        },
      });
      if ("url" in session) return res.json({ checkoutUrl: session.url });
      // Stripe ne répond pas : la réservation passe quand même, et la praticienne l'apprend.
      console.error("[booking][stripe] création session échouée:", session.error);
      depositNotRequested = true;
    }

    const appt = await reserver(u, cat, { startAt, firstName, lastName, email, phone, notes, location });
    if (!appt) return pris();

    // Un e-mail en échec ne bloque jamais la réservation.
    void (rules.requiresApproval ? sendBookingPendingEmail : sendBookingConfirmationEmail)(u, appt, cat)
      .catch((e) => console.error("[booking-confirm]", errorSummary(e)));
    void sendNewBookingNotificationEmail(u, appt, cat, { depositNotRequested })
      .catch((e) => console.error("[booking-notif]", errorSummary(e)));

    // Ni fiche ni jeton Google : la visiteuse n'a pas à savoir si elle est déjà connue du cabinet.
    res.json({
      appointment: {
        id: appt.id, startAt: appt.startAt, endAt: appt.endAt, status: appt.status, location: appt.location,
        clientFirstName: appt.clientFirstName, clientLastName: appt.clientLastName, clientEmail: appt.clientEmail,
      },
      category: cat,
      // L'écran n'annonce un e-mail que si un envoi est possible.
      emailConfigured: !!getEmailConfigOrSystem(u),
      pending: rules.requiresApproval,
      manageUrl: appt.cancelToken ? managePath(appt.cancelToken) : null,
    });
  });

  // ── Retour de paiement Stripe (acompte) ──────────────────────────────────────
  // Le rendez-vous naît ici ou, si l'onglet est fermé, dans le rattrapage : même fonction.
  app.get("/api/public/pay/success", async (req, res) => {
    const userId = Number(req.query.u);
    const sessionId = String(req.query.session_id || "");
    const u = userId && sessionId ? await storage.getUserById(userId) : undefined;
    if (!u || !u.stripeSecretKey) {
      return sendPage(res, 400, "error", "Lien de retour incomplet",
        "Si vous venez de payer, votre paiement est enregistré : ne payez pas une seconde fois et contactez votre naturopathe.", [bookAgain(u, true)]);
    }
    const nom = escapeHtmlMin(nameOf(u));

    // Affiche ce qui existe vraiment : un rendez-vous supprimé ou annulé n'est pas « confirmé ».
    const afficher = async (appt: Appointment | undefined) => {
      if (!appt || estAnnule(appt)) {
        return sendPage(res, 200, "warning", "Paiement reçu, rendez-vous non enregistré",
          `Votre paiement est bien arrivé, mais aucun rendez-vous n'est réservé à votre nom. Contactez ${nom} avant de reprendre un créneau, et ne payez pas une seconde fois.`,
          [bookAgain(u, true)]);
      }
      const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
      const token = await storage.ensureCancelToken(appt.id);
      return sendPage(res, 200, "success", "Votre rendez-vous est confirmé",
        `${dayLine(appt)}${escapeHtmlMin(placeOf(appt, cat, u).label)}<br>avec ${nom}</p>` +
          `<p>Votre acompte${acompteEncaisse(appt) ? ` de ${formatTarif(acompteEncaisse(appt))}` : ""} est bien reçu.`,
        [{ href: managePath(token), label: "Gérer mon rendez-vous" }]);
    };

    const already = await storage.getAppointmentByStripeSessionId(sessionId);
    if (already) return afficher(already);

    const session = await retrieveCheckoutSession(u.stripeSecretKey, sessionId);
    if (!session) {
      return sendPage(res, 502, "warning", "Vérification du paiement en cours",
        `Votre paiement est peut-être passé. <strong>Ne payez pas une seconde fois.</strong> Si vous ne recevez pas de confirmation dans l'heure, contactez ${nom}.`,
        [{ href: req.originalUrl, label: "Vérifier à nouveau" }]);
    }
    if (session.payment_status !== "paid") {
      return sendPage(res, 200, "warning", "Paiement non finalisé",
        "Rien n'a été confirmé par la banque et votre créneau n'est pas réservé.", [bookAgain(u)]);
    }

    let r: Awaited<ReturnType<typeof creerRdvDepuisSessionPayee>>;
    try {
      r = await creerRdvDepuisSessionPayee(u, session);
    } catch (e: any) {
      // Session non marquée : le rattrapage réessaie toutes les 30 minutes.
      console.error("[pay/success] création du rendez-vous:", errorSummary(e));
      return sendPage(res, 503, "warning", "Paiement reçu, confirmation en cours",
        "Votre paiement est bien arrivé. L'enregistrement du rendez-vous prend un peu plus de temps que prévu. <strong>Ne payez pas une seconde fois.</strong>",
        [{ href: req.originalUrl, label: "Actualiser" }]);
    }
    if (r.statut === "creneau_pris" || r.statut === "donnees_invalides") {
      return sendPage(res, 200, "warning", r.statut === "creneau_pris" ? "Ce créneau n'est plus libre" : "Cette prestation n'est plus proposée",
        `Votre paiement de ${formatTarif(Number(session.amount_total) || Number(session.metadata?.depositCents) || 0)} est arrivé, mais votre rendez-vous n'est pas réservé. ` +
          `${nom} est prévenue et s'en occupe avec vous. Ne payez pas une seconde fois.`,
        [bookAgain(u, true)]);
    }
    return afficher(await storage.getAppointmentByStripeSessionId(sessionId));
  });

  app.get("/api/public/pay/cancel", async (req, res) => {
    const u = req.query.slug ? await storage.getUserBySlug(String(req.query.slug)) : undefined;
    const cat = Number(req.query.cat);
    sendPage(res, 200, "warning", "Paiement interrompu",
      "Rien n'a été débité et le créneau n'est pas réservé.",
      [u?.publicPageEnabled ? { href: `/p/${u.slug}/book${Number.isInteger(cat) && cat > 0 ? `/${cat}` : ""}`, label: "Reprendre ma réservation" } : bookAgain(null)]);
  });

  // ─── Présence confirmée par la cliente ──────────────────────────────────────
  // Les messageries ouvrent seules les liens des e-mails pour les analyser : la visite affiche la
  // question, seul le bouton (POST) confirme. Même principe que l'annulation, plus bas.
  const confirmation = async (token: string, confirmer: boolean, res: Response) => {
    let appt = await storage.getAppointmentByConfirmToken(token);
    if (!appt) {
      return sendPage(res, 404, "error", "Ce lien n'est plus valable",
        "Votre rendez-vous a peut-être été déplacé depuis cet e-mail. Ouvrez le message le plus récent, ou contactez votre naturopathe.", [bookAgain(null)]);
    }
    const u = await storage.getUserById(appt.userId);
    const date = `<strong>${escapeHtmlMin(formatRdvDate(appt.startAt))}</strong>`;
    if (estAnnule(appt)) return sendPage(res, 200, "warning", "Ce rendez-vous est annulé", `Le rendez-vous du ${date} n'est plus prévu.`, [bookAgain(u)]);
    if (appt.startAt < Date.now()) return sendPage(res, 200, "info", "Ce rendez-vous est passé", `Il était prévu le ${date}.`, [bookAgain(u)]);
    if (confirmer && !appt.clientConfirmedAt) {
      appt = (await storage.updateAppointment(appt.id, { clientConfirmedAt: Date.now() })) ?? appt;
    }
    const gerer = { href: managePath(await storage.ensureCancelToken(appt.id)), label: "Déplacer ou annuler", secondary: true };
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    const detail = `${dayLine(appt)}${escapeHtmlMin(placeOf(appt, cat, u).label)}${u ? `<br>avec ${escapeHtmlMin(nameOf(u))}` : ""}`;
    return appt.clientConfirmedAt
      ? sendPage(res, 200, "success", "Votre venue est confirmée", detail, [gerer])
      : sendPage(res, 200, "info", "Serez-vous présente ?", detail,
        [{ href: `/api/rdv/confirm/${encodeURIComponent(token)}`, label: "Je confirme ma venue", post: true }, gerer]);
  };
  app.get("/api/rdv/confirm/:token", ctx.bookingLimiter, (req, res) => confirmation(String(req.params.token), false, res));
  app.post("/api/rdv/confirm/:token", ctx.bookingLimiter, (req, res) => confirmation(String(req.params.token), true, res));

  /**
   * GET /api/rdv/cancel/:token — page d'accueil du lien « Annuler », sans effet de bord : un simple
   * chargement (Outlook, antivirus d'entreprise) ne doit jamais faire disparaître un rendez-vous.
   * L'annulation se fait sur la page de gestion, en POST, après un clic explicite.
   */
  app.get("/api/rdv/cancel/:token", async (req, res) => {
    const token = req.params.token;
    const appt = await storage.getAppointmentByCancelToken(token);
    if (!appt) {
      return sendPage(res, 404, "error", "Ce lien n'est plus valable",
        "Vérifiez que le lien est complet, ou contactez votre naturopathe pour annuler.", [bookAgain(null)]);
    }
    const u = await storage.getUserById(appt.userId);
    const date = `<strong>${escapeHtmlMin(formatRdvDate(appt.startAt))}</strong>`;
    if (estAnnule(appt)) {
      return sendPage(res, 200, "warning", "Ce rendez-vous est déjà annulé",
        `Le rendez-vous du ${date} n'est plus prévu. Si c'est une erreur, contactez votre naturopathe.`, [bookAgain(u)]);
    }
    return sendPage(res, 200, "info", "Annuler ou déplacer votre rendez-vous",
      `Votre rendez-vous du ${date} est toujours prévu. Choisissez à l'étape suivante : l'annuler ou le déplacer.`,
      [{ href: managePath(token), label: "Gérer mon rendez-vous" }]);
  });

  // ────── Gestion du rendez-vous par la cliente ───────────────────────────────

  /** Rendez-vous modifiable par la cliente, ou la réponse de refus déjà envoyée. */
  const aModifier = async (token: string, geste: "L'annulation" | "Le déplacement", res: Response) => {
    const refus = (status: number, message: string, code?: string) => { res.status(status).json({ message, code }); return null; };
    const appt = await storage.getAppointmentByCancelToken(token);
    const u = appt && (await storage.getUserById(appt.userId));
    if (!appt || !u) return refus(404, "Lien invalide ou expiré");
    if (estAnnule(appt)) return refus(409, "Ce rendez-vous est déjà annulé", "ALREADY_CANCELLED");
    if (appt.startAt < Date.now()) return refus(409, "Ce rendez-vous est déjà passé", "PAST");
    const notice = bookingRules(u).cancelNoticeMs;
    if (notice && appt.startAt - Date.now() < notice) {
      return refus(409, `${geste} en ligne n'est plus possible moins de ${notice / 3600000} h avant le rendez-vous. Contactez ${nameOf(u)}.`, "TOO_LATE");
    }
    return { appt, u };
  };

  app.get("/api/public/manage/:token", async (req, res) => {
    const appt = await storage.getAppointmentByCancelToken(req.params.token);
    if (!appt) return res.status(404).json({ message: "Lien invalide ou expiré" });
    const u = await storage.getUserById(appt.userId);
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    const slug = u?.publicPageEnabled ? u.slug : null;

    const cancelled = estAnnule(appt);
    if (appt.startAt < Date.now() && !cancelled) {
      return res.status(410).json({ message: "Ce rendez-vous est passé", practitionerName: nameOf(u) || null, practitionerSlug: slug, startAt: appt.startAt });
    }
    const cancelNoticeMs = bookingRules(u).cancelNoticeMs;
    const inTime = appt.startAt - Date.now() >= cancelNoticeMs;
    const place = placeOf(appt, cat, u);

    res.json({
      appointment: {
        id: appt.id,
        startAt: appt.startAt,
        endAt: appt.endAt,
        duration: appointmentMinutes(appt, cat),
        categoryName: cat?.name ?? null,
        status: cancelled ? "cancelled" : appt.status || "confirmed",
        cancelledBy: !cancelled ? null : appt.clientCancelledAt ? "client" : "practitioner",
        place,
        meetLink: place.kind === "visio" ? appt.googleMeetLink || null : null,
        payment: appointmentPayment(appt, cat?.priceCents ?? null),
        practitionerName: nameOf(u) || null,
        practitionerSlug: slug,
        practitionerPhotoUrl: u?.photoUrl || null,
        // Déjà en signature de chaque e-mail de rendez-vous : le délai dépassé, il faut pouvoir écrire.
        practitionerEmail: u?.emailReplyTo || u?.email || null,
        primaryColor: u?.primaryColor || null,
        accentColor: u?.accentColor || null,
        clientFirstName: appt.clientFirstName,
        clientLastName: appt.clientLastName,
      },
      canCancel: !cancelled && inTime,
      // Un rendez-vous venu de Google suit l'agenda Google : déplacé ici, l'import le remettrait à l'ancienne date.
      canReschedule: !cancelled && inTime && appt.source !== "google",
      cancelNoticeHours: cancelNoticeMs / 3600000,
      requiresApproval: bookingRules(u).requiresApproval,
      maxDaysAhead: u?.bookingMaxDaysAhead || null,
    });
  });

  /** Même identifiant d'événement que la pièce jointe de l'e-mail : l'ajouter deux fois ne crée pas de doublon. */
  app.get("/api/public/manage/:token/rendez-vous.ics", async (req, res) => {
    const appt = await storage.getAppointmentByCancelToken(req.params.token);
    const u = appt && (await storage.getUserById(appt.userId));
    if (!appt || !u || estAnnule(appt) || appt.status === "pending") return res.status(404).json({ message: "Lien invalide ou expiré" });
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    res.type("text/calendar").set("Content-Disposition", 'attachment; filename="rendez-vous.ics"')
      .send(appointmentIcs(u, appt, cat, { manageUrl: manageLink(req.params.token) }));
  });

  app.post("/api/public/manage/:token/cancel", async (req, res) => {
    const cible = await aModifier(req.params.token, "L'annulation", res);
    if (!cible) return;
    if (!(await annulerRdvParCliente(cible.u, cible.appt.id, APP_URL))) {
      return res.status(409).json({ message: "Ce rendez-vous est déjà annulé", code: "ALREADY_CANCELLED" });
    }
    res.json({ ok: true, message: "Rendez-vous annulé" });
  });

  /** Créneaux libres chez la même praticienne. from et to : YYYY-MM-DD, 7 jours à partir d'aujourd'hui sinon. */
  app.get("/api/public/manage/:token/slots", async (req, res) => {
    const appt = await storage.getAppointmentByCancelToken(req.params.token);
    const u = appt && (await storage.getSessionUser(appt.userId));
    if (!appt || !u) return res.status(404).json({ message: "Lien invalide ou expiré" });
    if (estAnnule(appt)) return res.status(409).json({ message: "Ce rendez-vous est déjà annulé", code: "ALREADY_CANCELLED" });

    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    const durationMin = appointmentMinutes(appt, cat);
    const { from, to } = clampSlotWindow(
      req.query.from ? new Date(String(req.query.from)).getTime() : NaN,
      req.query.to ? new Date(String(req.query.to)).getTime() : NaN,
      7 * 86400000,
    );
    const slotsByDay = await creneauxLibres(u, { from, to, durationMin, exclureApptId: appt.id });
    // L'horaire actuel n'est pas un nouvel horaire.
    const actuel = new Date(appt.startAt).toISOString();
    for (const [jour, heures] of Object.entries(slotsByDay)) {
      const autres = heures.filter((h) => h !== actuel);
      if (autres.length) slotsByDay[jour] = autres; else delete slotsByDay[jour];
    }
    res.json({ slotsByDay, durationMinutes: durationMin });
  });

  /** Body : { newStartMs }. Le rendez-vous garde son lien de gestion, rendu dans `newToken`. */
  app.post("/api/public/manage/:token/reschedule", async (req, res) => {
    const token = req.params.token;
    const cible = await aModifier(token, "Le déplacement", res);
    if (!cible) return;
    const { appt, u } = cible;
    if (appt.source === "google") {
      return res.status(409).json({ message: `Ce rendez-vous ne se déplace pas en ligne. Contactez ${nameOf(u)}.`, code: "NOT_ONLINE" });
    }
    const parsed = z.object({ newStartMs: z.number().int() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { newStartMs: "Nouvel horaire" }));
    const { newStartMs } = parsed.data;
    if (newStartMs < Date.now() + bookingRules(u).minNoticeMs) {
      return res.status(400).json({ message: "Ce créneau est trop proche. Choisissez-en un plus tard.", code: "SLOT_TAKEN" });
    }

    const r = await deplacerRdv(u, appt.id, newStartMs, APP_URL);
    if (r.statut === "annule") return res.status(409).json({ message: "Ce rendez-vous est déjà annulé", code: "ALREADY_CANCELLED" });
    if (r.statut === "creneau_pris") return res.status(409).json({ message: "Ce créneau n'est plus disponible", code: "SLOT_TAKEN" });
    res.json({
      ok: true,
      newToken: token,
      pending: r.appt.status === "pending",
      appointment: { id: r.appt.id, startAt: r.appt.startAt, endAt: r.appt.endAt, status: r.appt.status },
    });
  });
}
