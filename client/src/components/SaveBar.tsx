import { useEffect } from "react";
import { Save, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface SaveBarProps {
  /** Des modifications attendent : la barre s'affiche. */
  dirty: boolean;
  saving: boolean;
  /** Enregistrement possible (défaut : oui). */
  canSave?: boolean;
  onSave: () => void;
  onDiscard: () => void;
}

/**
 * Barre d'enregistrement flottante des pages à formulaire long. À coupler avec
 * `useUnsavedGuard(dirty)`. Prévoir `pb-24` en bas de page pour que rien ne passe dessous.
 */
export function SaveBar({ dirty, saving, canSave = true, onSave, onDiscard }: SaveBarProps) {
  // Un champ atteint au clavier s'arrête au-dessus de la barre, pas dessous.
  useEffect(() => {
    if (!dirty) return;
    const { style } = document.documentElement;
    style.scrollPaddingBottom = "7rem";
    return () => { style.scrollPaddingBottom = ""; };
  }, [dirty]);

  if (!dirty) return null;
  return (
    <div
      className="surface-overlay fixed inset-x-4 bottom-4 z-40 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-4 py-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:flex-nowrap"
      role="status"
      data-testid="bar-unsaved-changes"
    >
      <span className="basis-full text-sm font-bold sm:mr-auto sm:basis-auto">Modifications non enregistrées</span>
      <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={onDiscard} disabled={saving} data-testid="button-discard-changes">
        <Undo2 aria-hidden="true" /> Annuler
      </Button>
      <Button size="sm" className="flex-1 sm:flex-none" onClick={onSave} disabled={saving || !canSave} data-testid="button-save-bar">
        <Save aria-hidden="true" /> {saving ? "Enregistrement…" : "Enregistrer"}
      </Button>
    </div>
  );
}
