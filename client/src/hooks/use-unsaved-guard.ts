import { useCallback, useEffect } from "react";
import { useBackGuard } from "@/hooks/use-back-guard";
import { useConfirm } from "@/hooks/use-confirm";

/**
 * Demande avant de quitter une page dont la saisie n'est pas enregistrée : lien interne, bouton ou
 * geste « retour », onglet fermé, rechargement. `back: false` dans une fenêtre, qui répond elle-même au retour.
 * Rend la même question pour un bouton qui change de page : vrai s'il n'y a rien à perdre ou si elle accepte.
 */
export function useUnsavedGuard(dirty: boolean, { back = true } = {}): () => Promise<boolean> {
  const confirm = useConfirm();
  const askToLeave = useCallback(() => confirm({
    title: "Quitter sans enregistrer ?",
    description: "Les modifications de cette page seront perdues.",
    confirmLabel: "Quitter sans enregistrer",
    cancelLabel: "Rester sur la page",
    destructive: true,
  }), [confirm]);

  const release = useBackGuard(dirty && back, async () => {
    if (!(await askToLeave())) return;
    release();
    window.history.back();
  });

  useEffect(() => {
    if (!dirty) return;
    let leaving = false;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (!leaving) e.preventDefault(); };
    const onClick = async (e: MouseEvent) => {
      if (leaving || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || link.hasAttribute("download") || !/^https?:$/.test(link.protocol)) return;
      e.preventDefault();
      e.stopPropagation(); // avant React, qui changerait de page
      if (await askToLeave()) {
        leaving = true;
        release(); // un lien ordinaire passe par l'historique : la question est déjà posée
        link.click();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, askToLeave, release]);

  return async () => !dirty || askToLeave();
}
