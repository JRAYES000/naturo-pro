import { Clock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { dayNumber, monthName, weekdayName } from "@/lib/booking-days";
import { formatHeureCabinet, fuseauDifferentDuCabinet } from "@/lib/format";

// Jours et heures proposés à une cliente : mêmes boutons pour réserver et pour déplacer.

const CHOICE =
  "rounded-lg border bg-card text-center transition-colors hover:border-primary hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

const DAYS_GRID = "grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-4";

export function DaysSkeleton({ count = 9 }: { count?: number }) {
  return (
    <div className={DAYS_GRID} aria-busy="true" aria-label="Chargement des créneaux">
      {Array.from({ length: count }).map((_, i) => <Skeleton key={i} className="h-28 rounded-lg sm:h-32" />)}
    </div>
  );
}

export function DayGrid({ days, slotsByDay, selected, onSelect }: {
  days: string[]; slotsByDay: Record<string, string[]>; selected?: string | null; onSelect: (day: string) => void;
}) {
  return (
    <div className={DAYS_GRID}>
      {days.map((day) => {
        const count = slotsByDay[day]?.length ?? 0;
        const active = selected === day;
        return (
          <button
            key={day}
            type="button"
            onClick={() => onSelect(day)}
            aria-pressed={selected === undefined ? undefined : active}
            className={`${CHOICE} px-1.5 py-3 sm:px-3 sm:py-4 ${active ? "border-primary bg-secondary" : "border-border"}`}
            data-testid={`button-day-${day}`}
          >
            <span className="block text-sm text-muted-foreground">{weekdayName(day)}</span>
            <span className="my-0.5 block text-2xl font-bold leading-tight text-heading">{dayNumber(day)}</span>
            <span className="block text-sm text-muted-foreground">{monthName(day)}</span>
            <span className="mt-1.5 block text-xs font-semibold text-primary">{count} créneau{count > 1 ? "x" : ""}</span>
          </button>
        );
      })}
    </div>
  );
}

export function SlotGrid({ slots, onSelect, testid = (iso) => `button-slot-${iso}` }: {
  slots: string[]; onSelect: (iso: string) => void; testid?: (iso: string) => string;
}) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
      {slots.map((iso) => (
        <button
          key={iso}
          type="button"
          onClick={() => onSelect(iso)}
          className={`${CHOICE} min-h-12 border-border font-bold`}
          data-testid={testid(iso)}
        >
          {formatHeureCabinet(iso)}
        </button>
      ))}
    </div>
  );
}

/** Affiché seulement si la visiteuse lirait une autre heure que le cabinet à cette date. */
export function TimezoneNotice({ at, testid }: { at?: string; testid: string }) {
  if (!fuseauDifferentDuCabinet(at ? new Date(at) : undefined)) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid={testid}>
      <Clock className="mr-1.5 inline-block h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
      Horaires affichés en <strong>heure française</strong>, celle du cabinet.
    </p>
  );
}
