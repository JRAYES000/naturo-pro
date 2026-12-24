/**
 * AnamnesePublic.tsx — Page publique de saisie d'un questionnaire d'anamnèse
 * Route hash : /#/anamnese/:token (SANS ProtectedRoute, accessible par la cliente)
 *
 * La cliente arrive via un lien envoyé par sa naturopathe.
 * Elle remplit le questionnaire et l'envoie, aucun compte requis.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Check, CheckCircle2, CloudOff, Link2Off, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/Field";
import { Notice } from "@/components/Notice";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PublicMessage } from "@/components/PublicMessage";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { apiRequest } from "@/lib/queryClient";
import type { ApiError } from "@/lib/api-error";
import { cn } from "@/lib/utils";
import { isAnswerEmpty, isRequired, usableDraft, type Answers, type AnswerValue, type Question } from "@shared/questionnaire";

interface Practitioner {
  name: string;
  photoUrl: string | null;
  slug: string | null;
}

interface PublicQuestionnaire {
  name: string;
  description: string | null;
  questions: Question[];
  practitioner: Practitioner;
  /** Lien rattaché à une fiche : réponses gardées en cours de route, nom déjà connu. */
  personal: boolean;
  draft: Answers;
}

const DRAFT_DELAY = 2000;
const REQUIRED = "Cette réponse est obligatoire";
/** Repère du champ « prénom et nom » parmi les erreurs. */
const NAME_FIELD = "respondent-name";

export default function AnamnesePublicPage() {
  const { token } = useParams<{ token: string }>();
  const url = `/api/public/anamnese/${token}`;
  const { data, isLoading, error, refetch } = useQuery<PublicQuestionnaire, ApiError>({
    queryKey: ["/api/public/anamnese", token],
    queryFn: () => apiRequest("GET", url).then((r) => r.json()),
    // Relu à chaque ouverture, jamais pendant la saisie : le brouillon en mémoire serait plus ancien que l'écran.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" /> Chargement du questionnaire…
      </main>
    );
  }

  if (error?.status === 410) return <AlreadySent practitioner={error.body?.practitioner} />;
  if (error?.status === 404) {
    return (
      <PublicMessage icon={Link2Off} title="Ce lien n'est plus valable" testid="anamnese-invalid"
        action={<Button asChild variant="outline" size="lg"><Link href="/">Revenir à l'accueil</Link></Button>}>
        <p>Ce questionnaire n'existe plus, ou le lien est incomplet.</p>
        <p>Demandez à votre naturopathe de vous le renvoyer.</p>
      </PublicMessage>
    );
  }
  if (error || !data) {
    return (
      <PublicMessage icon={CloudOff} title="Connexion interrompue" testid="anamnese-offline"
        action={<Button onClick={() => void refetch()} data-testid="button-retry-anamnese">Réessayer</Button>}>
        <p>{error?.message ?? "Vérifiez votre réseau, puis réessayez."}</p>
      </PublicMessage>
    );
  }
  return <QuestionnaireForm key={token} url={url} data={data} />;
}

function Page({ practitioner, children }: { practitioner?: Practitioner; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      {practitioner && (
        <PractitionerHeader
          name={practitioner.name}
          photoUrl={practitioner.photoUrl}
          href={practitioner.slug ? `/p/${practitioner.slug}` : undefined}
          className="max-w-2xl"
          stickyOnPhone={false}
        />
      )}
      {children}
    </div>
  );
}

function Outcome({ practitioner, title, children }: { practitioner?: Practitioner; title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // La page change sous les yeux de la cliente : on la ramène en haut, et le lecteur d'écran lit le résultat.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
    document.title = title;
  }, [title]);
  return (
    <Page practitioner={practitioner}>
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-primary" aria-hidden="true" />
        <h1 ref={heading} tabIndex={-1} className="text-2xl focus:outline-none">{title}</h1>
        <p className="mt-2 text-muted-foreground">{children}</p>
      </main>
    </Page>
  );
}

const AlreadySent = ({ practitioner }: { practitioner?: Practitioner }) => (
  <Outcome practitioner={practitioner} title="Questionnaire déjà envoyé">
    Vos réponses sont bien arrivées chez {practitioner?.name ?? "votre naturopathe"}. Vous pouvez fermer cette page.
  </Outcome>
);

