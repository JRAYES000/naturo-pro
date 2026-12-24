/** Fenêtre d'un rendez-vous : ce qu'il faut savoir avant la séance, puis ce qu'on peut faire. */
import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarArrowDown, Check, CircleCheck, FileText, Mail, Pencil, Receipt, Send, Trash2, UserPlus, Video, X } from "lucide-react";
import type { Appointment, AppointmentCategory, Client } from "@shared/schema";
import { appointmentPlace } from "@shared/appointment-place";
import { appointmentPayment } from "@shared/appointment-payment";
import { noticePossible } from "@shared/booking";
import { samePerson } from "@shared/same-person";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ClientCombobox } from "@/components/ClientCombobox";
import { PendingExpiry, refreshAppointments, useBookingDecision } from "@/components/PendingBookings";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { nomRdv } from "@/lib/agenda";
import { isAllDay } from "@/lib/agenda-time";
import { useAuth } from "@/lib/auth";
import { durationLabel, formatDateHeureCabinet, formatJourCabinet, formatPrice, formatTarif, telHref } from "@/lib/format";
import { invalidateBilling } from "@/lib/invoicing";
import { noticeText, type ChangeRequest } from "./NotifyClient";
import { PaidAction } from "./PaidAction";

// 44 px sous le doigt sans écarter les lignes : la zone déborde sur les 16 px qui les séparent.
const LINK = "relative inline-block font-semibold text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere] after:absolute after:inset-x-0 after:-bottom-4 after:-top-2";

