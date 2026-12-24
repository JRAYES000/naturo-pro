/** Confidentialité (RGPD) : télécharger ses données, supprimer son compte. */
import { useState } from "react";
import { AlertTriangle, Download, Shield, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/Field";
import { PasswordInput } from "@/components/PasswordInput";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

export function PrivacySection({ isProtected, subscribed }: { isProtected: boolean; subscribed: boolean }) {
  const { toast } = useToast();
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await (await apiRequest("GET", "/api/auth/me/export")).blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `naturo-pro-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ title: "Export téléchargé", description: "Le fichier est dans vos téléchargements.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Export impossible", description: e.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  return (
    <SettingsCard
      icon={Shield}
      title="Vos données"
      description="Conformément au RGPD, vous pouvez à tout moment télécharger l'intégralité de vos données ou supprimer définitivement votre compte."
    >
      <div className="space-y-3 border-t pt-5">
        <div>
          <h4 className="font-semibold">Télécharger mes données</h4>
          <p className="max-w-[75ch] text-sm text-muted-foreground">
            Un seul fichier au format JSON : profil, prestations, clientes et leurs documents, rendez-vous, notes,
            questionnaires, programmes, factures et messages. Vos clés et mots de passe n'y sont pas.
          </p>
        </div>
        <Button onClick={handleExport} disabled={exporting} variant="outline" data-testid="button-export-data">
          <Download /> {exporting ? "Préparation…" : "Télécharger mes données"}
        </Button>
      </div>

      <div className="space-y-3 border-t pt-5">
        <div>
          <h4 className="font-semibold">Supprimer mon compte</h4>
          <p className="max-w-[75ch] text-sm text-muted-foreground">
            Cette action est <strong>irréversible</strong> : clientes, rendez-vous, notes et factures sont effacés.
            Téléchargez vos données avant si vous devez les garder.
          </p>
        </div>
        {isProtected ? (
          <p className="flex items-start gap-2 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            Ce compte est protégé : il ne peut pas être supprimé ici.
          </p>
        ) : <DeleteAccount subscribed={subscribed} />}
      </div>
    </SettingsCard>
  );
}

function DeleteAccount({ subscribed }: { subscribed: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const handleDelete = async () => {
    setDeleting(true);
    setError("");
    try {
      await apiRequest("DELETE", "/api/auth/me", { password, confirm: true });
      toast({ title: "Compte supprimé", description: "Vos données ont été effacées." });
      queryClient.clear();
      setTimeout(() => {
        window.location.hash = "";
        window.location.reload();
      }, 1200);
    } catch (e: any) {
      setError(e.message);
      setDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setPassword(""); setConfirmed(false); setError(""); } }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10" data-testid="button-delete-account">
          <Trash2 /> Supprimer mon compte
        </Button>
      </DialogTrigger>
      <DialogContent data-testid="dialog-delete-account">
        <DialogHeader>
          <DialogTitle>Supprimer définitivement votre compte ?</DialogTitle>
          <DialogDescription>
            Toutes vos données seront effacées, sans retour possible.
            {subscribed && " Votre abonnement s'arrête aussi, sans nouveau prélèvement."}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void handleDelete(); }}>
          <Field label="Mot de passe actuel" error={error}>
            <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" data-testid="input-delete-password" />
          </Field>
          <div className="flex items-start gap-2">
            <Checkbox id="confirm-delete" checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} data-testid="checkbox-confirm-delete" />
            <label htmlFor="confirm-delete" className="cursor-pointer text-sm leading-snug">
              Je comprends que mes clientes, mes rendez-vous, mes notes et mes factures seront effacés définitivement.
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} data-testid="button-cancel-delete">Annuler</Button>
            <Button type="submit" variant="destructive" disabled={deleting || !password || !confirmed} data-testid="button-confirm-delete">
              <Trash2 /> {deleting ? "Suppression…" : "Supprimer définitivement"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
