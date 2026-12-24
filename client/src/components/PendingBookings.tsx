/**
 * PendingBookings — demandes de rendez-vous en attente de validation (option
 * « Valider chaque demande »). Accepter envoie la confirmation à la cliente ;
 * refuser la prévient, avec un message facultatif. Sans réponse sous 48 h,
 * la demande expire d'elle-même.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Check, X } from "lucide-react";
import { pendingExpiresAt } from "@shared/booking";
import type { Appointment, AppointmentCategory } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/Field";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { nomRdv } from "@/lib/agenda";
import { durationLabel, formatDateHeureCabinet } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";

const HOUR = 3600000;

/** Relit tout ce qui montre des rendez-vous, demandes comprises. */
export function refreshAppointments() {
  queryClient.invalidateQueries({ queryKey: ["/api/appointments/pending"] });
  queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
}

/** Accepter ou refuser une demande : mêmes gestes sur le tableau de bord, dans l'agenda et dans la fenêtre du rendez-vous. */
export function useBookingDecision(onDone?: () => void) {
  const { toast } = useToast();
  const [refusing, setRefusing] = useState<Appointment | null>(null);
  const [message, setMessage] = useState("");
  const onError = (e: Error) => {
    refreshAppointments(); // la demande a pu expirer ou être traitée sur un autre appareil
    toast({ title: "Réponse non enregistrée", description: e.message, variant: "destructive" });
  };

  const acceptMut = useMutation({
    mutationFn: async (a: Appointment) => apiRequest("POST", `/api/appointments/${a.id}/accept`, {}),
    onSuccess: (_r, a) => {
      refreshAppointments();
      toast({ title: "Rendez-vous confirmé", description: a.clientEmail ? "La cliente reçoit sa confirmation par e-mail." : undefined, variant: "success" });
      onDone?.();
    },
    onError,
  });
  const refuseMut = useMutation({
    mutationFn: async ({ a, msg }: { a: Appointment; msg: string }) => apiRequest("POST", `/api/appointments/${a.id}/refuse`, { message: msg || undefined }),
    onSuccess: () => {
      refreshAppointments();
      setRefusing(null);
      setMessage("");
      toast({ title: "Demande refusée", description: "La cliente est prévenue par e-mail.", variant: "success" });
      onDone?.();
    },
    onError,
  });

  const dialog = (
    <Dialog open={!!refusing} onOpenChange={(o) => { if (!o) setRefusing(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Refuser la demande</DialogTitle>
          <DialogDescription>La cliente reçoit un e-mail avec un lien pour choisir un autre créneau.</DialogDescription>
        </DialogHeader>
        <Field label="Message à la cliente" optional>
          <Textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="Je vous propose plutôt jeudi matin."
            data-testid="input-refuse-message"
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setRefusing(null)}>Annuler</Button>
          <Button
            variant="destructive"
            onClick={() => refusing && refuseMut.mutate({ a: refusing, msg: message.trim() })}
            disabled={refuseMut.isPending}
            data-testid="button-confirm-refuse"
          >
            {refuseMut.isPending ? "Envoi…" : "Refuser la demande"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { accept: (a: Appointment) => acceptMut.mutate(a), refuse: setRefusing, pending: acceptMut.isPending || refuseMut.isPending, dialog };
}

/** « Expire dans 31 h », « Expire dans 14 min ». Ambre sous 6 h : au-delà, la cliente reçoit un refus. */
export function PendingExpiry({ appt, className = "" }: { appt: Appointment; className?: string }) {
  const left = Math.max(0, pendingExpiresAt(appt) - Date.now());
  const label = left < HOUR ? `${Math.max(1, Math.round(left / 60000))} min` : `${Math.floor(left / HOUR)} h`;
  return (
    <span
      className={`inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-bold ${left < 6 * HOUR ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" : "bg-muted text-muted-foreground"} ${className}`}
      data-testid={`text-expiry-${appt.id}`}
    >
      Expire dans {label}
    </span>
  );
}

export function PendingBookings() {
  // Toujours frais : une demande arrive à tout moment et expire en 48 h.
  const { data: pending = [] } = useQuery<Appointment[]>({
    queryKey: ["/api/appointments/pending"],
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const { data: cats = [] } = useQuery<AppointmentCategory[]>({ queryKey: ["/api/categories"], enabled: pending.length > 0 });
  const decision = useBookingDecision();
  // Les plus proches d'abord ; au-delà de trois, le reste de la journée passerait sous l'écran.
  const [all, setAll] = useState(false);
  const shown = all || pending.length <= 4 ? pending : pending.slice(0, 3);

  if (pending.length === 0) return decision.dialog;

  return (
    <section className="card-naturo mb-6" data-testid="card-pending-bookings">
      <h2 className="flex items-center gap-2 text-lg">
        <CalendarClock className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        {pending.length === 1 ? "1 demande de rendez-vous à valider" : `${pending.length} demandes de rendez-vous à valider`}
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {shown.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0" data-testid={`pending-${a.id}`}>
            <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-foreground">{nomRdv(a)}</span>
                <PendingExpiry appt={a} />
              </p>
              <p className="text-foreground first-letter:uppercase">{formatDateHeureCabinet(a.startAt)}</p>
              <p className="text-muted-foreground">
                {[cats.find((c) => c.id === a.categoryId)?.name, durationLabel(Math.round((a.endAt - a.startAt) / 60000)), a.clientEmail].filter(Boolean).join(" · ")}
              </p>
              {a.notesBefore && <p className="mt-1 text-muted-foreground">« {a.notesBefore} »</p>}
            </div>
            <div className="flex w-full gap-2 sm:w-auto">
              <Button size="sm" className="flex-1 sm:flex-none" onClick={() => decision.accept(a)} disabled={decision.pending} data-testid={`button-accept-${a.id}`}>
                <Check /> Accepter
              </Button>
              <Button size="sm" variant="outline" className="flex-1 sm:flex-none" onClick={() => decision.refuse(a)} disabled={decision.pending} data-testid={`button-refuse-${a.id}`}>
                <X /> Refuser
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {shown.length < pending.length && (
        <Button variant="ghost" size="sm" className="mt-2 text-primary" onClick={() => setAll(true)} data-testid="button-show-all-pending">
          Voir les {pending.length - shown.length} autres
        </Button>
      )}
      {decision.dialog}
    </section>
  );
}
