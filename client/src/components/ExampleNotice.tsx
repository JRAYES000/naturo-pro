import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { isExampleCatalog, isExampleHours } from "@shared/account";

/**
 * Compte neuf : la page est en ligne avec des prestations et des horaires d'exemple. Rappelé sur
 * les trois pages concernées, tant que l'un des deux est resté tel quel.
 */
export function ExampleNotice() {
  const { user } = useAuth();
  const { data: services } = useQuery<any[]>({ queryKey: ["/api/categories"] });
  const { data: hours } = useQuery<any[]>({ queryKey: ["/api/availability"] });
  if (!user?.publicPageEnabled || !services || !hours) return null;
  const prices = isExampleCatalog(services), times = isExampleHours(hours);
  if (!prices && !times) return null;
  const what = [prices && "vos tarifs", times && "vos horaires"].filter(Boolean).join(" et ");
  return (
    <p className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100" data-testid="banner-example-data">
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Exemples préremplis : vérifiez {what} avant de partager votre lien.</span>
    </p>
  );
}
