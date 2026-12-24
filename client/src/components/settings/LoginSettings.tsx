/** Adresse de connexion et mot de passe. Chacun demande le mot de passe actuel. */
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { PasswordInput } from "@/components/PasswordInput";
import { useToast } from "@/hooks/use-toast";
import type { AuthUser } from "@/lib/auth";
import type { ApiError } from "@/lib/api-error";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { MIN_PASSWORD_LENGTH } from "@shared/account";

const refresh = () => Promise.all([
  queryClient.invalidateQueries({ queryKey: SESSION_KEY }),
  queryClient.invalidateQueries({ queryKey: ["/api/profile"] }),
]);

export function LoginSettings({ user }: { user: AuthUser }) {
  const { toast } = useToast();
  const [open, setOpen] = useState<"email" | "password" | null>(null);
  const cancelChange = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/auth/change-email"),
    onSuccess: () => { void refresh(); toast({ title: "Changement d'adresse annulé" }); },
    onError: (e: any) => toast({ title: "Annulation impossible", description: e.message, variant: "destructive" }),
  });
  return (
    <div className="space-y-5 border-t pt-5">
      <div className="space-y-3">
        <Field label="Adresse e-mail de connexion">
          <Input value={user.email} readOnly className="bg-secondary/50" data-testid="input-email" />
        </Field>
        {user.pendingEmail && (
          <p className="text-sm [overflow-wrap:anywhere]" data-testid="text-pending-email">
            Un lien attend votre clic à <strong>{user.pendingEmail}</strong>. D'ici là, votre adresse actuelle reste valable.{" "}
            <button type="button" className="font-semibold text-primary underline underline-offset-4 tactile:min-h-11" onClick={() => cancelChange.mutate()} disabled={cancelChange.isPending} data-testid="button-cancel-email-change">
              Annuler ce changement
            </button>
          </p>
        )}
        {open === "email" && <EmailForm onClose={() => setOpen(null)} />}
        {open === "password" && <PasswordForm onClose={() => setOpen(null)} />}
        {open === null && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen("email")} data-testid="button-change-email">Changer d'adresse</Button>
            <Button variant="outline" onClick={() => setOpen("password")} data-testid="button-change-password">Changer de mot de passe</Button>
          </div>
        )}
      </div>
    </div>
  );
}

function Actions({ label, pending, disabled, onClose, testid }: { label: string; pending: boolean; disabled: boolean; onClose: () => void; testid: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={disabled || pending} data-testid={testid}>{pending ? "Un instant…" : label}</Button>
      <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
    </div>
  );
}

const submit = (run: () => void) => (e: FormEvent) => { e.preventDefault(); run(); };
/** Erreur du serveur sous le champ qu'elle nomme, sinon sous le dernier. */
const errorFor = (e: ApiError | null, field: string, last = false): ReactNode =>
  e && (e.body?.field === field || (last && !e.body?.field)) ? e.message : undefined;

function EmailForm({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const change = useMutation<unknown, ApiError>({
    mutationFn: () => apiRequest("POST", "/api/auth/change-email", { email: email.trim(), password }),
    onSuccess: async () => {
      await refresh();
      toast({ title: "Lien envoyé", description: `Ouvrez le message reçu à ${email.trim()} pour terminer.`, variant: "success" });
      onClose();
    },
  });
  return (
    <form className="max-w-md space-y-3" onSubmit={submit(() => change.mutate())} data-testid="form-change-email">
      <Field label="Nouvelle adresse e-mail" error={errorFor(change.error, "email")}>
        <Input type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} data-testid="input-new-email" />
      </Field>
      <Field label="Mot de passe actuel" error={errorFor(change.error, "password", true)}>
        <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="input-change-email-password" />
      </Field>
      <Actions label="Recevoir le lien" pending={change.isPending} disabled={!email.trim() || !password} onClose={onClose} testid="button-submit-email" />
    </form>
  );
}

function PasswordForm({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const change = useMutation<unknown, ApiError>({
    mutationFn: () => apiRequest("POST", "/api/auth/change-password", { currentPassword: current, newPassword: next }),
    onSuccess: () => {
      toast({ title: "Mot de passe changé", description: "Vos autres appareils sont déconnectés.", variant: "success" });
      onClose();
    },
  });
  return (
    <form className="max-w-md space-y-3" onSubmit={submit(() => change.mutate())} data-testid="form-change-password">
      <Field label="Mot de passe actuel" error={errorFor(change.error, "password")}>
        <PasswordInput autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} data-testid="input-current-password" />
      </Field>
      <Field label="Nouveau mot de passe" help={`${MIN_PASSWORD_LENGTH} caractères au minimum.`} error={errorFor(change.error, "newPassword", true)}>
        <PasswordInput autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} data-testid="input-new-password" />
      </Field>
      <Actions label="Changer mon mot de passe" pending={change.isPending} disabled={!current || next.length < MIN_PASSWORD_LENGTH} onClose={onClose} testid="button-submit-password" />
    </form>
  );
}
