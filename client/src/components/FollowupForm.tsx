/**
 * FollowupForm — ajout d'une entrée au journal de suivi d'une cliente (appel,
 * e-mail, message, rencontre, note), datée du jour par défaut. Replié par défaut :
 * on ouvre d'abord la fiche pour lire. Les entrées s'affichent dans la chronologie.
 */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { Label } from "@/components/ui/label";
import { AutoTextarea } from "@/components/AutoTextarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { dayKey } from "@shared/cabinet-period";
import { zonedTimeToUtc } from "@shared/zoned-time";

export const FOLLOWUP_META: Record<string, { label: string }> = {
  appel: { label: "Appel" },
  email: { label: "E-mail" },
  message: { label: "Message" },
  rencontre: { label: "Rencontre" },
  note: { label: "Note de suivi" },
};

const today = () => dayKey(Date.now());

/** Le texte est tenu par la fiche : changer d'onglet ne l'efface pas, et la fiche prévient avant de le perdre. */
export function FollowupForm({ clientId, content, onContentChange }: { clientId: number; content: string; onContentChange: (text: string) => void }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(!!content);
  const closed = useRef(false);
  const [kind, setKind] = useState("appel");
  const [date, setDate] = useState(today());

  const close = () => {
    closed.current = true; // le curseur revient sur le bouton
    onContentChange("");
    setOpen(false);
  };

  const addMut = useMutation({
    mutationFn: async () => {
      // Jour choisi à l'heure courante (un suivi du jour garde l'ordre de saisie).
      const [y, m, d] = date.split("-").map(Number);
      const occurredAt = date === today() ? Date.now() : zonedTimeToUtc(y, m, d, 12, 0);
      return (await apiRequest("POST", `/api/clients/${clientId}/followups`, { kind, content: content.trim(), occurredAt })).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients", clientId, "followups"] });
      close();
      toast({ title: "Ajouté au journal de suivi", variant: "success" });
    },
    onError: (e: any) => toast({ title: "Entrée non ajoutée", description: e.message, variant: "destructive" }),
  });

  if (!open) {
    return (
      <div className="mb-3 flex sm:justify-end">
        <Button variant="outline" className="w-full sm:w-auto" aria-expanded={false} autoFocus={closed.current} onClick={() => setOpen(true)} data-testid="button-open-followup">
          <Plus /> Ajouter au journal
        </Button>
      </div>
    );
  }
  return (
    <div className="card-naturo mb-4" data-testid="form-followup">
      <h2 className="mb-3 text-lg">Journal de suivi</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[10rem_10rem_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="followup-kind">Type</Label>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger id="followup-kind" data-testid="select-followup-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(FOLLOWUP_META).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Field label="Date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value || today())} data-testid="input-followup-date" /></Field>
        <Field label="Ce qui s'est dit" className="col-span-2 md:col-span-1">
          <AutoTextarea autoFocus value={content} onChange={(e) => onContentChange(e.target.value)} rows={1} maxLength={5000}
            placeholder="Ex. : rappelée pour le bilan, souhaite un rendez-vous en janvier" className="min-h-10" data-testid="input-followup-content" />
        </Field>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" disabled={addMut.isPending} data-testid="button-cancel-followup" onClick={async () => {
          if (!content.trim() || await confirm({ title: "Abandonner cette entrée ?", description: "Ce que vous avez écrit sera perdu.", confirmLabel: "Abandonner", cancelLabel: "Continuer la saisie", destructive: true })) close();
        }}>Annuler</Button>
        <Button onClick={() => addMut.mutate()} disabled={!content.trim() || addMut.isPending} data-testid="button-add-followup">
          <Plus /> Ajouter
        </Button>
      </div>
    </div>
  );
}
