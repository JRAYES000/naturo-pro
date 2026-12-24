import { useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertCircle, ArrowLeft, ArrowRight, Calendar as CalIcon, CalendarOff, CalendarSearch, CloudOff, Info, Loader2, MapPin, WifiOff, X,
} from "lucide-react";
import { appointmentPlace } from "@shared/appointment-place";
import { BOOKING_LIMITS, bookingContactSchema, homeLocation, type BookingContact } from "@shared/booking-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BookingConfirmation } from "@/components/BookingConfirmation";
import { civilDate, DayGrid, SlotGrid, TimezoneNotice } from "@/components/BookingSlots";
import { BookingStepIndicator } from "@/components/BookingStepIndicator";
import { EmptyState } from "@/components/EmptyState";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PublicMessage } from "@/components/PublicMessage";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { publicQuery, retryTransient, type PublicCategory } from "@/lib/public-data";
import { durationLabel, formatDateHeureCabinet, formatTarif, publicPrice } from "@/lib/format";
import { brandThemeVars } from "@/lib/brand-theme";
import { getCurrentTenant, isOnTenantSubdomain } from "@/lib/tenant";

const DAY_MS = 86400000;
/** Dates chargées par tranches : le serveur borne chaque demande de créneaux. */
const TRANCHE_DAYS = 30;
/** Horizon quand la praticienne n'en a pas fixé. */
const DEFAULT_HORIZON_DAYS = 365;

const EMPTY_CONTACT: BookingContact = { firstName: "", lastName: "", email: "", phone: "", address: "", notes: "" };

function DaysSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true" aria-label="Chargement des créneaux">
      {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-lg" />)}
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Chargement de la page">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </div>
      </header>
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <Skeleton className="h-1.5 w-full rounded-full" />
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Skeleton className="h-28 rounded-lg" />
          <Skeleton className="h-28 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

function StepHeading({ children, lead, onBack, step }: { children: ReactNode; lead: ReactNode; onBack?: () => void; step: number }) {
  return (
    <>
      {onBack && (
        <Button type="button" variant="ghost" className="-ml-3 mb-2 px-3 text-muted-foreground" onClick={onBack} data-testid={`button-prev-step${step}`}>
          <ArrowLeft aria-hidden="true" /> Étape précédente
        </Button>
      )}
      {/* Cible du focus au changement d'étape : un lecteur d'écran annonce la nouvelle étape. */}
      <h1 id="booking-step-title" tabIndex={-1} className="mb-2 text-2xl text-heading outline-none sm:text-3xl" data-testid={`text-step${step}-title`}>
        {children}
      </h1>
      <p className="mb-6 text-muted-foreground">{lead}</p>
    </>
  );
}

/** « Acompte de 24 € à régler maintenant, 56 € sur place. » */
function depositSentence(cat: PublicCategory): string {
  const rest = cat.priceCents - cat.depositCents;
  const now = `Acompte de ${formatTarif(cat.depositCents)} à régler maintenant`;
  if (rest <= 0) return `${formatTarif(cat.depositCents)} à régler maintenant.`;
  return `${now}, ${formatTarif(rest)} ${cat.location === "visio" ? "à régler ensuite" : "sur place"}.`;
}

export default function BookingFlow() {
  const params = useParams<{ slug?: string; catId?: string }>();
  // Sur un sous-domaine, le slug n'est pas dans l'adresse.
  const onSub = isOnTenantSubdomain();
  const slug = params.slug ?? getCurrentTenant() ?? "";
  const backHref = onSub ? "/" : `/p/${slug}`;
  const [, navigate] = useLocation();
  const { toast } = useToast();

  // Prestation présélectionnée, dans le CHEMIN (/p/:slug/book/:catId) : en query, wouter la perdait
  // au clic et la route ne correspondait plus sur un lien copié.
  const initialCat = params.catId && /^\d+$/.test(params.catId) ? Number(params.catId) : null;
  const entryStep = initialCat ? 2 : 1;

  const [rawStep, setRawStep] = useState(entryStep);
  const [categoryId, setCategoryId] = useState<number | null>(initialCat);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [booked, setBooked] = useState<{
    when: Date; cat: PublicCategory; location: string | null; email: string; emailConfigured?: boolean; pending: boolean; manageUrl: string | null;
  } | null>(null);
  const [redirecting, setRedirecting] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({ ...publicQuery(onSub ? "_self" : slug), enabled: onSub || !!slug });

  const cat = data?.categories.find((c) => c.id === categoryId) ?? null;
  // Prestation supprimée ou désactivée depuis le partage du lien : retour au choix, avec l'explication.
  const catGone = !!data && categoryId !== null && !cat && !booked;
  const step = catGone ? 1 : rawStep;

  // ── Étapes dans l'historique : le geste « retour » du téléphone recule d'une étape. L'adresse ne
  // change pas, la saisie reste en mémoire.
  const goTo = (next: number) => {
    window.history.pushState({ ...window.history.state, bookingStep: next }, "");
    setRawStep(next);
  };
  const goBack = () => {
    if (rawStep > entryStep) window.history.back();
    else goTo(rawStep - 1);
  };
  const latest = useRef({ booked: false, max: 1, backHref });
  latest.current = { booked: !!booked, max: selectedSlot ? 4 : selectedDay ? 3 : cat ? 2 : 1, backHref };
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      // Une fois réservé, revenir au formulaire ferait réserver deux fois.
      if (latest.current.booked) return navigate(latest.current.backHref, { replace: true });
      const wanted = Number(e.state?.bookingStep) || entryStep;
      setRawStep(Math.min(wanted, latest.current.max));
    };
    // Retour depuis la page de paiement : la page revient telle quelle, bouton compris.
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setRedirecting(false); };
    window.addEventListener("popstate", onPop);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pageshow", onShow);
    };
  }, [entryStep, navigate]);

  // Haut de page et focus sur le titre à chaque étape, jamais au premier affichage.
  const shown = data ? step : null;
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (shown !== null && previous.current !== null && previous.current !== shown) {
      window.scrollTo(0, 0);
      document.getElementById("booking-step-title")?.focus({ preventScroll: true });
    }
    if (shown !== null) previous.current = shown;
  }, [shown]);

  // ── Créneaux, par tranches de 30 jours jusqu'à l'horizon réglé par la praticienne ──
  const [from] = useState(() => Date.now());
  const horizonDays = data?.naturo.maxDaysAhead || DEFAULT_HORIZON_DAYS;
  const avail = useInfiniteQuery({
    queryKey: ["/api/public", slug, "availability", { from, duration: cat?.durationMinutes, horizonDays }],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<Record<string, string[]>> => {
      const start = from + pageParam * DAY_MS;
      const end = from + Math.min(pageParam + TRANCHE_DAYS, horizonDays) * DAY_MS;
      const r = await apiRequest("GET", `/api/public/${slug}/availability?from=${start}&to=${end}&duration=${cat!.durationMinutes}`);
      return (await r.json()).slotsByDay;
    },
    getNextPageParam: (_last, all) => (all.length * TRANCHE_DAYS < horizonDays ? all.length * TRANCHE_DAYS : undefined),
    enabled: !!cat,
    retry: retryTransient,
  });
  // Le jour charnière est complet dans les deux tranches.
  const slotsByDay: Record<string, string[]> = Object.assign({}, ...(avail.data?.pages ?? []));
  const days = Object.keys(slotsByDay).sort();
  // Un jour devenu complet disparaît de la réponse.
  const daySlots = (selectedDay && slotsByDay[selectedDay]) || [];
  const loadedDays = Math.min((avail.data?.pages.length ?? 1) * TRANCHE_DAYS, horizonDays);
  const moreDates = (main: boolean) => avail.hasNextPage && (
    <Button
      type="button" variant={main ? "default" : "outline"} disabled={avail.isFetchingNextPage}
      onClick={() => void avail.fetchNextPage()} data-testid="button-more-dates"
    >
      {avail.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarSearch aria-hidden="true" />} Voir les dates suivantes
    </Button>
  );

  const place = appointmentPlace(cat?.location, data?.naturo ?? {});
  const atHome = place.kind === "domicile";
  const form = useForm<BookingContact>({ resolver: zodResolver(bookingContactSchema(atHome)), defaultValues: EMPTY_CONTACT });
  const { errors } = form.formState;
  const notesLength = form.watch("notes")?.length ?? 0;

  const bookMut = useMutation({
    mutationFn: async (contact: BookingContact) => {
      if (!cat || !selectedSlot) throw new Error("Choisissez d'abord une prestation et un créneau.");
      const r = await apiRequest("POST", `/api/public/${slug}/book`, { ...contact, categoryId: cat.id, startAt: new Date(selectedSlot).getTime() });
      return r.json();
    },
    onSuccess: (res: any, contact) => {
      if (res?.checkoutUrl) {
        setRedirecting(true);
        window.location.href = res.checkoutUrl;
        return;
      }
      setBooked({
        when: new Date(selectedSlot!), cat: cat!,
        location: res?.appointment?.location ?? (atHome && contact.address ? homeLocation(contact.address) : null),
        email: contact.email,
        emailConfigured: typeof res?.emailConfigured === "boolean" ? res.emailConfigured : undefined,
        pending: !!res?.pending, manageUrl: res?.manageUrl ?? null,
      });
      window.history.replaceState({ ...window.history.state, bookingStep: 5 }, "");
      setRawStep(5);
    },
    onError: (e: any) => {
      if (e?.code === "SLOT_TAKEN" || e?.status === 409) {
        toast({ title: "Ce créneau n'est plus libre", description: "Choisissez un autre horaire, vos coordonnées sont gardées.", variant: "destructive" });
        setSelectedSlot(null);
        void avail.refetch();
        window.history.back(); // étape 3
        return;
      }
      if (e?.code === "SERVICE_GONE") {
        void refetch(); // la prestation disparaît de la liste : retour à l'étape 1
        return;
      }
      const field = e?.body?.field as keyof BookingContact | undefined;
      if (field && field in EMPTY_CONTACT) form.setError(field, { message: e.message }, { shouldFocus: true });
    },
  });
  const fieldError = !!(bookMut.error as any)?.body?.field;

  useEffect(() => {
    if (!data) return;
    document.title = `Réserver avec ${data.naturo.name} | Naturo Pro`;
    return () => { document.title = "Naturo Pro"; };
  }, [data?.naturo.name]);

  if (isLoading) return <PageSkeleton />;

  if (!data) {
    const retry = <Button size="lg" onClick={() => void refetch()} data-testid="button-retry-load">Réessayer</Button>;
    if ((error as any)?.status === 404 || !slug) {
      return (
        <PublicMessage
          icon={CalendarOff} title="Page introuvable" testid="booking-page-error"
          action={<Button asChild size="lg" variant="outline" data-testid="button-back-error"><Link href="/">Aller à l'accueil</Link></Button>}
        >
          <p>Cette page de réservation n'existe pas ou n'est plus en ligne. Vérifiez le lien, ou demandez-le à votre praticienne.</p>
        </PublicMessage>
      );
    }
    if (!navigator.onLine) {
      return (
        <PublicMessage icon={WifiOff} title="Vous êtes hors connexion" testid="booking-page-error" action={retry}>
          <p>Vérifiez votre connexion internet, puis réessayez.</p>
        </PublicMessage>
      );
    }
    return (
      <PublicMessage
        icon={CloudOff} title="Impossible de charger la page" testid="booking-page-error"
        action={<>{retry}<Button asChild size="lg" variant="ghost" data-testid="button-back-error"><Link href={backHref}>Retour</Link></Button></>}
      >
        <p>{(error as Error | null)?.message ?? "Vérifiez votre connexion, puis réessayez."}</p>
      </PublicMessage>
    );
  }

  const { naturo, categories } = data;
  const placeLine = (location: string | null) => (
    <span className="flex items-start gap-1.5 text-sm text-muted-foreground">
      <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {appointmentPlace(location, naturo).label}
    </span>
  );
  const availError = <LoadError what="les disponibilités" error={avail.error} onRetry={avail.refetch} />;

  const submitLabel = cat?.depositCents
    ? "Payer l'acompte et réserver"
    : naturo.requiresApproval ? "Envoyer ma demande" : "Confirmer le rendez-vous";
  const sending = bookMut.isPending || redirecting;

  return (
    <div className="min-h-screen bg-background" style={brandThemeVars(naturo.primaryColor, naturo.accentColor)}>
      <PractitionerHeader
        name={naturo.name} photoUrl={naturo.photoUrl} href={backHref}
        action={step <= 4 && (
          <Button asChild variant="ghost" className="px-3 text-muted-foreground" data-testid="link-back-public">
            <Link href={backHref}><X aria-hidden="true" /> Quitter</Link>
          </Button>
        )}
      />

      <main className="mx-auto max-w-3xl px-4 pb-10 sm:px-6 sm:pt-8">
        {step <= 4 && <BookingStepIndicator currentStep={step} />}

        {step === 1 && (
          <section>
            <StepHeading step={1} lead={<>Avec <strong className="text-foreground">{naturo.name}</strong>.</>}>Choisissez une prestation</StepHeading>

            {catGone && (
              <Alert className="mb-5" role="alert" data-testid="alert-service-gone">
                <Info className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>Cette prestation n'est plus proposée.{categories.length > 0 && " Choisissez-en une autre."}</AlertDescription>
              </Alert>
            )}
            {!naturo.newClientsAllowed && (
              <Alert className="mb-5" data-testid="alert-no-new-clients">
                <Info className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>
                  {naturo.name} n'accepte pas de nouvelle cliente en ligne pour le moment. Déjà suivie&nbsp;? Réservez avec l'adresse e-mail qu'elle connaît.
                </AlertDescription>
              </Alert>
            )}

            {categories.length === 0 ? (
              <EmptyState
                icon={CalendarOff} title="Aucune prestation à réserver" testid="text-no-services"
                description={`${naturo.name} n'a pas encore ouvert la réservation en ligne.`}
                action={<Button asChild variant="outline" data-testid="button-back-no-services"><Link href={backHref}>Voir sa page</Link></Button>}
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (c.id !== categoryId) { setSelectedDay(null); setSelectedSlot(null); }
                      setCategoryId(c.id);
                      goTo(2);
                    }}
                    className="card-naturo flex flex-col text-left transition-colors hover:border-primary hover:bg-secondary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    data-testid={`button-cat-${c.id}`}
                  >
                    <h2 className="text-lg">{c.name}</h2>
                    {c.description && <p className="mt-1 text-sm text-muted-foreground">{c.description}</p>}
                    <span className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span>{durationLabel(c.durationMinutes)}</span>
                      <strong className="text-primary">{publicPrice(c.priceCents)}</strong>
                    </span>
                    <span className="mt-1.5">{placeLine(c.location)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {step === 2 && cat && (
          <section>
            <StepHeading step={2} onBack={goBack} lead={<>Pour <strong className="text-foreground">{cat.name}</strong> ({durationLabel(cat.durationMinutes)}).</>}>
              Choisissez une date
            </StepHeading>
            {avail.isLoading ? <DaysSkeleton />
              : !avail.data ? <div data-testid="text-avail-error">{availError}</div>
              : days.length === 0 ? (
                <EmptyState
                  icon={CalendarOff} testid="text-no-slots"
                  title={`Aucun créneau libre dans les ${loadedDays} prochains jours`}
                  description={avail.hasNextPage ? "Il en reste peut-être plus tard." : "Essayez une autre prestation, ou revenez dans quelques jours."}
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      {moreDates(true)}
                      <Button type="button" variant={avail.hasNextPage ? "ghost" : "outline"} onClick={() => goTo(1)} data-testid="button-back-no-slots">
                        Changer de prestation
                      </Button>
                    </div>
                  }
                />
              ) : (
                <>
                  <DayGrid days={days} slotsByDay={slotsByDay} onSelect={(d) => { setSelectedDay(d); goTo(3); }} />
                  <div className="mt-6 text-center">{moreDates(false)}</div>
                </>
              )}
            {avail.isFetchNextPageError && (
              <p className="mt-3 text-center text-sm text-destructive" role="alert">Les dates suivantes n'ont pas pu être chargées. Réessayez.</p>
            )}
          </section>
        )}

        {step === 3 && cat && selectedDay && (
          <section>
            <StepHeading
              step={3} onBack={goBack}
              lead={<>Le {civilDate(selectedDay).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}.</>}
            >
              Choisissez un créneau
            </StepHeading>
            <div className="-mt-4 mb-6 empty:hidden"><TimezoneNotice at={daySlots[0]} testid="text-timezone-notice" /></div>
            {avail.isLoading ? <DaysSkeleton />
              : !avail.data ? <div data-testid="text-avail-error-step3">{availError}</div>
              : daySlots.length === 0 ? (
                <EmptyState
                  icon={CalendarOff} title="Plus aucun créneau libre ce jour-là" testid="text-no-time-slots"
                  action={<Button type="button" onClick={goBack} data-testid="button-back-no-time-slots">Choisir une autre date</Button>}
                />
              ) : (
                <SlotGrid slots={daySlots} onSelect={(iso) => { bookMut.reset(); setSelectedSlot(iso); goTo(4); }} />
              )}
          </section>
        )}

        {step === 4 && cat && selectedSlot && (
          <section>
            <StepHeading
              step={4} onBack={goBack}
              lead={naturo.requiresApproval ? <>{naturo.name} vous répond sous 48&nbsp;h.</> : "Dernière étape avant de réserver."}
            >
              Vos coordonnées
            </StepHeading>

            <div className="mb-6 flex items-start gap-3 rounded-lg bg-secondary/50 p-4" data-testid="card-booking-summary">
              <CalIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="font-bold">{cat.name}</p>
                <p className="text-sm first-letter:uppercase">{formatDateHeureCabinet(selectedSlot)}, {durationLabel(cat.durationMinutes)}, {publicPrice(cat.priceCents)}</p>
                {placeLine(cat.location)}
                {cat.depositCents > 0 && <p className="text-sm font-bold" data-testid="text-deposit">{depositSentence(cat)}</p>}
              </div>
            </div>

            <form noValidate onSubmit={form.handleSubmit((contact) => { if (!sending) bookMut.mutate(contact); })} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Prénom" error={errors.firstName?.message}>
                  <Input {...form.register("firstName")} autoComplete="given-name" enterKeyHint="next" maxLength={BOOKING_LIMITS.name} data-testid="input-firstName" />
                </Field>
                <Field label="Nom" error={errors.lastName?.message}>
                  <Input {...form.register("lastName")} autoComplete="family-name" enterKeyHint="next" maxLength={BOOKING_LIMITS.name} data-testid="input-lastName" />
                </Field>
              </div>
              <Field
                label="Adresse e-mail" error={errors.email?.message}
                help={naturo.newClientsAllowed ? undefined : `Celle que ${naturo.name} connaît : elle n'accepte pas de nouvelle cliente en ligne pour le moment.`}
              >
                <Input {...form.register("email")} type="email" inputMode="email" autoComplete="email" enterKeyHint="next" maxLength={BOOKING_LIMITS.email} data-testid="input-email" />
              </Field>
              <Field label="Téléphone" error={errors.phone?.message}>
                <Input {...form.register("phone")} type="tel" autoComplete="tel" enterKeyHint={atHome ? "next" : "done"} maxLength={BOOKING_LIMITS.phone} data-testid="input-phone" />
              </Field>
              {atHome && (
                <Field label="Adresse du rendez-vous" error={errors.address?.message} help="Numéro, rue, code postal, ville, et de quoi trouver la porte.">
                  <Input {...form.register("address")} autoComplete="street-address" maxLength={BOOKING_LIMITS.address} data-testid="input-address" />
                </Field>
              )}
              <Field
                label="Quelque chose à nous dire ?" optional error={errors.notes?.message}
                help={notesLength > 0 ? `${notesLength} / ${BOOKING_LIMITS.notes} caractères` : undefined}
              >
                <Textarea {...form.register("notes")} rows={3} maxLength={BOOKING_LIMITS.notes} data-testid="input-notes" />
              </Field>

              {bookMut.isError && !fieldError && (
                <Alert variant="destructive" data-testid="alert-booking-error">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{(bookMut.error as Error).message}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={sending} data-testid="button-confirm-booking">
                {sending
                  ? <><Loader2 className="animate-spin" aria-hidden="true" /> {redirecting ? "Ouverture du paiement…" : "Envoi en cours…"}</>
                  : <>{submitLabel} <ArrowRight aria-hidden="true" /></>}
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                {cat.depositCents > 0
                  ? "Le créneau est réservé une fois l'acompte payé."
                  : naturo.requiresApproval ? "Vous recevez un récapitulatif, puis sa réponse par e-mail." : "Vous recevez une confirmation par e-mail."}
              </p>
            </form>
          </section>
        )}

        {step === 5 && booked && (
          <BookingConfirmation
            confirmed={booked} naturo={naturo} email={booked.email} backHref={backHref}
            emailConfigured={booked.emailConfigured} pending={booked.pending} manageUrl={booked.manageUrl}
          />
        )}
      </main>
    </div>
  );
}
