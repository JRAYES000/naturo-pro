/**
 * server/routes/appointments.ts — domaine Appointments (+ sous-ressource notes)
 *
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Handlers verbatim,
 * comportement strictement identique. Importe syncApptToGoogle (sync Google Calendar)
 * et createInvoiceFromAppointment (hook auto-facture) depuis server/routes/helpers/.
 */

import type { Express } from "express";
import { z } from "zod";
import { storage, serialiserParUser } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { isLockedDemoUser } from "../demo-guard";
import type { Appointment, ConsultationNote, User } from "@shared/schema-active";
import { NOTE_FIELDS, type NoteField } from "@shared/consultation-note";
import { appointmentInvoiceAmounts } from "@shared/invoice-amounts";
import { hasFullAccess } from "@shared/plan-access";
import { occurrenceStarts } from "@shared/recurrence";
import { syncApptAndSave, syncApptToGoogle, RAPPELS_A_ZERO } from "./helpers/google-sync";
import { ficheConcordante } from "./helpers/booking";
import { createInvoiceFromAppointment, syncDraftPayment } from "./helpers/invoices";
import { notifyClientOfChange } from "./helpers/appointment-notice";
import { formatRdvDate } from "../email";
import { appointmentIcs, sendBookingConfirmationEmail, sendBookingRefusedEmail } from "./helpers/email-sending";
import { zodMessage } from "../zod-message";
import { background } from "../background";
import { errorSummary } from "../errors";
import { isGoogleConfigured } from "../google";

// Mass-assignment whitelists (Phase 3 Lot 1 — security hardening).
// Ces schémas Zod limitent les champs modifiables via PATCH/POST, empêchant
// un attaquant de transférer une ressource vers un autre user via {userId:X}.
const patchAppointmentSchema = z.object({
  clientId: z.number().int().nullable().optional(),
  categoryId: z.number().int().nullable().optional(),
  startAt: z.number().int().optional(),
  endAt: z.number().int().optional(),
  status: z.enum(["confirmed", "cancelled", "completed", "blocked"]).optional(),
  // Longueurs des colonnes en production : au-delà, la base refusait l'écriture sans dire quel champ.
  clientFirstName: z.string().max(255, "Prénom trop long").nullable().optional(),
  clientLastName: z.string().max(255, "Nom trop long").nullable().optional(),
  clientEmail: z.string().max(255, "Adresse e-mail trop longue").nullable().optional(),
  clientPhone: z.string().max(50, "Téléphone trop long").nullable().optional(),
  notesBefore: z.string().max(5000, "Notes trop longues").nullable().optional(),
  location: z.string().max(512, "Lieu trop long").nullable().optional(),
  googleMeetLink: z.string().max(512).regex(/^https:\/\/\S+$/i, "Le lien de visio doit commencer par https://").nullable().optional(),
  reminderSent: z.boolean().optional(),
  paymentStatus: z.enum(["unpaid", "paid", "partial"]).optional(),
  paymentAmountCents: z.number().int().min(0).optional(),
  clientConfirmedAt: z.number().int().nullable().optional(),
  clientCancelledAt: z.number().int().nullable().optional(),
  // Non persisté : indique que le praticien a déjà vu l'avertissement de conflit
  // et veut créer/déplacer le RDV quand même (cf. trouverConflit ci-dessous).
  force: z.boolean().optional(),
  // Non persisté : prévenir la cliente de l'annulation ou du déplacement.
  notifyClient: z.boolean().optional(),
}).strict();

const createAppointmentSchema = patchAppointmentSchema.omit({ notifyClient: true }).extend({
  startAt: z.number().int(),
  endAt: z.number().int(),
  recurrence: z.enum(["weekly", "biweekly", "monthly"]).optional(),
  occurrences: z.number().int().min(2).max(12).optional(),
}).strip();

const FIN_AVANT_DEBUT = "L'heure de fin doit être après l'heure de début.";

const noteText = z.string().nullable().optional();
const noteContentSchema = z.object(
  Object.fromEntries(NOTE_FIELDS.map((f) => [f, noteText])) as Record<NoteField, typeof noteText>,
).strict();

