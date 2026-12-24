/**
 * Import d'un carnet d'adresses CSV : aperçu avant d'écrire, puis bilan nommé ligne par ligne.
 * La même route sert aux deux, l'aperçu ne crée rien.
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { decodeTextFile } from "@/lib/read-file";

interface ImportReport {
  crees: number;
  doublons: number;
  ignorees: Array<{ ligne: number; nom: string; motif: string }>;
  avertissements: Array<{ ligne: number; motif: string }>;
  colonnesIgnorees: string[];
  exemples?: Array<{ ligne: number; firstName: string; lastName: string; email: string | null; phone: string | null }>;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function Lines({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <details className="rounded-md border px-3 py-2 text-sm" open={items.length <= 5}>
      <summary className="cursor-pointer font-bold tactile:py-2">{title}</summary>
      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-muted-foreground">
        {items.map((text, i) => <li key={i} className="[overflow-wrap:anywhere]">{text}</li>)}
      </ul>
    </details>
  );
}

export function ClientsImportDialog({ file, onClose, onPickAnother }: { file: File | null; onClose: () => void; onPickAnother: () => void }) {
  const [csv, setCsv] = useState("");
  const run = async (body: { csv: string; apercu: boolean }): Promise<ImportReport> => (await apiRequest("POST", "/api/clients/import", body)).json();
  const preview = useMutation({
    mutationFn: async (f: File) => {
      const text = decodeTextFile(new Uint8Array(await f.arrayBuffer()));
      setCsv(text);
      return run({ csv: text, apercu: true });
    },
  });
  const save = useMutation({
    mutationFn: () => run({ csv, apercu: false }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["/api/clients"] }),
  });
  useEffect(() => {
    if (!file) return;
    save.reset();
    preview.mutate(file);
  }, [file]);

  const done = save.data;
  const report = done ?? preview.data;
  const error = (preview.error ?? save.error) as Error | null;

  return (
    <Dialog open={!!file} onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="dialog-import-clients">
        <DialogHeader>
          <DialogTitle>{done ? "Import terminé" : "Vérifiez avant d'importer"}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{file?.name}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive" data-testid="text-import-error">{error.message}</p>}
        {!report && !error && <p className="flex items-center gap-2 py-6 text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Lecture du fichier…</p>}
        {report && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-lg font-bold text-heading" role="status" data-testid="text-import-summary">
              {done && <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
              {done ? plural(report.crees, "fiche créée", "fiches créées") : plural(report.crees, "fiche à créer", "fiches à créer")}
            </p>
            {!done && report.exemples && report.exemples.length > 0 && (
              <div>
                <p className="mb-1 text-sm text-muted-foreground">Les premières lignes, telles qu'elles seront lues. Vérifiez les accents et les colonnes.</p>
                <ul className="divide-y rounded-md border text-sm">
                  {report.exemples.map((r) => (
                    <li key={r.ligne} className="px-3 py-2 [overflow-wrap:anywhere]">
                      <span className="font-bold">{r.firstName} {r.lastName}</span>
                      <span className="block text-muted-foreground">{[r.email, r.phone].filter(Boolean).join(", ") || "Sans coordonnées"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Lines title={plural(report.ignorees.length, "ligne laissée de côté", "lignes laissées de côté")}
              items={report.ignorees.map((l) => `Ligne ${l.ligne}${l.nom ? `, ${l.nom}` : ""} : ${l.motif}`)} />
            <Lines title={plural(report.avertissements.length, "ligne à vérifier", "lignes à vérifier")}
              items={report.avertissements.map((l) => `Ligne ${l.ligne} : ${l.motif}`)} />
            {report.colonnesIgnorees.length > 0 && (
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Colonnes non reprises : {report.colonnesIgnorees.join(", ")}. Seuls le prénom, le nom, l'e-mail et le téléphone sont importés.</p>
            )}
          </div>
        )}
        <DialogFooter>
          {done ? <Button className="tactile:h-11" onClick={onClose} data-testid="button-import-close">Voir mes clientes</Button> : (
            <>
              <Button variant="outline" className="tactile:h-11" onClick={onPickAnother} disabled={save.isPending}>Choisir un autre fichier</Button>
              {report && report.crees > 0 && (
                <Button className="tactile:h-11" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-confirm-import">
                  {save.isPending ? <Loader2 className="animate-spin" /> : <Upload />} {save.isPending ? "Import en cours…" : `Importer ${plural(report.crees, "fiche", "fiches")}`}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
