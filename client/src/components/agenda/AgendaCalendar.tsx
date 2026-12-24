/** Calendrier : semaine, mois, jour ou liste. Dates à l'heure du cabinet (voir lib/agenda-time.ts). */
import { useMemo, type ReactNode } from "react";
import { Calendar, dateFnsLocalizer, type View } from "react-big-calendar";
import withDragAndDrop from "react-big-calendar/lib/addons/dragAndDrop";
import "react-big-calendar/lib/css/react-big-calendar.css";
import "react-big-calendar/lib/addons/dragAndDrop/styles.css";
import "./agenda.css";
import { endOfWeek, format, getDay, isSameDay, parse, startOfDay, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Appointment, AppointmentCategory, AvailabilitySlot } from "@shared/schema";
import { apparenceRdv, FORMATS_AGENDA, nomRdv, titreRdv } from "@/lib/agenda";
import { dayBounds, firstOpening, fromCalendar, isAllDay, toCalendar } from "@/lib/agenda-time";
import { formatHeureCabinet } from "@/lib/format";

export type CalendarEvent = { id: number; title: string; start: Date; end: Date; allDay: boolean; appt: Appointment };

const DnDCalendar = withDragAndDrop<CalendarEvent>(Calendar);
const VIEWS: View[] = ["month", "week", "day", "agenda"];
const DAY = 86400000;

const localizer = dateFnsLocalizer({
  format, parse, getDay,
  startOfWeek: (d: Date) => startOfWeek(d, { weekStartsOn: 1 }),
  locales: { fr },
});

const arrow = (Icon: typeof ChevronLeft, label: string) => (
  <><Icon className="h-4 w-4" aria-hidden="true" /><span className="sr-only">{label}</span></>
);

