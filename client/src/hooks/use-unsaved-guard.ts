import { useEffect } from "react";
import { useConfirm } from "@/hooks/use-confirm";

/**
 * Demande avant de quitter une page dont la saisie n'est pas enregistrée : lien interne, onglet
 * fermé, rechargement. Le bouton Retour du navigateur n'est pas retenu, il ne se bloque pas proprement.
 */
export function useUnsavedGuard(dirty: boolean): void {
  const confirm = useConfirm();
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
      if (await confirm({
        title: "Quitter sans enregistrer ?",
        description: "Les modifications de cette page seront perdues.",
        confirmLabel: "Quitter sans enregistrer",
        cancelLabel: "Rester sur la page",
        destructive: true,
      })) {
        leaving = true;
        link.click();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, confirm]);
}
