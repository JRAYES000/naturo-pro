import { Button } from "@/components/ui/button";
import { getBaseDomain } from "@/lib/tenant";

/** Issue d'un lien de réservation mort : une cliente cherche une praticienne, pas le logiciel. */
export function DirectoryButton({ testid }: { testid?: string }) {
  return (
    <Button asChild size="lg" variant="outline" data-testid={testid}>
      {/* Adresse absolue : sur un sous-domaine, « / » est la page de la praticienne. */}
      <a href={`https://${getBaseDomain()}/naturopathes`}>Voir l'annuaire des naturopathes</a>
    </Button>
  );
}