export function AgendaCalendar({ appts, cats, slots, view, onView, date, onDate, phone, empty, onOpen, onNew, onMove }: {
  appts: Appointment[];
  cats: AppointmentCategory[];
  slots: AvailabilitySlot[];
  view: View;
  onView: (v: View) => void;
  /** Jour affiché, en date de calendrier. */
  date: Date;
  onDate: (d: Date) => void;
  phone: boolean;
  /** Montré par la vue Liste quand la période est vide. */
  empty: ReactNode;
  onOpen: (id: number) => void;
  /** Case touchée : `time` vide si le jour n'a pas d'heure d'ouverture. */
  onNew: (day: Date, time: string) => void;
  onMove: (appt: Appointment, startAt: number) => void;
}) {
  const events = useMemo<CalendarEvent[]>(() => appts
    .filter((a) => a.status !== "cancelled")
    .map((a) => ({ id: a.id, title: titreRdv(a, cats), start: toCalendar(a.startAt), end: toCalendar(a.endAt), allDay: isAllDay(a), appt: a })), [appts, cats]);

  const hours = useMemo(() => dayBounds(slots, appts), [slots, appts]);
  const dots = phone && view === "month";

  // La ligne « Journée » ne prend de la place que si elle montre quelque chose.
  const [from, to] = view === "week"
    ? [startOfWeek(date, { weekStartsOn: 1 }), endOfWeek(date, { weekStartsOn: 1 })]
    : [startOfDay(date), new Date(startOfDay(date).getTime() + DAY - 1)];
  const hasAllDay = events.some((e) => (e.allDay || +e.end - +e.start >= DAY) && e.start <= to && e.end > from);

  const components = useMemo(() => ({
    agenda: {
      event: ({ event: { appt } }: { event: CalendarEvent }) => {
        const look = apparenceRdv(appt, cats);
        const cat = cats.find((c) => c.id === appt.categoryId)?.name;
        const note = appt.status === "pending" ? "À valider" : appt.status === "completed" ? "Terminé" : appt.clientConfirmedAt ? "Présence confirmée" : "";
        return (
          <button type="button" className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-secondary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="w-14 shrink-0 text-sm font-bold tabular-nums text-foreground">{isAllDay(appt) ? "Journée" : formatHeureCabinet(appt.startAt)}</span>
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: look.fond, border: look.bord }} aria-hidden="true" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block text-sm font-semibold text-foreground">{nomRdv(appt)}</span>
              {(cat || note) && <span className="block text-xs text-muted-foreground">{[note, cat].filter(Boolean).join(" · ")}</span>}
            </span>
          </button>
        );
      },
    },
    // Sur téléphone, une case du mois fait 50 px : des pastilles, et le jour s'ouvre au toucher.
    ...(dots ? {
      month: {
        dateHeader: ({ date: day, label, onDrillDown, isOffRange }: { date: Date; label: string; onDrillDown: (e: React.MouseEvent) => void; isOffRange: boolean }) => {
          const ofDay = events.filter((e) => isSameDay(e.start, day));
          return (
            <button
              type="button"
              onClick={onDrillDown}
              className={`flex min-h-16 w-full flex-col items-center gap-1 rounded-sm pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${isOffRange ? "text-muted-foreground" : "text-foreground"}`}
              aria-label={`${format(day, "EEEE d MMMM", { locale: fr })}, ${ofDay.length} rendez-vous`}
            >
              <span className="text-sm">{Number(label)}</span>
              <span className="flex items-center gap-0.5" aria-hidden="true">
                {ofDay.slice(0, 3).map((e) => {
                  const look = apparenceRdv(e.appt, cats);
                  return <span key={e.id} className="h-2 w-2 rounded-full" style={{ backgroundColor: look.fond, border: look.bord }} />;
                })}
              </span>
              {ofDay.length > 3 && <span className="text-xs text-muted-foreground" aria-hidden="true">+{ofDay.length - 3}</span>}
            </button>
          );
        },
      },
    } : {}),
  }), [cats, events, dots]);

  const messages = useMemo(() => ({
    allDay: "Journée", previous: arrow(ChevronLeft, "Précédent"), next: arrow(ChevronRight, "Suivant"), today: "Aujourd'hui",
    month: "Mois", week: "Semaine", day: "Jour", agenda: "Liste", date: "Date", time: "Heure", event: "Rendez-vous",
    noEventsInRange: empty as string,
    showMore: (n: number) => (phone ? `+${n}` : `+ ${n} ${n > 1 ? "autres" : "autre"}`),
  }), [empty, phone]);

  return (
    <div className={hasAllDay ? undefined : "agenda-sans-journee"} data-testid="calendar-agenda">
      <DnDCalendar
        localizer={localizer}
        culture="fr"
        messages={messages}
        formats={FORMATS_AGENDA}
        events={dots ? [] : events}
        views={VIEWS}
        view={view}
        onView={onView}
        date={date}
        onNavigate={onDate}
        getNow={() => toCalendar(Date.now())}
        min={hours.min}
        max={hours.max}
        step={30}
        timeslots={2}
        popup
        style={{ height: view === "agenda" ? "auto" : "70vh", minHeight: view === "agenda" ? undefined : 480 }}
        components={components}
        eventPropGetter={(e) => {
          if (view === "agenda") return {};
          const look = apparenceRdv(e.appt, cats);
          return { style: { backgroundColor: look.fond, color: look.encre, ...(look.bord ? { border: look.bord } : {}) } };
        }}
        onSelectEvent={(e) => onOpen(e.id)}
        selectable
        onSelectSlot={({ start }) => {
          if (dots) { onDate(start); onView("day"); return; }
          // Vue Mois ou ligne « Journée » : la case est un jour, pas une heure.
          const isDay = view === "month" || (start.getHours() === 0 && start.getMinutes() === 0);
          onNew(start, isDay ? firstOpening(start.getDay(), slots) : format(start, "HH:mm"));
        }}
        resizable={false}
        draggableAccessor={(e) => e.appt.source !== "google" && e.appt.status !== "pending"}
        onEventDrop={({ event, start, isAllDay: toAllDay }) => {
          if (toAllDay && view !== "month") return; // lâché sur la ligne « Journée » : pas une heure
          const startAt = fromCalendar(new Date(start));
          if (startAt !== event.appt.startAt) onMove(event.appt, startAt);
        }}
      />
    </div>
  );
}
