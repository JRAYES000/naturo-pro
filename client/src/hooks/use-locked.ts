import { useRef } from "react";
import { useAuth } from "@/lib/auth";

/**
 * Vrai si la page payante laisse sa place à l'offre d'abonnement. Accès perdu une fois la page
 * ouverte (essai qui se termine, changement d'onglet) : elle reste à l'écran, avec ce qui y est saisi.
 */
export function useLocked(): boolean {
  const { user } = useAuth();
  const opened = useRef(false);
  if (user?.hasFullAccess) opened.current = true;
  return !!user && !opened.current;
}
