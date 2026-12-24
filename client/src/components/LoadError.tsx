import { CloudOff } from "lucide-react";
import { Button } from "@/components/ui/button";

interface LoadErrorProps {
  /** Ce qui n'a pas pu être chargé, avec son déterminant : « vos clientes », « cette facture ». */
  what: string;
  error?: unknown;
  /** `refetch` de la requête. */
  onRetry: () => unknown;
  /** Enveloppe dans une carte (défaut). `false` si le bloc est déjà dans une carte. */
  card?: boolean;
}

/**
 * Chargement en échec. À tester AVANT l'état vide : une panne affichée comme « Aucune cliente
 * pour le moment » fait croire à des données perdues.
 */
export function LoadError({ what, error, onRetry, card = true }: LoadErrorProps) {
  return (
    <div className={`${card ? "card-naturo " : ""}px-6 py-10 text-center`} role="alert" data-testid="load-error">
      <CloudOff className="mx-auto mb-3 h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <p className="font-bold text-heading">Impossible de charger {what}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
        {error instanceof Error && error.message ? error.message : "Vérifiez votre connexion, puis réessayez."}
      </p>
      <Button variant="outline" className="mt-4" onClick={() => void onRetry()} data-testid="button-retry-load">Réessayer</Button>
    </div>
  );
}