// ─── Formulaire ───────────────────────────────────────────────────────────────

type DraftState = "idle" | "saved" | "failed";

function QuestionnaireForm({ url, data }: { url: string; data: PublicQuestionnaire }) {
  const { questions, practitioner, personal } = data;
  const [answers, setAnswers] = useState<Answers>(() => usableDraft(questions, data.draft));
  const [respondentName, setRespondentName] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [resumed] = useState(() => Object.keys(answers).length > 0);

  useEffect(() => { document.title = data.name; }, [data.name]);

  const submitMut = useMutation<unknown, ApiError>({
    // Hors réseau, la requête part et échoue tout de suite : par défaut elle attendrait, bouton bloqué, sans un mot.
    networkMode: "always",
    mutationFn: () => apiRequest("POST", url, { answers, ...(personal ? {} : { respondentName: respondentName.trim() }) }),
    onError: (e) => {
      const missing: string[] = e.body?.missingQuestionIds ?? [];
      if (missing.length) showErrors(Object.fromEntries(missing.map((id) => [id, REQUIRED])));
    },
  });
  // Un renvoi après coupure répond « déjà soumis » : pour la cliente, c'est une réussite.
  const sent = submitMut.isSuccess || submitMut.error?.status === 410;

  // ── Brouillon ─────────────────────────────────────────────────────────────
  const current = JSON.stringify(answers);
  const [saved, setSaved] = useState(current);
  const [draftState, setDraftState] = useState<DraftState>("idle");
  const latest = useRef({ current, saved, sent });
  latest.current = { current, saved, sent: sent || submitMut.isPending };

  const saveDraft = useCallback(async () => {
    const { current, saved, sent } = latest.current;
    if (!personal || sent || current === saved) return;
    try {
      await apiRequest("PUT", `${url}/draft`, { answers: JSON.parse(current) });
      setSaved(current);
      setDraftState("saved");
    } catch {
      setDraftState("failed");
    }
  }, [personal, url]);

  useEffect(() => {
    if (current === saved) return;
    const timer = setTimeout(saveDraft, DRAFT_DELAY);
    return () => clearTimeout(timer);
  }, [current, saved, saveDraft]);

  // Au téléphone, changer d'application peut recharger la page : on n'attend pas la fin du délai.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void saveDraft(); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [saveDraft]);

  const started = Object.values(answers).some((a) => !isAnswerEmpty(a)) || !!respondentName.trim();
  useUnsavedGuard(!sent && !submitMut.isPending && (personal ? current !== saved : started));

  // ── Saisie ────────────────────────────────────────────────────────────────
  const clearError = (id: string) => setErrors(({ [id]: _gone, ...rest }) => rest);

  function setAnswer(id: string, value: AnswerValue | undefined) {
    setAnswers(({ [id]: _previous, ...rest }) => (value === undefined ? rest : { ...rest, [id]: value }));
    clearError(id);
  }

  function showErrors(next: Record<string, string>) {
    setErrors(next);
    const first = [NAME_FIELD, ...questions.map((q) => q.id)].find((id) => next[id]);
    const block = first && document.querySelector(`[data-question-id="${CSS.escape(first)}"]`);
    if (!block) return;
    // Centrée, une question plus haute que l'écran montrerait ses choix sans son intitulé ni l'erreur.
    block.scrollIntoView({ block: "start" });
    block.querySelector<HTMLElement>("[role=checkbox], input, textarea")?.focus({ preventScroll: true });
  }

  const missingIds = [
    ...(!personal && !respondentName.trim() ? [NAME_FIELD] : []),
    ...questions.filter((q) => isRequired(q) && isAnswerEmpty(answers[q.id])).map((q) => q.id),
  ];

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitMut.isPending) return;
    if (missingIds.length) {
      showErrors(Object.fromEntries(missingIds.map((id) => [id, id === NAME_FIELD ? "Indiquez votre prénom et votre nom" : REQUIRED])));
      return;
    }
    setErrors({});
    submitMut.mutate();
  }

  if (submitMut.isSuccess) {
    return (
      <Outcome practitioner={practitioner} title="Merci !">
        Vos réponses sont arrivées chez {practitioner.name}. Vous pouvez fermer cette page.
      </Outcome>
    );
  }
  if (sent) return <AlreadySent practitioner={practitioner} />;

  const total = questions.length;
  const answered = questions.filter((q) => !isAnswerEmpty(answers[q.id])).length;

  return (
    <Page practitioner={practitioner}>
      <div className="sticky top-0 z-20 sm:top-16 border-b border-border bg-background py-2" data-testid="anamnese-progress">
        <div className="mx-auto max-w-2xl px-4 sm:px-6">
          <div className="mb-1.5 flex min-h-5 items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{answered} / {total} question{total > 1 ? "s" : ""}</span>
            <span role="status" data-testid="text-draft-state">
              {draftState === "saved" && current === saved && (
                <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Réponses gardées</span>
              )}
              {draftState === "failed" && "Hors connexion : restez sur la page"}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Questions remplies"
            aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered}>
            <div className="h-full bg-primary motion-safe:transition-all" style={{ width: `${total ? (answered / total) * 100 : 0}%` }} />
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-2xl px-4 pb-16 pt-8 sm:px-6">
        <h1 className="text-2xl [overflow-wrap:anywhere]">{data.name}</h1>
        {data.description && <p className="mt-2 text-muted-foreground">{data.description}</p>}
        <p className="mt-3 text-sm text-muted-foreground">
          Vos réponses sont transmises à {practitioner.name}, en toute confidentialité.
          {" "}Les questions marquées d'un <span className="font-bold text-destructive">*</span> sont obligatoires.
          {personal && " Vous pouvez vous arrêter et reprendre plus tard avec le même lien."}
        </p>
        {!personal && (
          <Notice className="mt-4" testid="text-no-draft">Remplissez-le en une seule fois : vos réponses ne sont pas gardées avant l'envoi.</Notice>
        )}
        {resumed && (
          <Notice tone="success" className="mt-4" testid="text-draft-resumed">Vos réponses précédentes sont toujours là : reprenez où vous en étiez.</Notice>
        )}

        <form onSubmit={handleSubmit} className="mt-8 space-y-4" noValidate>
          {!personal && (
            <QuestionCard id={NAME_FIELD} invalid={!!errors[NAME_FIELD]}>
              <Field label={<QuestionLabel required>Votre prénom et votre nom</QuestionLabel>} error={errors[NAME_FIELD]}>
                <Input
                  value={respondentName}
                  onChange={(e) => { setRespondentName(e.target.value); clearError(NAME_FIELD); }}
                  autoComplete="name"
                  maxLength={160}
                  aria-required="true"
                  data-testid="input-respondent-name"
                />
              </Field>
            </QuestionCard>
          )}
          {questions.map((q, i) => (
            <QuestionCard key={q.id} id={q.id} invalid={!!errors[q.id]}>
              <QuestionField question={q} index={i} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} error={errors[q.id]} />
            </QuestionCard>
          ))}

          <div className="space-y-4 pt-4">
            {submitMut.isError && (
              <p role="alert" className="text-sm text-destructive" data-testid="text-submit-error">
                {submitMut.error.message} Vos réponses sont toujours à l'écran.
              </p>
            )}
            <p className="text-sm text-muted-foreground" data-testid="text-required-missing">
              {missingIds.length > 0
                ? `Il reste ${missingIds.length} réponse${missingIds.length > 1 ? "s" : ""} obligatoire${missingIds.length > 1 ? "s" : ""}.`
                : "Tout ce qui est obligatoire est rempli."}
            </p>
            <Button type="submit" size="lg" className="w-full" disabled={submitMut.isPending} data-testid="button-submit-anamnese">
              {submitMut.isPending ? <><Loader2 className="animate-spin" aria-hidden="true" /> Envoi…</> : "Envoyer mes réponses"}
            </Button>
          </div>
        </form>
      </main>
    </Page>
  );
}