/**
 * `base` : rubriques telles que l'appareil les a lues à l'ouverture. Changées depuis par un autre
 * appareil, elles ne sont pas écrasées. Facultatif : sans lui, le dernier enregistrement l'emporte.
 */
const noteWriteSchema = noteContentSchema.extend({ base: noteContentSchema.optional() });
type NoteContent = z.infer<typeof noteContentSchema>;

/** Première rubrique envoyée dont le texte a changé entre-temps ailleurs, ou rien. */
function noteConflict(current: NoteContent, sent: NoteContent, base?: NoteContent): keyof NoteContent | undefined {
  return base && (Object.keys(sent) as (keyof NoteContent)[]).find((k) =>
    k in base && (current[k] ?? "") !== (base[k] ?? "") && (current[k] ?? "") !== (sent[k] ?? ""));
}

/** La note du serveur accompagne le refus : l'écran propose de réunir les deux textes. */
const noteConflictBody = (field: keyof NoteContent, note: ConsultationNote) =>
  ({ message: "Cette note a été modifiée depuis un autre appareil.", code: "NOTE_CONFLICT", field, note });

/**
 * Vérifie que le client et la prestation référencés appartiennent BIEN au praticien.
 *
 * Ni la création ni la modification ne le contrôlaient : un praticien pouvait attacher
 * son rendez-vous au clientId d'une consœur, puis relire nom, email et adresse de cette
 * personne via GET /api/clients/:id du RDV — et lui envoyer un rappel.
 */
async function referencesValides(userId: number, clientId?: number | null, categoryId?: number | null): Promise<boolean> {
  if (clientId != null) {
    const c = await storage.getClient(clientId);
    if (!c || c.userId !== userId) return false;
  }
  if (categoryId != null) {
    const cat = await storage.getCategory(categoryId);
    if (!cat || cat.userId !== userId) return false;
  }
  return true;
}

/**
 * Détecte un chevauchement avec un RDV existant du même praticien (hors annulés,
 * hors le RDV qu'on est en train d'éditer). Ni POST ni PATCH ne le vérifiaient :
 * rien n'empêchait de créer/déplacer un rendez-vous en plein sur un autre.
 *
 * Même test d'intervalle que public.ts (`cur < e && slotEnd > s`), mais SANS la
 * contrainte de grille de disponibilité de computeSlotsByDay : ici c'est le
 * praticien qui gère son propre agenda et peut légitimement sortir de ses
 * horaires déclarés — seul le double-book compte.
 */
export async function trouverConflit(
  userId: number, startAt: number, endAt: number, excludeApptId?: number,
): Promise<{ id: number; clientFirstName: string | null; clientLastName: string | null; startAt: number; endAt: number } | null> {
  const conflit = (await storage.listOverlapping(userId, startAt, endAt)).find((a) => a.id !== excludeApptId);
  return conflit
    ? { id: conflit.id, clientFirstName: conflit.clientFirstName, clientLastName: conflit.clientLastName, startAt: conflit.startAt, endAt: conflit.endAt }
    : null;
}

function conflictMessage(c: { clientFirstName: string | null; clientLastName: string | null; startAt: number }): string {
  const nom = `${c.clientFirstName || ""} ${c.clientLastName || ""}`.trim() || "un autre rendez-vous";
  return `Ce créneau chevauche le rendez-vous de ${nom}, prévu le ${formatRdvDate(c.startAt)}.`;
}

/**
 * Une demande vient d'être acceptée, par le bouton ou par le statut : même suite dans les deux cas.
 * Une cliente qui a déjà sa fiche y est rattachée ; aucune fiche n'est créée sans que la praticienne le décide.
 * `confirmation` : l'e-mail est-il parti ? Sans adresse, rien n'est envoyé et elle est absente.
 */
async function apresAcceptation(user: User | undefined, appt: Appointment): Promise<{ appt: Appointment; confirmation?: Promise<boolean> }> {
  let a = appt;
  if (!a.clientId) {
    const fiche = await ficheConcordante(a.userId, { email: a.clientEmail, firstName: a.clientFirstName, lastName: a.clientLastName });
    if (fiche) a = (await storage.updateAppointment(a.id, { clientId: fiche.id })) ?? a;
  }
  // Après un report, l'événement a pu rester dans Google : « create » en ajouterait un second.
  a = await syncApptAndSave("update", a);
  if (!user || !a.clientEmail || isLockedDemoUser(user)) return { appt: a };
  const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
  const confirmation = sendBookingConfirmationEmail(user, a, cat).catch((e) => { console.error("[booking-accept]", errorSummary(e)); return false; });
  background("booking-accept", confirmation);
  return { appt: a, confirmation };
}