/** Au téléphone : deux boutons par ligne, un bouton seul prend la sienne. */
const ACTIONS = "flex flex-wrap gap-2 max-sm:[&>*]:grow max-sm:[&>*]:basis-[calc(50%-0.25rem)] max-sm:[&>*]:px-2 sm:[&>*]:px-3";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-x-3 max-[359px]:grid-cols-[4.5rem_1fr] sm:grid-cols-[7rem_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Sans fiche, pas de note de consultation : la créer ou choisir celle qui existe, jamais d'office. */
function AttachClient({ appt, clients }: { appt: Appointment; clients: Client[] }) {
  const { toast } = useToast();
  const [chosen, setChosen] = useState("");
  const email = appt.clientEmail?.trim().toLowerCase();
  const known = email ? clients.find((c) => c.email?.trim().toLowerCase() === email
    && samePerson(c, { firstName: appt.clientFirstName, lastName: appt.clientLastName })) : undefined;
  const google = appt.source === "google";

  const attachMut = useMutation({
    mutationFn: async (existing: Client | undefined) => {
      const c: Client = existing ?? await (await apiRequest("POST", "/api/clients", {
        firstName: appt.clientFirstName?.trim() || "", lastName: appt.clientLastName?.trim() || "", email: email || null, phone: appt.clientPhone || null,
      })).json();
      await apiRequest("PATCH", `/api/appointments/${appt.id}`, {
        clientId: c.id,
        clientFirstName: c.firstName, clientLastName: c.lastName,
        clientEmail: c.email || appt.clientEmail, clientPhone: c.phone || appt.clientPhone,
        // Un créneau bloqué par Google devient le rendez-vous de cette cliente.
        ...(appt.status === "blocked" ? { status: "confirmed" } : {}),
      });
      return { c, created: !existing };
    },
    onSuccess: ({ c, created }) => {
      refreshAppointments();
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: created ? `Fiche de ${c.firstName} ${c.lastName} créée` : `Rendez-vous rattaché à la fiche de ${c.firstName} ${c.lastName}`, variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Fiche non rattachée", description: e.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-3 rounded-md bg-muted px-3 py-3 text-sm" data-testid="attach-client">
      <p>{google ? "Ce créneau vient de votre Google Agenda. S'il s'agit d'une cliente, rattachez-le à sa fiche." : "Cette personne n'a pas encore de fiche : créez-la pour écrire une note de consultation."}</p>
      {known ? (
        <Button size="sm" variant="outline" className="bg-card" disabled={attachMut.isPending} onClick={() => attachMut.mutate(known)} data-testid="button-attach-known-client">
          <UserPlus /> Rattacher à la fiche de {known.firstName} {known.lastName}
        </Button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!google && (appt.clientFirstName || appt.clientLastName) && (
            <Button size="sm" variant="outline" className="bg-card" disabled={attachMut.isPending} onClick={() => attachMut.mutate(undefined)} data-testid="button-create-client-file">
              <UserPlus /> Créer sa fiche
            </Button>
          )}
          {clients.length > 0 && (
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-2 [&_[role=combobox]]:bg-card">
              <ClientCombobox clients={clients} value={chosen} onChange={setChosen} emptyLabel="Choisir une fiche" />
              <Button size="sm" variant="outline" className="shrink-0 bg-card" disabled={!chosen || attachMut.isPending}
                onClick={() => attachMut.mutate(clients.find((c) => String(c.id) === chosen))} data-testid="button-attach-client">
                Rattacher
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AppointmentDetails({ appt, cats, clients, onClose, onEdit, onRequestChange }: {
  appt: Appointment;
  cats: AppointmentCategory[];
  clients: Client[];
  onClose: () => void;
  onEdit: () => void;
  onRequestChange: (r: ChangeRequest) => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [resend, setResend] = useState(false);
  const decision = useBookingDecision(onClose);

  const cat = cats.find((c) => c.id === appt.categoryId);
  const client = clients.find((c) => c.id === appt.clientId);
  const email = client?.email || appt.clientEmail;
  const phone = client?.phone || appt.clientPhone;
  const google = appt.source === "google";
  const pending = appt.status === "pending";
  const blocked = appt.status === "blocked";
  const now = Date.now();
  const minutes = Math.round((appt.endAt - appt.startAt) / 60000);
  const payment = appointmentPayment(appt, cat ? cat.priceCents : null);
  const place = appointmentPlace(appt.location || cat?.location, user ?? {}, "praticienne");
  const name = nomRdv(appt);

  const completeMut = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `/api/appointments/${appt.id}`, { status: "completed" })).json(),
    onSuccess: (r: { autoInvoice?: "created" | "failed" }) => {
      refreshAppointments();
      invalidateBilling();
      toast(r.autoInvoice === "failed"
        ? { title: "Consultation terminée, mais facture non créée", description: "Utilisez « Créer une facture » dans la fenêtre du rendez-vous.", variant: "destructive" }
        : { title: "Consultation terminée", description: r.autoInvoice === "created" ? "Sa facture est prête en brouillon." : undefined, variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Rendez-vous non modifié", description: e.message, variant: "destructive" }),
  });

  const reminderMut = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/appointments/${appt.id}/send-reminder`),
    onSuccess: () => { refreshAppointments(); toast({ title: `Rappel envoyé à ${email}`, variant: "success" }); },
    onError: (e: Error) => toast({ title: "Rappel non envoyé", description: e.message, variant: "destructive" }),
    onSettled: () => setResend(false),
  });

  const deleteMut = useMutation({
    mutationFn: async (notifyClient: boolean) => (await apiRequest("DELETE", `/api/appointments/${appt.id}`, { notifyClient })).json(),
    onSuccess: (r: { kept?: boolean; googlePending?: boolean; clientNotified?: boolean }) => {
      refreshAppointments();
      toast({
        title: r.kept || r.googlePending ? "Rendez-vous annulé" : "Rendez-vous supprimé",
        description: [
          r.kept && "Sa note de consultation est conservée.",
          r.googlePending && "Google ne répond pas : l'événement en partira au prochain passage, dans le quart d'heure.",
          noticeText(r.clientNotified),
        ].filter(Boolean).join(" ") || undefined,
        variant: r.clientNotified === false ? "destructive" : "success",
      });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Suppression impossible", description: e.message, variant: "destructive" }),
  });

  return (
    <>
      <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent data-testid="dialog-appointment">
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">
              {appt.clientId ? (
                <Link href={`/app/clients/${appt.clientId}`} className="relative inline-block rounded-sm underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2.5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="link-appointment-client">{name}</Link>
              ) : name}
            </DialogTitle>
            <DialogDescription className="first-letter:uppercase">
              {isAllDay(appt) ? `${formatJourCabinet(appt.startAt)}, toute la journée` : `${formatDateHeureCabinet(appt.startAt)} · ${durationLabel(minutes)}`}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge domain="appointment" status={appt.status} label={pending ? "À valider" : undefined} />
            {pending && <PendingExpiry appt={appt} />}
            {appt.status === "confirmed" && appt.clientConfirmedAt ? <span>Présence confirmée par la cliente</span> : null}
            {appt.status === "cancelled" && appt.clientCancelledAt ? <span>Annulé par la cliente</span> : null}
          </div>

          <dl className="space-y-2 text-sm tactile:space-y-4">
            {!google && !blocked && (
              <Row label="Prestation">{cat ? `${cat.name} · ${formatTarif(cat.priceCents)}` : "Sans prestation"}</Row>
            )}
            {phone && <Row label="Téléphone"><a className={`${LINK} after:!-bottom-2 after:!-top-4`} href={telHref(phone)} data-testid="link-appointment-phone">{phone}</a></Row>}
            {email && <Row label="E-mail"><a className={LINK} href={`mailto:${email}`} data-testid="link-appointment-email">{email}</a></Row>}
            {(appt.location || (!google && !blocked)) && <Row label="Lieu">{google ? appt.location : place.label}</Row>}
            {appt.googleMeetLink ? (
              <Row label="Lien visio">
                <a href={appt.googleMeetLink} target="_blank" rel="noreferrer" className={LINK} data-testid="link-meet"><Video className="mr-1.5 inline h-4 w-4" aria-hidden="true" />{appt.googleMeetLink}</a>
              </Row>
            ) : place.kind === "visio" && !google && !blocked && appt.startAt > now && (
              <Row label="Lien visio"><span className="text-amber-800 dark:text-amber-300">Pas encore de lien : ajoutez-le avec « Modifier », puis envoyez-le à votre cliente.</span></Row>
            )}
            {!google && !blocked && !pending && (
              <Row label="Paiement">{payment.label}{payment.kind === "paid" && payment.paidCents ? ` · ${formatPrice(payment.paidCents)}` : ""}{payment.dueCents && payment.kind !== "unpaid" ? ` · reste ${formatPrice(payment.dueCents)}` : ""}</Row>
            )}
            {appt.reminderSentAt && <Row label="Rappel">Envoyé le {formatDateHeureCabinet(appt.reminderSentAt)}</Row>}
            {appt.notesBefore && <Row label="Notes"><span className="whitespace-pre-line">{appt.notesBefore}</span></Row>}
          </dl>

          {google && <p className="text-sm text-muted-foreground">Importé de Google Agenda : déplacez-le ou supprimez-le dans Google.</p>}
          {!appt.clientId && !pending && appt.status !== "cancelled" && (google || !blocked) && <AttachClient appt={appt} clients={clients} />}

          {pending ? (
            <div className={ACTIONS}>
              <Button disabled={decision.pending} onClick={() => decision.accept(appt)} data-testid="button-accept-appointment"><Check /> Accepter</Button>
              <Button variant="outline" disabled={decision.pending} onClick={() => decision.refuse(appt)} data-testid="button-refuse-appointment"><X /> Refuser</Button>
              <Button variant="ghost" onClick={onEdit} data-testid="button-edit-appointment"><Pencil /> Modifier</Button>
            </div>
          ) : (
            <div className={ACTIONS}>
              {appt.clientId && (
                <PaidAction feature="La note de consultation" label="Note de consultation" className="max-sm:!basis-full" data-testid="button-open-note">
                  <Button asChild className="max-sm:!basis-full" data-testid="button-open-note"><Link href={`/app/notes/${appt.id}`}><FileText /> Note de consultation</Link></Button>
                </PaidAction>
              )}
              {!blocked && appt.status === "confirmed" && appt.endAt <= now && (
                <Button variant="outline" disabled={completeMut.isPending} onClick={() => completeMut.mutate()} data-testid="button-complete-appointment"><CircleCheck /> Marquer terminé</Button>
              )}
              {!google && <Button variant="outline" onClick={onEdit} data-testid="button-edit-appointment"><Pencil /> Modifier</Button>}
              {!google && !blocked && appt.status !== "cancelled" && (
                <PaidAction feature="La facturation" label="Créer une facture" data-testid="button-create-invoice">
                  <Button asChild variant="outline" data-testid="button-create-invoice"><Link href={`/app/invoices/new?fromAppointment=${appt.id}`}><Receipt /> Créer une facture</Link></Button>
                </PaidAction>
              )}
              {email && appt.status === "confirmed" && appt.startAt > now && (
                <Button variant="outline" disabled={reminderMut.isPending} onClick={() => (appt.reminderSent ? setResend(true) : reminderMut.mutate())} data-testid={`button-send-reminder-${appt.id}`}>
                  <Send /> {reminderMut.isPending ? "Envoi…" : appt.reminderSent ? "Renvoyer le rappel" : "Envoyer le rappel"}
                </Button>
              )}
            </div>
          )}

          {!google && !pending && (
            <div className="-mx-3 -mb-2 flex flex-wrap justify-between">
              <Button
                variant="ghost"
                className="text-destructive"
                disabled={deleteMut.isPending}
                onClick={() => onRequestChange({
                  title: blocked ? "Supprimer ce blocage ?" : `Supprimer le rendez-vous de ${name} ?`,
                  description: "Il est aussi retiré de Google Agenda s'il y figure. Une note de consultation déjà écrite est conservée\u00a0: le rendez-vous est alors annulé au lieu d'être effacé."
                    + (blocked || appt.status === "cancelled" ? "" : " Pour garder une trace, choisissez plutôt «\u00a0Modifier\u00a0», puis le statut «\u00a0Annulé\u00a0»."),
                  confirmLabel: "Supprimer",
                  destructive: true,
                  notice: appt.status !== "cancelled" && noticePossible(appt),
                  email,
                  onConfirm: (notifyClient) => deleteMut.mutate(notifyClient),
                })}
                data-testid="button-delete-appointment"
              >
                <Trash2 /> {deleteMut.isPending ? "Suppression…" : "Supprimer"}
              </Button>
              {!blocked && appt.status !== "cancelled" && (
                <Button asChild variant="ghost"><a href={`/api/appointments/${appt.id}/ics`} download={`rdv-${appt.id}.ics`} data-testid="button-ics"><CalendarArrowDown /> Exporter (.ics)</a></Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={resend} onOpenChange={setResend}>
        <DialogContent data-testid="dialog-resend-reminder">
          <DialogHeader>
            <DialogTitle>Renvoyer le rappel ?</DialogTitle>
            <DialogDescription>
              Il est déjà parti{appt.reminderSentAt ? ` le ${formatDateHeureCabinet(appt.reminderSentAt)}` : ""}. Un nouvel e-mail sera envoyé à {email}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResend(false)}>Annuler</Button>
            <Button disabled={reminderMut.isPending} onClick={() => reminderMut.mutate()} data-testid="button-confirm-resend"><Mail /> {reminderMut.isPending ? "Envoi…" : "Renvoyer"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {decision.dialog}
    </>
  );
}
