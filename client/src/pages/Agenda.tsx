import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Calendar, CalendarPlus, Check, Copy, Plus, RefreshCw } from "lucide-react";
import type { View } from "react-big-calendar";
import type { Appointment, AppointmentCategory, AvailabilitySlot, Client } from "@shared/schema";
import { noticePossible } from "@shared/booking";
import { AppLayout } from "@/components/AppLayout";
import { AgendaCalendar } from "@/components/agenda/AgendaCalendar";
import { AppointmentDetails } from "@/components/agenda/AppointmentDetails";
import { AppointmentForm, type FormTarget } from "@/components/agenda/AppointmentForm";
import { ConfirmChange, noticeText, type ChangeRequest } from "@/components/agenda/NotifyClient";
import { EmptyState } from "@/components/EmptyState";
import { GoogleStatusBanner, useGoogleStatus } from "@/components/GoogleStatusBanner";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Notice } from "@/components/Notice";
import { PageHeader } from "@/components/PageHeader";
import { PendingBookings, refreshAppointments } from "@/components/PendingBookings";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopyBookingLink } from "@/hooks/use-copy";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apparenceRdv, nomRdv } from "@/lib/agenda";
import { dateKey, nextQuarter, rangeAround, timeKey, toCalendar } from "@/lib/agenda-time";
import { useAuth } from "@/lib/auth";
import { formatDateHeureCabinet, fuseauDifferentDuCabinet, plural } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { consumeIntent } from "@/lib/url-intent";
import { format } from "date-fns";

/** Une réservation en ligne arrive à tout moment : l'agenda resté ouvert la montre dans la minute. */
const FRESH = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const;

function ColorLegend({ showGoogle }: { showGoogle: boolean }) {
  return (
    <details className="mb-4 text-sm" data-testid="agenda-color-legend">
      <summary className="inline-flex cursor-pointer items-center font-semibold text-primary tactile:min-h-11">Comprendre les couleurs</summary>
      <ul className="mt-2 space-y-1.5 text-muted-foreground">
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full bg-primary" />
          La couleur est celle de la prestation, choisie dans Prestations.
        </li>
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full border border-dashed border-primary" />
          Bord pointillé : demande à valider.
        </li>
        <li className="flex items-center gap-2">
          <Check className="h-3 w-3 shrink-0" strokeWidth={3} aria-hidden="true" />
          Coche : la cliente a confirmé sa présence.
        </li>
        {showGoogle && (
          <li className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-foreground/25" style={{ backgroundColor: apparenceRdv({ source: "google" }, []).fond }} />
            Gris : importé de Google Agenda, à modifier dans Google.
          </li>
        )}
      </ul>
    </details>
  );
}

