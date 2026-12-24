import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useIsFetching, useMutation, useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import {
  AlertTriangle, CheckCircle2, CreditCard, Mail, Settings as SettingsIcon, Star, Unplug, UserRound,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, PARAMETRES_TABS } from "@/components/SubNav";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { PageHeader } from "@/components/PageHeader";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { SaveBar } from "@/components/SaveBar";
import { Field } from "@/components/Field";
import { NumberField } from "@/components/NumberField";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResendTutorialDialog } from "@/components/ResendTutorialDialog";
import { EInvoicingStatus, type EInvoicingStatusData } from "@/components/EInvoicingStatus";
import { TwoFactorSettings } from "@/components/TwoFactorSettings";
import { BrevoSettings } from "@/components/BrevoSettings";
import { EmailFailureNotice } from "@/components/EmailFailureNotice";
import { ReferralCard } from "@/components/ReferralCard";
import { SettingsCard, SettingSwitch } from "@/components/settings/SettingsCard";
import { SubscriptionCard } from "@/components/settings/SubscriptionCard";
import { LoginSettings } from "@/components/settings/LoginSettings";
import { GoogleAgendaCard } from "@/components/settings/GoogleAgendaCard";
import { BillingCard } from "@/components/settings/BillingCard";
import { PrivacySection } from "@/components/settings/PrivacySection";
import { DraftInput } from "@/components/settings/DraftInput";
import { fieldId, toDraft, type DraftProps, type SettingsDraft } from "@/components/settings/settings-draft";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import type { ApiError } from "@/lib/api-error";
import { diffPayload, withHttps } from "@/lib/diff-payload";
import { googleErrorMessage } from "@/lib/google-error";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";

const PROFILE_KEY = ["/api/profile"];

