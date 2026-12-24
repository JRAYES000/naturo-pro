/** Carte résumé de la fiche : la joindre, à savoir avant la séance, où en est son suivi. */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { CalendarPlus, Check, ClipboardList, NotebookPen, X } from "lucide-react";
import { ClientAlerts } from "@/components/ClientAlerts";
import { ContactLinks } from "@/components/ContactLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { appointmentSummary, clientSince, noteAppointment } from "@/lib/client-file";
import { formatDateCourteCabinet } from "@/lib/format";
import { RED, STATUS_PILL } from "@/lib/status";
import { withIntent } from "@/lib/url-intent";
import { dayKey } from "@shared/cabinet-period";
import type { Appointment, Client } from "@shared/schema";

const CLIENT_TYPES: Record<string, string> = { entreprise: "Entreprise", association: "Association", public: "Organisme public" };

function Figure({ label, children, className = "", testid }: { label: string; children: ReactNode; className?: string; testid: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-bold text-heading" data-testid={testid}>{children}</dd>
    </div>
  );
}

interface ClientSummaryProps {
  client: Client;
  /** `null` : pas encore lus, ou illisibles. « Aucun » serait faux. */
  appts: Appointment[] | null;
  /** `null` : compte sans abonnement, le nombre ne se lit pas. */
  notesCount: number | null;
  anamneseReceived: boolean | null;
  onShowAppointments: () => void;
}

export function ClientSummary({ client, appts, notesCount, anamneseReceived, onShowAppointments }: ClientSummaryProps) {
  const { last, next, pending, count } = appointmentSummary(appts ?? []);
  const noteFor = noteAppointment(appts ?? []);
  const noteToday = !!noteFor && dayKey(noteFor.startAt) === dayKey(Date.now());
  const upcoming = next ?? pending;
  const none = appts ? "Aucun" : "—";
  const isPro = !!client.clientType && client.clientType !== "particulier";

  const newAppt = (
    <Button asChild variant={noteToday ? "outline" : "default"}>
      <Link href={withIntent("/app/agenda", { isNew: true, client: client.id })} data-testid="button-summary-new-appt"><CalendarPlus /> Nouveau rendez-vous</Link>
    </Button>
  );
  // La date est dans le bouton : une note s'enregistre toute seule, écrire dans la mauvaise ne se voit pas.
  const newNote = noteFor ? (
    <Button asChild variant={noteToday ? "default" : "outline"}>
      <Link href={`/app/notes/${noteFor.id}`} data-testid="button-summary-new-note">
        <NotebookPen /> {noteToday ? "Note d'aujourd'hui" : `Note du ${formatDateCourteCabinet(noteFor.startAt)}`}
      </Link>
    </Button>
  ) : (
    <Button variant="outline" onClick={onShowAppointments} data-testid="button-summary-new-note"><NotebookPen /> Note de consultation</Button>
  );

  return (
    <div className="card-naturo mb-6 space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-2">
          <ContactLinks client={client} className="gap-x-5 sm:flex-row sm:flex-wrap" />
          {(isPro || !client.email || anamneseReceived) && (
            <div className="flex flex-wrap gap-1.5">
              {isPro && <Badge variant="secondary">{CLIENT_TYPES[client.clientType!] ?? "Professionnel"}</Badge>}
              {!client.email && (
                <span className={`${STATUS_PILL} gap-1 ${RED}`} title="Sans e-mail, cette cliente ne reçoit ni confirmation ni rappel automatique." data-testid="badge-email-missing">
                  <X className="h-3 w-3" aria-hidden="true" /> Sans e-mail
                </span>
              )}
              {anamneseReceived && (
                <span className={`${STATUS_PILL} gap-1 bg-secondary text-primary`} data-testid="badge-anamnese-ok"><Check className="h-3 w-3" aria-hidden="true" /> Anamnèse reçue</span>
              )}
            </div>
          )}
          {anamneseReceived === false && (
            <Link href={withIntent("/app/anamnese", { isNew: true, client: client.id })}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-primary hover:underline tactile:min-h-11" data-testid="badge-anamnese-missing">
              <ClipboardList className="h-4 w-4" aria-hidden="true" /> Envoyer une anamnèse
            </Link>
          )}
        </div>
        <div className="grid shrink-0 gap-2 sm:flex sm:flex-wrap">
          {noteToday ? <>{newNote}{newAppt}</> : <>{newAppt}{newNote}</>}
        </div>
      </div>

      <ClientAlerts client={client} />

      <dl className="grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-3 lg:grid-cols-5">
        <Figure label="Prochain rendez-vous" testid="text-summary-next-appt">
          {upcoming ? <>{formatDateCourteCabinet(upcoming.startAt)}{!next && <span className="block text-xs font-normal text-muted-foreground">à confirmer</span>}</> : none}
        </Figure>
        <Figure label="Dernier rendez-vous" testid="text-summary-last-appt">{last ? formatDateCourteCabinet(last.startAt) : none}</Figure>
        {/* Au téléphone, ces deux nombres se lisent déjà dans les onglets. */}
        <Figure label="Rendez-vous, hors annulés" className="hidden sm:block" testid="text-summary-appts-count">{appts ? count : "—"}</Figure>
        {notesCount !== null && <Figure label="Notes" className="hidden sm:block" testid="text-summary-notes-count">{notesCount}</Figure>}
        <Figure label="Cliente depuis" testid="text-summary-since">{appts ? clientSince(client, appts) : "—"}</Figure>
      </dl>
    </div>
  );
}
