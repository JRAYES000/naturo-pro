/**
 * NotesImportDialog — reprise d'anciennes notes de consultation (cahier, Word,
 * ancien logiciel) : texte collé, .txt ou PDF texte. L'IA les découpe en
 * consultations datées et les range dans les rubriques du compte-rendu ; la
 * praticienne relit et corrige tout avant l'enregistrement.
 */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FileText, Loader2, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import { AutoTextarea } from "@/components/AutoTextarea";
import { Field } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { plural } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { readAsBase64 } from "@/lib/read-file";

const FIELDS = [
  ["motif", "Motif"], ["anamnese", "Anamnèse"], ["bilan", "Bilan"], ["conseilsAlimentaires", "Conseils alimentaires"],
  ["hygieneDeVie", "Hygiène de vie"], ["suivi", "Suivi"], ["notesLibres", "Notes libres"],
] as const;
type FieldKey = (typeof FIELDS)[number][0];
type Consultation = { date: string | null } & Record<FieldKey, string>;
/** `shown` : rubriques ouvertes à l'arrivée. Vider l'une d'elles ne la fait pas disparaître. */
type Item = Consultation & { key: number; shown: FieldKey[] };

const MAX_BYTES = 5 * 1024 * 1024;
const localToday = () => new Date().toLocaleDateString("en-CA");
const isFilled = (c: Consultation) => FIELDS.some(([k]) => c[k].trim());

