import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";

/**
 * Fenêtre d'édition : la croix, Échap, « Annuler » et le geste « retour » demandent avant de perdre la
 * saisie, un clic à côté ne ferme plus rien. `what` : « ce questionnaire », « cette fiche ».
 */
export function useDialogGuard(dirty: boolean, what: string, onClose: () => void) {
  const confirm = useConfirm();
  useUnsavedGuard(dirty, { back: false });
  /** Vrai si rien n'est à perdre ou si la perte est acceptée : avant de remplacer le contenu sans fermer. */
  const canLeave = async () => !dirty || confirm({
    title: "Quitter sans enregistrer ?",
    description: `Vos modifications sur ${what} seront perdues.`,
    confirmLabel: "Quitter sans enregistrer",
    cancelLabel: "Continuer l'édition",
    destructive: true,
  });
  const requestClose = async () => { if (await canLeave()) onClose(); };
  return {
    canLeave,
    requestClose,
    dialogProps: { onInteractOutside: (e: Event) => { if (dirty) e.preventDefault(); } },
  };
}
