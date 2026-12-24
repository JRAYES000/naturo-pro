/**
 * Gestion d'un rendez-vous par la cliente, sans compte : /#/manage/:token (lien reçu par e-mail).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar, CalendarClock, CalendarX, Check, ChevronLeft, ChevronRight, CloudOff, Euro, Loader2, MapPin, User, Video, XCircle,
} from "lucide-react";
import type { AppointmentPlace } from "@shared/appointment-place";
import type { AppointmentPayment } from "@shared/appointment-payment";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { civilDate, DayGrid, SlotGrid, TimezoneNotice } from "@/components/BookingSlots";
import { LoadError } from "@/components/LoadError";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PublicMessage } from "@/components/PublicMessage";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/hooks/use-toast";
import { brandThemeVars } from "@/lib/brand-theme";
import { durationLabel, formatDateHeureCabinet, formatPrice } from "@/lib/format";
import { retryTransient } from "@/lib/public-data";
import { apiRequest } from "@/lib/queryClient";

interface ManageData {
  appointment: {
    id: number;
    startAt: number;
    endAt: number;
    duration: number;
    categoryName: string | null;
    status: string;
    cancelledBy: "client" | "practitioner" | null;
    place: AppointmentPlace;
    meetLink: string | null;
    payment: AppointmentPayment;
    practitionerName: string | null;
    practitionerSlug: string | null;
    practitionerPhotoUrl: string | null;
    practitionerEmail: string | null;
    primaryColor: string | null;
    accentColor: string | null;
  };
  canCancel: boolean;
  canReschedule: boolean;
  cancelNoticeHours: number;
  requiresApproval: boolean;
  maxDaysAhead: number | null;
}

/** « 2026-12-28 », à la date du poste : passer par l'UTC décalait la semaine d'un jour. */
const dayKey = (d: Date) => d.toLocaleDateString("sv-SE");
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function ManageSkeleton() {
  return (
    <div className="leaf-bg min-h-screen" aria-busy="true" aria-label="Chargement du rendez-vous">
      <div className="border-b border-border bg-background">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </div>
      </div>
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-52 rounded-lg" />
        <Skeleton className="h-12 rounded-md" />
      </div>
    </div>
  );
}

// ─── Choix d'un nouveau créneau, semaine par semaine ─────────────────────────

function ManageSlotPicker({ token, horizonDays, onSelect }: { token: string; horizonDays: number; onSelect: (ms: number) => void }) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const hours = useRef<HTMLDivElement>(null);

  const from = addDays(new Date(), weekOffset * 7);
  const to = addDays(from, 6);
  const hasNext = (weekOffset + 1) * 7 < horizonDays;

  const { data, isLoading, error, refetch } = useQuery<{ slotsByDay: Record<string, string[]> }>({
    queryKey: ["/api/public/manage", token, "slots", dayKey(from)],
    queryFn: async () => (await apiRequest("GET", `/api/public/manage/${token}/slots?from=${dayKey(from)}&to=${dayKey(to)}`)).json(),
    retry: retryTransient,
  });
  const slotsByDay = data?.slotsByDay ?? {};
  const days = Object.keys(slotsByDay).sort();
  const slots = (selectedDay && slotsByDay[selectedDay]) || [];

  // Les heures s'ouvrent sous la grille, souvent hors de l'écran d'un téléphone.
  useEffect(() => {
    if (!selectedDay) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    hours.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [selectedDay]);

  const move = (delta: number) => { setWeekOffset((w) => w + delta); setSelectedDay(null); };
  const short = (d: Date, year?: boolean) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: year ? "numeric" : undefined });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="icon" onClick={() => move(-1)} disabled={weekOffset === 0} aria-label="Semaine précédente" data-testid="button-previous-week">
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="text-center text-sm font-semibold" aria-live="polite">Du {short(from)} au {short(to, true)}</span>
        <Button variant="outline" size="icon" onClick={() => move(1)} disabled={!hasNext} aria-label="Semaine suivante" data-testid="button-next-week">
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true" aria-label="Chargement des créneaux">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-lg" />)}
        </div>
      ) : !data ? (
        <LoadError what="les créneaux" error={error} onRetry={refetch} />
      ) : days.length === 0 ? (
        <div className="card-naturo py-8 text-center" data-testid="text-empty-week">
          <p className="font-bold text-heading">Aucun créneau libre cette semaine</p>
          {hasNext && <Button className="mt-4" onClick={() => move(1)} data-testid="button-see-next-week">Voir la semaine suivante</Button>}
        </div>
      ) : (
        <DayGrid days={days} slotsByDay={slotsByDay} selected={selectedDay} onSelect={(d) => setSelectedDay(selectedDay === d ? null : d)} />
      )}

      {selectedDay && slots.length > 0 && (
        <div ref={hours} className="space-y-3 pt-2">
          <h2 className="text-lg">Le {civilDate(selectedDay).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</h2>
          <TimezoneNotice at={slots[0]} testid="text-timezone-notice-manage" />
          <SlotGrid slots={slots} testid={(iso) => `slot-${new Date(iso).getTime()}`} onSelect={(iso) => onSelect(new Date(iso).getTime())} />
        </div>
      )}
    </div>
  );
}

