import { useState, type FormEvent } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ClientCombobox } from "@/components/ClientCombobox";
import { Field } from "@/components/Field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ASSISTANT_THEMES, THEME_OTHER } from "@shared/assistant-themes";
import type { Client, AiDiscussion } from "@shared/schema";

const MODES = [
  { id: "theme", label: "Thématique" },
  { id: "client", label: "Pour une cliente" },
] as const;

export function NewDiscussionDialog({
  open, onOpenChange, onCreated,
}: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (d: AiDiscussion) => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"client" | "theme">("theme");
  const [clientId, setClientId] = useState<string>("");
  const [theme, setTheme] = useState<string>(ASSISTANT_THEMES[0]);
  const [customTheme, setCustomTheme] = useState("");
  const { data: clients = [], isError: clientsFailed } = useQuery<Client[]>({ queryKey: ["/api/clients"], enabled: open });

  const createMut = useMutation({
    mutationFn: async (body: { clientId: number } | { theme: string | null }): Promise<AiDiscussion> =>
      (await apiRequest("POST", "/api/discussions", body)).json(),
    onSuccess: (d) => {
      queryClient.setQueryData<AiDiscussion[]>(["/api/discussions"], (old = []) => [d, ...old.filter((x) => x.id !== d.id)]);
      queryClient.invalidateQueries({ queryKey: ["/api/discussions"], exact: true });
      onOpenChange(false);
      onCreated(d);
    },
    onError: (e: Error) => toast({ title: "La discussion n'a pas été créée", description: e.message, variant: "destructive" }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (createMut.isPending) return;
    if (mode === "client") {
      if (clientId) createMut.mutate({ clientId: Number(clientId) });
    } else {
      const t = theme === THEME_OTHER ? customTheme.trim() : theme;
      createMut.mutate({ theme: t || null });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nouvelle discussion</DialogTitle>
          <DialogDescription>Pour une cliente, Naturobot tient compte de sa fiche.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex gap-2" role="group" aria-label="Sujet de la discussion">
            {MODES.map((m) => (
              <Button
                key={m.id}
                type="button"
                variant="outline"
                aria-pressed={mode === m.id}
                onClick={() => setMode(m.id)}
                className={`flex-1 ${mode === m.id ? "border-primary/40 bg-secondary text-primary" : ""}`}
                data-testid={`button-discussion-mode-${m.id}`}
              >
                {m.label}
              </Button>
            ))}
          </div>
          {mode === "client" ? (
            <Field label="Cliente" help={clientId || clientsFailed ? undefined : "Choisissez une cliente pour créer la discussion."} error={clientsFailed && "La liste des clientes n'a pas pu être chargée."}>
              <ClientCombobox clients={clients} value={clientId} onChange={setClientId} emptyLabel="Choisissez une cliente" />
            </Field>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="discussion-theme">Thématique</Label>
                <Select value={theme} onValueChange={setTheme}>
                  <SelectTrigger id="discussion-theme" data-testid="select-theme"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSISTANT_THEMES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {theme === THEME_OTHER && (
                <Field label="Votre thématique" optional>
                  <Input value={customTheme} maxLength={120} onChange={(e) => setCustomTheme(e.target.value)} placeholder="Précisez la thématique" data-testid="input-custom-theme" />
                </Field>
              )}
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-discussion">Annuler</Button>
            <Button type="submit" disabled={createMut.isPending || (mode === "client" && !clientId)} data-testid="button-create-discussion">
              {createMut.isPending ? "Création…" : "Créer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
