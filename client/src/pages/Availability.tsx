import { useId, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CalendarCheck, CalendarOff, Clock, CopyPlus, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { AvailabilitySlot, BlockedDate } from "@shared/schema";
import { AppLayout } from "@/components/AppLayout";
import { ExampleNotice } from "@/components/ExampleNotice";
import { Field } from "@/components/Field";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { PageHeader } from "@/components/PageHeader";
import { SaveBar } from "@/components/SaveBar";
import { SubNav, PAGE_PUBLIQUE_TABS } from "@/components/SubNav";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToastAction } from "@/components/ui/toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { formatDateCourteCabinet } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { withIntent } from "@/lib/url-intent";
import { DAYS, sameWeek, STANDARD_WEEK, weekErrors, type DraftSlot } from "@/lib/week-hours";

const NO_SLOT: DraftSlot[] = [];

export default function Availability() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data, error, refetch } = useQuery<AvailabilitySlot[]>({ queryKey: ["/api/availability"] });
  const saved = useMemo<DraftSlot[]>(
    () => data?.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime })) ?? NO_SLOT,
    [data],
  );
  // `null` = rien de touché : la page montre l'enregistré. Un rechargement n'écrase donc pas une saisie.
  const [edited, setEdited] = useState<DraftSlot[] | null>(null);
  const draft = edited ?? saved;
  const dirty = !!data && !!edited && !sameWeek(edited, saved);
  const errors = useMemo(() => weekErrors(draft), [draft]);
  const [copyMenuFor, setCopyMenuFor] = useState<number | null>(null);
  const [copyTargets, setCopyTargets] = useState<Set<number>>(new Set());
  useUnsavedGuard(dirty);

  const saveMut = useMutation({
    mutationFn: async (week: DraftSlot[]) => apiRequest("PUT", "/api/availability", week),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/availability"] });
      setEdited(null);
      toast({ title: "Disponibilités enregistrées", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Impossible d'enregistrer", description: e.message, variant: "destructive" }),
  });

  const add = (dow: number) => setEdited([...draft, { dayOfWeek: dow, startTime: "09:00", endTime: "12:00" }]);
  const update = (index: number, patch: Partial<DraftSlot>) => setEdited(draft.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const remove = (index: number) => setEdited(draft.filter((_, i) => i !== index));

  async function applyStandardWeek() {
    if (draft.length > 0 && !(await confirm({
      title: "Remplacer vos horaires par des horaires types ?",
      description: `Du lundi au vendredi, de 9 h à 12 h et de 14 h à 18 h.${dirty ? " Vos modifications non enregistrées seront perdues." : ""} Rien n'est publié avant l'enregistrement.`,
      confirmLabel: "Remplacer",
      destructive: true,
    }))) return;
    setEdited(STANDARD_WEEK);
  }

  const toggleCopyTarget = (dow: number) => setCopyTargets((prev) => {
    const next = new Set(prev);
    if (!next.delete(dow)) next.add(dow);
    return next;
  });
  function applyCopy(source: number) {
    const hours = draft.filter((s) => s.dayOfWeek === source);
    setEdited([
      ...draft.filter((s) => !copyTargets.has(s.dayOfWeek)),
      ...Array.from(copyTargets).flatMap((dayOfWeek) => hours.map((s) => ({ ...s, dayOfWeek }))),
    ]);
    setCopyMenuFor(null);
  }

  return (
    <AppLayout>
      <div className="pb-24">
        <SubNav group="page-publique" tabs={PAGE_PUBLIQUE_TABS} />
        <PageHeader
          title="Disponibilités"
          subtitle="Les jours et les heures où vos clientes peuvent réserver."
          icon={Clock}
          actions={
            <Button variant="outline" onClick={applyStandardWeek} disabled={!data} title="Du lundi au vendredi, de 9 h à 12 h et de 14 h à 18 h" data-testid="button-preset-standard">
              <CalendarCheck aria-hidden="true" /> Appliquer des horaires types
            </Button>
          }
        />
        <ExampleNotice />

        <HelpNote>
          <p>
            Indiquez <strong>les jours et les heures où vous recevez</strong>, par exemple le lundi de 9 h à 12 h.
            L'application <strong>calcule les créneaux libres</strong> et les propose sur votre page de réservation.
            Un créneau déjà pris n'apparaît jamais.
          </p>
          <ol>
            <li>Pour un jour donné, choisissez <strong>« Ajouter une plage »</strong>.</li>
            <li>Indiquez l'heure de <strong>début</strong> et l'heure de <strong>fin</strong>.</li>
            <li><strong>« Copier sur… »</strong> reprend les plages d'un jour sur d'autres jours.</li>
            <li>Enregistrez avec la barre qui s'affiche <strong>en bas de l'écran</strong>.</li>
          </ol>
          <HelpTip>Un changement d'horaires ne touche pas les rendez-vous déjà pris.</HelpTip>
        </HelpNote>

        <div className="grid max-w-3xl grid-cols-1 items-start gap-6 xl:max-w-none xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {!data ? (
            error ? <LoadError what="vos horaires" error={error} onRetry={refetch} /> : <Loading variant="list" count={5} />
          ) : (
            <section className="card-naturo" aria-labelledby="week-title">
              <h2 id="week-title" className="text-lg">Vos horaires d'ouverture</h2>
              <p className="mb-4 text-sm text-muted-foreground">Changez une heure : la barre pour enregistrer s'affiche en bas de l'écran.</p>
              <div className="space-y-4">
                {DAYS.map((d) => {
                  const daySlots = draft.map((s, i) => ({ s, i })).filter(({ s }) => s.dayOfWeek === d.dow);
                  return (
                    <div key={d.dow} className="border-b border-border pb-3 last:border-0 last:pb-0">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3">
                        <h3 className="text-base text-primary">{d.label}</h3>
                        <div className="-mr-3 flex flex-wrap items-center max-[359px]:-ml-3">
                          {daySlots.length > 0 && (
                            <Button
                              variant="ghost" size="sm" aria-expanded={copyMenuFor === d.dow} data-testid={`button-copy-from-${d.dow}`}
                              onClick={() => { setCopyMenuFor(copyMenuFor === d.dow ? null : d.dow); setCopyTargets(new Set()); }}
                            >
                              <CopyPlus className="hidden sm:block" aria-hidden="true" /> Copier sur…
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => add(d.dow)} data-testid={`button-add-${d.dow}`}>
                            <Plus aria-hidden="true" /> Ajouter une plage
                          </Button>
                        </div>
                      </div>

                      {copyMenuFor === d.dow && (
                        <div className="mb-3 rounded-md bg-muted/60 p-3" data-testid={`panel-copy-${d.dow}`}>
                          <p className="mb-2 text-sm font-semibold">Copier les plages du {d.label.toLowerCase()} sur :</p>
                          <div className="mb-3 grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-3">
                            {DAYS.filter((target) => target.dow !== d.dow).map((target) => (
                              <label key={target.dow} className="flex cursor-pointer items-center gap-2 text-sm tactile:min-h-11">
                                <Checkbox
                                  checked={copyTargets.has(target.dow)} onCheckedChange={() => toggleCopyTarget(target.dow)}
                                  data-testid={`checkbox-copy-target-${target.dow}`}
                                />
                                {target.label}
                              </label>
                            ))}
                          </div>
                          <p className="mb-3 text-xs text-muted-foreground">Les plages déjà saisies ces jours-là sont remplacées.</p>
                          <div className="flex items-center gap-2">
                            <Button size="sm" onClick={() => applyCopy(d.dow)} disabled={copyTargets.size === 0} data-testid={`button-copy-apply-${d.dow}`}>Copier</Button>
                            <Button size="sm" variant="ghost" onClick={() => setCopyMenuFor(null)} data-testid={`button-copy-cancel-${d.dow}`}>Fermer</Button>
                          </div>
                        </div>
                      )}

                      {daySlots.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Fermé ce jour-là.</p>
                      ) : (
                        <div className="space-y-2">
                          {daySlots.map(({ s, i }) => {
                            const message = errors.get(i);
                            const field = (key: "startTime" | "endTime", name: string, testid: string) => (
                              <Input
                                type="time" value={s[key]} onChange={(e) => update(i, { [key]: e.target.value })}
                                aria-label={`${d.label}, ${name}`} aria-invalid={message ? true : undefined}
                                aria-describedby={message ? `slot-error-${i}` : undefined}
                                className="min-w-0 max-w-32 flex-1 max-[359px]:[&::-webkit-calendar-picker-indicator]:hidden" data-testid={testid}
                              />
                            );
                            return (
                              <div key={i}>
                                <div className="flex items-center gap-2">
                                  {field("startTime", "début", `input-start-${i}`)}
                                  <span className="shrink-0 text-muted-foreground" aria-hidden="true">à</span>
                                  {field("endTime", "fin", `input-end-${i}`)}
                                  <Button
                                    variant="ghost" size="icon" className="shrink-0 text-destructive" onClick={() => remove(i)}
                                    aria-label={`Supprimer la plage du ${d.label.toLowerCase()}, ${s.startTime || "début vide"} à ${s.endTime || "fin vide"}`}
                                    data-testid={`button-remove-${i}`}
                                  >
                                    <Trash2 aria-hidden="true" />
                                  </Button>
                                </div>
                                {message && <p id={`slot-error-${i}`} role="alert" className="mt-1 text-sm text-destructive" data-testid={`text-error-${i}`}>{message}</p>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="space-y-6">
            <BlockedDatesSection />
            <BookingRulesSection />
          </div>
        </div>
      </div>

      <SaveBar
        dirty={dirty} saving={saveMut.isPending} canSave={errors.size === 0}
        onSave={() => saveMut.mutate(draft)} onDiscard={() => setEdited(null)}
      />
    </AppLayout>
  );
}

// ─── Règles de réservation en ligne ──────────────────────────────────────────
type Choice = [number | null, string];
const NOTICE_CHOICES: Choice[] = [[0, "Aucun"], [1, "1 h"], [2, "2 h"], [4, "4 h"], [12, "12 h"], [24, "24 h"], [48, "48 h"]];
const AHEAD_CHOICES: Choice[] = [[14, "2 semaines"], [30, "1 mois"], [60, "2 mois"], [90, "3 mois"], [180, "6 mois"], [null, "Sans limite"]];
const CANCEL_CHOICES: Choice[] = [[0, "Jusqu'au rendez-vous"], [12, "12 h avant"], [24, "24 h avant"], [48, "48 h avant"], [72, "72 h avant"]];

/** « Sans limite » : une liste Radix refuse la valeur vide. */
const NO_LIMIT = "none";

function RuleSelect({ label, value, options, unit, onChange, testid, help }: {
  label: string; value: number | null; options: Choice[]; unit: string; onChange: (v: number | null) => void; testid: string; help?: string;
}) {
  const id = useId();
  // Une valeur posée autrement (72 h, 45 jours) reste affichée au lieu de laisser voir la première ligne.
  const known = options.some(([v]) => v === value) ? options : [[value, `${value} ${unit}`] as Choice, ...options];
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={String(value ?? NO_LIMIT)} onValueChange={(v) => onChange(v === NO_LIMIT ? null : Number(v))}>
        <SelectTrigger id={id} aria-describedby={help ? `${id}-help` : undefined} data-testid={testid}><SelectValue /></SelectTrigger>
        <SelectContent>{known.map(([v, l]) => <SelectItem key={String(v)} value={String(v ?? NO_LIMIT)}>{l}</SelectItem>)}</SelectContent>
      </Select>
      {help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

function BookingRulesSection() {
  const { toast } = useToast();
  const { data, error, refetch } = useQuery<{ user: Record<string, any> }>({ queryKey: ["/api/profile"] });
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => apiRequest("PATCH", "/api/profile", patch),
    onSuccess: () => toast({ title: "Règle enregistrée", variant: "success" }),
    onError: (e: Error) => toast({ title: "Règle non enregistrée", description: e.message, variant: "destructive" }),
    // Attendu : l'ancienne valeur ne réapparaît pas le temps du rechargement.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/profile"] }),
  });
  if (!data?.user) return error ? <LoadError what="vos règles de réservation" error={error} onRetry={refetch} /> : <Loading variant="list" count={1} />;

  const u: Record<string, any> = save.isPending ? { ...data.user, ...save.variables } : data.user;

  return (
    <section className="card-naturo space-y-4" data-testid="section-booking-rules" aria-labelledby="rules-title">
      <div>
        <h2 id="rules-title" className="flex items-center gap-2 text-lg"><ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /> Règles de réservation en ligne</h2>
        <p className="text-sm text-muted-foreground">Chaque réglage est enregistré dès que vous le changez.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 xl:grid-cols-1">
        <RuleSelect label="Délai avant un rendez-vous" value={u.bookingMinNoticeHours ?? 2} options={NOTICE_CHOICES} unit="h" onChange={(v) => save.mutate({ bookingMinNoticeHours: v ?? 0 })} testid="select-min-notice" />
        <RuleSelect label="Réservable jusqu'à" value={u.bookingMaxDaysAhead || null} options={AHEAD_CHOICES} unit="jours" onChange={(v) => save.mutate({ bookingMaxDaysAhead: v })} testid="select-max-ahead" />
        <RuleSelect label="Annulation ou report en ligne" value={u.bookingCancelNoticeHours || 0} options={CANCEL_CHOICES} unit="h avant" onChange={(v) => save.mutate({ bookingCancelNoticeHours: v ?? 0 })} testid="select-cancel-notice" help="Passé ce délai, la cliente doit vous contacter." />
      </div>
      <label className="flex cursor-pointer items-start gap-3">
        <Checkbox checked={!!u.bookingRequiresApproval} onCheckedChange={(v) => save.mutate({ bookingRequiresApproval: !!v })} aria-label="Valider chaque demande avant confirmation" data-testid="checkbox-requires-approval" />
        <span className="text-sm">
          <span className="font-semibold">Valider chaque demande avant confirmation</span>
          <span className="block text-muted-foreground">
            La réservation arrive «&nbsp;en attente&nbsp;»&nbsp;: vous l'acceptez ou la refusez depuis l'agenda ou le tableau de bord. Sans réponse
            sous 48 h, elle expire et la cliente est prévenue. L'acompte en ligne ne s'applique pas aux demandes à valider.
          </span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-3">
        <Checkbox checked={u.bookingNewClientsAllowed !== false} onCheckedChange={(v) => save.mutate({ bookingNewClientsAllowed: !!v })} aria-label="Accepter les nouvelles clientes en ligne" data-testid="checkbox-new-clients" />
        <span className="text-sm">
          <span className="font-semibold">Accepter les nouvelles clientes en ligne</span>
          <span className="block text-muted-foreground">Décoché, seules les clientes déjà enregistrées, avec la même adresse e-mail, peuvent réserver sur votre page.</span>
        </span>
      </label>
    </section>
  );
}

// ─── Indisponibilités : congés, absences, plages récurrentes ─────────────────
const WEEKDAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const EMPTY_BLOCK = { startDate: "", endDate: "", reason: "", allDay: true, startTime: "14:00", endTime: "18:00", weekdays: [] as number[] };

const shortDate = (d: string) => formatDateCourteCabinet(`${d}T12:00:00Z`);
function describeBlock(b: BlockedDate): string {
  const period = b.startDate === b.endDate ? shortDate(b.startDate) : `du ${shortDate(b.startDate)} au ${shortDate(b.endDate)}`;
  const days = b.weekdays ? `chaque ${b.weekdays.split(",").map((d) => WEEKDAY_NAMES[Number(d)]).join(", ")}` : "";
  const hours = b.startTime && b.endTime ? `de ${b.startTime} à ${b.endTime}` : "journée entière";
  return [period, days, hours].filter(Boolean).join(", ");
}

function BlockedDatesSection() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: blocked, error, refetch } = useQuery<BlockedDate[]>({ queryKey: ["/api/blocked-dates"] });
  const [form, setForm] = useState(EMPTY_BLOCK);
  const set = (patch: Partial<typeof EMPTY_BLOCK>) => setForm((f) => ({ ...f, ...patch }));
  const datesInverted = !!form.endDate && form.endDate < form.startDate;
  const hoursInvalid = !form.allDay && (!form.startTime || !form.endTime || form.endTime <= form.startTime);

  const addMut = useMutation({
    mutationFn: async (): Promise<{ existing?: { count: number; firstId: number | null } }> => (await apiRequest("POST", "/api/blocked-dates", {
      startDate: form.startDate,
      endDate: form.endDate || form.startDate,
      reason: form.reason.trim() || null,
      startTime: form.allDay ? null : form.startTime,
      endTime: form.allDay ? null : form.endTime,
      weekdays: form.weekdays.length ? form.weekdays : null,
    })).json(),
    onSuccess: ({ existing }) => {
      void queryClient.invalidateQueries({ queryKey: ["/api/blocked-dates"] });
      setForm(EMPTY_BLOCK);
      const n = existing?.count ?? 0;
      if (!n) {
        toast({ title: "Période bloquée", description: "Aucun créneau n'y est proposé à la réservation en ligne.", variant: "success" });
        return;
      }
      toast({
        title: `Période bloquée, mais ${n} rendez-vous existe${n > 1 ? "nt" : ""} déjà`,
        description: "Ils ne sont pas annulés : prévenez vos clientes.",
        duration: 15000,
        action: <ToastAction altText="Voir le premier rendez-vous dans l'agenda" asChild><Link href={withIntent("/app/agenda", { id: existing?.firstId })}>Voir</Link></ToastAction>,
      });
    },
    onError: (e: Error) => toast({ title: "Période non bloquée", description: e.message, variant: "destructive" }),
  });

  const delMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/blocked-dates/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/blocked-dates"] });
      toast({ title: "Indisponibilité retirée", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Suppression impossible", description: e.message, variant: "destructive" }),
  });

  return (
    <section className="card-naturo" data-testid="section-blocked-dates" aria-labelledby="blocked-title">
      <h2 id="blocked-title" className="flex items-center gap-2 text-lg"><CalendarOff className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /> Congés et absences</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Une période, une plage horaire, ou une absence qui revient chaque semaine, comme le mercredi après-midi jusqu'en juin.
        Elle est enregistrée quand vous cliquez sur « Bloquer ».
      </p>

      <form className="mb-5 space-y-4" onSubmit={(e) => { e.preventDefault(); addMut.mutate(); }}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 xl:grid-cols-2">
          <Field label="Du">
            <Input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} data-testid="input-blocked-start" />
          </Field>
          <Field label="Au, inclus" optional error={datesInverted && "La fin doit être après le début."}>
            <Input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} data-testid="input-blocked-end" />
          </Field>
          <Field label="Motif" optional className="xl:col-span-2">
            <Input placeholder="Vacances, formation…" value={form.reason} maxLength={255} onChange={(e) => set({ reason: e.target.value })} data-testid="input-blocked-reason" />
          </Field>
        </div>

        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm tactile:min-h-11">
          <Checkbox checked={form.allDay} onCheckedChange={(v) => set({ allDay: !!v })} aria-label="Journée entière" data-testid="checkbox-blocked-all-day" />
          Journée entière
        </label>
        {!form.allDay && (
          <div>
            <div className="grid max-w-xs grid-cols-2 gap-3">
              <Field label="De">
                <Input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} data-testid="input-blocked-start-time" />
              </Field>
              <Field label="À">
                <Input type="time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} data-testid="input-blocked-end-time" />
              </Field>
            </div>
            {hoursInvalid && <p role="alert" className="mt-1 text-sm text-destructive">Indiquez deux heures, la fin après le début.</p>}
          </div>
        )}

        <div role="group" aria-labelledby="blocked-weekdays">
          <p id="blocked-weekdays" className="mb-1.5 text-sm font-semibold">Seulement le <span className="font-normal text-muted-foreground">(facultatif)</span></p>
          <div className="grid max-w-sm grid-cols-7 gap-1">
            {DAYS.map(({ dow, label }, index) => {
              const on = form.weekdays.includes(dow);
              return (
                <button
                  key={dow} type="button" aria-pressed={on} aria-label={label} data-testid={`button-blocked-weekday-${index}`}
                  onClick={() => set({ weekdays: on ? form.weekdays.filter((x) => x !== dow) : [...form.weekdays, dow] })}
                  className={`h-9 rounded-md border text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:h-11 ${on ? "border-primary bg-primary text-primary-foreground" : "border-input hover:bg-secondary"}`}
                >
                  {label[0]}
                </button>
              );
            })}
          </div>
        </div>

        <Button type="submit" className="w-full sm:w-auto" disabled={addMut.isPending || !form.startDate || datesInverted || hoursInvalid} data-testid="button-add-blocked">
          <Plus aria-hidden="true" /> {addMut.isPending ? "Enregistrement…" : "Bloquer"}
        </Button>
      </form>

      {!blocked ? (
        error ? <LoadError what="vos congés" error={error} onRetry={refetch} card={false} /> : <Loading variant="list" count={2} />
      ) : blocked.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune absence prévue.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {blocked.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-2.5" data-testid={`blocked-date-${b.id}`}>
              <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <span className="block font-bold first-letter:uppercase">{describeBlock(b)}</span>
                {b.reason && <span className="text-muted-foreground">{b.reason}</span>}
              </div>
              <Button
                variant="ghost" size="icon" className="shrink-0 text-destructive" disabled={delMut.isPending}
                aria-label={`Retirer l'absence ${describeBlock(b)}`} data-testid={`button-delete-blocked-${b.id}`}
                onClick={async () => {
                  if (await confirm({ title: "Retirer cette absence ?", description: "Les créneaux de cette période pourront de nouveau être réservés.", confirmLabel: "Retirer" })) delMut.mutate(b.id);
                }}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
