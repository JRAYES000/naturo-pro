/**
 * server/routes/helpers/google-sync.ts
 *
 * Synchronisation Google Calendar (push local→Google, import Google→local).
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Comportement identique.
 */

import { storage } from "../../storage";
import { APP_TZ } from "../../timezone";
import { DEFAULT_HORIZON_DAYS } from "@shared/booking";
import { appointmentPlace } from "@shared/appointment-place";
import type { Appointment } from "@shared/schema-active";
import {
  isGoogleConfigured,
  pushEventToCalendar, updateEventInCalendar, deleteEventFromCalendar,
  listEventsFromCalendar, formatRdvDescription, estAccesRefuse, jetonGoogleActif,
  type GoogleTokens, type CalendarEventInput, type GoogleEventLite,
} from "../../google";
import { errorSummary } from "../../errors";

/** À remettre à zéro quand un rendez-vous change d'heure : rappel à renvoyer, présence à reconfirmer. */
export const RAPPELS_A_ZERO = {
  reminderSent: false, reminderSentAt: null, smsReminderSentAt: null, clientConfirmedAt: null, confirmToken: null,
} as const;

/** Google refuse le jeton : sans ce marqueur, l'interface affiche « Connecté » alors que plus rien ne passe. */
async function marquerAccesRefuse(userId: number, jetonLu: string, tokens: GoogleTokens): Promise<void> {
  // Relecture avant écriture : la praticienne vient peut-être de se reconnecter.
  const actuel = await storage.getSessionUser(userId);
  if (actuel?.googleCalendarToken === jetonLu) {
    await storage.updateUser(userId, { googleCalendarToken: JSON.stringify({ ...tokens, revoked_at: Date.now() }) });
  }
  console.error(`[google] user=${userId} : accès refusé par Google (invalid_grant), synchro arrêtée jusqu'à la reconnexion`);
}

/**
 * Reporte un rendez-vous dans Google Agenda.
 *
 * Rend l'identifiant de l'événement, `null` s'il vient d'être retiré, `undefined` si rien n'a changé
 * (Google non relié, rendez-vous importé, panne). C'est le statut qui décide : un rendez-vous annulé
 * n'a pas d'événement, une demande à valider n'en a pas encore.
 */
export async function syncApptToGoogle(
  op: "create" | "update" | "delete",
  userId: number,
  appt: any,
): Promise<string | null | undefined> {
  if (!isGoogleConfigured()) return undefined;
  if (appt?.source === "google") return undefined; // imported events are read-only locally
  const retirer = op === "delete" || appt.status === "cancelled";
  if (retirer ? !appt.googleEventId : appt.status === "pending") return undefined;
  const u = await storage.getSessionUser(userId);
  const tokens = jetonGoogleActif(u?.googleCalendarToken);
  if (!u || !tokens) return undefined;

  const onRefresh = (newTokens: GoogleTokens) => {
    storage.updateUser(userId, { googleCalendarToken: JSON.stringify(newTokens) }).catch(() => {});
  };

  let category: any = null;
  let client: any = null;
  if (appt.categoryId) {
    try { category = await storage.getCategory(appt.categoryId); } catch {}
  }
  if (appt.clientId) {
    try { client = await storage.getClient(appt.clientId); } catch {}
  }

  const fullName = client
    ? `${client.firstName || ""} ${client.lastName || ""}`.trim()
    : `${appt.clientFirstName || ""} ${appt.clientLastName || ""}`.trim();

  // Lu par la praticienne comme par la cliente invitée : « Au domicile de la cliente », pas « À votre domicile ».
  const lieu = appt.location ? appointmentPlace(appt.location, u, "praticienne").label : null;

  const description = formatRdvDescription({
    practitionerName: u.name,
    categoryName: category?.name || null,
    durationMinutes: Math.round((appt.endAt - appt.startAt) / 60000) || null,
    priceCents: category?.priceCents || 0,
    clientFullName: fullName || null,
    clientEmail: client?.email || appt.clientEmail || null,
    clientPhone: client?.phone || appt.clientPhone || null,
    location: lieu,
  });

  const summary = fullName
    ? `RDV ${category?.name ? `— ${category.name} — ` : "— "}${fullName}`
    : (category?.name ? `RDV — ${category.name}` : "Rendez-vous");

  const ev: CalendarEventInput = {
    summary,
    description,
    location: lieu,
    startAt: appt.startAt,
    endAt: appt.endAt,
    attendeeEmail: client?.email || appt.clientEmail || null,
    timeZone: APP_TZ,
  };

  // Visio → on demande à Google un lien Meet, sauf si le RDV en a déjà un.
  const isVisio =
    (appt.location || "").toLowerCase() === "visio" ||
    (category?.location || "").toLowerCase() === "visio";
  const addMeet = isVisio && !appt.googleMeetLink;

  // Persiste le lien Meet renvoyé par Google sur le RDV (best effort).
  const persistMeet = async (meetLink: string | null) => {
    if (meetLink && !appt.googleMeetLink) {
      try { await storage.updateAppointment(appt.id, { googleMeetLink: meetLink } as any); } catch {}
    }
  };

  try {
    if (retirer) {
      return (await deleteEventFromCalendar(tokens, appt.googleEventId, onRefresh)) ? null : undefined;
    }
    if (op === "update" && appt.googleEventId) {
      const { ok, meetLink, notFound } = await updateEventInCalendar(tokens, appt.googleEventId, ev, onRefresh, addMeet);
      if (ok) {
        await persistMeet(meetLink);
        return appt.googleEventId;
      }
      if (!notFound) return undefined;
    }
    const { eventId, meetLink } = await pushEventToCalendar(tokens, ev, onRefresh, addMeet);
    await persistMeet(meetLink);
    return eventId ?? undefined;
  } catch (e: any) {
    if (estAccesRefuse(e)) await marquerAccesRefuse(userId, u.googleCalendarToken!, tokens);
    else console.error("[google] syncApptToGoogle failed:", errorSummary(e));
  }
  return undefined;
}

