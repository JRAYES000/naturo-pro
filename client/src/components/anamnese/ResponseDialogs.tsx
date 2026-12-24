/** Lecture d'une réponse reçue, et rattachement à la fiche d'une cliente. */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { ClipboardList, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ClientCombobox } from "@/components/ClientCombobox";
import { Notice } from "@/components/Notice";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDateCabinet } from "@shared/format";
import { answerRows, parseAnswers, questionsOfResponse } from "@shared/questionnaire";
import type { AnamnesisResponse, AnamnesisTemplate, Client } from "@shared/schema";
import { fullName } from "./ShareDialog";

/** Réponse telle que l'API la renvoie : sans brouillon, avec le lien tant qu'elle est attendue. */
export type ResponseRow = Omit<AnamnesisResponse, "draftAnswers"> & { link: string | null };

export function ResponseViewDialog({ response, template, who, skippedIds, onApply, applying, onAttach, onClose }: {
  response: ResponseRow;
  template: AnamnesisTemplate | undefined;
  who: string;
  /** Après un report : questions qui n'ont trouvé aucun champ de la fiche (liste vide : tout est passé). */
  skippedIds?: string[];
  onApply: () => void;
  applying: boolean;
  onAttach: () => void;
  onClose: () => void;
}) {
  const rows = answerRows(questionsOfResponse(response, template), parseAnswers(response.answers));
  const skipped = new Set(skippedIds);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-w-2xl flex-col gap-0 p-0 sm:p-0" data-testid="dialog-response">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 sm:px-6">
          <DialogTitle className="[overflow-wrap:anywhere]">{who}</DialogTitle>
          <DialogDescription>
            {template?.name ?? "Questionnaire"}{response.submittedAt ? `, reçu le ${formatDateCabinet(response.submittedAt)}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          {response.score != null && (
            <p className="font-semibold text-heading" data-testid="text-response-score">
              Score : {response.score}/100{response.scoreLabel ? `, ${response.scoreLabel}` : ""}
            </p>
          )}
          {skipped.size > 0 && (
            <Notice tone="warning" testid="text-skipped-questions">
              {skipped.size > 1
                ? `${skipped.size} réponses n'ont pas de champ dans la fiche. Elles sont marquées ci-dessous : reprenez à la main ce qui compte.`
                : "Une réponse n'a pas de champ dans la fiche. Elle est marquée ci-dessous : reprenez-la à la main si elle compte."}
            </Notice>
          )}
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ce questionnaire ne contient aucune réponse.</p>
          ) : (
            <dl className="divide-y divide-border">
              {rows.map((row, i) => (
                <div key={row.id} className="py-3 first:pt-0 last:pb-0">
                  <dt className="text-sm font-semibold [overflow-wrap:anywhere]">
                    {i + 1}. {row.label}
                    {skipped.has(row.id) && <span className="ml-2 inline-block rounded-sm bg-secondary px-2 text-xs text-secondary-foreground">Non reportée</span>}
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {row.answer === undefined
                      ? <span className="text-sm text-muted-foreground">Sans réponse</span>
                      : Array.isArray(row.answer)
                        ? <ul className="list-disc pl-5">{row.answer.map((v, j) => <li key={j}>{v}</li>)}</ul>
                        : typeof row.answer === "number" ? `${row.answer} / 10` : row.answer}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <DialogFooter className="shrink-0 border-t border-border px-5 py-3 sm:px-6">
          {!response.clientId ? (
            <Button onClick={onAttach} data-testid="button-response-attach"><UserPlus /> Rattacher à une cliente</Button>
          ) : skippedIds ? (
            <Button asChild variant="outline"><Link href={`/app/clients/${response.clientId}`} data-testid="link-response-client">Ouvrir sa fiche</Link></Button>
          ) : (
            <Button onClick={onApply} disabled={applying} data-testid="button-response-apply">
              <ClipboardList /> {applying ? "Report…" : "Reporter dans la fiche"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AttachDialog({ response, who, clients, onClose }: { response: ResponseRow; who: string; clients: Client[]; onClose: () => void }) {
  const { toast } = useToast();
  const [clientId, setClientId] = useState("");
  const client = clients.find((c) => String(c.id) === clientId && c.id !== response.clientId);
  const attachMut = useMutation({
    mutationFn: (c: Client) => apiRequest("PATCH", `/api/anamnesis-responses/${response.id}`, { clientId: c.id }),
    onSuccess: (_r, c) => {
      queryClient.invalidateQueries({ queryKey: ["/api/anamnesis-responses"] });
      toast({ title: `Réponses rattachées à ${fullName(c)}`, variant: "success" });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Rattachement impossible", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{response.clientId ? "Changer de fiche" : "Rattacher à une cliente"}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">Réponses de {who}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <div className="space-y-1.5" data-testid="select-attach-client">
            <Label htmlFor="attach-client">Cliente</Label>
            <ClientCombobox id="attach-client" clients={clients} value={clientId} onChange={setClientId} emptyLabel="Choisir une cliente" />
            <p className="text-sm text-muted-foreground">Vérifiez le nom : ces réponses de santé apparaîtront dans la fiche choisie, et le score d'un bilan dans l'espace de cette cliente.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Annuler</Button>
            <Button disabled={!client || attachMut.isPending} onClick={() => client && attachMut.mutate(client)} data-testid="button-confirm-attach">
              {client ? `Rattacher à ${fullName(client)}` : "Rattacher"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
