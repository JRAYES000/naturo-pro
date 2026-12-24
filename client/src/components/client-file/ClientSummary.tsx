/** Carte résumé de la fiche : qui elle est, où en est son suivi, à savoir avant la séance. */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { CalendarPlus, Check, NotebookPen, X } from "lucide-react";
import { ClientAlerts } from "@/components/ClientAlerts";
import { ContactLinks } from "@/components/ContactLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { appointmentSummary, clientSince, noteAppointment } from "@/lib/client-file";
import { CABINET_TZ } from "@/lib/format";
import { STATUS_PILL } from "@/lib/status";
import { withIntent } from "@/lib/url-intent";
import type { Appointment, Client } from "@shared/schema";

const CLIENT_TYPES: Record<string, string> = { entreprise: "Entreprise", association: "Association", public: "Organisme public" };
const shortDate = (ms: number) => new Date(ms).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, day: "numeric", month: "short", year: "numeric" });

function Figure({ label, children, testid }: { label: string; children: ReactNode; testid: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-bold text-heading" data-testid={testid}>{children}</dd>
    </div>
  );
}

interface ClientSummaryProps {
  client: Client;
  appts: Appointment[];
  /** `null` : compte sans abonnement, le nombre ne se lit pas. */
  notesCount: number | null;
  anamneseReceived: boolean | null;
  onShowAppointments: () => void;
}

export function ClientSummary({ client, appts, notesCount, anamneseReceived, onShowAppointments }: ClientSummaryProps) {
  const { last, next, pending, count } = appointmentSummary(appts);
  const noteFor = noteAppointment(appts);
  const upcoming = next ?? pending;
  const initials = `${client.firstName?.trim().charAt(0) ?? ""}${client.lastName?.trim().charAt(0) ?? ""}`.toUpperCase() || "?";
  return (
    <div className="card-naturo mb-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-secondary font-bold text-primary" aria-hidden="true">{initials}</span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-lg font-bold text-heading [overflow-wrap:anywhere]" data-testid="text-client-summary-name">{client.firstName} {client.lastName}</p>
            <div className="flex flex-wrap gap-1.5">
              {client.clientType && client.clientType !== "particulier" && <Badge variant="secondary">{CLIENT_TYPES[client.clientType] ?? "Professionnel"}</Badge>}
              {client.email ? (
                <span className={`${STATUS_PILL} gap-1 bg-secondary text-primary`} data-testid="badge-email-ok"><Check className="h-3 w-3" aria-hidden="true" /> E-mail renseigné</span>
              ) : (
                <span className={`${STATUS_PILL} gap-1 bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300`} title="Sans e-mail, cette cliente ne reçoit ni confirmation ni rappel automatique." data-testid="badge-email-missing">
                  <X className="h-3 w-3" aria-hidden="true" /> Sans e-mail
                </span>
              )}
              {anamneseReceived === true && (
                <span className={`${STATUS_PILL} gap-1 bg-secondary text-primary`} data-testid="badge-anamnese-ok"><Check className="h-3 w-3" aria-hidden="true" /> Anamnèse reçue</span>
              )}
              {anamneseReceived === false && (
                <Link href={withIntent("/app/anamnese", { isNew: true, client: client.id })} className={`${STATUS_PILL} bg-muted text-muted-foreground hover:text-primary hover:underline`} data-testid="badge-anamnese-missing">
                  Envoyer une anamnèse
                </Link>
              )}
            </div>
            <ContactLinks client={client} className="sm:flex-row sm:flex-wrap sm:gap-x-5" />
          </div>
        </div>
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          <Button asChild className="tactile:h-11">
            <Link href={withIntent("/app/agenda", { isNew: true, client: client.id })} data-testid="button-summary-new-appt"><CalendarPlus /> Nouveau rendez-vous</Link>
          </Button>
          {noteFor ? (
            <Button asChild variant="outline" className="tactile:h-11">
              <Link href={`/app/notes/${noteFor.id}`} title={`Note du rendez-vous du ${shortDate(noteFor.startAt)}`} data-testid="button-summary-new-note"><NotebookPen /> Note de consultation</Link>
            </Button>
          ) : (
            <Button variant="outline" className="tactile:h-11" onClick={onShowAppointments} title="Une note s'écrit depuis un rendez-vous" data-testid="button-summary-new-note"><NotebookPen /> Note de consultation</Button>
          )}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-3 lg:grid-cols-5">
        <Figure label="Prochain rendez-vous" testid="text-summary-next-appt">
          {upcoming ? <>{shortDate(upcoming.startAt)}{!next && <span className="block text-xs font-normal text-muted-foreground">à confirmer</span>}</> : "Aucun"}
        </Figure>
        <Figure label="Dernier rendez-vous" testid="text-summary-last-appt">{last ? shortDate(last.startAt) : "Aucun"}</Figure>
        <Figure label="Rendez-vous, hors annulés" testid="text-summary-appts-count">{count}</Figure>
        {notesCount !== null && <Figure label="Notes" testid="text-summary-notes-count">{notesCount}</Figure>}
        <Figure label="Cliente depuis" testid="text-summary-since">{clientSince(client, appts)}</Figure>
      </dl>
      <ClientAlerts client={client} className="mt-4" />
    </div>
  );
}
