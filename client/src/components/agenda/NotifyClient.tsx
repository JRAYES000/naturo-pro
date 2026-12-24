import { useId, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";

/** Ce que la cliente saura du changement : rien, sauf si la praticienne coche la case. */
export function NotifyClient({ email, checked, onChange }: { email: string | null | undefined; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className="space-y-2 rounded-md bg-muted px-3 py-3 text-sm">
      <p>La cliente n'est pas prévenue automatiquement.</p>
      {email ? (
        <div className="flex items-start gap-3 tactile:min-h-11 tactile:items-center">
          <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} data-testid="checkbox-notify-client" />
          <label htmlFor={id} className="min-w-0 cursor-pointer font-semibold text-foreground">Prévenir la cliente par e-mail</label>
        </div>
      ) : (
        <p className="text-muted-foreground">Elle n'a pas d'adresse e-mail : prévenez-la vous-même.</p>
      )}
    </div>
  );
}

/** Suite d'un envoi demandé, pour le message affiché après l'action. */
export const noticeText = (clientNotified: boolean | undefined): string | undefined =>
  clientNotified === undefined ? undefined
    : clientNotified ? "La cliente est prévenue par e-mail."
      : "L'e-mail à la cliente n'est pas parti : prévenez-la vous-même.";

export type ChangeRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  /** Le changement concerne une cliente : on propose de l'écrire. */
  notice: boolean;
  email?: string | null;
  onConfirm: (notifyClient: boolean) => void;
};

/** Confirmation d'un déplacement ou d'une suppression, avec le choix de prévenir la cliente. */
export function ConfirmChange({ request, onClose }: { request: ChangeRequest | null; onClose: () => void }) {
  const [notify, setNotify] = useState(false);
  const close = () => { setNotify(false); onClose(); };
  return (
    <AlertDialog open={!!request} onOpenChange={(o) => { if (!o) close(); }}>
      {request && (
        <AlertDialogContent data-testid="dialog-confirm-change">
          <AlertDialogHeader>
            <AlertDialogTitle>{request.title}</AlertDialogTitle>
            <AlertDialogDescription>{request.description}</AlertDialogDescription>
          </AlertDialogHeader>
          {request.notice && <NotifyClient email={request.email} checked={notify} onChange={setNotify} />}
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => { request.onConfirm(notify && !!request.email); close(); }}
              className={request.destructive ? "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}
              data-testid="button-confirm-change"
            >
              {request.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
