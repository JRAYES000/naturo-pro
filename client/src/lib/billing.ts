import { queryClient } from "@/lib/queryClient";

export const PAYMENT_METHODS: Array<[value: string, label: string]> = [
  ["cash", "Espèces"], ["check", "Chèque"], ["transfer", "Virement"], ["card", "Carte"],
];

/** Après tout changement de facture : liste, détail, chiffres du tableau de bord, seuil de franchise. */
export function invalidateBilling(): void {
  for (const key of ["/api/invoices", "/api/stats/overview", "/api/stats/revenue-monthly", "/api/einvoicing/status"]) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

/** Champ date ↔ horodatage. Midi : la date reste la même au cabinet et chez le lecteur. */
export function toDateInput(ms: number | null | undefined): string {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export const fromDateInput = (v: string): number | null => (v ? new Date(`${v}T12:00:00`).getTime() : null);