/** Facture automatique à la fin d'une séance. « failed » : le réglage est actif mais rien n'a été créé. */
async function factureAutomatique(user: User | undefined, appt: Appointment): Promise<"created" | "failed" | undefined> {
  // La facturation fait partie de l'abonnement : l'option restée cochée ne doit pas la contourner.
  if (!user?.autoInvoiceOnCompleted || !hasFullAccess(user)) return undefined;
  try {
    if (await storage.getInvoiceByAppointment(appt.userId, appt.id)) return undefined;
    // Séance offerte ou sans tarif : un brouillon à 0 € ne se règle pas et s'accumulerait dans « À faire ».
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    if (!appointmentInvoiceAmounts(appt, cat?.priceCents).priceCents) return undefined;
    await createInvoiceFromAppointment(appt.userId, appt, user);
    return "created";
  } catch (e: any) {
    console.error("[auto-invoice]", errorSummary(e));
    return "failed";
  }
}

export function registerAppointmentRoutes(app: Express): void {
  // ---------- APPOINTMENTS ----------
  app.get("/api/appointments", requireAuth, async (req: AuthedRequest, res) => {
    const from = req.query.from ? Number(req.query.from) : undefined;
    const to = req.query.to ? Number(req.query.to) : undefined;
    res.json(await storage.listAppointments(req.userId!, from, to));
  });
  // Demandes de réservation en attente de validation (avant /:id, qui l'intercepterait).
  app.get("/api/appointments/pending", requireAuth, async (req: AuthedRequest, res) => {
    const list = (await storage.listPendingAppointments(req.userId!)).sort((a, b) => a.startAt - b.startAt);
    res.json(list);
  });
  app.post("/api/appointments", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const parsed = createAppointmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { occurrences: "Nombre de séances", googleMeetLink: "Lien de visio" }));
    const { force, recurrence, occurrences, ...data } = parsed.data;
    if (data.endAt <= data.startAt) return res.status(400).json({ message: FIN_AVANT_DEBUT });
    if (!(await referencesValides(userId, data.clientId, data.categoryId))) {
      return res.status(400).json({ message: "Cliente ou prestation introuvable" });
    }

    const debuts = recurrence && occurrences ? occurrenceStarts(data.startAt, recurrence, occurrences) : [data.startAt];
    const serie = debuts.map((startAt, i) => ({
      ...data, userId, startAt, endAt: startAt + (data.endAt - data.startAt),
      // Le règlement saisi vaut pour la première séance, pas pour toute la série.
      ...(i > 0 ? { paymentStatus: "unpaid", paymentAmountCents: 0 } : {}),
    }));

    // Contrôle et écriture d'un bloc : deux créations simultanées passaient toutes les deux le contrôle.
    const resultat = await serialiserParUser(userId, async () => {
      if (!force) {
        for (const occ of serie) {
          const conflit = await trouverConflit(userId, occ.startAt, occ.endAt);
          if (conflit) return { conflit };
        }
      }
      return { crees: await storage.createAppointments(serie as any) };
    });
    if (resultat.conflit) {
      return res.status(409).json({ message: conflictMessage(resultat.conflit), conflictId: resultat.conflit.id });
    }

    // Google par petits lots : l'écran attendait douze appels à la suite pour une série de douze séances.
    const crees: Appointment[] = [];
    for (let i = 0; i < resultat.crees.length; i += 5) {
      crees.push(...await Promise.all(resultat.crees.slice(i, i + 5).map((a) => syncApptAndSave("create", a))));
    }
    res.json(crees.length > 1 ? crees : crees[0]);
  });
  // Lot 5 — isolation : GET détail avec ownership filter
  app.get("/api/appointments/:id", requireAuth, async (req: AuthedRequest, res) => {
    const a = await storage.getAppointment(Number(req.params.id));
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(a);
  });
  app.patch("/api/appointments/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = patchAppointmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, { occurrences: "Nombre de séances", googleMeetLink: "Lien de visio" }));
    if (!(await referencesValides(req.userId!, parsed.data.clientId, parsed.data.categoryId))) {
      return res.status(400).json({ message: "Cliente ou prestation introuvable" });
    }
    const { force, notifyClient, ...saisie } = parsed.data;

    const resultat = await serialiserParUser(req.userId!, async () => {
      const avant = await storage.getAppointment(id);
      if (!avant) return {};
      const startAt = saisie.startAt ?? avant.startAt;
      const endAt = saisie.endAt ?? avant.endAt;
      const horaireChange = startAt !== avant.startAt || endAt !== avant.endAt;
      if (horaireChange && endAt <= startAt) return { invalide: FIN_AVANT_DEBUT };
      const statut = saisie.status ?? avant.status;
      // Une annulation a libéré le créneau : il a pu être repris depuis.
      const reactive = avant.status === "cancelled" && statut !== "cancelled";
      if (!force && statut !== "cancelled" && (horaireChange || reactive)) {
        const conflit = await trouverConflit(req.userId!, startAt, endAt, id);
        if (conflit) return { conflit };
      }
      const apres = await storage.updateAppointment(id, {
        ...saisie,
        ...(startAt !== avant.startAt ? RAPPELS_A_ZERO : {}),
        ...(reactive ? { clientCancelledAt: null } : {}),
      } as Partial<Appointment>);
      return { avant, apres };
    });
    if (resultat.invalide) return res.status(400).json({ message: resultat.invalide });
    if (resultat.conflit) {
      return res.status(409).json({ message: conflictMessage(resultat.conflit), conflictId: resultat.conflit.id });
    }

    const { avant, apres } = resultat;
    if (!avant || !apres) return res.status(404).json({ message: "Introuvable" });
    if (saisie.clientId !== undefined && saisie.clientId !== avant.clientId) await storage.setNoteClient(id, saisie.clientId);
    if ((["paymentStatus", "paymentAmountCents", "depositAmountCents"] as const).some((k) => apres[k] !== avant[k])) {
      await syncDraftPayment(apres).catch((e) => console.error("[facture] règlement du rendez-vous :", errorSummary(e)));
    }
    const user = await storage.getUserById(req.userId!);
    const acceptation = avant.status === "pending" && apres.status === "confirmed" ? await apresAcceptation(user, apres) : undefined;
    const updated = acceptation?.appt ?? await syncApptAndSave("update", apres);
    const autoInvoice = avant.status !== "completed" && updated.status === "completed"
      ? await factureAutomatique(user, updated)
      : undefined;

    // La confirmation d'une demande porte déjà le nouvel horaire : pas de second e-mail « déplacé ».
    let clientNotified: boolean | undefined = await acceptation?.confirmation;
    if (notifyClient && user && !acceptation) {
      if (updated.status === "cancelled" && avant.status !== "cancelled") {
        clientNotified = await notifyClientOfChange("cancelled", user, avant, updated);
      } else if (updated.status !== "cancelled" && updated.startAt !== avant.startAt) {
        clientNotified = await notifyClientOfChange("moved", user, avant, updated);
      }
    }
    res.json({ ...updated, autoInvoice, clientNotified });
  });
  app.delete("/api/appointments/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const googleEventId = await syncApptToGoogle("delete", req.userId!, a);
    const user = await storage.getUserById(req.userId!);
    // Google n'a pas retiré l'événement : effacer le rendez-vous l'y laisserait pour toujours. Annulé, il est
    // repris au passage suivant, qui n'a lieu qu'avec un abonnement.
    const googlePending = googleEventId === undefined && !!a.googleEventId && a.source !== "google" && a.startAt > Date.now()
      && isGoogleConfigured() && !!user?.googleCalendarToken && hasFullAccess(user);
    if (googlePending) await storage.updateAppointment(id, { status: "cancelled" });
    const kept = !googlePending && (await storage.deleteAppointment(id)) === "cancelled";
    if (kept && googleEventId === null) await storage.updateAppointment(id, { googleEventId: null });
    const clientNotified = user && req.body?.notifyClient === true && a.status !== "cancelled" ? await notifyClientOfChange("cancelled", user, a, a) : undefined;
    // kept : une note de consultation y est attachée, le rendez-vous est annulé au lieu d'être effacé.
    res.json({ ok: true, kept, googlePending, clientNotified });
  });

  // ---------- DEMANDES À VALIDER (validation manuelle des réservations) ----------
  // Une réservation en ligne arrive « pending » quand la praticienne a activé la
  // validation : le créneau est retenu, elle l'accepte (confirmation envoyée) ou le
  // refuse (avec un message facultatif). Sans réponse sous 48 h, le cron l'expire.
  app.post("/api/appointments/:id/accept", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const accepte = await serialiserParUser(req.userId!, async () =>
      (await storage.getAppointment(id))?.status === "pending" ? storage.updateAppointment(id, { status: "confirmed" }) : undefined);
    if (!accepte) return res.status(409).json({ message: "Cette demande n'est plus en attente." });
    res.json((await apresAcceptation(await storage.getUserById(req.userId!), accepte)).appt);
  });

  app.post("/api/appointments/:id/refuse", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (a.status !== "pending") return res.status(409).json({ message: "Cette demande n'est plus en attente." });
    const parsed = z.object({ message: z.string().max(1000).optional() }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Message invalide" });
    const updated = await storage.updateAppointment(id, { status: "cancelled" } as any);
    const user = await storage.getUserById(req.userId!);
    const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
    if (user && !isLockedDemoUser(user)) background("booking-refuse", sendBookingRefusedEmail(user, a, cat, parsed.data.message));
    res.json(updated);
  });

  // ---------- NOTES ----------
  app.get("/api/appointments/:id/note", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(await storage.getNoteByAppointment(id) || null);
  });
  app.post("/api/appointments/:id/note", requireAuth, async (req: AuthedRequest, res) => {
    const apptId = Number(req.params.id);
    const a = await storage.getAppointment(apptId);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = noteWriteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const { base, ...contenu } = parsed.data;
    // Un enregistrement à la fois : deux simultanés créaient deux notes, dont une seule restait visible.
    const { conflit, note } = await serialiserParUser(req.userId!, async () => {
      const existing = await storage.getNoteByAppointment(apptId);
      const tnow = Date.now();
      if (!existing) {
        return { note: await storage.createNote({
          ...contenu, appointmentId: apptId, clientId: a.clientId ?? null, userId: req.userId!, createdAt: tnow, updatedAt: tnow,
        } as any) };
      }
      const conflit = noteConflict(existing, contenu, base);
      if (conflit) return { conflit, note: existing };
      return { note: await storage.updateNote(existing.id, {
        ...contenu, clientId: existing.clientId ?? a.clientId ?? null, updatedAt: tnow,
      } as any) };
    });
    if (conflit) return res.status(409).json(noteConflictBody(conflit, note));
    res.json(note);
  });
  // Une note dont le rendez-vous a disparu reste lisible par son propre identifiant.
  app.get("/api/notes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const n = await storage.getNote(Number(req.params.id));
    if (!n || n.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(n);
  });
  app.patch("/api/notes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const parsed = noteWriteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const { base, ...contenu } = parsed.data;
    const { conflit, note } = await serialiserParUser(req.userId!, async () => {
      const existing = await storage.getNote(id);
      if (!existing || existing.userId !== req.userId) return { note: undefined };
      const conflit = noteConflict(existing, contenu, base);
      if (conflit) return { conflit, note: existing };
      return { note: await storage.updateNote(id, { ...contenu, updatedAt: Date.now() } as any) };
    });
    if (!note) return res.status(404).json({ message: "Introuvable" });
    if (conflit) return res.status(409).json(noteConflictBody(conflit, note));
    res.json(note);
  });

  // ---------- EXPORT ICS ----------
  app.get("/api/appointments/:id/ics", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const appt = await storage.getAppointment(id);
    if (!appt || appt.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });

    const user = await storage.getUserById(req.userId!);
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;

    const icsContent = appointmentIcs(user, appt, cat, { cancelled: appt.status === "cancelled" });

    res
      .set("Content-Type", "text/calendar; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="rdv-${id}.ics"`)
      .send(icsContent);
  });
}
