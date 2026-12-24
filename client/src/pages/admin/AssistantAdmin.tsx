/**
 * client/src/pages/admin/AssistantAdmin.tsx — Admin de l'assistant IA
 *
 * Instructions globales (cadrage du system prompt) + base de connaissances RAG
 * (supports de cours : PDF / .txt / .md ou texte collé). Réservé à l'admin.
 */

import { useState, useRef, useEffect, useMemo, type ChangeEvent } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Sparkles, Trash2, FileText, AlertCircle, Loader2, Folder, Upload } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";
import { Field } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { FeedbackReview } from "@/components/assistant/FeedbackReview";

interface KbDoc {
  id: number;
  title: string;
  filename: string | null;
  charCount: number;
  status: string;
  error: string | null;
  folder: string | null;
  createdAt: number;
}

const UNCLASSIFIED = "Non classé";
const INSTRUCTIONS_KEY = ["/api/admin/assistant/instructions"];
const DOCUMENTS_KEY = ["/api/admin/assistant/documents"];
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Rang d'un dossier pour l'ordre d'affichage : on suit la numérotation de
 *  l'arborescence Google Drive (« 1. … », « 3. … »), les non-classés en dernier. */
function folderRank(folder: string): number {
  if (folder === UNCLASSIFIED) return 9999;
  const m = folder.match(/^\s*(\d+)/);
  return m ? parseInt(m[1], 10) : 5000;
}

