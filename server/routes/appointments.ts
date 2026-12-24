/**
 * server/routes/appointments.ts — domaine Appointments (+ sous-ressource notes)
 *
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Handlers verbatim,
 * comportement strictement identique. Importe syncApptToGoogle (sync Google Calendar)
 * et createInvoiceFromAppointment (hook auto-facture) depuis server/routes/helpers/.
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { insertAppointmentSchema } from "@shared/schema-active";
import { syncApptToGoogle } from "./helpers/google-sync";
import { createInvoiceFromAppointment } from "./helpers/invoices";
import { buildIcsForAppointment } from "../ics";
import { formatRdvDate } from "../email";
import { noteHasContent } from "./helpers/notes";
import { sendBookingConfirmationEmail, sendBookingRefusedEmail } from "./helpers/email-sending";

// Mass-assignment whitelists (Phase 3 Lot 1 — security hardening).
// Ces schémas Zod limitent les champs modifiables via PATCH/POST, empêchant
// un attaquant de transférer une ressource vers un autre user via {userId:X}.
const patchAppointmentSchema = z.object({
  clientId: z.number().int().nullable().optional(),
  categoryId: z.number().int().nullable().optional(),
  startAt: z.number().int().optional(),
  endAt: z.number().int().optional(),
  status: z.enum(["confirmed", "cancelled", "completed", "blocked"]).optional(),
  clientFirstName: z.string().nullable().optional(),
  clientLastName: z.string().nullable().optional(),
  clientEmail: z.string().nullable().optional(),
  clientPhone: z.string().nullable().optional(),
  notesBefore: z.string().nullable().optional(),
  location: z.string().max(512).nullable().optional(),
  reminderSent: z.boolean().optional(),
  paymentStatus: z.enum(["unpaid", "paid", "partial"]).optional(),
  paymentAmountCents: z.number().int().min(0).optional(),
  clientConfirmedAt: z.number().int().nullable().optional(),
  clientCancelledAt: z.number().int().nullable().optional(),
  // Non persisté : indique que le praticien a déjà vu l'avertissement de conflit
  // et veut créer/déplacer le RDV quand même (cf. trouverConflit ci-dessous).
  force: z.boolean().optional(),
}).strict();

const noteContentSchema = z.object({
  motif: z.string().nullable().optional(),
  anamnese: z.string().nullable().optional(),
  bilan: z.string().nullable().optional(),
  conseilsAlimentaires: z.string().nullable().optional(),
  hygieneDeVie: z.string().nullable().optional(),
  suivi: z.string().nullable().optional(),
  notesLibres: z.string().nullable().optional(),
}).strict();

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
  // Fenêtre large (±1 jour) comme creneauProposable : startAt seul est indexé,
  // on filtre l'overlap précis ensuite en mémoire.
  const fenetre = await storage.listAppointments(userId, startAt - 86400000, endAt + 86400000);
  const conflit = fenetre.find((a: any) =>
    a.id !== excludeApptId &&
    a.status !== "cancelled" &&
    startAt < a.endAt && endAt > a.startAt,
  );
  return conflit
    ? { id: conflit.id, clientFirstName: conflit.clientFirstName, clientLastName: conflit.clientLastName, startAt: conflit.startAt, endAt: conflit.endAt }
    : null;
}

function conflictMessage(c: { clientFirstName: string | null; clientLastName: string | null; startAt: number }): string {
  const nom = `${c.clientFirstName || ""} ${c.clientLastName || ""}`.trim() || "un autre rendez-vous";
  return `Ce créneau chevauche le rendez-vous de ${nom}, prévu le ${formatRdvDate(c.startAt)}.`;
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
  // Schéma de récurrence (champs optionnels, ignorés si absents)
  const recurrenceSchema = z.object({
    recurrence: z.enum(["weekly", "biweekly", "monthly"]).optional(),
    occurrences: z.number().int().min(2).max(12).optional(),
    force: z.boolean().optional(),
  });

  app.post("/api/appointments", requireAuth, async (req: AuthedRequest, res) => {
    const recParsed = recurrenceSchema.safeParse(req.body);
    const recurrence = recParsed.success ? recParsed.data.recurrence : undefined;
    const occurrences = recParsed.success ? recParsed.data.occurrences : undefined;
    const force = recParsed.success ? !!recParsed.data.force : false;

    const parsed = insertAppointmentSchema.safeParse({ ...req.body, userId: req.userId });
    if (!parsed.success) return res.status(400).json({ message: "Invalide", errors: parsed.error.errors });
    if (!(await referencesValides(req.userId!, (parsed.data as any).clientId, (parsed.data as any).categoryId))) {
      return res.status(400).json({ message: "Client ou prestation introuvable" });
    }

    // Construire TOUS les créneaux à créer (récurrence incluse) avant la moindre
    // écriture : un conflit sur la 3e occurrence ne doit pas laisser les 2
    // premières déjà créées derrière lui.
    const occurrencesData: (typeof parsed.data)[] = [parsed.data];
    if (recurrence && occurrences && occurrences > 1) {
      for (let i = 1; i < occurrences; i++) {
        let offsetMs: number;
        if (recurrence === "weekly") offsetMs = i * 7 * 24 * 60 * 60 * 1000;
        else if (recurrence === "biweekly") offsetMs = i * 14 * 24 * 60 * 60 * 1000;
        else {
          // monthly : décaler mois par mois depuis la date de base
          const base = new Date(parsed.data.startAt as number);
          const shifted = new Date(base);
          shifted.setMonth(shifted.getMonth() + i);
          offsetMs = shifted.getTime() - base.getTime();
        }
        occurrencesData.push({
          ...parsed.data,
          startAt: (parsed.data.startAt as number) + offsetMs,
          endAt: (parsed.data.endAt as number) + offsetMs,
        });
      }
    }

    if (!force) {
      for (const occ of occurrencesData) {
        const conflit = await trouverConflit(req.userId!, occ.startAt as number, occ.endAt as number);
        if (conflit) {
          return res.status(409).json({ message: conflictMessage(conflit), conflictId: conflit.id });
        }
      }
    }

    let appt = await storage.createAppointment(occurrencesData[0]);
    const eventId = await syncApptToGoogle("create", req.userId!, appt);
    if (eventId) {
      const refreshed = await storage.updateAppointment(appt.id, { googleEventId: eventId });
      if (refreshed) appt = refreshed;
    }

    if (occurrencesData.length > 1) {
      const created = [appt];
      for (const occData of occurrencesData.slice(1)) {
        let occAppt = await storage.createAppointment(occData);
        const occEventId = await syncApptToGoogle("create", req.userId!, occAppt);
        if (occEventId) {
          const refreshed = await storage.updateAppointment(occAppt.id, { googleEventId: occEventId });
          if (refreshed) occAppt = refreshed;
        }
        created.push(occAppt);
      }
      return res.json(created);
    }

    res.json(appt);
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
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    if (!(await referencesValides(req.userId!, parsed.data.clientId, parsed.data.categoryId))) {
      return res.status(400).json({ message: "Client ou prestation introuvable" });
    }
    const { force, ...patch } = parsed.data;
    if (!force && (patch.startAt !== undefined || patch.endAt !== undefined)) {
      const newStart = patch.startAt ?? a.startAt;
      const newEnd = patch.endAt ?? a.endAt;
      const conflit = await trouverConflit(req.userId!, newStart, newEnd, id);
      if (conflit) {
        return res.status(409).json({ message: conflictMessage(conflit), conflictId: conflit.id });
      }
    }
    const wasCompleted = a.status === "completed";
    let updated = await storage.updateAppointment(id, patch as any);
    if (!updated) return res.status(404).json({ message: "Introuvable" });
    const eventId = await syncApptToGoogle("update", req.userId!, updated);
    if (eventId && eventId !== updated.googleEventId) {
      const refreshed = await storage.updateAppointment(id, { googleEventId: eventId });
      if (refreshed) updated = refreshed;
    }
    // Hook auto-facture : si le RDV passe en "completed" et toggle activé
    if (!wasCompleted && updated.status === "completed") {
      try {
        const user = await storage.getUserById(req.userId!);
        if (user?.autoInvoiceOnCompleted) {
          const existing = await storage.getInvoiceByAppointment(req.userId!, id);
          if (!existing) {
            await createInvoiceFromAppointment(req.userId!, updated, user);
          }
        }
      } catch (e: any) {
        console.error("[auto-invoice]", e?.message || e);
      }
    }
    res.json(updated);
  });
  app.delete("/api/appointments/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (noteHasContent(await storage.getNoteByAppointment(id))) {
      return res.status(409).json({ message: "Ce rendez-vous a une note de consultation : annulez-le plutôt, la note restera dans la fiche.", code: "APPOINTMENT_HAS_NOTE" });
    }
    await syncApptToGoogle("delete", req.userId!, a);
    await storage.deleteAppointment(id);
    res.json({ ok: true });
  });

  // ---------- DEMANDES À VALIDER (validation manuelle des réservations) ----------
  // Une réservation en ligne arrive « pending » quand la praticienne a activé la
  // validation : le créneau est retenu, elle l'accepte (confirmation envoyée) ou le
  // refuse (avec un message facultatif). Sans réponse sous 48 h, le cron l'expire.
  app.post("/api/appointments/:id/accept", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const a = await storage.getAppointment(id);
    if (!a || a.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (a.status !== "pending") return res.status(409).json({ message: "Cette demande n'est plus en attente." });
    let updated = (await storage.updateAppointment(id, { status: "confirmed" } as any))!;
    const user = await storage.getUserById(req.userId!);
    const cat = a.categoryId ? await storage.getCategory(a.categoryId) : null;
    const eventId = await syncApptToGoogle("create", req.userId!, updated);
    if (eventId) updated = (await storage.updateAppointment(id, { googleEventId: eventId } as any)) ?? updated;
    if (user && updated.clientEmail) {
      void sendBookingConfirmationEmail(user, updated, cat).catch((e) => console.error("[booking-accept]", e));
    }
    res.json(updated);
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
    if (user) void sendBookingRefusedEmail(user, a, cat, parsed.data.message).catch((e) => console.error("[booking-refuse]", e));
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
    const parsed = noteContentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    const existing = await storage.getNoteByAppointment(apptId);
    if (existing) {
      // Rendez-vous relié à une fiche après la première frappe : la note la rejoint.
      const link = existing.clientId == null && a.clientId != null ? { clientId: a.clientId } : {};
      return res.json(await storage.updateNote(existing.id, { ...parsed.data, ...link, updatedAt: Date.now() } as any));
    }
    const tnow = Date.now();
    const note = await storage.createNote({
      ...parsed.data,
      appointmentId: apptId,
      clientId: a.clientId ?? null,
      userId: req.userId!,
      createdAt: tnow, updatedAt: tnow,
    } as any);
    res.json(note);
  });
  // Note dont le rendez-vous a été supprimé : elle s'ouvre par son propre numéro.
  app.get("/api/notes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const n = await storage.getNote(Number(req.params.id));
    if (!n || n.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    res.json(n);
  });
  app.patch("/api/notes/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const n = await storage.getNote(id);
    if (!n || n.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = noteContentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.errors });
    res.json(await storage.updateNote(id, { ...parsed.data, updatedAt: Date.now() } as any));
  });

  // ---------- EXPORT ICS ----------
  app.get("/api/appointments/:id/ics", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const appt = await storage.getAppointment(id);
    if (!appt || appt.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });

    const user = await storage.getUserById(req.userId!);
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;

    const practitionerName = user?.name || user?.email || "Votre praticien";
    const durationMin: number = cat?.durationMinutes ?? 60;
    const location: string | null = appt.location || cat?.location || null;
    const clientFirstName = appt.clientFirstName || "Client";
    const clientFullName = `${clientFirstName} ${appt.clientLastName || ""}`.trim();
    const clientEmail = appt.clientEmail || user?.email || "";

    const icsContent = buildIcsForAppointment({
      uid: `${appt.id}@app.ecole-naturo.fr`,
      startMs: appt.startAt,
      durationMin,
      summary: `${practitionerName} — Consultation`,
      description: `${cat?.name || "Consultation"}\\nPraticien : ${practitionerName}`,
      location,
      organizerName: practitionerName,
      organizerEmail: user?.email || "",
      attendeeName: clientFullName,
      attendeeEmail: clientEmail,
    });

    res
      .set("Content-Type", "text/calendar; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="rdv-${id}.ics"`)
      .send(icsContent);
  });
}