const SECTIONS = [
  { id: "compte", label: "Compte et abonnement" },
  { id: "rappels", label: "E-mails et rappels" },
  { id: "facturation", label: "Facturation" },
  { id: "connexions", label: "Connexions" },
  { id: "confidentialite", label: "Confidentialité" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, "0")} h`;

export default function Settings() {
  const { toast } = useToast();
  const { data, error, refetch } = useQuery<any>({ queryKey: PROFILE_KEY });
  const user = data?.user;
  const { current, goTo, summary } = useSections(!!user);

  const [edits, setEdits] = useState<Partial<SettingsDraft>>({});
  const [refused, setRefused] = useState<{ field: string; message: string } | null>(null);
  // Le brouillon est « ce que dit le serveur, plus ce qui est tapé » : relire le profil ne perd aucune saisie.
  const saved = useMemo(() => toDraft(user), [user]);
  const draft = { ...saved, ...edits };
  const payload = diffPayload(draft, saved, ["name"]);
  const dirty = !!user && Object.keys(payload).length > 0;
  useUnsavedGuard(dirty);

  const edit = (patch: Partial<SettingsDraft>) => {
    setEdits((e) => ({ ...e, ...patch }));
    if (refused && refused.field in patch) setRefused(null);
  };
  const form: DraftProps = { draft, edit, errorOf: (f) => (refused?.field === f ? refused.message : undefined) };

  const onSaved = (d: any) => {
    queryClient.setQueryData(PROFILE_KEY, d);
    queryClient.setQueryData(SESSION_KEY, d);
    queryClient.invalidateQueries({ queryKey: ["/api/einvoicing/status"] });
    queryClient.invalidateQueries({ queryKey: ["/api/reminders/stats"] });
  };
  const patchProfile = async (body: object) => (await apiRequest("PATCH", "/api/profile", body)).json();
  const showRefusal = (e: ApiError) => {
    const field = e.body?.field as string | undefined;
    const target = field ? document.getElementById(fieldId(field)) : null;
    if (!field || !target) {
      toast({ title: "Enregistrement impossible", description: e.message, variant: "destructive" });
      return;
    }
    setRefused({ field, message: e.message });
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus({ preventScroll: true });
  };

  const saveMut = useMutation({
    mutationFn: (sent: { edits: Partial<SettingsDraft>; body: object }) => patchProfile(sent.body),
    onSuccess: (d, sent) => {
      onSaved(d);
      setRefused(null);
      // Ce qu'elle a tapé pendant l'envoi reste à enregistrer.
      setEdits((now) => Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (sent.edits as any)[k])));
      toast({ title: "Paramètres enregistrés", variant: "success" });
    },
    onError: showRefusal,
  });
  const save = () => {
    const body: any = { ...payload };
    for (const key of ["googleReviewUrl", "billingMediatorUrl"] as const) {
      if (typeof body[key] === "string") body[key] = withHttps(body[key]);
    }
    saveMut.mutate({ edits, body });
  };

  /** Réglage enregistré à l'instant : interrupteurs, thème, clé retirée. */
  const instant = useMutation({
    mutationFn: ({ body }: { body: Record<string, unknown>; done: string }) => patchProfile(body),
    onSuccess: (d, { done }) => { onSaved(d); toast({ title: done, variant: "success" }); },
    onError: (e: any) => toast({ title: "Réglage non enregistré", description: e.message, variant: "destructive" }),
  });
  // Pendant l'envoi, l'interrupteur montre déjà la position demandée.
  const flag = (field: string): boolean => {
    const asked = instant.isPending ? instant.variables.body[field] : undefined;
    return typeof asked === "boolean" ? asked : !!user?.[field];
  };
  const toggle = {
    value: flag,
    pending: instant.isPending,
    set: (field: string, v: boolean) => instant.mutate({ body: { [field]: v }, done: v ? "Activé" : "Désactivé" }),
  };
  const switchProps = (field: string) => ({
    checked: flag(field), disabled: instant.isPending, onChange: (v: boolean) => toggle.set(field, v),
  });

  // Retour de Google : `/?google=ok#/app/settings`.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const google = params.get("google");
    if (!google) return;
    if (google === "ok") {
      toast({ title: "Google Agenda connecté", description: "Vos rendez-vous sont maintenant synchronisés.", variant: "success" });
      queryClient.invalidateQueries({ queryKey: ["/api/google/status"] });
    } else {
      toast({ title: "Google Agenda non connecté", description: googleErrorMessage(params.get("reason")), variant: "destructive" });
    }
    params.delete("google");
    params.delete("reason");
    params.set("section", "connexions");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params}${window.location.hash}`);
  }, [toast]);

  const header = (
    <>
      <SubNav group="parametres" tabs={PARAMETRES_TABS} />
      <PageHeader icon={SettingsIcon} title="Paramètres" subtitle="Votre compte, vos e-mails, vos factures et vos connexions." />
    </>
  );
  if (error && !user) return <AppLayout>{header}<LoadError what="vos paramètres" error={error} onRetry={refetch} /></AppLayout>;
  if (!user) return <AppLayout>{header}<Loading variant="list" count={5} /></AppLayout>;

  const subscribed = user.plan === "active" && !!user.stripeSubscriptionId;
  return (
    <AppLayout>
      {header}
      <HelpNote>
        <p>Vous réglez ici, une fois pour toutes, ce qui fait tourner l'application au quotidien.</p>
        <ul>
          <li><strong>Les champs</strong> attendent le bouton « Enregistrer », qui apparaît en bas de l'écran dès que vous modifiez quelque chose.</li>
          <li><strong>Les interrupteurs</strong> s'enregistrent tout de suite.</li>
        </ul>
        <HelpTip>Pas besoin de tout remplir d'un coup. Commencez par l'envoi de vos e-mails, puis la facturation si vous éditez des factures.</HelpTip>
      </HelpNote>

      <div className="pb-24 lg:grid lg:grid-cols-[12rem_minmax(0,48rem)] lg:gap-10">
        {/* Sous 1024 px, une barre collée sous l'en-tête : on change de section sans remonter la page. */}
        <nav
          aria-label="Sommaire des paramètres"
          className="sticky top-[61px] z-10 -mx-4 mb-6 border-b bg-background sm:-mx-6 md:top-0 lg:static lg:mx-0 lg:mb-0 lg:border-0"
        >
          <ul
            ref={summary}
            className="flex gap-1 overflow-x-auto px-4 py-2 [scrollbar-width:none] motion-safe:scroll-smooth sm:px-6 lg:sticky lg:top-6 lg:flex-col lg:overflow-visible lg:p-0 [&::-webkit-scrollbar]:hidden"
          >
            {SECTIONS.map((s) => (
              <li key={s.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => goTo(s.id)}
                  aria-current={current === s.id ? "true" : undefined}
                  className={`w-full whitespace-nowrap rounded-md px-3 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring tactile:min-h-11 ${
                    current === s.id ? "bg-secondary text-primary" : "text-muted-foreground hover:bg-secondary hover:text-primary"
                  }`}
                  data-testid={`link-section-${s.id}`}
                >
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Un champ atteint au clavier s'arrête sous la barre collée, pas dessous. */}
        <div className="min-w-0 space-y-14 [&_:is(a,button,input)]:scroll-mt-16 lg:[&_:is(a,button,input)]:scroll-mt-0">
          <Section id="compte">
            <SubscriptionCard />
            <SettingsCard icon={UserRound} title="Vous">
              <DraftInput form={form} name="name" label="Nom affiché" autoComplete="name" testid="input-name" />
              <LoginSettings user={user} />
              <div className="border-t pt-5">
                <SettingSwitch
                  id="switch-theme"
                  title="Mode sombre"
                  description="Un fond foncé, plus reposant le soir."
                  checked={instant.isPending && instant.variables.body.themePreference
                    ? instant.variables.body.themePreference === "dark"
                    : user.themePreference === "dark"}
                  disabled={instant.isPending}
                  onChange={(v) => instant.mutate({ body: { themePreference: v ? "dark" : "light" }, done: v ? "Mode sombre activé" : "Mode clair activé" })}
                  testid="switch-theme-dark"
                />
              </div>
            </SettingsCard>
            <TwoFactorSettings />
            <ReferralCard />
          </Section>

          <Section id="rappels">
            <EmailFailureNotice />
            <SettingsCard
              icon={Mail}
              title="Envoi des e-mails"
              testid="card-emails"
              description="La veille du rendez-vous, vos clientes reçoivent un rappel avec les boutons « Confirmer » et « Annuler ». Les messages partent par votre compte Resend."
            >
              {user.hasFullAccess
                ? <RemindersState hour={user.reminderHourLocal ?? 10} />
                : !(user.hasResendApiKey && user.emailFromAddress) && <StateLine testid="text-reminders-state">{NO_SENDER}</StateLine>}
              <div className="space-y-4">
                <div>
                  <DraftInput
                    form={form} name="resendApiKey" label="Clé Resend" type="password" autoComplete="new-password"
                    placeholder={user.hasResendApiKey ? "Clé enregistrée. Saisissez-en une autre pour la remplacer." : "re_…"} testid="input-resend-key"
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <ResendTutorialDialog
                      trigger={
                        <button type="button" className="font-semibold text-primary underline underline-offset-4 tactile:min-h-11" data-testid="link-resend-tutorial">
                          Comment obtenir ma clé ?
                        </button>
                      }
                    />
                    {user.hasResendApiKey && (
                      <RemoveKey
                        testid="button-remove-resend-key" pending={instant.isPending}
                        title="Retirer votre clé Resend ?"
                        description="Les rappels, le récap et les demandes d'avis ne partiront plus."
                        onConfirm={() => instant.mutate({ body: { resendApiKey: null }, done: "Clé Resend retirée" })}
                      />
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DraftInput form={form} name="emailFromAddress" label="Adresse d'expéditeur" inputMode="email" placeholder="noreply@votre-domaine.fr" testid="input-email-from" />
                  <DraftInput form={form} name="emailFromName" label="Nom d'expéditeur" optional placeholder="Nom de votre cabinet" testid="input-email-from-name" />
                  <DraftInput
                    form={form} name="emailReplyTo" label="Adresse de réponse" optional inputMode="email" placeholder="vous@votre-domaine.fr" className="sm:col-span-2" testid="input-email-reply-to"
                    help="Quand une cliente répond à un message automatique, sa réponse arrive ici. Utile si votre expéditeur est un « noreply@ »."
                  />
                </div>
              </div>

              <div className="space-y-4 border-t pt-5">
                <SettingSwitch id="switch-reminders" title="Rappels à vos clientes" description="Un message la veille de chaque rendez-vous." testid="switch-reminders" {...switchProps("emailRemindersEnabled")} />
                <HourSelect form={form} name="reminderHourLocal" label="Heure d'envoi des rappels (heure française)" testid="select-reminder-hour" />
              </div>
              <div className="space-y-4 border-t pt-5">
                <SettingSwitch id="switch-recap" title="Récap de votre journée" description="Un message pour vous, avec vos rendez-vous du jour." testid="switch-recap" {...switchProps("dailyRecapEnabled")} />
                <HourSelect form={form} name="recapHourLocal" label="Heure d'envoi du récap (heure française)" testid="select-recap-hour" />
              </div>
            </SettingsCard>

            {user.hasFullAccess ? <BrevoSettings /> : user.hasBrevo && (
              <LeftoverConnection
                name="Brevo"
                testid="brevo"
                release={() => apiRequest("DELETE", "/api/integrations/brevo")}
                onReleased={() => { void refetch(); }}
              />
            )}

            <SettingsCard
              icon={Star}
              title="Demandes d'avis"
              description="Deux jours après un rendez-vous terminé, votre cliente reçoit un message avec le lien vers votre fiche Google. Il part par votre compte Resend."
            >
              <DraftInput
                form={form} name="googleReviewUrl" label="Lien d'avis Google" inputMode="url" placeholder="https://g.page/r/…/review" testid="input-google-review-url"
                help="Sur votre fiche d'établissement Google, bouton « Demander des avis »."
              />
              <div className="border-t pt-5">
                <SettingSwitch id="switch-review-request" title="Demander un avis après le rendez-vous" testid="switch-review-request" {...switchProps("reviewRequestEnabled")} />
              </div>
            </SettingsCard>
          </Section>

          <Section id="facturation">
            <BillingCard form={form} toggle={toggle} fullAccess={!!user.hasFullAccess} />
            {user.hasFullAccess ? <EInvoicingStatus /> : <LeftoverSuperPdp />}
          </Section>

          <Section id="connexions">
            <GoogleAgendaCard fullAccess={!!user.hasFullAccess} />
            <SettingsCard
              icon={CreditCard}
              title="Paiements en ligne"
              testid="card-stripe"
              description={<>Demandez un <strong>acompte au moment de la réservation</strong> pour limiter les rendez-vous manqués. L'argent va directement sur votre compte Stripe.</>}
            >
              {user.stripeMode && (
                user.stripeMode === "live"
                  ? <StateLine ok testid="text-stripe-mode">Paiements actifs</StateLine>
                  : <StateLine testid="text-stripe-mode">Mode test : vos clientes ne peuvent pas payer</StateLine>
              )}
              <div>
                <DraftInput
                  form={form} name="stripeSecretKey" label="Clé secrète Stripe" type="password" autoComplete="new-password" testid="input-stripe-key"
                  placeholder={user.hasStripeSecretKey ? "Clé enregistrée. Saisissez-en une autre pour la remplacer." : "sk_live_…"}
                  help="Pour encaisser vos clientes, collez la clé qui commence par sk_live_ ; celle en sk_test_ sert seulement à essayer. Vous la trouvez dans Stripe : Développeurs, puis Clés API."
                />
                {user.hasStripeSecretKey && (
                  <div className="mt-1.5 text-sm">
                    <RemoveKey
                      testid="button-remove-stripe-key" pending={instant.isPending}
                      title="Retirer votre clé Stripe ?"
                      description="Vos clientes réserveront sans payer d'acompte. Les paiements déjà reçus ne changent pas."
                      onConfirm={() => instant.mutate({ body: { stripeSecretKey: null }, done: "Clé Stripe retirée" })}
                    />
                  </div>
                )}
              </div>
              <Field
                label="Acompte demandé (% du tarif)"
                error={form.errorOf("stripeDepositPercent")}
                help="0 : réservation sans paiement. Avec 30, la cliente paie 30 % du tarif et son rendez-vous est confirmé une fois payé. Sans effet sur une prestation sans tarif."
              >
                <NumberField
                  id={fieldId("stripeDepositPercent")} className="max-w-32"
                  value={draft.stripeDepositPercent}
                  onValueChange={(v) => edit({ stripeDepositPercent: Math.min(100, v ?? 0) })}
                  data-testid="input-stripe-deposit-percent"
                />
              </Field>
            </SettingsCard>
          </Section>

          <Section id="confidentialite">
            <PrivacySection isProtected={!!user.isProtected} subscribed={subscribed} />
          </Section>
        </div>
      </div>

      <SaveBar dirty={dirty} saving={saveMut.isPending} onSave={save} onDiscard={() => { setEdits({}); setRefused(null); }} />
    </AppLayout>
  );
}

/**
 * Sommaire : section visible, et arrivée par `?section=rappels`. Les cartes se remplissent une à une
 * et poussent la page : on se replace jusqu'à la fin des chargements, sauf si elle fait défiler elle-même.
 */
function useSections(loaded: boolean) {
  const search = useSearch();
  const busy = useIsFetching() > 0;
  const [target, setTarget] = useState<SectionId | null>(null);
  const [current, setCurrent] = useState<SectionId>("compte");

  useEffect(() => {
    const params = new URLSearchParams(search);
    const asked = SECTIONS.find((s) => s.id === params.get("section"));
    if (!asked) return;
    setTarget(asked.id);
    // Effacée de l'adresse : redemander la même section fonctionnera encore.
    params.delete("section");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  }, [search]);

  // La section demandée reste allumée jusqu'à son prochain geste, même trop courte pour monter en haut de l'écran.
  const asked = useRef<SectionId | null>(null);
  const reach = (id: SectionId, smooth: boolean) => {
    asked.current = id;
    setCurrent(id);
    const el = document.getElementById(`section-${id}`);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ behavior: smooth && !reduced ? "smooth" : "auto", block: "start" });
    el?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!target || !loaded) return;
    reach(target, false);
    if (busy) return;
    // Les cartes lancent leurs lectures juste après l'affichage : attendre un vrai calme.
    const calm = setTimeout(() => { reach(target, false); setTarget(null); }, 400);
    return () => clearTimeout(calm);
  }, [target, loaded, busy]);
  useEffect(() => {
    const stop = () => { asked.current = null; setTarget(null); };
    const events = ["wheel", "pointerdown", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, stop));
  }, []);

  // Section lue : la dernière passée au-dessus du tiers de l'écran ; en bas de page, la dernière tout court.
  useEffect(() => {
    if (!loaded) return;
    const update = () => {
      if (asked.current) return;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const passed = SECTIONS.filter((s) => {
        const el = document.getElementById(`section-${s.id}`);
        return el && el.getBoundingClientRect().top <= window.innerHeight * 0.3;
      });
      setCurrent((atEnd ? SECTIONS[SECTIONS.length - 1] : passed[passed.length - 1] ?? SECTIONS[0]).id);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [loaded, busy]);

  // Au téléphone la barre défile : la section ouverte y reste visible. `scrollIntoView` ferait bouger la page.
  const summary = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = summary.current;
    const item = list?.querySelector<HTMLElement>("[aria-current]")?.parentElement;
    if (list && item) list.scrollTo({ left: item.offsetLeft - list.offsetLeft - (list.clientWidth - item.offsetWidth) / 2 });
  }, [current, loaded]);

  return { current, summary, goTo: (id: SectionId) => reach(id, true) };
}

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  return (
    <section id={`section-${id}`} aria-labelledby={`titre-${id}`} className="scroll-mt-14 space-y-5 md:scroll-mt-20 lg:scroll-mt-6">
      <h2 id={`titre-${id}`} tabIndex={-1} className="text-xl focus:outline-none">{SECTIONS.find((s) => s.id === id)!.label}</h2>
      {children}
    </section>
  );
}

/** État réel d'un envoi ou d'un paiement, en une ligne. */
function StateLine({ ok = false, testid, children }: { ok?: boolean; testid: string; children: ReactNode }) {
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <p className={`flex items-start gap-2 text-sm font-semibold ${ok ? "text-primary" : "text-amber-800 dark:text-amber-200"}`} data-testid={testid}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span>{children}</span>
    </p>
  );
}

const NO_SENDER = "Rappels inactifs : ajoutez votre clé et votre adresse d'expéditeur.";

/** Même règle que la page Rappels : sans clé ni adresse d'expéditeur, rien ne part. */
function RemindersState({ hour }: { hour: number }) {
  const { data } = useQuery<{ active: boolean; reason: string | null }>({ queryKey: ["/api/reminders/stats"] });
  if (!data) return null;
  if (data.active) return <StateLine ok testid="text-reminders-state">Rappels actifs, envoi à {hourLabel(hour)}</StateLine>;
  return (
    <StateLine testid="text-reminders-state">
      {data.reason === "disabled"
        ? "Rappels désactivés : vos clientes ne reçoivent rien la veille."
        : NO_SENDER}
    </StateLine>
  );
}

function HourSelect({ form, name, label, testid }: { form: DraftProps; name: "reminderHourLocal" | "recapHourLocal"; label: string; testid: string }) {
  return (
    <Field label={label} error={form.errorOf(name)}>
      <HourTrigger id={fieldId(name)} value={form.draft[name]} onChange={(h) => form.edit({ [name]: h })} testid={testid} />
    </Field>
  );
}
function HourTrigger({ value, onChange, testid, ...trigger }: { id: string; value: number; onChange: (h: number) => void; testid: string }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger {...trigger} className="max-w-32" data-testid={testid}><SelectValue /></SelectTrigger>
      <SelectContent>{HOURS.map((h) => <SelectItem key={h} value={String(h)}>{hourLabel(h)}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function RemoveKey({ title, description, onConfirm, pending, testid }: { title: string; description: string; onConfirm: () => void; pending: boolean; testid: string }) {
  const confirm = useConfirm();
  return (
    <button
      type="button"
      disabled={pending}
      className="font-semibold text-destructive underline underline-offset-4 tactile:min-h-11"
      onClick={async () => { if (await confirm({ title, description, confirmLabel: "Retirer la clé", destructive: true })) onConfirm(); }}
      data-testid={testid}
    >
      Retirer la clé
    </button>
  );
}

/** Compte gratuit : une connexion ouverte pendant l'essai ne sert plus, mais elle doit pouvoir se retirer. */
function LeftoverConnection({ name, testid, release, onReleased }: { name: string; testid: string; release: () => Promise<unknown>; onReleased: () => void }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const mutation = useMutation({
    mutationFn: release,
    onSuccess: () => { onReleased(); toast({ title: `${name} déconnecté` }); },
    onError: (e: any) => toast({ title: "Déconnexion impossible", description: e.message, variant: "destructive" }),
  });
  return (
    <SettingsCard icon={Unplug} title={name} description={`Votre compte ${name} reste relié, mais il ne sert pas avec le compte gratuit.`} testid={`card-leftover-${testid}`}>
      <Button
        variant="outline"
        disabled={mutation.isPending}
        onClick={async () => { if (await confirm({ title: `Déconnecter ${name} ?`, description: `Votre compte ${name} n'est pas supprimé.`, confirmLabel: "Déconnecter", destructive: true })) mutation.mutate(); }}
        data-testid={`button-release-${testid}`}
      >
        <Unplug /> Déconnecter
      </Button>
    </SettingsCard>
  );
}

function LeftoverSuperPdp() {
  const { data, refetch } = useQuery<EInvoicingStatusData>({ queryKey: ["/api/einvoicing/status"] });
  if (!data?.platform.connected) return null;
  return (
    <LeftoverConnection
      name="Super PDP"
      testid="superpdp"
      release={() => apiRequest("POST", "/api/einvoicing/superpdp/disconnect", {})}
      onReleased={() => { void refetch(); }}
    />
  );
}
