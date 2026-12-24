/**
 * Espace cliente — programme d'hygiène de vie par étapes : l'étape du jour en tête,
 * puis le relevé du jour (suivi, énergie, remarque) et les autres étapes.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, CalendarDays, CheckCircle2, Flame, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/Field";
import { Loading } from "@/components/Loading";
import { Notice } from "@/components/Notice";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { CABINET_TZ, formatJourCabinet, premierDuMois } from "@/lib/format";
import { programmeTiming } from "@/lib/portal";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { PortalFailure } from "./PortalFailure";
import { PortalContact } from "./PortalHome";

interface Stage { index: number; section: string; items: string[]; start: string | null; end: string | null }
interface Checkin { day: string; adherence: number; energy: number | null; note: string | null }
interface ProgrammeData {
  id: number; title: string; startDate: string | null; today: string;
  practitioner: { name: string; photoUrl: string | null; phone: string | null; email: string | null };
  practitionerActive: boolean;
  stages: Stage[]; current: number | null; checkins: Checkin[];
  stats: { rate: number | null; energyAvg: number | null; streak: number; checkinDays: number; windowDays: number };
}

const ADHERENCE = [
  { v: 2, label: "Oui, je l'ai suivi" },
  { v: 1, label: "En partie" },
  { v: 0, label: "Pas aujourd'hui" },
];
/** Date civile, sans heure : midi UTC tombe le même jour au cabinet. */
const noon = (d: string) => new Date(`${d}T12:00:00Z`);
const day = (d: string) => premierDuMois(noon(d).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, weekday: "short", day: "numeric", month: "long" }));

