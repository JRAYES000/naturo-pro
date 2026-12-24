/** Envoi d'un questionnaire : la cliente d'abord, puis le lien et le canal. */
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Copy, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ClientCombobox } from "@/components/ClientCombobox";
import { useToast } from "@/hooks/use-toast";
import { useCopy } from "@/hooks/use-copy";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { AnamnesisTemplate, Client } from "@shared/schema";

interface ShareDialogProps {
  template: AnamnesisTemplate;
  clients: Client[];
  /** Cliente déjà choisie en arrivant depuis sa fiche. */
  initialClientId?: number | null;
  onClose: () => void;
}

export const fullName = (c: Client) => `${c.firstName} ${c.lastName}`.trim();

/** Envoi du lien par e-mail, le même depuis cette fenêtre et depuis la liste des questionnaires en attente. */
export function useSendQuestionnaire() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (responseId: number): Promise<{ to: string }> =>
      (await apiRequest("POST", `/api/anamnesis-responses/${responseId}/send-email`, {})).json(),
    onSuccess: ({ to }) => toast({ title: "E-mail envoyé", description: `Le questionnaire est parti à ${to}.`, variant: "success" }),
    onError: (e: Error) => toast({ title: "Envoi impossible", description: e.message, variant: "destructive" }),
  });
}

export function ShareDialog({ template, clients, initialClientId, onClose }: ShareDialogProps) {
  const { toast } = useToast();
  const copy = useCopy();
  const linkInput = useRef<HTMLInputElement>(null);
  const [clientId, setClientId] = useState(initialClientId ? String(initialClientId) : "");
  const [created, setCreated] = useState<{ id: number; link: string } | null>(null);
  const client = clients.find((c) => String(c.id) === clientId);

  const createMut = useMutation({
    mutationFn: async (): Promise<{ id: number; link: string }> =>
      (await apiRequest("POST", "/api/anamnesis-responses", { templateId: template.id, clientId: client?.id })).json(),
    onSuccess: (resp) => {
      setCreated(resp);
      queryClient.invalidateQueries({ queryKey: ["/api/anamnesis-responses"] });
    },
    onError: (e: Error) => toast({ title: "Lien impossible à créer", description: e.message, variant: "destructive" }),
  });
  const sendMut = useSendQuestionnaire();

  // Presse-papiers refusé : le lien est sélectionné, prêt à être copié à la main.
  const copyLink = async () => {
    if (created && !(await copy(created.link, "Lien copié", "Collez-le dans un SMS ou un message."))) linkInput.current?.select();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Envoyer à une cliente</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{template.name}</DialogDescription>
        </DialogHeader>

        {!created ? (
          <div className="min-w-0 space-y-4">
            <div className="space-y-1.5" data-testid="select-share-client">
              <Label htmlFor="share-client">Cliente</Label>
              <ClientCombobox id="share-client" clients={clients} value={clientId} onChange={setClientId} emptyLabel="Sans fiche (un seul envoi)" disabled={createMut.isPending} />
              <p className="text-sm text-muted-foreground">
                {client
                  ? "Ses réponses arriveront dans sa fiche. Elle pourra s'arrêter et reprendre plus tard."
                  : "Le lien sert à une seule personne. Elle donnera son nom, et vous pourrez rattacher ses réponses à une fiche."}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Annuler</Button>
              <Button onClick={() => createMut.mutate()} disabled={createMut.isPending} data-testid="button-generate-link">
                {createMut.isPending ? "Préparation…" : client ? `Préparer le lien pour ${client.firstName}` : "Préparer le lien"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="min-w-0 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="share-link">{client ? `Lien pour ${fullName(client)}` : "Lien pour une seule personne, sans fiche"}</Label>
              <div className="flex gap-2">
                <Input id="share-link" ref={linkInput} readOnly value={created.link} onFocus={(e) => e.target.select()} className="min-w-0" data-testid="input-generated-link" />
                <Button variant={client?.email ? "outline" : "default"} onClick={() => void copyLink()} className="shrink-0" data-testid="button-copy-link">
                  <Copy /> Copier
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">Une fois le questionnaire envoyé, les réponses ne changent plus.</p>
            </div>

            {client?.email ? (
              <div className="space-y-1.5">
                <Button onClick={() => sendMut.mutate(created.id)} disabled={sendMut.isPending} className="w-full" data-testid="button-send-anamnese-email">
                  <Send /> {sendMut.isPending ? "Envoi…" : sendMut.isSuccess ? "Renvoyer par e-mail" : "Envoyer par e-mail"}
                </Button>
                <p className="text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {sendMut.isSuccess ? `Envoyé à ${client.email}` : `À ${client.email}`}
                </p>
              </div>
            ) : client && (
              <p className="text-sm text-muted-foreground">Sa fiche n'a pas d'adresse e-mail : envoyez-lui le lien par SMS ou message.</p>
            )}

            <Button variant="ghost" onClick={() => { setCreated(null); setClientId(""); sendMut.reset(); }} className="w-full" data-testid="button-share-another">
              Envoyer à une autre cliente
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
