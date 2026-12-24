import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { Notice } from "@/components/Notice";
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
    <Notice className="mb-5" tone="warning" icon={Info} testid="banner-example-data">
      Exemples préremplis : vérifiez {what} avant de partager votre lien.
    </Notice>
  );
}