export function NotesImportDialog({ clientId, open, onClose }: { clientId: number; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ filename: string; mimeType: string; dataBase64: string } | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [partial, setPartial] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const today = localToday();

  const reset = () => { setText(""); setFile(null); setItems(null); setTruncated(false); setPartial(""); };
  const discard = () => confirm({
    title: "Abandonner cet import ?", description: "Les consultations relues et non enregistrées seront perdues.",
    confirmLabel: "Abandonner", cancelLabel: "Continuer", destructive: true,
  });

  const analyse = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/clients/${clientId}/import-notes`, file ? { file } : { text })).json(),
    onSuccess: (r: { consultations: Consultation[]; truncated: boolean }) => {
      setItems(r.consultations.map((c, key) => ({ ...c, key, shown: FIELDS.filter(([k]) => k === "motif" || c[k]).map(([k]) => k) })));
      setTruncated(r.truncated);
    },
    onError: (e: Error) => toast({ title: "Analyse impossible", description: e.message, variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async (filled: Item[]) => {
      const consultations = filled.map(({ key: _key, shown: _shown, ...c }) => c);
      return { filled, ...(await (await apiRequest("POST", `/api/clients/${clientId}/import-notes/save`, { consultations })).json()) };
    },
    onSuccess: ({ filled, created, total }: { filled: Item[]; created: number; total: number }) => {
      for (const part of ["notes", "appointments", "followups"]) void queryClient.invalidateQueries({ queryKey: ["/api/clients", clientId, part] });
      if (created < total) {
        // Les enregistrées sortent de la liste : recommencer ne les écrira pas deux fois.
        setItems(filled.slice(created));
        return setPartial(`${created} sur ${total} enregistrées. Celles qui restent sont ci-dessous : réessayez dans un instant.`);
      }
      toast({ title: "Notes importées", description: `${plural(created, "consultation")} dans l'historique.`, variant: "success" });
      reset();
      onClose();
    },
    onError: (e: Error) => toast({ title: "Rien n'a été enregistré", description: e.message, variant: "destructive" }),
  });

  async function onFile(f: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!f) return;
    if (f.size > MAX_BYTES) return toast({ title: "Fichier trop volumineux", description: "5 Mo au maximum : copiez-collez plutôt le texte.", variant: "destructive" });
    try {
      setFile({ filename: f.name, mimeType: f.type || "application/octet-stream", dataBase64: await readAsBase64(f) });
    } catch (e) {
      toast({ title: "Fichier illisible", description: (e as Error).message, variant: "destructive" });
    }
  }
  const update = (key: number, patch: Partial<Item>) => setItems((list) => list && list.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  async function close() {
    if (save.isPending) return;
    if ((items?.length || text.trim()) && !(await discard())) return;
    reset();
    onClose();
  }
  useUnsavedGuard(open && !!items?.length, { back: false });

  const filled = items?.filter(isFilled) ?? [];
  const future = filled.some((c) => c.date && c.date > today);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) void close(); }}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Importer d'anciennes notes</DialogTitle>
          <DialogDescription>
            L'IA découpe vos notes en consultations datées et les range dans les rubriques du compte-rendu, sans rien ajouter.
            Vous relisez avant d'enregistrer.
          </DialogDescription>
        </DialogHeader>

        {!items ? (
          <>
            <div className="space-y-4">
              {file ? (
                <div className="flex items-center gap-3 rounded-md border px-3 py-2">
                  <FileText className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{file.filename}</span>
                  <Button variant="ghost" size="icon" className="tactile:h-11 tactile:w-11" onClick={() => setFile(null)} aria-label="Retirer ce fichier"><X /></Button>
                </div>
              ) : (
                <Field label="Vos notes" help="Copiez-collez votre document Word ou votre ancien logiciel, dates comprises.">
                  <AutoTextarea value={text} onChange={(e) => setText(e.target.value)} className="min-h-48"
                    placeholder={"Ex. :\n12/03/2024 : fatigue chronique, dort mal. Conseils : moins de café, magnésium.\n02/05/2024 : mieux, sommeil amélioré…"}
                    data-testid="input-import-text" />
                </Field>
              )}
              <input ref={fileRef} type="file" accept=".txt,.md,.pdf,text/plain,application/pdf" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
              <Button variant="outline" className="w-full sm:w-auto tactile:h-11" onClick={() => fileRef.current?.click()} data-testid="button-import-file">
                <Upload /> {file ? "Choisir un autre fichier" : "Ou choisir un fichier .txt ou PDF"}
              </Button>
              <p className="text-sm text-muted-foreground">
                5 Mo au maximum. Un PDF scanné (photo) n'est pas lisible : copiez-en le texte. Le texte est analysé par le service d'IA de Naturo Pro (OpenRouter).
              </p>
            </div>
            <DialogFooter>
              <Button className="tactile:h-11" onClick={() => analyse.mutate()} disabled={analyse.isPending || (!file && text.trim().length < 20)} data-testid="button-import-analyse">
                {analyse.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} {analyse.isPending ? "Analyse en cours…" : "Analyser"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="space-y-4">
              {partial
                ? <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive" data-testid="text-import-partial">{partial}</p>
                : <p className="text-sm">{plural(items.length, "consultation")} à relire. Vérifiez les dates et les rubriques avant d'enregistrer.</p>}
              {truncated && <p className="rounded-md bg-secondary px-3 py-2 text-sm">Texte long : seuls les 40 000 premiers caractères ont été analysés. Importez la suite ensuite.</p>}
              {items.map((c, i) => {
                const hidden = FIELDS.filter(([k]) => !c.shown.includes(k));
                return (
                  <section key={c.key} className="space-y-3 rounded-lg border p-3 sm:p-4" aria-label={`Consultation ${i + 1}`} data-testid={`import-item-${i}`}>
                    <div className="flex items-start justify-between gap-2">
                      <Field label="Date de la consultation"
                        error={c.date && c.date > today ? "Date future : à corriger." : undefined}
                        help={!c.date ? "Sans date : rangée à aujourd'hui." : undefined}>
                        <Input type="date" max={today} value={c.date ?? ""} onChange={(e) => update(c.key, { date: e.target.value || null })} className="w-44" />
                      </Field>
                      <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10 hover:text-destructive tactile:h-11 tactile:w-11"
                        onClick={() => setItems((l) => l && l.filter((x) => x.key !== c.key))} aria-label={`Retirer la consultation ${i + 1}`}>
                        <Trash2 />
                      </Button>
                    </div>
                    {FIELDS.filter(([k]) => c.shown.includes(k)).map(([k, label]) => (
                      <Field key={k} label={label}>
                        <AutoTextarea value={c[k]} maxLength={10_000} rows={2} onChange={(e) => update(c.key, { [k]: e.target.value })} />
                      </Field>
                    ))}
                    {hidden.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Ajouter une rubrique">
                        <span className="text-sm text-muted-foreground">Ajouter une rubrique :</span>
                        {hidden.map(([k, label]) => (
                          <Button key={k} variant="outline" size="sm" className="tactile:h-11" onClick={() => update(c.key, { shown: [...c.shown, k] })}><Plus /> {label}</Button>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
            <DialogFooter className="sm:justify-between">
              <Button variant="ghost" className="tactile:h-11" disabled={save.isPending} onClick={async () => { if (await discard()) { setItems(null); setPartial(""); } }}>Recommencer</Button>
              <Button className="tactile:h-11" onClick={() => save.mutate(filled)} disabled={!filled.length || future || save.isPending} data-testid="button-import-save">
                {save.isPending ? "Enregistrement…" : `Enregistrer ${plural(filled.length, "consultation")}`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
