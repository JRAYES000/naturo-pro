/** Éditeur d'un modèle de questionnaire : questions, choix proposés, bilan noté. */
import { useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/Field";
import { NumberField } from "@/components/NumberField";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useDialogGuard } from "@/hooks/use-dialog-guard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { newQuestion, STARTER_TEMPLATES, TYPE_LABELS } from "@/lib/starter-questionnaires";
import {
  cleanQuestions, commitPendingOption, parseQuestions, parseScoring, templateProblem,
  type DraftQuestion, type DraftScoring, type QuestionType, type TemplateProblem,
} from "@shared/questionnaire";
import type { AnamnesisTemplate } from "@shared/schema";

interface Draft {
  name: string;
  description: string;
  questions: DraftQuestion[];
  scoring: DraftScoring | null;
}

interface TemplateDialogProps {
  editing: AnamnesisTemplate | "new";
  /** Réponses déjà reçues avec ce modèle, et celles qui n'ont pas gardé leurs propres questions. */
  received: number;
  receivedWithoutCopy: number;
  onClose: () => void;
}

const starterDraft = (key: string): Draft => {
  const s = STARTER_TEMPLATES.find((t) => t.key === key) ?? STARTER_TEMPLATES[0];
  return { name: s.name, description: s.description, questions: s.questions(), scoring: s.scoring?.() ?? null };
};

/** Champ fautif, retrouvé par son identifiant pour y conduire la praticienne. */
const fieldId = (p: Pick<TemplateProblem, "field" | "index">) => `modele-${p.field}${p.index ?? ""}`;

