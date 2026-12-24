/** Chronologie et rendez-vous de la fiche : à venir d'abord, passé ensuite, une ligne par événement. */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Calendar, FileText, Handshake, Mail, MessageSquare, Phone, Sparkles, StickyNote, Trash2, type LucideIcon } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";
import { FOLLOWUP_META } from "@/components/FollowupForm";
import { canHaveNote, noteDate, splitByNow } from "@/lib/client-file";
import { durationLabel, formatDateHeureCabinet, formatJourCabinet, formatTarif } from "@/lib/format";
import { withIntent } from "@/lib/url-intent";
import type { AiDiscussion, Appointment, AppointmentCategory, ClientFollowup, ConsultationNote } from "@shared/schema";

const FOLLOWUP_ICONS: Record<string, LucideIcon> = { appel: Phone, email: Mail, message: MessageSquare, rencontre: Handshake, note: StickyNote };

/** Sans rendez-vous dans la liste (supprimé ou détaché), la note s'ouvre seule. */
export const noteHref = (note: ConsultationNote, appts: Appointment[]) =>
  appts.some((a) => a.id === note.appointmentId) ? `/app/notes/${note.appointmentId}` : `/app/notes/sans-rendez-vous/${note.id}`;

const ROW_ACTION = "inline-flex items-center gap-1.5 text-sm font-bold text-primary hover:underline tactile:min-h-11";

function Group({ title, children, testid }: { title: string; children: ReactNode; testid: string }) {
  return (
    <section className="card-naturo" data-testid={testid}>
      <h2 className="mb-1">{title}</h2>
      <ul className="divide-y">{children}</ul>
    </section>
  );
}

function Row({ icon: Icon, children, action, testid }: { icon: LucideIcon; children: ReactNode; action?: ReactNode; testid: string }) {
  return (
    <li className="flex items-start gap-3 py-3" data-testid={testid}>
      <Icon className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
      {action && <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">{action}</div>}
    </li>
  );
}

function AppointmentRow({ appt, category, withNote, testid }: { appt: Appointment; category?: AppointmentCategory; withNote?: boolean; testid: string }) {
  return (
    <Row icon={Calendar} testid={testid} action={
      <>
        {withNote && canHaveNote(appt) && <Link href={`/app/notes/${appt.id}`} className={ROW_ACTION}><FileText className="h-4 w-4" aria-hidden="true" /> Ouvrir la note</Link>}
        <StatusBadge domain="appointment" status={appt.status} />
      </>
    }>
      <Link href={withIntent("/app/agenda", { id: appt.id })} className="font-bold text-foreground hover:text-primary hover:underline" title="Ouvrir dans l'agenda">
        {formatDateHeureCabinet(appt.startAt)}
      </Link>
      <p className="text-sm text-muted-foreground">
        {[category?.name || "Rendez-vous", durationLabel(Math.round((appt.endAt - appt.startAt) / 60000)), category && formatTarif(category.priceCents)].filter(Boolean).join(", ")}
      </p>
    </Row>
  );
}

const findCategory = (categories: AppointmentCategory[], appt: Appointment) => categories.find((c) => c.id === appt.categoryId);

export function ClientAppointments({ appts, categories, withNotes }: { appts: Appointment[]; categories: AppointmentCategory[]; withNotes: boolean }) {
  const { upcoming, past } = splitByNow(appts.map((appt) => ({ at: appt.startAt, appt })));
  const rows = (list: typeof past) => list.map(({ appt }) => (
    <AppointmentRow key={appt.id} appt={appt} category={findCategory(categories, appt)} withNote={withNotes} testid={`appt-${appt.id}`} />
  ));
  return (
    <div className="space-y-4">
      {upcoming.length > 0 && <Group title="À venir" testid="appts-upcoming">{rows(upcoming)}</Group>}
      {past.length > 0 && <Group title="Passés" testid="appts-past">{rows(past)}</Group>}
    </div>
  );
}

interface ClientTimelineProps {
  appts: Appointment[];
  notes: ConsultationNote[];
  discussions: AiDiscussion[];
  followups: ClientFollowup[];
  categories: AppointmentCategory[];
  onDeleteFollowup: (id: number) => void;
}

export function ClientTimeline({ appts, notes, discussions, followups, categories, onDeleteFollowup }: ClientTimelineProps) {
  const { upcoming, past } = splitByNow<{ at: number; row: ReactNode }>([
    ...appts.map((a) => ({
      at: a.startAt,
      row: <AppointmentRow key={`appt-${a.id}`} appt={a} category={findCategory(categories, a)} testid={`timeline-appt-${a.id}`} />,
    })),
    ...notes.map((n) => {
      const at = noteDate(n, appts);
      const body = [n.anamnese, n.bilan, n.notesLibres].filter(Boolean).join(" ");
      return {
        // La note se range juste au-dessus de son rendez-vous.
        at: at + 1,
        row: (
          <Row key={`note-${n.id}`} icon={FileText} testid={`timeline-note-${n.id}`}>
            <Link href={noteHref(n, appts)} className="font-bold text-foreground hover:text-primary hover:underline">{n.motif || "Note de consultation"}</Link>
            <p className="text-sm text-muted-foreground">Note du {formatJourCabinet(at)}</p>
            {body && <p className="line-clamp-2 text-sm text-muted-foreground">{body}</p>}
          </Row>
        ),
      };
    }),
    ...discussions.map((d) => ({
      at: d.updatedAt,
      row: (
        <Row key={`disc-${d.id}`} icon={Sparkles} testid={`timeline-discussion-${d.id}`}>
          <Link href={`/app/chat/${d.id}`} className="font-bold text-foreground hover:text-primary hover:underline">{d.title}</Link>
          <p className="text-sm text-muted-foreground">Échange avec Naturobot, {formatJourCabinet(d.updatedAt)}</p>
        </Row>
      ),
    })),
    ...followups.map((f) => ({
      at: Math.min(f.occurredAt, Date.now()),
      row: (
        <Row key={`followup-${f.id}`} icon={FOLLOWUP_ICONS[f.kind] ?? StickyNote} testid={`timeline-followup-${f.id}`} action={
          <button type="button" onClick={() => onDeleteFollowup(f.id)}
            className="-my-2 -mr-2 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Supprimer l'entrée du journal" data-testid={`button-delete-followup-${f.id}`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        }>
          <p className="font-bold">{(FOLLOWUP_META[f.kind] ?? FOLLOWUP_META.note).label}, {formatJourCabinet(f.occurredAt)}</p>
          <p className="whitespace-pre-line text-sm">{f.content}</p>
        </Row>
      ),
    })),
  ]);
  return (
    <div className="space-y-4">
      {upcoming.length > 0 && <Group title="À venir" testid="timeline-upcoming">{upcoming.map((i) => i.row)}</Group>}
      {past.length > 0 && <Group title="Passé" testid="timeline-past">{past.map((i) => i.row)}</Group>}
    </div>
  );
}