/**
 * Reporte dans Google, enregistre l'identifiant de l'événement et rend le rendez-vous à jour (lien visio compris).
 * Une modification que Google n'a pas reçue est notée : la reprise la renvoie.
 */
export async function syncApptAndSave(op: "create" | "update", appt: Appointment): Promise<Appointment> {
  const eventId = await syncApptToGoogle(op, appt.userId, appt);
  if (eventId === undefined) {
    // Annulé, son statut suffit à la reprise ; en attente, rien ne part ; importé, Google fait foi.
    const manque = op === "update" && isGoogleConfigured() && appt.googleEventId && appt.source !== "google"
      && appt.status !== "cancelled" && appt.status !== "pending" && !appt.googleOutdated;
    return (manque && await storage.updateAppointment(appt.id, { googleOutdated: true })) || appt;
  }
  return (eventId === appt.googleEventId && !appt.googleOutdated
    ? await storage.getAppointment(appt.id)
    : await storage.updateAppointment(appt.id, { googleEventId: eventId, googleOutdated: null })) ?? appt;
}

/** Par passage : un compte qui vient de relier Google ne doit pas envoyer tout son agenda d'un coup. */
const MAX_REPRISES = 20;

/** Rattrape ce que Google a manqué : panne, déplacement non reçu, événement resté après une annulation, agenda relié après coup. */
async function reprendreEnvois(userId: number): Promise<void> {
  if (!isGoogleConfigured()) return;
  for (const { id } of (await storage.listAppointmentsToSyncToGoogle(userId, Date.now())).slice(0, MAX_REPRISES)) {
    // Relu : déplacé pendant les envois précédents, il repartirait à son ancienne heure.
    const a = await storage.getAppointment(id);
    if (a) await syncApptAndSave("update", a);
  }
}

// Google rend les événements du plus ancien au plus récent : à 250, un agenda chargé s'arrêtait
// avant aujourd'hui, et les RDV à venir passaient pour supprimés.
const MAX_EVENTS = 5000;

export type ImportStats = {
  created: number; updated: number; deleted: number; skipped: number; total: number;
  /** « acces_refuse » : la praticienne doit se reconnecter. « indisponible » : Google n'a pas répondu. */
  status: "ok" | "acces_refuse" | "indisponible";
};

const importsEnCours = new Map<number, Promise<ImportStats>>();

/**
 * Synchronise l'agenda Google d'une praticienne. Un passage déjà en cours est partagé : deux
 * imports simultanés (bouton et tâche de fond) créaient chaque rendez-vous en double.
 */
