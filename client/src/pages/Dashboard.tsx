import { useQuery, useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import {
  Calendar, Users, Tag, Globe, ArrowRight, CheckCircle2, StickyNote, Megaphone, ListChecks, Circle, X, Download,
  Plus, UserPlus, FileText, Link2, Video, MapPin, Clock, AlertCircle, FileWarning, Check, TrendingUp, TrendingDown, NotebookPen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { StatBand, StatCell, StatCellSkeleton } from "@/components/StatBand";
import { EmptyState } from "@/components/EmptyState";
import { LoadError } from "@/components/LoadError";
import { formatTime, durationLabel, formatPrice, formatDateShort } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import type { Appointment, Client, AppointmentCategory } from "@shared/schema";
import { useAuth } from "@/lib/auth";
import { invalidateBilling } from "@/lib/invoicing";
import type { InvoiceRow } from "@/lib/invoices-list";
import { tenantPathUrl } from "@/lib/tenant";
import { withIntent } from "@/lib/url-intent";
import { triggerDownload } from "@/lib/download";
import { useCopyBookingLink } from "@/hooks/use-copy";
import { useToast } from "@/hooks/use-toast";
import { FeatureGateInline } from "@/components/FeatureGate";
import { PendingBookings } from "@/components/PendingBookings";
import {
  type Periode, getPeriodeRange, getComparison, getPeriodeLabel, deltaPct,
  apptsToClose, billingTodo, groupByDay, dayHeading, isSameLocalDay, untilLabel, withDashboardNote,
} from "@/lib/dashboard";

interface StatsOverview {
  caEncaisseCents: number;
  caPrevuCents: number;
  avoirsARembourserCents: number;
  nbRdv: number;
  nbRdvAnnules: number;
  topPrestations: Array<{ name: string; count: number; caCents: number }>;
}

const DAY = 86400000;

/** Horloge à la minute : « dans 25 min » et « Aujourd'hui » restent justes si l'onglet reste ouvert. */
function useNow(stepMs = 60000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

export default function Dashboard() {
  const { user } = useAuth();
  /** Compte gratuit : la journée et l'agenda restent là, sans rien demander des fonctions de l'abonnement. */
  const full = !!user?.hasFullAccess;
  const now = useNow();
  // Fenêtre de chargement figée au montage : ne relance pas la requête chaque minute.
  const [range] = useState(() => ({ from: Date.now() - 30 * DAY, to: Date.now() + 14 * DAY }));

  const { data: appts, isLoading, error, refetch } = useQuery<Appointment[]>({
    // Préfixe /api/appointments : c'est ce que les mutations de l'agenda invalident.
    queryKey: ["/api/appointments", "dashboard", range.from, range.to],
    queryFn: async () => (await apiRequest("GET", `/api/appointments?from=${range.from}&to=${range.to}`)).json(),
  });
  const { data: clients } = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const { data: cats } = useQuery<AppointmentCategory[]>({ queryKey: ["/api/categories"] });
  const billing = useQuery<InvoiceRow[]>({ queryKey: ["/api/invoices"], enabled: full });

  const catById = useMemo(() => new Map((cats || []).map((c) => [c.id, c])), [cats]);

  const { upcoming, today, nextUp, weekCount, completed30 } = useMemo(() => {
    const list = appts || [];
    const active = list
      .filter((a) => a.endAt > now && a.status !== "cancelled" && a.status !== "blocked")
      .sort((a, b) => a.startAt - b.startAt);
    const todayAll = list
      .filter((a) => isSameLocalDay(a.startAt, now) && a.status !== "cancelled" && a.status !== "blocked")
      .sort((a, b) => a.startAt - b.startAt);
    return {
      upcoming: active.filter((a) => !isSameLocalDay(a.startAt, now)),
      today: todayAll,
      // Une demande à valider n'est pas encore un rendez-vous.
      nextUp: active.find((a) => a.status !== "pending"),
      weekCount: active.filter((a) => a.startAt < now + 7 * DAY).length,
      completed30: list.filter((a) => a.status === "completed").length,
    };
  }, [appts, now]);

  const toClose = useMemo(() => apptsToClose(appts || [], now), [appts, now]);
  const todo = useMemo(() => billingTodo(billing.data || [], now), [billing.data, now]);
  const activeClients = clients?.filter((c) => !c.archivedAt).length;
  const load = { loading: isLoading, error, onRetry: refetch };

  const heure = new Date(now).getHours();
  const salutation = heure >= 5 && heure < 12 ? "Bonjour" : heure >= 12 && heure < 18 ? "Bon après-midi" : "Bonsoir";
  const dateDuJour = new Date(now).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const resume = today.length === 0
    ? "aucun rendez-vous aujourd'hui"
    : `${today.length} rendez-vous aujourd'hui`;

  return (
    <AppLayout>
      {/* Au téléphone, la journée passe avant les raccourcis secondaires : `order` les descend sous elle. */}
      <div className="flex flex-col sm:block">
        <PageHeader
          title={`${salutation} ${user?.name?.split(" ")[0] ?? ""}`.trim()}
          subtitle={`${dateDuJour.charAt(0).toUpperCase()}${dateDuJour.slice(1)}, ${resume}`}
        />

        <QuickActions slug={user?.slug} full={full} />

        <OnboardingChecklistCard place="top" />

        <PendingBookings />

        <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-5">
          <TodayCard className="lg:col-span-3" today={today} nextUp={nextUp} now={now} catById={catById} full={full} {...load} />
          <TodoCard
            className="lg:col-span-2"
            toClose={toClose}
            todo={todo}
            loading={isLoading || billing.isLoading}
            error={error ?? billing.error}
            onRetry={() => { if (error) void refetch(); if (billing.error) void billing.refetch(); }}
          />
        </div>

        <div className="order-2">
          <OnboardingChecklistCard place="bottom" />

          <h2 className="mb-3 text-lg">Activité</h2>
          <StatBand className="mb-6">
            <StatCell label="RDV aujourd'hui" value={appts ? today.length : "…"} testid="stat-today" />
            <StatCell label="7 prochains jours" value={appts ? weekCount : "…"} sub="rendez-vous à venir" testid="stat-week" />
            <StatCell label="Clientes" value={activeClients ?? "…"} testid="stat-clients" />
            <StatCell label="Séances terminées" value={appts ? completed30 : "…"} sub="30 derniers jours" testid="stat-completed" />
          </StatBand>

          <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <UpcomingCard className="lg:col-span-2" upcoming={upcoming} now={now} catById={catById} {...load} />
            <div className="space-y-4">
              <ShortcutsCard slug={user?.slug} full={full} />
              <NoteToSelfCard initial={(user as { dashboardNote?: string | null } | null)?.dashboardNote ?? ""} />
            </div>
          </div>

          {full ? <FinancesSection /> : (
            <FeatureGateInline
              title="Vos chiffres et vos factures"
              description="Encaissé, reste à régler, évolution sur douze mois et livre des recettes font partie de l'abonnement Naturo Pro."
              source="tableau-de-bord"
            />
          )}
        </div>
      </div>
    </AppLayout>
  );
}

/** Lecture d'une liste : en cours, en panne, ou faite. */
type Load = { loading: boolean; error: unknown; onRetry: () => unknown };

// ── Actions rapides : les quatre gestes du quotidien, en un clic ─────────────

function QuickActions({ slug, full }: { slug?: string; full: boolean }) {
  const copyBookingLink = useCopyBookingLink(slug);
  return (
    <div className="contents sm:mb-6 sm:flex sm:flex-wrap sm:gap-2" data-testid="row-quick-actions">
      <Button asChild className="mb-4 sm:mb-0" data-testid="button-quick-new-appointment">
        <Link href={withIntent("/app/agenda", { isNew: true })}><Plus />Nouveau rendez-vous</Link>
      </Button>
      <div className="order-1 mb-6 flex flex-wrap gap-2 sm:mb-0">
        <Button asChild variant="outline" data-testid="button-quick-new-client">
          <Link href={withIntent("/app/clients", { isNew: true })}><UserPlus />Nouvelle cliente</Link>
        </Button>
        {full && (
          <Button asChild variant="outline" data-testid="button-quick-new-invoice">
            <Link href="/app/invoices/new"><FileText />Nouvelle facture</Link>
          </Button>
        )}
        {copyBookingLink && (
          <Button variant="outline" onClick={copyBookingLink} data-testid="button-copy-booking-link">
            <Link2 />Copier mon lien de réservation
          </Button>
        )}
      </div>
    </div>
  );
}

// ── Aujourd'hui : la journée en un coup d'œil, prochain RDV mis en avant ────

function TodayCard({ today, nextUp, now, catById, full, loading, error, onRetry, className = "" }: Load & {
  today: Appointment[]; nextUp?: Appointment; now: number; catById: Map<number, AppointmentCategory>; full: boolean; className?: string;
}) {
  return (
    <section className={`card-naturo ${className}`} data-testid="card-today">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg">Aujourd'hui</h2>
        <Link href="/app/agenda" className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-primary tactile:min-h-11" data-testid="link-agenda-today">
          Agenda <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      {loading ? (
        <div className="space-y-2" aria-busy="true">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : error ? (
        <LoadError what="votre journée" error={error} onRetry={onRetry} card={false} />
      ) : today.length === 0 ? (
        <div className="text-sm text-muted-foreground py-4" data-testid="text-today-empty">
          <p>Pas de consultation aujourd'hui.</p>
          {nextUp && (
            <p className="mt-1">
              Prochain rendez-vous : <span className="font-semibold text-foreground">{nextUp.clientFirstName} {nextUp.clientLastName}</span>,{" "}
              {dayHeading(nextUp.startAt, now).toLowerCase()} à {formatTime(nextUp.startAt)}.
            </p>
          )}
        </div>
      ) : (
        <ol className="space-y-2">
          {today.map((a) => {
            const isNext = nextUp?.id === a.id;
            const past = a.endAt <= now;
            const cat = a.categoryId ? catById.get(a.categoryId) : undefined;
            return (
              <li
                key={a.id}
                className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-3 ${isNext ? "border-primary bg-secondary/50" : "border-border"}`}
                data-testid={`today-row-${a.id}`}
              >
                <ApptTime appt={a} muted={past} />
                <div className="min-w-0 flex-1 basis-32">
                  <ClientName appt={a} />
                  <p className="text-sm text-muted-foreground">
                    {cat?.name ?? "Rendez-vous"}, {durationLabel(Math.round((a.endAt - a.startAt) / 60000))}
                    {a.status === "completed" && " · terminé"}
                    {a.status === "pending" && " · à valider"}
                  </p>
                  {isNext && (
                    <p className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-primary" data-testid="badge-next">
                      <Clock className="h-3 w-3" aria-hidden="true" />{untilLabel(a.startAt, a.endAt, now)}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <ApptPlace appt={a} />
                  {full && isNext && a.clientId && (
                    <Button asChild size="sm" variant="outline" data-testid={`button-note-${a.id}`}>
                      <Link href={`/app/notes/${a.id}`}><NotebookPen />Note</Link>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** L'heure ouvre le rendez-vous dans l'agenda : c'est là qu'on le déplace, le termine ou le facture. */
function ApptTime({ appt, muted = false }: { appt: Appointment; muted?: boolean }) {
  const time = formatTime(appt.startAt);
  return (
    <Link
      href={withIntent("/app/agenda", { id: appt.id })}
      className={`inline-flex w-14 shrink-0 items-center rounded-sm font-bold tabular-nums underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11 ${muted ? "text-muted-foreground" : "text-primary"}`}
      aria-label={`Ouvrir le rendez-vous de ${time} dans l'agenda`}
      title="Ouvrir dans l'agenda"
      data-testid={`link-appt-${appt.id}`}
    >
      {time}
    </Link>
  );
}

function ClientName({ appt }: { appt: Appointment }) {
  const name = `${appt.clientFirstName ?? ""} ${appt.clientLastName ?? ""}`.trim() || "Cliente";
  return appt.clientId ? (
    <Link href={`/app/clients/${appt.clientId}`} className="block font-bold hover:text-primary [overflow-wrap:anywhere]" data-testid={`link-client-${appt.id}`}>
      {name}
    </Link>
  ) : (
    <p className="font-bold [overflow-wrap:anywhere]">{name}</p>
  );
}

function ApptPlace({ appt }: { appt: Appointment }) {
  if (appt.googleMeetLink) {
    return (
      <Button asChild size="sm" variant="outline" className="shrink-0" data-testid={`button-join-${appt.id}`}>
        <a href={appt.googleMeetLink} target="_blank" rel="noreferrer"><Video />Visio</a>
      </Button>
    );
  }
  if (!appt.location) return null;
  return (
    <span className="hidden md:inline-flex items-center gap-1 text-xs text-muted-foreground max-w-40 truncate shrink-0">
      <MapPin className="h-3 w-3 shrink-0" />{appt.location}
    </span>
  );
}

// ── À faire : ce qui attend une action de la praticienne ─────────────────────

function TodoCard({ toClose, todo, loading, error, onRetry, className = "" }: Load & {
  toClose: Appointment[]; todo: ReturnType<typeof billingTodo>; className?: string;
}) {
  const { toast } = useToast();
  const closeMut = useMutation({
    mutationFn: async (id: number) => (await apiRequest("PATCH", `/api/appointments/${id}`, { status: "completed" })).json(),
    onSuccess: ({ autoInvoice }: { autoInvoice?: "created" | "failed" }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
      invalidateBilling();
      toast(autoInvoice === "failed"
        ? { title: "Consultation terminée, facture non créée", description: "Créez-la depuis le rendez-vous, dans l'agenda.", variant: "destructive" }
        : { title: "Consultation terminée", description: autoInvoice === "created" ? "Sa facture est prête en brouillon." : undefined, variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Impossible de mettre à jour ce rendez-vous", description: e.message, variant: "destructive" }),
  });
  const total = toClose.length + todo.lateCount + todo.draftCount;
  const more = toClose.length - 4;

  return (
    <section className={`card-naturo ${className}`} data-testid="card-todo">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg">À faire</h2>
        {total > 0 && <span className="rounded-sm bg-secondary px-2 py-0.5 text-xs font-bold text-primary" data-testid="text-todo-count">{total}</span>}
      </div>
      {loading ? (
        <div className="space-y-2" aria-busy="true">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : error ? (
        <LoadError what="ce qui vous attend" error={error} onRetry={onRetry} card={false} />
      ) : total === 0 ? (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground" data-testid="text-todo-empty">
          <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />Tout est à jour.
        </div>
      ) : (
        <div className="space-y-4">
          {toClose.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold text-muted-foreground">Consultations à clôturer ({toClose.length})</p>
              <ul className="space-y-1.5">
                {toClose.slice(0, 4).map((a) => (
                  <li key={a.id} className="flex items-center gap-2" data-testid={`todo-close-${a.id}`}>
                    <div className="min-w-0 flex-1 text-sm">
                      <ClientName appt={a} />
                      <p className="text-xs text-muted-foreground">
                        <Link href={withIntent("/app/agenda", { id: a.id })} className="underline-offset-4 hover:underline">{formatDateShort(a.startAt)} à {formatTime(a.startAt)}</Link>
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      disabled={closeMut.isPending}
                      onClick={() => closeMut.mutate(a.id)}
                      aria-label={`Clôturer la consultation de ${`${a.clientFirstName ?? ""} ${a.clientLastName ?? ""}`.trim() || "cette cliente"}`}
                      data-testid={`button-close-appt-${a.id}`}
                    >
                      <Check />Clôturer
                    </Button>
                  </li>
                ))}
              </ul>
              {more > 0 && (
                <Link href="/app/agenda" className="mt-1.5 inline-flex items-center text-sm font-bold text-primary tactile:min-h-11">
                  Voir {more > 1 ? `les ${more} autres` : "la dernière"} dans l'agenda
                </Link>
              )}
            </div>
          )}
          {todo.lateCount > 0 && (
            <Link href={withIntent("/app/invoices", { filter: "retard" })} className="flex items-center gap-2 rounded-md border border-destructive/30 p-2.5 text-sm tactile:min-h-11 hover:bg-destructive/5" data-testid="todo-overdue">
              <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              <span className="flex-1">
                <strong>{todo.lateCount} facture{todo.lateCount > 1 ? "s" : ""} en retard</strong> : {formatPrice(todo.lateCents)} à encaisser
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </Link>
          )}
          {todo.draftCount > 0 && (
            <Link href={withIntent("/app/invoices", { filter: "brouillons" })} className="flex items-center gap-2 rounded-md border border-border p-2.5 text-sm tactile:min-h-11 hover:bg-secondary/40" data-testid="todo-drafts">
              <FileWarning className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="flex-1">
                <strong>{todo.draftCount} brouillon{todo.draftCount > 1 ? "s" : ""}</strong> de facture à émettre
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

// ── Prochains rendez-vous, groupés par jour ──────────────────────────────────

function UpcomingCard({ upcoming, now, catById, loading, error, onRetry, className = "" }: Load & {
  upcoming: Appointment[]; now: number; catById: Map<number, AppointmentCategory>; className?: string;
}) {
  const groups = useMemo(() => groupByDay(upcoming.slice(0, 10)), [upcoming]);
  return (
    <section className={`card-naturo ${className}`} data-testid="card-upcoming">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg">Prochains rendez-vous</h2>
        <Link href="/app/agenda" className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-primary tactile:min-h-11" data-testid="link-agenda">
          Agenda <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      {loading ? (
        <div className="space-y-3" aria-busy="true">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
      ) : error ? (
        <LoadError what="vos prochains rendez-vous" error={error} onRetry={onRetry} card={false} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="Aucun rendez-vous dans les 14 prochains jours"
          description="Partagez votre lien de réservation pour remplir votre agenda."
          card={false}
        />
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.day}>
              <p className="mb-1.5 text-sm font-semibold text-muted-foreground first-letter:uppercase">
                {dayHeading(g.day, now)}
              </p>
              <ul className="divide-y divide-border rounded-md border border-border">
                {g.items.map((a) => {
                  const cat = a.categoryId ? catById.get(a.categoryId) : undefined;
                  return (
                    <li key={a.id} className="flex items-center gap-3 p-3" data-testid={`appt-row-${a.id}`}>
                      <ApptTime appt={a} />
                      <div className="min-w-0 flex-1">
                        <ClientName appt={a} />
                        <p className="text-sm text-muted-foreground">
                          {cat?.name ?? "Rendez-vous"}, {durationLabel(Math.round((a.endAt - a.startAt) / 60000))}
                          {a.status === "pending" && " · à valider"}
                        </p>
                      </div>
                      <ApptPlace appt={a} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {upcoming.length > 10 && (
            <Link href="/app/agenda" className="inline-flex items-center text-sm font-bold text-primary tactile:min-h-11">
              Voir {upcoming.length > 11 ? `les ${upcoming.length - 10} autres` : "le dernier"} dans l'agenda
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

// ── Raccourcis ───────────────────────────────────────────────────────────────

function ShortcutsCard({ slug, full }: { slug?: string; full: boolean }) {
  const items = [
    { href: "/app/clients", label: "Clientes", icon: Users, testid: "quick-clients" },
    { href: "/app/availability", label: "Disponibilités", icon: Calendar, testid: "quick-availability" },
    ...(full ? [{ href: "/app/studio-contenu", label: "Studio contenu", icon: Megaphone, testid: "quick-studio" }] : []),
  ];
  return (
    <section className="card-naturo" data-testid="card-shortcuts">
      <h3 className="mb-3 text-lg">Raccourcis</h3>
      <ul className="space-y-1">
        {items.map((it) => (
          <li key={it.href}>
            <Link href={it.href} className="flex items-center gap-2.5 rounded-md px-2 py-2 text-sm font-semibold tactile:min-h-11 hover:bg-secondary/50 hover:text-primary" data-testid={it.testid}>
              <it.icon className="h-4 w-4 text-primary" />{it.label}
              <ArrowRight className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
            </Link>
          </li>
        ))}
        {slug && (
          <li>
            <a href={tenantPathUrl(slug)} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-md px-2 py-2 text-sm font-semibold tactile:min-h-11 hover:bg-secondary/50 hover:text-primary" data-testid="quick-public">
              <Globe className="h-4 w-4 text-primary" />Ma page publique
              <ArrowRight className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}

// ── Finances : période, évolution vs période précédente, export, tendance ────

function FinancesSection() {
  const [periode, setPeriode] = useState<Periode>("mois_courant");
  const [downloading, setDownloading] = useState(false);
  const { toast } = useToast();
  const { from, to } = useMemo(() => getPeriodeRange(periode), [periode]);
  const prev = useMemo(() => getComparison(periode), [periode]);
  const { data: stats, isLoading: statsLoading, error: statsError, refetch: refetchStats } = useQuery<StatsOverview>({
    queryKey: ["/api/stats/overview", from, to],
    queryFn: async () => (await apiRequest("GET", `/api/stats/overview?from=${from}&to=${to}`)).json(),
  });
  const { data: prevStats } = useQuery<StatsOverview>({
    queryKey: ["/api/stats/overview", prev.from, prev.to],
    queryFn: async () => (await apiRequest("GET", `/api/stats/overview?from=${prev.from}&to=${prev.to}`)).json(),
    staleTime: 5 * 60000,
  });
  const { data: revenue, error: revenueError, refetch: refetchRevenue } = useQuery<Array<{ month: string; caCents: number }>>({
    queryKey: ["/api/stats/revenue-monthly"],
    queryFn: async () => (await apiRequest("GET", "/api/stats/revenue-monthly")).json(),
  });

  const tauxAnnulation = stats && stats.nbRdv + stats.nbRdvAnnules > 0
    ? Math.round((stats.nbRdvAnnules / (stats.nbRdv + stats.nbRdvAnnules)) * 100)
    : null;

  async function handleExportCsv() {
    setDownloading(true);
    try {
      const file = await (await apiRequest("GET", `/api/stats/recettes.csv?from=${from}&to=${to}`)).blob();
      triggerDownload(`livre-des-recettes-${getPeriodeLabel(periode).replace(/\s+/g, "-")}.csv`, file);
    } catch (e) {
      toast({ title: "Export impossible", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  }

  const delta = (cur?: number, old?: number) => <Delta value={cur !== undefined && old !== undefined ? deltaPct(cur, old) : null} label={prev.label} />;

  return (
    <section data-testid="section-finances">
      <div className="flex items-center gap-3 mb-3 flex-wrap" data-testid="row-periode-stats">
        <h2 className="text-lg">Finances</h2>
        <Select value={periode} onValueChange={(v) => setPeriode(v as Periode)}>
          <SelectTrigger className="w-44" data-testid="select-periode" aria-label="Période">
            <SelectValue placeholder="Choisir une période" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mois_courant">Ce mois-ci</SelectItem>
            <SelectItem value="mois_dernier">Mois dernier</SelectItem>
            <SelectItem value="annee">Année en cours</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground first-letter:uppercase">{getPeriodeLabel(periode)}</span>
        <Button
          onClick={handleExportCsv}
          disabled={downloading}
          variant="outline"
          size="sm"
          className="sm:ml-auto"
          data-testid="button-export-csv"
        >
          <Download />
          {downloading ? "Téléchargement…" : "Livre des recettes (CSV)"}
        </Button>
      </div>

      {statsError ? <div className="mb-6"><LoadError what="vos chiffres" error={statsError} onRetry={refetchStats} /></div> : (
      <StatBand className="mb-6">
        {statsLoading ? (
          Array.from({ length: 4 }).map((_, i) => <StatCellSkeleton key={i} />)
        ) : (
          <>
            <StatCell label="Encaissé" value={formatPrice(stats?.caEncaisseCents ?? 0)} sub={delta(stats?.caEncaisseCents, prevStats?.caEncaisseCents)} testid="stat-ca-encaisse" />
            <StatCell
              label="En attente"
              value={formatPrice(stats?.caPrevuCents ?? 0)}
              sub={`reste à régler, toutes années${stats?.avoirsARembourserCents ? `. ${formatPrice(stats.avoirsARembourserCents)} d'avoirs à rembourser` : ""}`}
              testid="stat-ca-prevu"
            />
            <StatCell label="RDV honorés" value={stats?.nbRdv ?? 0} sub={delta(stats?.nbRdv, prevStats?.nbRdv)} testid="stat-rdv-honores" />
            <StatCell
              label="RDV annulés"
              value={stats?.nbRdvAnnules ?? 0}
              testid="stat-rdv-annules"
              sub={tauxAnnulation !== null ? `${tauxAnnulation} % d'annulation` : undefined}
            />
          </>
        )}
      </StatBand>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        {revenueError
          ? <div className="lg:col-span-2"><LoadError what="vos douze derniers mois" error={revenueError} onRetry={refetchRevenue} /></div>
          : revenue ? <RevenueChartCard className="lg:col-span-2" data={revenue} /> : <Skeleton className="h-56 w-full lg:col-span-2" />}
        {!statsError && <TopPrestationsCard stats={stats} loading={statsLoading} />}
      </div>
    </section>
  );
}

function Delta({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const up = value >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span data-testid="text-delta">
      <span className={`whitespace-nowrap font-semibold ${up ? "text-primary" : "text-destructive"}`}>
        <Icon className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />{up ? "+" : ""}{value} %
      </span>{" "}
      {label}
    </span>
  );
}

function TopPrestationsCard({ stats, loading }: { stats?: StatsOverview; loading: boolean }) {
  const top = (stats?.topPrestations || []).slice(0, 5);
  const max = Math.max(1, ...top.map((p) => p.count));
  return (
    <section className="card-naturo" data-testid="card-top-prestations">
      <h3 className="mb-3 text-lg">Prestations les plus demandées</h3>
      {loading ? (
        <div className="space-y-3" aria-busy="true">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : top.length === 0 ? (
        <EmptyState icon={Tag} title="Aucune prestation sur la période" description="Vos prestations les plus demandées apparaîtront ici." card={false} />
      ) : (
        <ul className="space-y-3">
          {top.map((p, i) => (
            <li key={p.name} data-testid={`top-prestation-${i}`}>
              <div className="flex items-center justify-between gap-3 text-sm">
                <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{p.name}</p>
                <p className="shrink-0 text-muted-foreground tabular-nums">
                  {p.count} RDV{p.caCents !== 0 && <> · <span className="font-bold text-primary">{formatPrice(p.caCents)}</span></>}
                </p>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((p.count / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Champ texte libre, enregistré une seconde après la dernière frappe ou en quittant la page.
function NoteToSelfCard({ initial }: { initial: string }) {
  const { toast } = useToast();
  const [note, setNote] = useState(initial);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Texte pas encore parti, ou `null`. */
  const pending = useRef<string | null>(null);

  async function send() {
    if (timer.current) clearTimeout(timer.current);
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    // Tout de suite dans la session : la carte y relit sa note au retour sur la page.
    queryClient.setQueryData(SESSION_KEY, (s: { user: object } | null | undefined) => withDashboardNote(s, text));
    try {
      await apiRequest("PATCH", "/api/profile", { dashboardNote: text || null });
      if (pending.current === null) setSaved("saved");
    } catch (e) {
      setSaved("error");
      toast({ title: "Note non enregistrée", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    }
  }
  useEffect(() => () => { void send(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function onChange(text: string) {
    setNote(text);
    setSaved("saving");
    pending.current = text;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(send, 1000);
  }

  return (
    <section className="card-naturo" data-testid="card-note-to-self">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <StickyNote className="h-4 w-4 text-primary" />
          <h3 className="text-lg">Note à moi-même</h3>
        </div>
        <span className={`text-xs ${saved === "error" ? "text-destructive" : "text-muted-foreground"}`} aria-live="polite">
          {saved === "saving" ? "Enregistrement…" : saved === "saved" ? "Enregistré" : saved === "error" ? "Non enregistré" : ""}
        </span>
      </div>
      <Textarea
        className="min-h-28 resize-y"
        maxLength={5000}
        placeholder="Un pense-bête personnel, visible de vous seule : idées, choses à faire, rappels…"
        aria-label="Note à moi-même"
        value={note}
        onChange={(e) => onChange(e.target.value)}
        data-testid="input-note-to-self"
      />
    </section>
  );
}

// Encaissé par mois, 12 derniers mois. Le montant du mois choisi s'écrit au-dessus : au doigt, au clavier ou à la souris.
function RevenueChartCard({ data, className = "" }: { data: Array<{ month: string; caCents: number }>; className?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const max = Math.max(1, ...data.map((d) => d.caCents));
  const total = data.reduce((s, d) => s + d.caCents, 0);
  const active = data.filter((d) => d.caCents !== 0);
  const current = data[data.length - 1]?.month;
  const shown = data.find((d) => d.month === (picked ?? current));
  const label = (m: string, long = false) => {
    const [y, mm] = m.split("-").map(Number);
    return new Date(Date.UTC(y, mm - 1, 1)).toLocaleDateString("fr-FR", long ? { month: "long", year: "numeric", timeZone: "UTC" } : { month: "short", timeZone: "UTC" });
  };
  return (
    <section className={`card-naturo ${className}`} data-testid="card-revenue-chart">
      <h3 className="text-lg">Encaissé, 12 derniers mois</h3>
      {active.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Vos encaissements apparaîtront ici dès votre première facture payée.</p>
      ) : (
        <>
          <div className="mb-3 mt-1 flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-muted-foreground">
            {shown && <p aria-live="polite" data-testid="text-revenue-month"><span className="inline-block first-letter:uppercase">{label(shown.month, true)}</span> : <strong className="text-heading">{formatPrice(shown.caCents)}</strong></p>}
            <p>Total <strong className="text-heading">{formatPrice(total)}</strong>, en moyenne {formatPrice(Math.round(total / active.length))} par mois actif</p>
          </div>
          <div className="flex h-36 items-stretch gap-1 sm:gap-1.5" role="group" aria-label="Encaissé par mois">
            {data.map((d) => {
              const on = d.month === shown?.month;
              return (
                <button
                  key={d.month}
                  type="button"
                  onClick={() => setPicked(d.month)}
                  onFocus={() => setPicked(d.month)}
                  onMouseEnter={() => setPicked(d.month)}
                  aria-pressed={on}
                  aria-label={`${label(d.month, true)} : ${formatPrice(d.caCents)}`}
                  className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={`w-full rounded-t-sm ${on ? "bg-primary" : "bg-primary/40 group-hover:bg-primary/60"}`}
                    style={{ height: `${Math.max(2, Math.round((d.caCents / max) * 85))}%` }}
                    data-testid={`bar-revenue-${d.month}`}
                  />
                  <span className={`text-xs ${on ? "font-bold text-primary" : "text-muted-foreground"}`}>
                    <span className="uppercase sm:hidden">{label(d.month).charAt(0)}</span>
                    <span className="hidden sm:inline">{label(d.month)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

// Checklist de démarrage persistante : état réel calculé côté serveur sur les
// données existantes, masquable définitivement. Repliable une fois bien entamée.
const CHECKLIST_STEPS: Array<{ key: string; label: string; href: string; paid?: true }> = [
  { key: "profil", label: "Écrire votre présentation", href: "/app/public-page" },
  { key: "prestation", label: "Créer votre première prestation", href: "/app/categories" },
  { key: "disponibilites", label: "Définir vos disponibilités", href: "/app/availability" },
  { key: "client", label: "Ajouter votre première cliente", href: withIntent("/app/clients", { isNew: true }) },
  { key: "rdv", label: "Planifier votre premier rendez-vous", href: withIntent("/app/agenda", { isNew: true }) },
  { key: "anamnese", label: "Créer votre premier modèle d'anamnèse", href: "/app/anamnese", paid: true },
  { key: "pagePublique", label: "Personnaliser votre page publique (photo)", href: "/app/public-page" },
  { key: "google", label: "Connecter Google Agenda (visio, synchronisation)", href: "/app/settings?section=connexions", paid: true },
];

/** En haut tant que tout est à faire, sous la journée dès la moitié faite. */
function OnboardingChecklistCard({ place }: { place: "top" | "bottom" }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { data } = useQuery<{ hiddenAt: number | null; steps: Record<string, boolean> }>({
    queryKey: ["/api/onboarding/checklist"],
    queryFn: async () => (await apiRequest("GET", "/api/onboarding/checklist")).json(),
    enabled: !user?.onboardingChecklistHiddenAt,
  });
  const hideMut = useMutation({
    mutationFn: async () => apiRequest("PATCH", "/api/profile", { onboardingChecklistHiddenAt: Date.now() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/onboarding/checklist"] }),
    onError: (e: Error) => toast({ title: "La liste n'a pas pu être masquée", description: e.message, variant: "destructive" }),
  });
  const [expanded, setExpanded] = useState<boolean | null>(null);
  if (!data || data.hiddenAt) return null;
  const steps = CHECKLIST_STEPS.filter((s) => user?.hasFullAccess || !s.paid);
  const done = steps.filter((s) => data.steps[s.key]).length;
  const halfDone = done >= steps.length / 2;
  if (done === steps.length || (place === "bottom") !== halfDone) return null;
  const nextStep = steps.find((s) => !data.steps[s.key])!;
  // Repliée par défaut dès que la moitié est faite : on ne montre que l'étape suivante.
  const open = expanded ?? !halfDone;
  return (
    <div className="mb-6 rounded-lg border border-primary/20 bg-secondary/40 p-4 sm:p-5" data-testid="card-onboarding-checklist">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex min-w-0 items-start gap-2">
          <ListChecks className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h2 className="text-lg">Bien démarrer</h2>
            <p className="text-sm text-muted-foreground">{done} étape{done > 1 ? "s" : ""} sur {steps.length}</p>
          </div>
        </div>
        <div className="-mr-2 -mt-1 flex shrink-0 items-center">
          <Button variant="ghost" size="sm" className="text-primary" onClick={() => setExpanded(!open)} aria-expanded={open} data-testid="button-toggle-checklist">
            {open ? "Réduire" : "Tout voir"}
          </Button>
          <Button variant="ghost" size="icon" className="text-muted-foreground" onClick={() => hideMut.mutate()} disabled={hideMut.isPending} title="Masquer définitivement cette liste" aria-label="Masquer définitivement cette liste" data-testid="button-hide-checklist">
            <X />
          </Button>
        </div>
      </div>
      <div className="h-2 rounded-full bg-border mb-4 overflow-hidden">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
      </div>
      {open ? (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
          {steps.map((s) => {
            const ok = !!data.steps[s.key];
            return (
              <li key={s.key}>
                <Link
                  href={s.href}
                  className={`flex items-center gap-2 rounded-sm py-1 text-sm hover:text-primary tactile:min-h-11 ${ok ? "text-muted-foreground line-through" : "font-semibold"}`}
                  data-testid={`checklist-step-${s.key}`}
                >
                  {ok ? <CheckCircle2 className="h-4 w-4 text-primary shrink-0" /> : <Circle className="h-4 w-4 text-muted-foreground shrink-0" />}
                  {s.label}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <Link href={nextStep.href} className="inline-flex items-center gap-2 text-sm font-semibold hover:text-primary tactile:min-h-11" data-testid={`checklist-step-${nextStep.key}`}>
          <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />Prochaine étape : {nextStep.label}
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