// ─── Questions ────────────────────────────────────────────────────────────────

function QuestionCard({ id, invalid, children }: { id: string; invalid: boolean; children: ReactNode }) {
  // Marge de défilement : la barre d'avancement reste en haut, avec l'en-tête sur grand écran.
  return (
    <div data-question-id={id} className={cn("scroll-mt-16 rounded-lg border bg-card p-4 sm:scroll-mt-32 sm:p-5", invalid ? "border-destructive" : "border-card-border")}>
      {children}
    </div>
  );
}

function QuestionLabel({ required, children }: { required: boolean; children: ReactNode }) {
  return (
    <span className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">
      {children}
      {required && <><span className="text-destructive" aria-hidden="true"> *</span><span className="sr-only"> (obligatoire)</span></>}
    </span>
  );
}

const optionClass = "flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 -mx-2 hover:bg-secondary/60";
/** Bouton radio au dessin de `Checkbox`, mais natif : les flèches du clavier passent d'un choix à l'autre. */
const radioClass = "h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-full border border-primary bg-card checked:border-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function QuestionField({ question: q, index, value, onChange, error }: {
  question: Question;
  index: number;
  value: AnswerValue | undefined;
  onChange: (value: AnswerValue | undefined) => void;
  error?: string;
}) {
  const required = isRequired(q);
  const label = <QuestionLabel required={required}>{index + 1}. {q.label}</QuestionLabel>;
  const options = q.options ?? [];
  const isGroup = q.type === "scale" || ((q.type === "choice" || q.type === "multi") && options.length > 0);

  // Une question à choix enregistrée sans aucun choix se répond en texte libre.
  if (!isGroup) {
    const props = {
      value: typeof value === "string" ? value : "",
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
      "aria-required": required,
      "data-testid": `field-${q.id}`,
    };
    return (
      <Field label={label} error={error}>
        {q.type === "textarea" ? <Textarea className="min-h-28" {...props} /> : <Input {...props} />}
      </Field>
    );
  }

  const errorId = `err-${q.id}`;
  const described = error ? errorId : undefined;
  return (
    <fieldset className="min-w-0" aria-describedby={described} data-testid={q.type === "scale" ? `range-${q.id}` : undefined}>
      <legend className={error ? "mb-1" : "mb-3"}>{label}</legend>
      {error && <p id={errorId} role="alert" className="mb-3 text-sm text-destructive">{error}</p>}

      {q.type === "scale" && (
        <>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <label key={n} className="cursor-pointer">
                <input type="radio" name={q.id} value={n} checked={value === n} onChange={() => onChange(n)} className="peer sr-only"
                  aria-invalid={!!error} data-testid={`scale-${q.id}-${n}`} />
                <span className="flex h-11 items-center justify-center rounded-md border border-input bg-card text-base font-semibold tabular-nums transition-colors hover:bg-secondary peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                  {n}
                </span>
              </label>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-xs text-muted-foreground">
            <span>1 : le plus faible</span>
            <span>10 : le plus fort</span>
          </div>
        </>
      )}

      {q.type === "choice" && options.map((opt) => (
        <label key={opt} className={optionClass}>
          <input type="radio" name={q.id} value={opt} checked={value === opt} onChange={() => onChange(opt)} className={radioClass}
            aria-invalid={!!error} data-testid={`radio-${q.id}-${opt}`} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{opt}</span>
        </label>
      ))}

      {q.type === "multi" && options.map((opt) => {
        const chosen = Array.isArray(value) ? value : [];
        return (
          <label key={opt} className={optionClass}>
            <Checkbox checked={chosen.includes(opt)} aria-invalid={!!error} data-testid={`checkbox-${q.id}-${opt}`}
              onCheckedChange={() => onChange(chosen.includes(opt) ? chosen.filter((v) => v !== opt) : [...chosen, opt])} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{opt}</span>
          </label>
        );
      })}

      {/* Un bouton radio ne se décoche pas : sans cela, une réponse facultative donnée par erreur resterait. */}
      {!required && q.type !== "multi" && value !== undefined && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 -ml-3 text-muted-foreground" onClick={() => onChange(undefined)} data-testid={`button-clear-${q.id}`}>
          Effacer ma réponse
        </Button>
      )}
    </fieldset>
  );
}