export function TemplateDialog({ editing, received, receivedWithoutCopy, onClose }: TemplateDialogProps) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const isNew = editing === "new";
  const [starterKey, setStarterKey] = useState(STARTER_TEMPLATES[0].key);
  const [draft, setDraft] = useState<Draft>(() => (editing === "new" ? starterDraft(STARTER_TEMPLATES[0].key) : {
    name: editing.name,
    description: editing.description ?? "",
    questions: parseQuestions(editing.questions),
    scoring: parseScoring(editing.scoring),
  }));
  const [baseline, setBaseline] = useState(() => JSON.stringify(draft));
  const [problem, setProblem] = useState<TemplateProblem | null>(null);
  const dirty = JSON.stringify(draft) !== baseline;
  const { requestClose, dialogProps } = useDialogGuard(dirty, "ce questionnaire", onClose);

  const { name, description, questions, scoring } = draft;
  const update = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setProblem(null); };
  const updateQuestions = (change: (qs: DraftQuestion[]) => DraftQuestion[]) => {
    setDraft((d) => ({ ...d, questions: change(d.questions) }));
    setProblem(null);
  };
  const errorOf = (field: TemplateProblem["field"], index?: number) =>
    problem?.field === field && problem.index === index ? problem.message : undefined;

  async function applyStarter(key: string) {
    if (dirty && !(await confirm({
      title: "Remplacer votre questionnaire ?",
      description: "Le modèle choisi prend la place des questions que vous avez modifiées.",
      confirmLabel: "Remplacer",
      destructive: true,
    }))) return;
    const next = starterDraft(key);
    setStarterKey(key);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setProblem(null);
  }

  const saveMut = useMutation({
    mutationFn: (body: unknown) => (isNew
      ? apiRequest("POST", "/api/anamnesis-templates", body)
      : apiRequest("PATCH", `/api/anamnesis-templates/${editing.id}`, body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/anamnesis-templates"] });
      toast({ title: "Modèle enregistré", variant: "success" });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Enregistrement impossible", description: e.message, variant: "destructive" }),
  });

  function save() {
    const clean = cleanQuestions(questions);
    const found = templateProblem({ name, questions: clean, scoring });
    setProblem(found);
    if (found) {
      document.getElementById(fieldId(found))?.focus();
      return;
    }
    saveMut.mutate({ name: name.trim(), description: description.trim() || null, questions: clean, scoring });
  }

  const addQuestion = () => {
    const index = questions.length;
    updateQuestions((qs) => [...qs, newQuestion()]);
    // Après l'affichage de la nouvelle question.
    requestAnimationFrame(() => document.getElementById(fieldId({ field: "label", index }))?.focus());
  };
  const moveQuestion = (idx: number, dir: -1 | 1) => updateQuestions((qs) => {
    const next = [...qs];
    [next[idx], next[idx + dir]] = [next[idx + dir], next[idx]];
    return next;
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent className="flex max-w-3xl flex-col gap-0 p-0 sm:p-0" aria-describedby={undefined} {...dialogProps}>
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 sm:px-6">
          <DialogTitle>{isNew ? "Nouveau modèle de questionnaire" : "Modifier le questionnaire"}</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          {received > 0 && (
            <p className="rounded-md bg-secondary px-3 py-2 text-sm text-secondary-foreground" data-testid="text-template-received">
              {receivedWithoutCopy === 0
                ? "Les réponses déjà reçues gardent leurs questions d'origine."
                : "Les réponses les plus anciennes se lisent avec les questions actuelles : pour en reformuler une, dupliquez plutôt ce modèle."}
            </p>
          )}

          <div className="space-y-4">
            {isNew && (
              <div className="space-y-1.5">
                <Label htmlFor="modele-depart">Partir d'un modèle fourni</Label>
                <Select value={starterKey} onValueChange={(key) => void applyStarter(key)}>
                  <SelectTrigger id="modele-depart" aria-describedby="modele-depart-aide" data-testid="select-starter-template"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STARTER_TEMPLATES.map((s) => <SelectItem key={s.key} value={s.key}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p id="modele-depart-aide" className="text-xs text-muted-foreground">Les questions se remplissent : modifiez, ajoutez ou supprimez ensuite.</p>
              </div>
            )}
            <Field label="Nom du modèle" error={errorOf("name")}>
              <Input id={fieldId({ field: "name" })} value={name} maxLength={255} onChange={(e) => update({ name: e.target.value })}
                placeholder="Ex. : Anamnèse initiale" data-testid="input-template-name" />
            </Field>
            <Field label="Description" optional help="Votre cliente la lit en haut du questionnaire.">
              <Textarea className="min-h-16" value={description} onChange={(e) => update({ description: e.target.value })}
                placeholder="Ex. : À remplir avant la première consultation" data-testid="input-template-description" />
            </Field>
          </div>

          <section>
            <h3 className="text-base">Questions ({questions.length})</h3>
            <ol className="mt-3 space-y-3">
              {questions.map((q, idx) => (
                <QuestionEditor
                  key={q.id}
                  question={q}
                  index={idx}
                  last={idx === questions.length - 1}
                  scored={!!scoring}
                  labelError={errorOf("label", idx)}
                  optionsError={errorOf("options", idx)}
                  onChange={(change) => updateQuestions((qs) => qs.map((x, i) => (i === idx ? change(x) : x)))}
                  onRemove={() => updateQuestions((qs) => qs.filter((_, i) => i !== idx))}
                  onMove={(dir) => moveQuestion(idx, dir)}
                />
              ))}
            </ol>
            <Button type="button" variant="outline" onClick={addQuestion} className="mt-3 w-full border-dashed"
              id={fieldId({ field: "questions" })} data-testid="button-add-question">
              <Plus /> Ajouter une question
            </Button>
          </section>

          <ScoringEditor scoring={scoring} onChange={(s) => update({ scoring: s })} errorOf={errorOf} />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-3 sm:px-6">
          {problem && <p role="alert" className="w-full text-sm text-destructive sm:w-auto sm:flex-1" data-testid="text-template-problem">{problem.message}</p>}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" onClick={() => void requestClose()} data-testid="button-cancel-template">Annuler</Button>
            <Button type="button" onClick={save} disabled={saveMut.isPending} data-testid="button-save-template">
              {saveMut.isPending ? "Enregistrement…" : "Enregistrer le modèle"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Zone de texte qui montre tout son contenu, y compris dans les navigateurs sans `field-sizing`. */
function GrowingTextarea(props: React.ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || CSS.supports("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [props.value]);
  return <Textarea ref={ref} {...props} />;
}

function QuestionEditor({ question: q, index, last, scored, labelError, optionsError, onChange, onRemove, onMove }: {
  question: DraftQuestion;
  index: number;
  last: boolean;
  scored: boolean;
  labelError?: string;
  optionsError?: string;
  onChange: (change: (q: DraftQuestion) => DraftQuestion) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const set = (patch: Partial<DraftQuestion>) => onChange((x) => ({ ...x, ...patch }));
  const n = index + 1;
  const labelId = fieldId({ field: "label", index });
  const optionId = fieldId({ field: "options", index });
  const needsOptions = q.type === "choice" || q.type === "multi";

  return (
    <li className="rounded-lg border border-border bg-card p-4" data-testid={`question-${index}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <Label htmlFor={labelId}>Question {n}</Label>
        <div className="flex">
          <Button type="button" variant="ghost" size="icon" onClick={() => onMove(-1)} disabled={index === 0}
            aria-label={`Monter la question ${n}`} data-testid={`button-move-up-${index}`}><ChevronUp /></Button>
          <Button type="button" variant="ghost" size="icon" onClick={() => onMove(1)} disabled={last}
            aria-label={`Descendre la question ${n}`} data-testid={`button-move-down-${index}`}><ChevronDown /></Button>
          <Button type="button" variant="ghost" size="icon" onClick={onRemove} className="text-muted-foreground hover:text-destructive"
            aria-label={`Supprimer la question ${n}`} data-testid={`button-remove-question-${index}`}><Trash2 /></Button>
        </div>
      </div>
      <GrowingTextarea
        id={labelId}
        className="min-h-14"
        placeholder="Ex. : Comment dormez-vous ?"
        value={q.label}
        onChange={(e) => set({ label: e.target.value })}
        aria-invalid={!!labelError}
        aria-describedby={labelError ? `${labelId}-erreur` : undefined}
        data-testid={`input-question-label-${index}`}
      />
      {labelError && <p id={`${labelId}-erreur`} className="mt-1.5 text-sm text-destructive">{labelError}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        {/* Les choix déjà écrits restent en mémoire quand le type change : revenir en arrière ne coûte rien. */}
        <Select value={q.type} onValueChange={(v) => set({ type: v as QuestionType })}>
          <SelectTrigger className="w-full sm:w-48" aria-label={`Type de réponse, question ${n}`} data-testid={`select-question-type-${index}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.entries(TYPE_LABELS) as [QuestionType, string][]).map(([type, label]) => (
              <SelectItem key={type} value={type}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CheckLine checked={!!q.required} onChange={(required) => set({ required })} testid={`checkbox-required-${index}`}>Réponse obligatoire</CheckLine>
        {scored && q.type === "scale" && (
          <CheckLine checked={!!q.reverse} onChange={(reverse) => set({ reverse })} testid={`checkbox-reverse-${index}`}>
            Échelle inversée (10 = défavorable)
          </CheckLine>
        )}
      </div>

      {needsOptions && (
        <div className="mt-3 space-y-2">
          <Label htmlFor={optionId}>Réponses possibles</Label>
          {!!q.options?.length && (
            <ul className="flex flex-wrap gap-2">
              {q.options.map((opt, i) => (
                <li key={i} className="inline-flex max-w-full items-center rounded-md bg-secondary pl-3 text-sm text-secondary-foreground">
                  <span className="min-w-0 py-1 [overflow-wrap:anywhere]">{opt}</span>
                  <button
                    type="button"
                    onClick={() => onChange((x) => ({ ...x, options: x.options?.filter((_, j) => j !== i) }))}
                    aria-label={`Retirer « ${opt} »`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:h-11 tactile:w-11"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              id={optionId}
              placeholder="Ex. : Plusieurs fois par semaine"
              value={q.pendingOption ?? ""}
              onChange={(e) => set({ pendingOption: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onChange(commitPendingOption); } }}
              aria-invalid={!!optionsError}
              aria-describedby={optionsError ? `${optionId}-erreur` : undefined}
              data-testid={`input-option-${index}`}
            />
            <Button type="button" variant="outline" className="shrink-0" onClick={() => onChange(commitPendingOption)} data-testid={`button-add-option-${index}`}>
              Ajouter
            </Button>
          </div>
          {optionsError && <p id={`${optionId}-erreur`} className="text-sm text-destructive">{optionsError}</p>}
        </div>
      )}
    </li>
  );
}

function CheckLine({ checked, onChange, testid, children }: { checked: boolean; onChange: (v: boolean) => void; testid: string; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm tactile:min-h-11">
      <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
      {children}
    </label>
  );
}

/** Lot 3a — réglage d'un bilan noté. */
function ScoringEditor({ scoring, onChange, errorOf }: {
  scoring: DraftScoring | null;
  onChange: (s: DraftScoring | null) => void;
  errorOf: (field: TemplateProblem["field"], index?: number) => string | undefined;
}) {
  const setBand = (i: number, patch: Partial<DraftScoring["bands"][number]>) =>
    scoring && onChange({ ...scoring, bands: scoring.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const sectionError = errorOf("scoring");
  return (
    <section data-testid="scoring-editor" aria-labelledby="modele-bilan-titre">
      <h3 id="modele-bilan-titre" className="text-base">Score</h3>
      <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm">
        <input
          id={fieldId({ field: "scoring" })}
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
          checked={!!scoring}
          data-testid="checkbox-scored"
          onChange={(e) => onChange(e.target.checked
            ? { higherIsBetter: true, bands: [{ upTo: 39, label: "Faible" }, { upTo: 69, label: "Moyen" }, { upTo: 100, label: "Bon" }] }
            : null)}
        />
        <span>
          <span className="font-semibold">Bilan noté</span>
          <span className="block text-muted-foreground">Les questions « Échelle » donnent un score sur 100, suivi dans la fiche de la cliente.</span>
        </span>
      </label>
      {sectionError && <p className="mt-1.5 text-sm text-destructive">{sectionError}</p>}

      {scoring && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span id="modele-sens">Un score élevé est</span>
            <Select value={scoring.higherIsBetter ? "bon" : "mauvais"} onValueChange={(v) => onChange({ ...scoring, higherIsBetter: v === "bon" })}>
              <SelectTrigger className="w-40" aria-labelledby="modele-sens" data-testid="select-score-direction"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="bon">favorable</SelectItem>
                <SelectItem value="mauvais">défavorable</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <ul className="space-y-2">
            {scoring.bands.map((b, i) => {
              const error = errorOf("band", i) ?? errorOf("bandLimit", i);
              return (
                <li key={i}>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="shrink-0 text-muted-foreground" aria-hidden="true">Jusqu'à</span>
                    <NumberField id={fieldId({ field: "bandLimit", index: i })} value={b.upTo} onValueChange={(upTo) => setBand(i, { upTo })}
                      className="w-16 shrink-0" maxLength={3} aria-label={`Palier ${i + 1}, score maximal`} aria-invalid={!!errorOf("bandLimit", i)} />
                    <Input id={fieldId({ field: "band", index: i })} value={b.label} maxLength={120} onChange={(e) => setBand(i, { label: e.target.value })}
                      placeholder="Ex. : Vitalité moyenne" aria-label={`Palier ${i + 1}, nom`} aria-invalid={!!errorOf("band", i)} data-testid={`input-band-label-${i}`} />
                    <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive"
                      onClick={() => onChange({ ...scoring, bands: scoring.bands.filter((_, j) => j !== i) })}
                      disabled={scoring.bands.length <= 1} aria-label={`Retirer le palier ${i + 1}`}>
                      <Trash2 />
                    </Button>
                  </div>
                  {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
                </li>
              );
            })}
          </ul>
          {scoring.bands.length < 6 && (
            <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...scoring, bands: [...scoring.bands, { upTo: null, label: "" }] })} data-testid="button-add-band">
              <Plus /> Ajouter un palier
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