function Line({ icon: Icon, children, testid }: { icon: typeof Calendar; children: ReactNode; testid?: string }) {
  return (
    <li className="flex items-start gap-3">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 [overflow-wrap:anywhere]" data-testid={testid}>{children}</div>
    </li>
  );
}

const linkButton = (href: string, label: ReactNode, variant: "default" | "outline" = "default", testid?: string) => (
  <Button asChild size="lg" variant={variant} data-testid={testid}><Link href={href}>{label}</Link></Button>
);

export default function BookingManage() {
  const { token = "" } = useParams<{ token: string }>();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<"main" | "reschedule" | "moved">("main");
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [slotMs, setSlotMs] = useState<number | null>(null);

  const queryKey = ["/api/public/manage", token];
  const { data, isLoading, error, refetch } = useQuery<ManageData>({
    queryKey,
    queryFn: async () => (await apiRequest("GET", `/api/public/manage/${token}`)).json(),
    retry: retryTransient,
    enabled: !!token,
  });

  /** Refus du serveur : l'écran se remet à jour, le bouton refusé disparaît. */
  const refused = (title: string) => (e: Error) => {
    toast({ title, description: e.message, variant: "destructive" });
    void queryClient.invalidateQueries({ queryKey });
  };

  const cancelMutation = useMutation({
    mutationFn: () => apiRequest("POST", `/api/public/manage/${token}/cancel`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: refused("Annulation impossible"),
    onSettled: () => setShowCancelDialog(false),
  });

  const rescheduleMutation = useMutation({
    mutationFn: async (newStartMs: number) => (await apiRequest("POST", `/api/public/manage/${token}/reschedule`, { newStartMs })).json(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      setSlotMs(null);
      setStep("moved");
    },
    onError: (e: Error & { code?: string }) => {
      setSlotMs(null);
      refused(e.code === "SLOT_TAKEN" ? "Ce créneau n'est plus libre" : "Report impossible")(e);
      if (e.code && e.code !== "SLOT_TAKEN") setStep("main");
    },
  });

  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  if (isLoading) return <ManageSkeleton />;

  if (!data) {
    const { status, body, message } = (error ?? {}) as { status?: number; body?: any; message?: string };
    if (status === 410) {
      return (
        <PublicMessage
          icon={CalendarClock} title="Ce rendez-vous est passé" testid="manage-page-past"
          action={body?.practitionerSlug
            ? linkButton(`/p/${body.practitionerSlug}/book`, "Reprendre rendez-vous", "default", "button-book-again")
            : linkButton("/", "Aller à l'accueil", "outline")}
        >
          {body?.startAt && <p>Il était prévu le {formatDateHeureCabinet(body.startAt)}{body.practitionerName ? `, avec ${body.practitionerName}` : ""}.</p>}
        </PublicMessage>
      );
    }
    if (status === 404 || !token) {
      return (
        <PublicMessage
          icon={CalendarX} title="Ce lien n'est pas valable" testid="manage-page-error"
          action={linkButton("/", "Aller à l'accueil", "outline", "button-go-home")}
        >
          <p>Vérifiez que l'adresse est complète, ou ouvrez le dernier e-mail reçu de votre praticienne.</p>
        </PublicMessage>
      );
    }
    return (
      <PublicMessage
        icon={CloudOff} title="Impossible de charger votre rendez-vous" testid="manage-page-error"
        action={<Button size="lg" onClick={() => void refetch()} data-testid="button-retry-load">Réessayer</Button>}
      >
        <p>{message || "Vérifiez votre connexion, puis réessayez."}</p>
      </PublicMessage>
    );
  }

  const { appointment: appt, canCancel, canReschedule, cancelNoticeHours } = data;
  const theme = brandThemeVars(appt.primaryColor, appt.accentColor);
  const practitioner = appt.practitionerName || "Votre praticienne";
  const page = appt.practitionerSlug ? `/p/${appt.practitionerSlug}` : null;
  const date = formatDateHeureCabinet(appt.startAt);
  const deposit = appt.payment.paidCents;
  const pending = appt.status === "pending";

  if (appt.status === "cancelled") {
    return (
      <PublicMessage
        icon={CalendarX} style={theme} title={appt.cancelledBy === "client" ? "Votre rendez-vous est annulé" : "Ce rendez-vous n'est plus prévu"} testid="manage-page-cancelled"
        action={page && (
          <>
            {linkButton(`${page}/book`, "Reprendre rendez-vous", "default", "button-book-again")}
            {linkButton(page, `Voir la page de ${practitioner}`, "outline")}
          </>
        )}
      >
        <p className="text-foreground" data-testid="text-rdv-date">
          {appt.categoryName && <strong className="block">{appt.categoryName}</strong>}
          <span className="block first-letter:uppercase">{date}</span>
        </p>
        <p>
          {appt.cancelledBy === "client"
            ? `${practitioner} a été prévenue.`
            : `${practitioner} l'a annulé ou n'a pas pu accepter votre demande.`}
        </p>
        {deposit > 0 && (
          <p data-testid="text-deposit">Vous aviez versé {formatPrice(deposit)}. Pour savoir ce que devient cette somme, contactez {practitioner}.</p>
        )}
      </PublicMessage>
    );
  }

  if (step === "moved") {
    return (
      <PublicMessage
        icon={Check} style={theme} title={pending ? "Demande déplacée" : "Rendez-vous déplacé"} testid="manage-page-moved"
        action={
          <>
            <Button size="lg" onClick={() => setStep("main")} data-testid="button-manage-new">Voir mon rendez-vous</Button>
            {page && linkButton(page, `Voir la page de ${practitioner}`, "outline")}
          </>
        }
      >
        <p className="font-bold text-foreground first-letter:uppercase" data-testid="text-new-date">{date}</p>
        <p>
          {pending
            ? `${practitioner} doit encore accepter ce nouvel horaire : elle vous répond par e-mail sous 48 h. L'ancien créneau n'est plus retenu.`
            : "Une confirmation vous est envoyée par e-mail."}
        </p>
      </PublicMessage>
    );
  }

  const header = (
    <PractitionerHeader name={practitioner} photoUrl={appt.practitionerPhotoUrl} href={page ?? undefined} className="max-w-2xl" />
  );

  if (step === "reschedule") {
    return (
      <div className="leaf-bg min-h-screen" style={theme}>
        {header}
        <main className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
          <Button variant="ghost" className="-ml-3 mb-2 px-3 text-muted-foreground" onClick={() => setStep("main")} data-testid="button-back-main">
            <ChevronLeft aria-hidden="true" /> Mon rendez-vous
          </Button>
          <h1 className="text-2xl text-heading">Choisissez un nouveau créneau</h1>
          <p className="mb-6 mt-1 text-muted-foreground">Aujourd'hui prévu le {date}, {durationLabel(appt.duration)}.</p>
          <ManageSlotPicker token={token} horizonDays={data.maxDaysAhead || 365} onSelect={setSlotMs} />
        </main>

        <Dialog open={slotMs !== null} onOpenChange={(open) => { if (!open && !rescheduleMutation.isPending) setSlotMs(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Déplacer le rendez-vous ?</DialogTitle>
              <DialogDescription>
                {data.requiresApproval || pending
                  ? `${practitioner} devra accepter ce nouvel horaire. Le créneau actuel sera libéré tout de suite.`
                  : "Le créneau actuel sera libéré."}
              </DialogDescription>
            </DialogHeader>
            {slotMs !== null && (
              <p className="rounded-lg bg-secondary/50 p-4 text-center font-bold first-letter:uppercase" data-testid="text-new-slot">{formatDateHeureCabinet(slotMs)}</p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setSlotMs(null)} disabled={rescheduleMutation.isPending}>Changer de créneau</Button>
              <Button
                onClick={() => slotMs !== null && rescheduleMutation.mutate(slotMs)}
                disabled={rescheduleMutation.isPending} data-testid="button-confirm-reschedule"
              >
                {rescheduleMutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />} Confirmer le report
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  const deadline = cancelNoticeHours > 0 ? formatDateHeureCabinet(appt.startAt - cancelNoticeHours * 3600000) : null;
  const contact = appt.practitionerEmail
    ? <a href={`mailto:${appt.practitionerEmail}`} className="font-semibold text-primary underline underline-offset-2" data-testid="link-contact">{appt.practitionerEmail}</a>
    : practitioner;

  return (
    <div className="leaf-bg min-h-screen" style={theme}>
      {header}
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl text-heading">Votre rendez-vous</h1>
          <StatusBadge domain="appointment" status={appt.status} />
        </div>
        {pending && (
          <p className="text-muted-foreground" data-testid="text-pending">{practitioner} n'a pas encore répondu. Vous recevrez un e-mail dès sa réponse.</p>
        )}

        <section className="card-naturo">
          <h2 className="mb-4 text-lg">{appt.categoryName || "Rendez-vous"}</h2>
          <ul className="space-y-3">
            <Line icon={Calendar} testid="text-rdv-date">
              <span className="block font-semibold first-letter:uppercase">{date}</span>
              <span className="text-sm text-muted-foreground">{durationLabel(appt.duration)}</span>
            </Line>
            <Line icon={User}>{practitioner}</Line>
            <Line icon={MapPin} testid="text-rdv-place">{appt.place.label}</Line>
            {appt.place.kind === "visio" && !pending && (
              <Line icon={Video} testid="text-rdv-visio">
                {appt.meetLink
                  ? <a href={appt.meetLink} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-2">Rejoindre la séance</a>
                  : "Le lien vous sera envoyé par e-mail."}
              </Line>
            )}
            {deposit > 0 && <Line icon={Euro} testid="text-deposit">{appt.payment.label}</Line>}
          </ul>
        </section>

        {canCancel || canReschedule ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row">
              {canReschedule && (
                <Button size="lg" className="sm:flex-1" onClick={() => setStep("reschedule")} data-testid="button-reschedule-rdv">
                  <CalendarClock aria-hidden="true" /> Changer de date
                </Button>
              )}
              {canCancel && (
                <Button size="lg" variant="outline" className="text-destructive sm:flex-1" onClick={() => setShowCancelDialog(true)} data-testid="button-cancel-rdv">
                  <XCircle aria-hidden="true" /> Annuler le rendez-vous
                </Button>
              )}
            </div>
            {!canReschedule && <p className="text-sm text-muted-foreground">Pour changer de date, contactez {contact}.</p>}
            {deadline && <p className="text-sm text-muted-foreground" data-testid="text-deadline">Annulation et changement de date possibles jusqu'au {deadline}.</p>}
          </div>
        ) : (
          <p className="rounded-lg bg-secondary/50 p-4 text-sm" data-testid="text-too-late">
            L'annulation et le changement de date en ligne ne sont plus possibles moins de {cancelNoticeHours}&nbsp;h avant le rendez-vous. Contactez {contact}.
          </p>
        )}
      </main>

      <Dialog open={showCancelDialog} onOpenChange={(open) => { if (!cancelMutation.isPending) setShowCancelDialog(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Annuler le rendez-vous ?</DialogTitle>
            <DialogDescription>{practitioner} sera prévenue et le créneau sera libéré.</DialogDescription>
          </DialogHeader>
          <p className="rounded-lg bg-secondary/50 p-4 text-center">
            {appt.categoryName && <strong className="block">{appt.categoryName}</strong>}
            <span className="block first-letter:uppercase">{date}</span>
          </p>
          {deposit > 0 && (
            <p className="text-sm" data-testid="text-cancel-deposit">Vous avez versé {formatPrice(deposit)}. Pour savoir ce que devient cette somme, contactez {practitioner}.</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCancelDialog(false)} disabled={cancelMutation.isPending}>Garder le rendez-vous</Button>
            <Button variant="destructive" onClick={() => cancelMutation.mutate()} disabled={cancelMutation.isPending} data-testid="button-confirm-cancel">
              {cancelMutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />} Confirmer l'annulation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
