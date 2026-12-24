/** Onglet Documents : fichiers joints à la fiche, partagés ou non avec la cliente. */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ClipboardList, Download, File, Trash2, Upload } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { HelpNote } from "@/components/HelpNote";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { formatDateCabinet } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { readAsBase64 } from "@/lib/read-file";

export interface ClientDocumentMeta {
  id: number;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: string | null;
  sharedWithClient?: boolean;
  createdAt: number;
}

const MAX_BYTES = 5 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  const n = bytes < 1024 ? bytes : bytes < 1024 * 1024 ? bytes / 1024 : bytes / (1024 * 1024);
  return `${n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${bytes < 1024 ? "o" : bytes < 1024 * 1024 ? "Ko" : "Mo"}`;
}

export function ClientDocuments({ clientId, documents }: { clientId: number; documents: ClientDocumentMeta[] }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const inputRef = useRef<HTMLInputElement>(null);
  const kindRef = useRef<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/clients", clientId, "documents"] });
  const onError = (e: Error) => toast({ title: "Action impossible", description: e.message, variant: "destructive" });

  const share = useMutation({
    mutationFn: ({ id, shared }: { id: number; shared: boolean }) => apiRequest("PATCH", `/api/documents/${id}`, { sharedWithClient: shared }),
    onSuccess: refresh, onError,
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/documents/${id}`),
    onSuccess: () => { void refresh(); toast({ title: "Document supprimé", variant: "success" }); }, onError,
  });

  const pick = (kind: string | null) => { kindRef.current = kind; inputRef.current?.click(); };
  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // le même fichier peut être choisi deux fois
    if (!file) return;
    if (file.size > MAX_BYTES) {
      return toast({ title: "Fichier trop volumineux", description: `« ${file.name} » pèse ${formatFileSize(file.size)}, le maximum est 5 Mo.`, variant: "destructive" });
    }
    setUploading(true);
    try {
      await apiRequest("POST", `/api/clients/${clientId}/documents`, {
        filename: file.name, mimeType: file.type || "application/octet-stream", dataBase64: await readAsBase64(file), kind: kindRef.current,
      });
      void refresh();
      toast({ title: "Document enregistré", description: file.name, variant: "success" });
    } catch (err) {
      toast({ title: "Document non enregistré", description: (err as Error).message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <div className="mb-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <input ref={inputRef} type="file" className="hidden" onChange={upload} data-testid="input-file-upload" />
        <Button type="button" variant="outline" onClick={() => pick("formulaire_externe")} disabled={uploading}
          title="Rattacher un questionnaire rempli ailleurs (PDF, export Google Forms…)" data-testid="button-upload-external-form">
          <ClipboardList /> Formulaire externe
        </Button>
        <Button type="button" onClick={() => pick(null)} disabled={uploading} data-testid="button-upload-document">
          <Upload /> {uploading ? "Envoi en cours…" : "Ajouter un fichier"}
        </Button>
      </div>

      {documents.length === 0 ? (
        <EmptyState icon={File} title="Aucun document pour cette cliente" description="Rangez ici analyses, bilans et ordonnances." />
      ) : (
        <ul className="card-naturo divide-y py-1">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-start gap-3 py-3" data-testid={`document-${doc.id}`}>
              <File className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold [overflow-wrap:anywhere]" data-testid={`text-doc-name-${doc.id}`}>{doc.filename}</p>
                <p className="text-xs text-muted-foreground">
                  {formatFileSize(doc.sizeBytes)}, ajouté le {formatDateCabinet(doc.createdAt)}
                </p>
                {doc.kind === "formulaire_externe" && <Badge variant="secondary" className="mt-1">Formulaire externe</Badge>}
                <label className="mt-1 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground tactile:min-h-11">
                  <Checkbox checked={!!doc.sharedWithClient} disabled={share.isPending} onCheckedChange={(v) => share.mutate({ id: doc.id, shared: !!v })} data-testid={`checkbox-share-document-${doc.id}`} />
                  Visible dans l'espace de la cliente
                </label>
              </div>
              <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                <Button asChild variant="ghost" size="icon" className="text-primary">
                  <a href={`/api/documents/${doc.id}/download`} download={doc.filename} data-testid={`button-download-document-${doc.id}`} aria-label={`Télécharger ${doc.filename}`}><Download /></a>
                </Button>
                <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={async () => {
                    if (await confirm({ title: "Supprimer ce document ?", description: `Le fichier « ${doc.filename} » sera supprimé définitivement.`, confirmLabel: "Supprimer", cancelLabel: "Annuler", destructive: true })) remove.mutate(doc.id);
                  }}
                  data-testid={`button-delete-document-${doc.id}`} aria-label={`Supprimer ${doc.filename}`}>
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4">
        <HelpNote title="Qui voit ces documents ?">
          <p>Rangez ici les <strong>analyses, bilans, ordonnances ou tout autre fichier</strong> de cette cliente. Vous seule y avez accès, sauf si vous cochez « Visible dans l'espace de la cliente ».</p>
          <ul>
            <li><strong>Taille maximale :</strong> 5 Mo par fichier.</li>
            <li><strong>Supprimer :</strong> le fichier disparaît définitivement.</li>
          </ul>
        </HelpNote>
      </div>
    </>
  );
}
