// Logique pure du tableau de bord (/#/app) : périodes, évolution, « À faire »,
// regroupement des prochains RDV par jour. Sans React, testée à côté.
import { dayKey, daysBetween, monthRange, previousMonthToDate, yearOf, yearRange, type Period } from "@shared/cabinet-period";
import { CABINET_TZ } from "@shared/format";
import { remainingCents } from "@shared/invoice-amounts";
import { matchesFilters, filtersFromIntent, withBalances, type InvoiceRow } from "./invoices-list";

export type Periode = "mois_courant" | "mois_dernier" | "annee";

const DAY = 86400000;

const monthName = (ms: number, year = false) =>
  // Milieu du mois : le nom ne dépend pas du fuseau du navigateur.
  new Date(ms + 14 * DAY).toLocaleDateString("fr-FR", { month: "long", ...(year && { year: "numeric" }) });

export function getPeriodeRange(p: Periode, now = Date.now()): Period {
  return p === "annee" ? yearRange(yearOf(now)) : monthRange(p === "mois_courant" ? 0 : -1, now);
}

export function getPeriodeLabel(p: Periode, now = Date.now()): string {
  return p === "annee" ? String(yearOf(now)) : monthName(getPeriodeRange(p, now).from, true);
}

/** Période à laquelle comparer : une période en cours se compare à la même durée, jamais à un mois entier. */
export function getComparison(p: Periode, now = Date.now()): Period & { label: string } {
  if (p === "mois_dernier") {
    const range = monthRange(-2, now);
    return { ...range, label: `par rapport à ${monthName(range.from)}` };
  }
  if (p === "mois_courant") {
    const { from, to, days } = previousMonthToDate(now);
    return { from, to, label: `par rapport au 1er${days > 1 ? `-${days}` : ""} ${monthName(from)}` };
  }
  const year = yearOf(now) - 1;
  const sameMonth = monthRange(-12, now);
  return {
    from: yearRange(year).from,
    to: Math.min(sameMonth.to, sameMonth.from + (now - monthRange(0, now).from)),
    label: `par rapport à ${year}, à la même date`,
  };
}

/** Évolution en % arrondie ; null si la base est nulle (pas de comparaison honnête). */
export function deltaPct(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

interface ApptLike {
  id: number;
  startAt: number;
  endAt: number;
  status: string | null;
}

/** RDV terminés dans le temps mais encore « confirmés » : à clôturer (déclenche l'auto-facture). */
export function apptsToClose<T extends ApptLike>(appts: T[], now: number): T[] {
  return appts
    .filter((a) => a.status === "confirmed" && a.endAt <= now)
    .sort((a, b) => b.startAt - a.startAt);
}

/** Ce que les factures attendent, avec les filtres mêmes de la page Factures : le lien montre ce qui est compté. */
export function billingTodo(invoices: InvoiceRow[], now: number): { lateCount: number; lateCents: number; draftCount: number } {
  const rows = withBalances(invoices, now);
  const late = rows.filter((i) => matchesFilters(i, filtersFromIntent("retard")));
  return {
    lateCount: late.length,
    lateCents: late.reduce((sum, i) => sum + remainingCents(i, i.creditedCents), 0),
    draftCount: rows.filter((i) => matchesFilters(i, filtersFromIntent("brouillons"))).length,
  };
}

/** Session avec la note à jour. Rien d'autre ne bouge : les accès au forfait en dépendent. */
export function withDashboardNote<S extends { user: object } | null | undefined>(session: S, note: string): S {
  return session && { ...session, user: { ...session.user, dashboardNote: note || null } };
}

/** Même jour au cabinet : celui de l'agenda, quel que soit le fuseau du poste. */
export const isSameCabinetDay = (a: number, b: number): boolean => dayKey(a) === dayKey(b);

/** « Aujourd'hui », « Demain » ou « jeudi 23 octobre ». */
export function dayHeading(ts: number, now: number): string {
  const days = daysBetween(now, ts);
  if (days === 0) return "Aujourd'hui";
  if (days === 1) return "Demain";
  return new Date(ts).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, weekday: "long", day: "numeric", month: "long" });
}

/** Regroupe par jour des RDV déjà triés, en gardant l'ordre. */
export function groupByDay<T extends { startAt: number }>(items: T[]): Array<{ day: number; items: T[] }> {
  const groups: Array<{ day: number; items: T[] }> = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last && isSameCabinetDay(last.day, it.startAt)) last.items.push(it);
    else groups.push({ day: it.startAt, items: [it] });
  }
  return groups;
}

/** « dans 25 min », « dans 2 h 05 », « en cours ». */
export function untilLabel(startAt: number, endAt: number, now: number): string {
  if (startAt <= now && now < endAt) return "en cours";
  const min = Math.round((startAt - now) / 60000);
  if (min < 60) return `dans ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `dans ${h} h ${String(m).padStart(2, "0")}` : `dans ${h} h`;
}