export default function Agenda() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const copyLink = useCopyBookingLink(user?.slug);
  const phone = useIsMobile();

  const [date, setDate] = useState(() => toCalendar(Date.now()));
  // Tant que la praticienne n'a pas choisi : la liste sur téléphone, la semaine sur ordinateur.
  const [chosenView, setView] = useState<View | null>(null);
  const view = chosenView ?? (phone ? "agenda" : "week");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState<{ key: number; target: FormTarget } | null>(null);
  const [change, setChange] = useState<ChangeRequest | null>(null);
  const formKey = useRef(0);

  const openForm = (target: FormTarget) => setForm({ key: ++formKey.current, target });
  const openNew = (clientId?: number | null) => {
    const start = nextQuarter(Date.now());
    openForm({ mode: "create", date: dateKey(start), time: timeKey(start), clientId });
  };

  // Raccourcis : « nouveau rendez-vous », éventuellement pour une cliente, ou « ouvrir ce rendez-vous ».
  const goToAppointment = useRef(false);
  useEffect(() => {
    const intent = consumeIntent();
    if (intent.isNew) openNew(intent.client);
    else if (intent.id) { goToAppointment.current = true; setSelectedId(intent.id); }
    // Une seule fois, à l'arrivée sur la page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const range = rangeAround(date);
  const apptsQuery = useQuery<Appointment[]>({
    queryKey: ["/api/appointments", { from: range.from, to: range.to }],
    queryFn: async () => (await apiRequest("GET", `/api/appointments?from=${range.from}&to=${range.to}`)).json(),
    placeholderData: keepPreviousData,
    ...FRESH,
  });
  const catsQuery = useQuery<AppointmentCategory[]>({ queryKey: ["/api/categories"] });
  const slotsQuery = useQuery<AvailabilitySlot[]>({ queryKey: ["/api/availability"] });
  const clientsQuery = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const { data: google } = useGoogleStatus();
  const appts = useMemo(() => apptsQuery.data ?? [], [apptsQuery.data]);
  const cats = useMemo(() => catsQuery.data ?? [], [catsQuery.data]);
  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data]);
  const clients = clientsQuery.data ?? [];

  // La fiche ouverte suit les données fraîches, et s'ouvre aussi hors de la période affichée.
  const detail = useQuery<Appointment>({ queryKey: ["/api/appointments", selectedId], enabled: selectedId !== null });
  const selected = selectedId === null ? null : detail.data ?? appts.find((a) => a.id === selectedId) ?? null;
  useEffect(() => {
    if (!goToAppointment.current || selectedId === null) return;
    if (detail.data) { goToAppointment.current = false; setDate(toCalendar(detail.data.startAt)); }
    else if (detail.isError) {
      goToAppointment.current = false;
      setSelectedId(null);
      toast({ title: "Ce rendez-vous n'existe plus", variant: "destructive" });
    }
  }, [detail.data, detail.isError, selectedId, toast]);

  const importMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/google/sync-import", {})).json(),
    onSuccess: ({ created = 0, updated = 0, deleted = 0 }: { created?: number; updated?: number; deleted?: number }) => {
      refreshAppointments();
      toast({
        title: "Google Agenda synchronisé",
        description: created || updated || deleted
          ? [created && plural(created, "ajouté"), updated && plural(updated, "modifié"), deleted && plural(deleted, "retiré")].filter(Boolean).join(", ")
          : "Rien de nouveau.",
        variant: "success",
      });
    },
    onError: (e: Error) => toast({ title: "Synchronisation impossible", description: e.message, variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/google/status"] }),
  });

  const moveMut = useMutation({
    mutationFn: async ({ appt, startAt, ...rest }: { appt: Appointment; startAt: number; notifyClient: boolean; force?: boolean }) =>
      (await apiRequest("PATCH", `/api/appointments/${appt.id}`, { startAt, endAt: startAt + (appt.endAt - appt.startAt), ...rest })).json(),
    onSuccess: (r: { clientNotified?: boolean }, { startAt, appt }) => {
      refreshAppointments();
      toast({
        title: `Rendez-vous déplacé au ${formatDateHeureCabinet(startAt)}`,
        description: noticeText(r.clientNotified) ?? (noticePossible({ ...appt, startAt }) ? "La cliente n'est pas prévenue automatiquement." : undefined),
        variant: r.clientNotified === false ? "destructive" : "success",
      });
    },
    onError: async (e: Error & { status?: number }, vars) => {
      if (e.status === 409) {
        if (await confirm({ title: "Ce créneau est déjà pris", description: `${e.message} Déplacer quand même ?`, confirmLabel: "Déplacer quand même" })) moveMut.mutate({ ...vars, force: true });
        return;
      }
      toast({ title: "Déplacement impossible", description: e.message, variant: "destructive" });
    },
  });

  // Un glissement se fait vite par accident : on relit l'ancien et le nouvel horaire avant d'écrire.
  const askMove = (appt: Appointment, startAt: number) => setChange({
    title: `Déplacer le rendez-vous de ${nomRdv(appt)} ?`,
    description: `Du ${formatDateHeureCabinet(appt.startAt)} au ${formatDateHeureCabinet(startAt)}.`,
    confirmLabel: "Déplacer",
    notice: noticePossible({ ...appt, startAt }),
    email: clients.find((c) => c.id === appt.clientId)?.email || appt.clientEmail,
    onConfirm: (notifyClient) => moveMut.mutate({ appt, startAt, notifyClient }),
  });

  const failed = (apptsQuery.isError && !apptsQuery.data && apptsQuery) || (catsQuery.isError && !catsQuery.data && catsQuery) || null;
  // Les horaires décident de l'heure en haut de la grille, posée une seule fois à l'ouverture.
  const loading = !apptsQuery.data || !catsQuery.data || slotsQuery.isPending;

  return (
    <AppLayout wide>
      <PageHeader
        title="Agenda"
        icon={Calendar}
        actions={
          <>
            {google?.configured && google.connected && (
              <Button variant="outline" onClick={() => importMut.mutate()} disabled={importMut.isPending} className="flex-1 sm:flex-none" data-testid="button-sync-google-agenda">
                <RefreshCw className={importMut.isPending ? "animate-spin" : ""} />
                {importMut.isPending ? "Synchronisation…" : "Synchroniser Google"}
              </Button>
            )}
            <Button onClick={() => openNew()} className="order-first basis-full sm:order-none sm:basis-auto" data-testid="button-new-appointment"><Plus /> Nouveau rendez-vous</Button>
          </>
        }
      />

      <PendingBookings />
      <GoogleStatusBanner />
      {fuseauDifferentDuCabinet() && (
        <p className="mb-4 rounded-md bg-muted px-4 py-3 text-sm" data-testid="text-agenda-timezone">
          Les heures de l'agenda sont celles de Paris, comme dans les e-mails et sur votre page de réservation. Votre appareil est sur un autre fuseau.
        </p>
      )}

      {failed ? (
        <LoadError what="votre agenda" error={failed.error} onRetry={failed.refetch} />
      ) : loading ? (
        <Loading variant="list" count={6} label="Chargement de l'agenda…" />
      ) : (
        <>
          {view !== "agenda" && appts.every((a) => a.status === "cancelled") && (
            <Notice
              className="mb-4" icon={CalendarPlus} testid="notice-empty-grid"
              action={copyLink && <Button variant="outline" size="sm" onClick={() => void copyLink()} data-testid="button-grid-copy-link"><Copy /> Copier mon lien</Button>}
            >
              Aucun rendez-vous pour l'instant. Choisissez une case pour en ajouter un{copyLink && ", ou envoyez votre lien de réservation"}.
            </Notice>
          )}
          <AgendaCalendar
            appts={appts}
            cats={cats}
            slots={slots}
            view={view}
            onView={setView}
            date={date}
            onDate={setDate}
            phone={phone}
            onOpen={setSelectedId}
            onNew={(day, time) => openForm({ mode: "create", date: format(day, "yyyy-MM-dd"), time })}
            onMove={askMove}
            empty={
              <EmptyState
                card={false}
                icon={CalendarPlus}
                title="Aucun rendez-vous sur cette période"
                description="Ajoutez-en un, ou envoyez votre lien : vos clientes réservent elles-mêmes."
                testid="empty-agenda"
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="outline" onClick={() => openNew()} data-testid="button-empty-new-appointment"><Plus /> Nouveau rendez-vous</Button>
                    {copyLink && <Button variant="outline" onClick={() => void copyLink()} data-testid="button-empty-copy-link"><Copy /> Copier mon lien</Button>}
                  </div>
                }
              />
            }
          />
          <div className="mt-4"><ColorLegend showGoogle={!!google?.connected || appts.some((a) => a.source === "google")} /></div>
        </>
      )}

      {selected && (
        <AppointmentDetails
          key={selected.id}
          appt={selected}
          cats={cats}
          clients={clients}
          onClose={() => setSelectedId(null)}
          onEdit={() => { openForm({ mode: "edit", appt: selected }); setSelectedId(null); }}
          onRequestChange={setChange}
        />
      )}
      {form && !loading && (
        <AppointmentForm key={form.key} target={form.target} cats={cats} clients={clients} onClose={() => setForm(null)} />
      )}
      <ConfirmChange request={change} onClose={() => setChange(null)} />
    </AppLayout>
  );
}