export function importFromGoogleForUser(userId: number, lister = listEventsFromCalendar): Promise<ImportStats> {
  let enCours = importsEnCours.get(userId);
  if (!enCours) {
    enCours = importer(userId, lister)
      .then(async (stats) => {
        if (stats.status === "ok") await reprendreEnvois(userId);
        return stats;
      })
      .finally(() => importsEnCours.delete(userId));
    importsEnCours.set(userId, enCours);
  }
  return enCours;
}

const HEURE = 3600000;
const JOUR = 24 * HEURE;

/**
 * Rapproche Google et l'application, des 90 derniers jours jusqu'au bout de la réservation en ligne :
 * au-delà de ce qui est importé, les congés notés dans Google seraient proposés aux clientes.
 * - Un événement avec une cliente déjà connue devient son rendez-vous ; tout autre bloque le créneau,
 *   sauf s'il est marqué « Disponible ».
 *   Aucune fiche n'est créée : une collègue ou une proche invitée recevait les rappels du cabinet.
 * - Google fait foi pour l'horaire ; l'issue (terminé, annulé) appartient à l'application.
 * - Un rendez-vous disparu de Google ne perd ni sa note, ni sa facture, ni son règlement.
 */
async function importer(userId: number, lister: typeof listEventsFromCalendar): Promise<ImportStats> {
  const stats: ImportStats = { created: 0, updated: 0, deleted: 0, skipped: 0, total: 0, status: "ok" };
  const u = await storage.getSessionUser(userId);
  const tokens = jetonGoogleActif(u?.googleCalendarToken);
  if (!u || !tokens) return { ...stats, status: "acces_refuse" };

  const onRefresh = (newTokens: GoogleTokens) => {
    storage.updateUser(userId, { googleCalendarToken: JSON.stringify(newTokens) }).catch(() => {});
  };

  const now = Date.now();
  const rangeStart = now - 90 * JOUR;
  // Une semaine de marge : la page de report montre en entier la dernière semaine ouverte.
  const rangeEnd = now + (Math.max(90, u.bookingMaxDaysAhead || DEFAULT_HORIZON_DAYS) + 7) * JOUR;

  let events: GoogleEventLite[] | null;
  try {
    events = await lister(tokens, rangeStart, rangeEnd, onRefresh, MAX_EVENTS);
  } catch (e) {
    if (!estAccesRefuse(e)) throw e;
    await marquerAccesRefuse(userId, u.googleCalendarToken!, tokens);
    return { ...stats, status: "acces_refuse" };
  }
  if (!events) return { ...stats, status: "indisponible" };
  stats.total = events.length;

  // Build set of remote event ids for delete-detection
  const remoteIds = new Set(events.map(e => e.id));
  const libres = new Set(events.filter((e) => e.leavesFree).map((e) => e.id));
  const connus = new Map((await storage.listAppointmentsByGoogleEventIds(userId, Array.from(remoteIds))).map((a) => [a.googleEventId, a]));

  const importerEvenement = async (ev: GoogleEventLite): Promise<void> => {
    const location = ev.location ? ev.location.slice(0, 512) : null; // taille de la colonne
    // Relu à l'unité s'il manque : une réservation a pu partir vers Google pendant l'import.
    const existing = connus.get(ev.id) ?? await storage.getAppointmentByGoogleEventId(userId, ev.id);
    if (existing) {
      // Né dans l'application : c'est elle qui fait foi. Blocage passé à « Disponible » : retiré plus bas.
      if (existing.source !== "google" || (ev.leavesFree && !existing.clientId)) { stats.skipped++; return; }
      const patch: Partial<Appointment> = {
        startAt: ev.startAt,
        endAt: ev.endAt,
        location: location || existing.location,
        // Toujours réécrite, même vide : une description nettoyée dans Google doit l'être ici.
        notesBefore: ev.isCreatedByNaturo ? existing.notesBefore : (ev.description ? ev.description.slice(0, 4000) : null),
      };
      if (!existing.clientId && existing.status === "blocked") patch.clientFirstName = ev.summary.slice(0, 80);
      // Une journée entière était importée à minuit UTC : la recaler n'est pas la déplacer.
      const ecart = Math.abs(ev.startAt - existing.startAt);
      if (ecart && !(ev.isAllDay && ecart < 3 * HEURE)) {
        Object.assign(patch, RAPPELS_A_ZERO);
        // Déplacé dans Google après avoir été clos ici : la praticienne l'a remis à son agenda.
        if ((existing.status === "cancelled" || existing.status === "completed") && ev.startAt > now) {
          patch.status = existing.clientId ? "confirmed" : "blocked";
          patch.clientCancelledAt = null;
        }
      }
      if (ev.status === "cancelled") patch.status = "cancelled";
      if (Object.entries(patch).every(([k, v]) => (existing as any)[k] === v)) { stats.skipped++; return; }
      await storage.updateAppointment(existing.id, patch);
      stats.updated++;
      return;
    }

    // No local match → import this Google event as a new local RDV.
    // Skip events Naturo created itself (just to be safe on first sync if marker present and event is a duplicate of an upcoming RDV without googleEventId)
    if (ev.isCreatedByNaturo) { stats.skipped++; return; }

    let client: Awaited<ReturnType<typeof storage.findClientByEmail>>;
    const compte = (u.googleCalendarEmail || "").toLowerCase();
    for (const { email } of ev.attendees || []) {
      if (client || !email || email.toLowerCase() === compte) continue;
      client = await storage.findClientByEmail(userId, email);
    }
    if (ev.leavesFree && !client) { stats.skipped++; return; }

    await storage.createAppointment({
      userId,
      clientId: client?.id ?? null,
      categoryId: null,
      startAt: ev.startAt,
      endAt: ev.endAt,
      status: client ? "confirmed" : "blocked",
      clientFirstName: client?.firstName ?? ev.summary.slice(0, 80),
      clientLastName: client?.lastName ?? "",
      clientEmail: client?.email ?? null,
      clientPhone: null,
      notesBefore: ev.description ? ev.description.slice(0, 4000) : null,
      location,
      googleEventId: ev.id,
      reminderSent: false,
      paymentStatus: "unpaid",
      paymentAmountCents: 0,
      source: "google",
    } as any);
    stats.created++;
  };

  // Un événement refusé par la base ne doit pas priver le praticien de tous les suivants.
  // On journalise la cause SQL seule : le message de Drizzle contient les données du RDV.
  for (const ev of events) {
    try {
      await importerEvenement(ev);
    } catch (e: any) {
      console.error(`[google] user=${userId} : import de l'événement ${ev.id} échoué :`, errorSummary(e));
    }
  }

  // Liste tronquée : un RDV absent n'a pas forcément été supprimé dans Google.
  if (events.length >= MAX_EVENTS) return stats;

  // Disparus de Google. Le passé reste : c'est l'historique du cabinet, et peut-être une note.
  // À venir : un simple blocage libère le créneau, le rendez-vous d'une cliente devient « Annulé ».
  // Toujours là mais « Disponible » : seul le blocage s'en va, le rendez-vous d'une cliente tient.
  try {
    for (const a of await storage.listAppointmentsWithGoogleEventId(userId, rangeStart, rangeEnd)) {
      if (a.endAt <= now || a.source !== "google" || a.status === "cancelled") continue;
      if (remoteIds.has(a.googleEventId!) && (a.clientId || !libres.has(a.googleEventId!))) continue;
      if (a.status === "blocked" && !(await storage.appointmentHasRecords(a.id))) await storage.deleteAppointment(a.id);
      // Identifiant effacé : restauré depuis la corbeille de Google, l'événement revient comme un nouveau rendez-vous.
      else await storage.updateAppointment(a.id, { status: "cancelled", googleEventId: null });
      stats.deleted++;
    }
  } catch (e: any) {
    console.error("[google] delete reconciliation failed:", errorSummary(e));
  }

  return stats;
}

/**
 * L'agenda relié n'est plus le même : les rendez-vous à venir venus de l'ancien compte deviennent des
 * rendez-vous ordinaires, sinon le premier import du nouveau, où ils manquent, les annulerait tous.
 */
export async function detacherAncienAgenda(userId: number): Promise<void> {
  const now = Date.now();
  for (const a of await storage.listAppointmentsWithGoogleEventId(userId, now, now + 10 * 365 * 86400000)) {
    if (a.status === "blocked") continue; // le nouvel import les retire
    await storage.updateAppointment(a.id, { googleEventId: null, googleOutdated: null, ...(a.source === "google" ? { source: "manual" } : {}) });
  }
}