const CHOICE = "rounded-md border text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:h-11";
const choice = (on: boolean) => (on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background text-foreground hover:bg-secondary");

function StageCard({ stage, current }: { stage: Stage; current: boolean }) {
  return (
    <section className={`card-naturo ${current ? "border-primary" : ""}`}>
      {current && <p className="text-sm font-bold text-primary">Étape en cours</p>}
      <h2 className={`text-lg [overflow-wrap:anywhere] ${current ? "mt-0.5" : ""}`}>{stage.section}</h2>
      {stage.start && stage.end && <p className="text-sm text-muted-foreground">Du {day(stage.start)} au {day(stage.end)}</p>}
      <ul className="mt-3 list-disc space-y-1.5 pl-5">
        {stage.items.map((it, i) => <li key={i} className="[overflow-wrap:anywhere]">{it}</li>)}
      </ul>
    </section>
  );
}

export default function PortalProgramme() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const key = ["/api/portal/programmes", Number(id)];
  const { data, isLoading, error, refetch } = useQuery<ProgrammeData>({ queryKey: key });
  const todays = data?.checkins.find((c) => c.day === data.today);
  const [adherence, setAdherence] = useState<number | null>(null);
  const [energy, setEnergy] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const question = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (todays) { setAdherence(todays.adherence); setEnergy(todays.energy); setNote(todays.note || ""); }
  }, [todays?.day]);

  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/portal/programmes/${id}/checkins`, { adherence, energy, note: note.trim() || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      toast({ title: "Relevé enregistré", description: "Votre naturopathe le retrouve dans votre suivi.", variant: "success" });
    },
    onError: (e: Error) => {
      toast({ title: "Relevé non enregistré", description: e.message, variant: "destructive" });
      if ((e as any).status === 409) void refetch();
    },
  });
  const submit = () => {
    if (adherence === null) {
      setMissing(true);
      // Au téléphone, la question est plus haut que le bouton : sans cela, l'erreur ne se verrait pas.
      question.current?.scrollIntoView({ block: "center" });
      question.current?.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    save.mutate();
  };

  const tabTitle = data && [data.title, data.practitioner?.name].filter(Boolean).join(" · ");
  useEffect(() => { if (tabTitle) document.title = tabTitle; }, [tabTitle]);

  if (isLoading) return <main className="flex min-h-screen items-center justify-center leaf-bg"><Loading label="Chargement du programme…" /></main>;
  if (!data) return <PortalFailure error={error} kind="session" onRetry={refetch} />;

  const current = data.stages.find((s) => s.index === data.current);
  const others = data.stages.filter((s) => s !== current);
  const timing = programmeTiming(data.stages, data.today);

  return (
    <div className="min-h-screen leaf-bg">
      <PractitionerHeader name={data.practitioner.name} photoUrl={data.practitioner.photoUrl} />
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <div>
          <Link href="/espace" className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-primary hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Mon espace</Link>
          <h1 className="text-2xl [overflow-wrap:anywhere]">{data.title}</h1>
        </div>

        {current && <StageCard stage={current} current />}
        {timing && (
          <Notice icon={CalendarDays} testid="portal-programme-timing">
            {timing.state === "before"
              ? `Votre programme commence le ${formatJourCabinet(noon(timing.day))}.`
              : `Votre programme s'est terminé le ${formatJourCabinet(noon(timing.day))}.${data.practitionerActive ? " Vous pouvez encore remplir votre relevé." : ""}`}
          </Notice>
        )}

        {timing?.state === "before" ? null : data.practitionerActive ? (
          <section className="card-naturo space-y-5" data-testid="portal-checkin">
            <h2 className="text-lg">Mon relevé du jour</h2>
            <fieldset ref={question} aria-describedby={missing ? "releve-erreur" : undefined}>
              <legend className="mb-2 font-semibold">Avez-vous suivi votre programme aujourd'hui ?</legend>
              <div className="grid gap-2 sm:flex sm:flex-wrap">
                {ADHERENCE.map((a) => (
                  <button key={a.v} type="button" aria-pressed={adherence === a.v} onClick={() => { setAdherence(a.v); setMissing(false); }}
                    className={`h-10 px-4 ${CHOICE} ${choice(adherence === a.v)}`} data-testid={`button-adherence-${a.v}`}>
                    {a.label}
                  </button>
                ))}
              </div>
              {missing && <p id="releve-erreur" role="alert" className="mt-2 text-sm text-destructive">Choisissez d'abord une réponse.</p>}
            </fieldset>
            <fieldset>
              <legend className="font-semibold">Mon énergie <span className="font-normal text-muted-foreground">(facultatif)</span></legend>
              <p className="mb-2 text-sm text-muted-foreground">1 = épuisée, 5 = en pleine forme</p>
              <div className="grid grid-cols-5 gap-2 sm:flex">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" aria-pressed={energy === n} onClick={() => setEnergy(energy === n ? null : n)}
                    className={`h-10 w-full sm:w-11 ${CHOICE} ${choice(energy === n)}`} data-testid={`button-energy-${n}`}>
                    {n}
                  </button>
                ))}
              </div>
            </fieldset>
            <Field label="Une remarque pour votre naturopathe" optional>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} data-testid="input-checkin-note" />
            </Field>
            <Button size="lg" className="w-full sm:w-auto" onClick={submit} disabled={save.isPending} data-testid="button-save-checkin">
              <CheckCircle2 /> {save.isPending ? "Enregistrement…" : todays ? "Mettre à jour" : "Enregistrer"}
            </Button>
            {data.stats.checkinDays > 0 && (
              <p className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="text-adherence">
                {data.stats.streak > 1 && <Flame className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                <span>{data.stats.streak > 1 ? `${data.stats.streak} jours d'affilée, suivi` : "Suivi"} à {data.stats.rate} % sur les {data.stats.windowDays} derniers jours</span>
              </p>
            )}
          </section>
        ) : (
          <section className="card-naturo flex items-start gap-3" role="status" data-testid="portal-checkin-paused">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <p>Votre naturopathe ne reçoit pas les relevés en ce moment. Pour lui dire comment vous allez, contactez-la directement.</p>
          </section>
        )}

        {others.length > 0 && (
          <div className="space-y-3" data-testid="portal-stages">
            {others.map((s) => <StageCard key={s.index} stage={s} current={false} />)}
          </div>
        )}

        <PortalContact practitioner={data.practitioner} />
      </main>
    </div>
  );
}
