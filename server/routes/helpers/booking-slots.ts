/**
 * server/routes/helpers/booking-slots.ts — créneaux proposés à la réservation et au report.
 * Sorti de routes/public.ts, qui réexporte ces fonctions.
 */
import { storage } from "../../storage";
import { zonedCivilDays, zonedDateKey, zonedTimeToUtc } from "../../timezone";

// Fenêtre maximale interrogeable en une requête de créneaux. Sans borne,
// `?to=999999999999999` faisait tourner la boucle jour-par-jour ~11 millions de
// fois : Node étant mono-thread, tout le site gelait — sur une route publique
// non authentifiée, où publicLimiter autorise 60 req/min.
const MAX_SLOT_WINDOW_MS = 90 * 86400000;

// Borne des timestamps que Date sait représenter (±8 640 000 000 000 000 ms).
// Elle est indispensable sur `from` LUI-MÊME, pas seulement sur l'écart to−from :
// au-delà de ~1,21e24 l'ulp du float64 dépasse 86400000, donc le `t += 86400000` de
// la boucle appelante ne fait PLUS avancer `t` — boucle infinie, event loop mort
// définitivement (pire que la version non bornée, qui finissait par se terminer).
// En deçà de 8.64e15 l'ulp vaut au plus 2 ms : la progression est garantie.
const MAX_TIMESTAMP_MS = 8.64e15;

/**
 * Normalise et borne une fenêtre [from, to] issue de la query string.
 * Valeurs absentes, non numériques ou hors plage Date → maintenant / + defaultSpanMs.
 * `to` est ramené dans [from, from + MAX_SLOT_WINDOW_MS].
 *
 * Terminaison garantie de la boucle appelante : au plus 91 itérations.
 */
export function clampSlotWindow(rawFrom: number, rawTo: number, defaultSpanMs: number): { from: number; to: number } {
  const usable = (n: number) => Number.isFinite(n) && Math.abs(n) <= MAX_TIMESTAMP_MS;
  const from = usable(rawFrom) ? rawFrom : Date.now();
  const end = usable(rawTo) ? rawTo : from + defaultSpanMs;
  // Le `to` calculé doit lui aussi rester dans la plage Date : avec from = 8.64e15,
  // from + 21 jours la dépasse, et `new Date(to)` devient Invalid Date → zonedParts
  // lève RangeError → 500 sur une route publique.
  const to = Math.min(Math.max(end, from), from + MAX_SLOT_WINDOW_MS, MAX_TIMESTAMP_MS);
  return { from: Math.min(from, to), to };
}

/** Lot 5 — la date civile "YYYY-MM-DD" tombe-t-elle dans une période bloquée (bornes incluses) ? */
export function isDateBlocked(dateKey: string, blocked: Array<{ startDate: string; endDate: string }>): boolean {
  return blocked.some((b) => dateKey >= b.startDate && dateKey <= b.endDate);
}

type BlockedPeriod = { startDate: string; endDate: string; startTime?: string | null; endTime?: string | null; weekdays?: string | null };

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/**
 * Le créneau [startMin, endMin[ (minutes depuis minuit, heure locale) du jour
 * `dateKey` / `weekday` est-il couvert par une indisponibilité ? Une période peut
 * porter une plage horaire (sinon journée entière) et des jours de la semaine
 * (répétition hebdomadaire sur la période ; sinon tous les jours).
 */
export function isSlotBlocked(dateKey: string, weekday: number, startMin: number, endMin: number, blocked: BlockedPeriod[]): boolean {
  return blocked.some((b) => {
    if (dateKey < b.startDate || dateKey > b.endDate) return false;
    if (b.weekdays && !b.weekdays.split(",").map(Number).includes(weekday)) return false;
    if (!b.startTime || !b.endTime) return true;
    return startMin < minutesOf(b.endTime) && endMin > minutesOf(b.startTime);
  });
}

/** Règles de réservation en ligne d'une praticienne (valeurs par défaut = comportement historique). */
export function bookingRules(u: any): {
  minNoticeMs: number; maxAheadMs: number | null; cancelNoticeMs: number; requiresApproval: boolean; newClientsAllowed: boolean;
} {
  const minNotice = typeof u?.bookingMinNoticeHours === "number" ? u.bookingMinNoticeHours : 2;
  return {
    minNoticeMs: Math.max(0, minNotice) * 3600000,
    maxAheadMs: u?.bookingMaxDaysAhead ? u.bookingMaxDaysAhead * 86400000 : null,
    cancelNoticeMs: Math.max(0, u?.bookingCancelNoticeHours || 0) * 3600000,
    requiresApproval: !!u?.bookingRequiresApproval,
    newClientsAllowed: u?.bookingNewClientsAllowed !== false,
  };
}