export default function AssistantAdmin() {
  const { toast } = useToast();
  const confirm = useConfirm();

  // ── Instructions globales ──────────────────────────────────────────────────
  const instrQuery = useQuery<{ instructions: string }>({ queryKey: INSTRUCTIONS_KEY });
  const instrData = instrQuery.data;
  const [instructions, setInstructions] = useState("");
  useEffect(() => {
    if (instrData) setInstructions(instrData.instructions || "");
  }, [instrData]);
  const instrDirty = !!instrData && instructions !== (instrData.instructions || "");
  useUnsavedGuard(instrDirty);
  // Vide : réinitialise le cadrage global. Le cache suit aussitôt, sinon la page rouverte montrait
  // l'ancienne version, qu'un nouvel enregistrement remettait en place.
  const saveInstr = useMutation({
    mutationFn: async (next: string) => {
      await apiRequest("PUT", "/api/admin/assistant/instructions", { instructions: next });
      return next;
    },
    onSuccess: (next) => {
      queryClient.setQueryData(INSTRUCTIONS_KEY, { instructions: next });
      toast({ title: next ? "Instructions enregistrées" : "Instructions réinitialisées", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Les instructions n'ont pas été enregistrées", description: e.message, variant: "destructive" }),
  });
  async function onResetInstructions() {
    const ok = await confirm({
      title: "Réinitialiser les instructions globales ?",
      description: "Le cadrage global sera entièrement vidé en base (purge). Naturobot repart sans aucune consigne personnalisée. Action irréversible.",
      confirmLabel: "Réinitialiser",
      destructive: true,
    });
    // Le champ se vide avec le cache : en cas d'échec, le texte reste à l'écran.
    if (ok) saveInstr.mutate("");
  }

  // ── Supports de cours ───────────────────────────────────────────────────────
  const docsQuery = useQuery<KbDoc[]>({ queryKey: DOCUMENTS_KEY });
  const docs = docsQuery.data ?? [];
  const [title, setTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Regroupe les supports par dossier source (arborescence Google Drive),
  // ordonnés par la numérotation des dossiers ; tri par titre à l'intérieur.
  const groupedDocs = useMemo(() => {
    const groups = new Map<string, KbDoc[]>();
    for (const d of docs) {
      const key = d.folder || UNCLASSIFIED;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(d);
    }
    const ordered = Array.from(groups.entries()).sort((a, b) => {
      const r = folderRank(a[0]) - folderRank(b[0]);
      return r !== 0 ? r : a[0].localeCompare(b[0], "fr");
    });
    for (const [, list] of ordered) {
      list.sort((x, y) => x.title.localeCompare(y.title, "fr", { numeric: true }));
    }
    return ordered;
  }, [docsQuery.data]);

  const uploadMut = useMutation({
    mutationFn: (body: any) => apiRequest("POST", "/api/admin/assistant/documents", body),
    onSuccess: async () => {
      setTitle("");
      setPasteText("");
      await queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY });
      toast({ title: "Support ajouté et indexé", variant: "success" });
    },
    onError: (e: Error) => {
      // Un support refusé apparaît dans la liste, avec la raison.
      queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY });
      toast({ title: "Le support n'a pas été ajouté", description: e.message, variant: "destructive" });
    },
  });

  const delMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/admin/assistant/documents/${id}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY });
      toast({ title: "Support supprimé", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Le support n'a pas été supprimé", description: e.message, variant: "destructive" }),
  });

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // choisir de nouveau le même fichier doit relancer l'ajout
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast({ title: "Fichier trop volumineux", description: "20 Mo au maximum. Découpez le cours en plusieurs fichiers.", variant: "destructive" });
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast({ title: "Fichier illisible", description: "Choisissez-le de nouveau.", variant: "destructive" });
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      uploadMut.mutate({ title: title.trim() || file.name, filename: file.name, mimeType: file.type || null, dataBase64: base64 });
    };
    reader.readAsDataURL(file);
  }

  function submitText() {
    if (!pasteText.trim() || !title.trim()) {
      toast({ title: "Titre et texte requis", variant: "destructive" });
      return;
    }
    uploadMut.mutate({ title: title.trim(), text: pasteText });
  }

  async function del(d: KbDoc) {
    const ok = await confirm({
      title: "Supprimer ce support ?",
      description: `« ${d.title} » sera retiré de la base de connaissances de l'assistant.`,
      confirmLabel: "Supprimer",
      destructive: true,
    });
    if (ok) delMut.mutate(d.id);
  }

  return (
    <AppLayout>
      <PageHeader
        title="Naturobot (admin)"
        subtitle="Base de connaissances : les instructions et les supports de cours que Naturobot utilise."
        icon={Sparkles}
      />

      <div className="card-naturo mb-6">
        <h2 className="mb-2 text-lg">Instructions globales</h2>
        {instrQuery.isError && !instrQuery.data ? (
          <LoadError what="les instructions" error={instrQuery.error} onRetry={instrQuery.refetch} card={false} />
        ) : instrQuery.isLoading ? (
          <Loading />
        ) : (
          <>
            <p id="instructions-help" className="mb-3 text-sm text-muted-foreground">
              Cadrage appliqué à toutes les réponses (ton, approche, ce qu'il faut privilégier ou éviter).
            </p>
            <Textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={6}
              aria-label="Instructions globales"
              aria-describedby="instructions-help"
              placeholder="Ex. : Privilégie une approche douce et progressive ; mentionne toujours les contre-indications ; reste fidèle à la méthode enseignée à l'École Naturo."
              data-testid="input-instructions"
            />
            <div className="mt-3 flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={onResetInstructions}
                disabled={saveInstr.isPending || (!instructions && !instrData?.instructions)}
                className="text-destructive"
                data-testid="button-reset-instructions"
              >
                Réinitialiser
              </Button>
              <Button onClick={() => saveInstr.mutate(instructions)} disabled={saveInstr.isPending || !instrDirty} data-testid="button-save-instructions">
                Enregistrer
              </Button>
            </div>
          </>
        )}
      </div>

      <FeedbackReview />

      <div className="card-naturo mb-6">
        <h2 className="mb-3 text-lg">Ajouter un support de cours</h2>
        <div className="space-y-4">
          <Field label="Titre" help="Facultatif pour un fichier : son nom sera repris.">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} placeholder="Ex. : Module 3, le foie en naturopathie" data-testid="input-doc-title" />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain"
              onChange={onFile}
              className="hidden"
              data-testid="input-doc-file"
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={uploadMut.isPending} data-testid="button-choose-file">
              <Upload /> Choisir un fichier
            </Button>
            <span className="text-xs text-muted-foreground">PDF, .txt ou .md, 20 Mo au maximum</span>
          </div>
          <Field label="Ou collez du texte">
            <Textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={4} placeholder="Collez ici le contenu d'un cours." data-testid="input-doc-text" />
          </Field>
          <div className="flex justify-end">
            <Button variant="outline" onClick={submitText} disabled={uploadMut.isPending} data-testid="button-add-text">
              Ajouter le texte
            </Button>
          </div>
          {uploadMut.isPending && (
            <p className="text-sm text-muted-foreground flex items-center gap-2" role="status">
              <Loader2 className="h-4 w-4 animate-spin" /> Extraction et indexation en cours…
            </p>
          )}
        </div>
      </div>

      <div className="card-naturo">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="text-lg">Supports indexés</h2>
          {docs.length > 0 && (
            <span className="text-xs text-muted-foreground" data-testid="text-docs-total">
              {docs.length.toLocaleString("fr-FR")} support{docs.length > 1 ? "s" : ""} · {groupedDocs.length} dossier{groupedDocs.length > 1 ? "s" : ""}
            </span>
          )}
        </div>
        {docsQuery.isError && !docsQuery.data ? (
          <LoadError what="les supports" error={docsQuery.error} onRetry={docsQuery.refetch} card={false} />
        ) : docsQuery.isLoading ? (
          <Loading />
        ) : docs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun support pour l'instant.</p>
        ) : (
          <div className="space-y-5">
            {groupedDocs.map(([folder, list]) => (
              <div key={folder} data-testid={`folder-group-${folder}`}>
                <div className="flex items-center gap-2 mb-1 pb-1 border-b border-border">
                  <Folder className="h-4 w-4 text-primary shrink-0" />
                  <h3 className="text-sm truncate">{folder}</h3>
                  <span className="text-xs text-muted-foreground shrink-0">({list.length})</span>
                </div>
                <ul className="divide-y divide-border">
                  {list.map((d) => (
                    <li key={d.id} className="flex items-start gap-3 py-2.5" data-testid={`doc-${d.id}`}>
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words text-sm font-semibold text-heading" title={d.title}>{d.title}</p>
                        <p className="truncate text-xs text-muted-foreground" title={d.filename ?? undefined}>
                          {(d.charCount || 0).toLocaleString("fr-FR")} caractères{d.filename ? ` · ${d.filename}` : ""}
                        </p>
                        {d.status === "processing" && (
                          <p className="flex items-start gap-1 text-xs text-muted-foreground">
                            <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin" aria-hidden="true" /> Indexation en cours, pas encore utilisé par Naturobot
                          </p>
                        )}
                        {d.status === "error" && (
                          <p className="flex items-start gap-1 text-xs text-destructive">
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /> <span className="min-w-0 break-words">{d.error || "Erreur d'indexation"}</span>
                          </p>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Supprimer ${d.title}`}
                        onClick={() => del(d)}
                        className="text-destructive"
                        data-testid={`button-delete-doc-${d.id}`}
                      >
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
