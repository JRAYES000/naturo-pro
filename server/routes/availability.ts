/**
 * server/routes/availability.ts — domaine Disponibilités (horaires hebdo + dates bloquées)
 *
 * Lot 5 (QC Disponibilité) : les validations fin > début et non-chevauchement,
 * jusqu'ici uniquement côté client, sont désormais appliquées côté serveur —
 * une plage inversée faisait disparaître silencieusement la journée sur la page
 * publique, et deux plages qui se chevauchent affichaient le même créneau deux fois.
 */

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { zodMessage } from "../zod-message";
import { zonedCivilDays, zonedDateKey, zonedTimeKey, zonedTimeToUtc } from "../timezone";
import { isSlotBlocked } from "./helpers/booking-slots";

interface WeeklySlot { dayOfWeek: number; startTime: string; endTime: string }

/** Valide fin > début et absence de chevauchement par jour. Retourne un message d'erreur ou null. */
export function validateWeeklySlots(slots: WeeklySlot[]): string | null {
  const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  for (const s of slots) {
    if (!s.startTime || !s.endTime) return `Indiquez une heure de début et de fin pour chaque plage du ${JOURS[s.dayOfWeek]}.`;
    if (s.endTime <= s.startTime) {
      return `Plage invalide le ${JOURS[s.dayOfWeek]} : l'heure de fin (${s.endTime}) doit être après l'heure de début (${s.startTime}).`;
    }
  }
  for (let d = 0; d <= 6; d++) {
    const jour = slots.filter((s) => s.dayOfWeek === d).sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (let i = 1; i < jour.length; i++) {
      if (jour[i].startTime < jour[i - 1].endTime) {
        return `Deux plages se chevauchent le ${JOURS[d]} (${jour[i - 1].startTime}–${jour[i - 1].endTime} et ${jour[i].startTime}–${jour[i].endTime}).`;
      }
    }
  }
  return null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Period = { startDate: string; endDate: string; startTime?: string | null; endTime?: string | null; weekdays?: string | null };

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Rendez-vous à venir déjà pris sur une période qu'on bloque : rien ne les annule, il faut prévenir les clientes. */
export async function rendezVousSurPeriode(userId: number, period: Period, now = Date.now()): Promise<{ count: number; firstStartAt: number | null }> {
  const [y, m, d] = period.startDate.split("-").map(Number);
  const [ye, me, de] = period.endDate.split("-").map(Number);
  const from = Math.max(now, zonedTimeToUtc(y, m, d, 0, 0));
  const to = zonedTimeToUtc(ye, me, de + 1, 0, 0);
  if (to <= from) return { count: 0, firstStartAt: null };
  const pris = (await storage.listOverlapping(userId, from, to))
    // « blocked » : événement personnel venu de Google, aucune cliente à prévenir.
    .filter((a) => a.status !== "blocked" && a.status !== "completed")
    .filter((a) => zonedCivilDays(a.startAt, a.endAt - 1).some((day) => {
      const key = `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
      const start = zonedDateKey(a.startAt) === key ? minutesOf(zonedTimeKey(a.startAt)) : 0;
      const end = zonedDateKey(a.endAt) === key ? minutesOf(zonedTimeKey(a.endAt)) : 1440;
      return isSlotBlocked(key, day.weekday, start, end, [period]);
    }))
    .sort((a, b) => a.startAt - b.startAt);
  return { count: pris.length, firstStartAt: pris[0]?.startAt ?? null };
}

export function registerAvailabilityRoutes(app: Express): void {
  app.get("/api/availability", requireAuth, async (req: AuthedRequest, res) => {
    res.json(await storage.listAvailability(req.userId!));
  });
  app.put("/api/availability", requireAuth, async (req: AuthedRequest, res) => {
    const heure = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Indiquez une heure de début et de fin pour chaque plage.");
    const arrSchema = z.array(z.object({
      dayOfWeek: z.number().int().min(0).max(6),
      startTime: heure,
      endTime: heure,
    })).max(200);
    const parsed = arrSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error));
    const erreur = validateWeeklySlots(parsed.data);
    if (erreur) return res.status(400).json({ message: erreur });
    const slots = parsed.data.map(s => ({ ...s, userId: req.userId! }));
    res.json(await storage.replaceAvailability(req.userId!, slots));
  });

  // ── Lot 5 — dates bloquées (congés, fermetures ponctuelles) ────────────────

  app.get("/api/blocked-dates", requireAuth, async (req: AuthedRequest, res) => {
    res.json(await storage.listBlockedDates(req.userId!));
  });

  app.post("/api/blocked-dates", requireAuth, async (req: AuthedRequest, res) => {
    const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
    const schema = z.object({
      startDate: z.string().regex(DATE_RE),
      endDate: z.string().regex(DATE_RE),
      reason: z.string().max(255).nullable().optional(),
      // Plage horaire facultative (sinon journée entière) et répétition hebdomadaire.
      startTime: z.string().regex(TIME_RE).nullable().optional(),
      endTime: z.string().regex(TIME_RE).nullable().optional(),
      weekdays: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(zodMessage(parsed.error, {
        startDate: "Date de début", endDate: "Date de fin", reason: "Motif", startTime: "Heure de début", endTime: "Heure de fin", weekdays: "Jours",
      }));
    }
    const d = parsed.data;
    if (d.endDate < d.startDate) {
      return res.status(400).json({ message: "La date de fin doit être postérieure ou égale à la date de début." });
    }
    if ((d.startTime && !d.endTime) || (!d.startTime && d.endTime) || (d.startTime && d.endTime && d.endTime <= d.startTime)) {
      return res.status(400).json({ message: "Indiquez une heure de début et une heure de fin (la fin après le début)." });
    }
    const bd = await storage.createBlockedDate({
      startDate: d.startDate,
      endDate: d.endDate,
      reason: d.reason ?? null,
      startTime: d.startTime ?? null,
      endTime: d.endTime ?? null,
      weekdays: d.weekdays?.length ? d.weekdays.filter((x, i, a) => a.indexOf(x) === i).sort().join(",") : null,
      userId: req.userId!,
    } as any);
    res.status(201).json({ ...bd, existing: await rendezVousSurPeriode(req.userId!, bd) });
  });

  app.delete("/api/blocked-dates/:id", requireAuth, async (req: AuthedRequest, res) => {
    const bd = await storage.getBlockedDate(Number(req.params.id));
    if (!bd || bd.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    await storage.deleteBlockedDate(bd.id);
    res.json({ ok: true });
  });
}