/**
 * Créneaux libres d'un praticien sur une fenêtre, groupés par jour LOCAL.
 *
 * Source unique : /availability et /manage/:token/slots en avaient chacun une copie
 * mot pour mot. Les deux calculaient les heures d'ouverture dans le fuseau du
 * *process* (setHours) et rangeaient les créneaux sous leur date *UTC* — en
 * production (serveur en UTC), une plage saisie « 09:00–17:00 » était servie
 * décalée, et un créneau après minuit heure de Paris atterrissait la veille.
 *
 * `busy` : intervalles [début, fin] déjà occupés (RDV non annulés).
 */
export function computeSlotsByDay(opts: {
  avail: Array<{ dayOfWeek: number; startTime: string; endTime: string }>;
  busy: Array<[number, number]>;
  from: number;
  to: number;
  durationMin: number;
  stepMin?: number;
  // Lot 5 (QC Disponibilité) — congés / fermetures ponctuelles : aucun créneau
  // proposé sur ces dates, sans toucher au planning hebdomadaire récurrent.
  blocked?: BlockedPeriod[];
  /** Délai minimum avant un rendez-vous (défaut 2 h, réglable par la praticienne). */
  minNoticeMs?: number;
  /** Horizon de réservation : rien au-delà de maintenant + maxAheadMs. */
  maxAheadMs?: number | null;
}): Record<string, string[]> {
  const { avail, busy, from, to, durationMin, stepMin = 30, blocked = [], minNoticeMs = 2 * 3600 * 1000, maxAheadMs = null } = opts;
  const slotsByDay: Record<string, string[]> = {};
  const minBookHorizon = Date.now() + minNoticeMs;
  const maxBookHorizon = maxAheadMs ? Date.now() + maxAheadMs : Infinity;

  for (const jour of zonedCivilDays(from, to)) {
    const jourKey = `${jour.year}-${String(jour.month).padStart(2, "0")}-${String(jour.day).padStart(2, "0")}`;
    for (const a of avail) {
      if (a.dayOfWeek !== jour.weekday) continue;
      const [sh, sm] = a.startTime.split(":").map(Number);
      const [eh, em] = a.endTime.split(":").map(Number);
      const start = zonedTimeToUtc(jour.year, jour.month, jour.day, sh, sm);
      const end = zonedTimeToUtc(jour.year, jour.month, jour.day, eh, em);
      for (let cur = start; cur + durationMin * 60000 <= end; cur += stepMin * 60000) {
        if (cur < minBookHorizon || cur > maxBookHorizon) continue;
        const slotEnd = cur + durationMin * 60000;
        const startMin = sh * 60 + sm + Math.round((cur - start) / 60000);
        if (isSlotBlocked(jourKey, jour.weekday, startMin, startMin + durationMin, blocked)) continue;
        if (busy.some(([s, e]) => cur < e && slotEnd > s)) continue;
        const key = zonedDateKey(cur);
        (slotsByDay[key] ||= []).push(new Date(cur).toISOString());
      }
    }
  }
  return slotsByDay;
}

/** Règles et prise en compte de l'agenda d'une praticienne sur une fenêtre : seule source des créneaux affichés ET acceptés. */
export async function creneauxLibres(
  user: any, opts: { from: number; to: number; durationMin: number; exclureApptId?: number },
): Promise<Record<string, string[]>> {
  const rules = bookingRules(user);
  const avail = await storage.listAvailability(user.id);
  if (!avail.length) return {};
  // Un jour de marge de chaque côté : la fenêtre s'arrête à une heure, le calcul va au bout du jour.
  const occupes = await storage.listOverlapping(user.id, opts.from - 86400000, opts.to + 86400000);
  return computeSlotsByDay({
    avail,
    busy: occupes.filter((a) => a.id !== opts.exclureApptId).map((a) => [a.startAt, a.endAt] as [number, number]),
    from: opts.from, to: opts.to, durationMin: opts.durationMin,
    blocked: await storage.listBlockedDates(user.id),
    minNoticeMs: rules.minNoticeMs, maxAheadMs: rules.maxAheadMs,
  });
}

/**
 * Le créneau demandé fait-il partie de ceux que la praticienne propose réellement ? Ce qui n'est pas
 * proposé n'est pas réservable : sans ce contrôle, un POST fabriqué à la main plaçait un rendez-vous
 * un dimanche à 3 h du matin. Même calcul que l'affichage.
 */
export async function creneauProposable(
  user: any, startMs: number, durationMin: number, exclureApptId?: number,
): Promise<boolean> {
  const proposes = await creneauxLibres(user, { from: startMs, to: startMs, durationMin, exclureApptId });
  return (proposes[zonedDateKey(startMs)] || []).includes(new Date(startMs).toISOString());
}
