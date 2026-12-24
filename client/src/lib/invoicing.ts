import { dateKey, parseSlot } from "@/lib/agenda-time";
import { queryClient } from "@/lib/queryClient";

export type ClientKind = "particulier" | "entreprise" | "association" | "public";
export const CLIENT_KINDS: Array<[ClientKind, string]> = [
  ["particulier", "Particulier"],
  ["entreprise", "Entreprise ou professionnel"],
  ["association", "Association"],
  ["public", "Organisme public"],
];

export const PAYMENT_METHODS: Array<[value: string, label: string]> = [
  ["cash", "Espèces"], ["check", "Chèque"], ["transfer", "Virement"], ["card", "Carte"],
];

/** Après tout changement de facture : liste, détail, chiffres du tableau de bord, seuil de franchise. */
export function invalidateBilling(): void {
  for (const key of ["/api/invoices", "/api/stats/overview", "/api/stats/revenue-monthly", "/api/einvoicing/status"]) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

/** Champ date ↔ horodatage, au jour du cabinet. Midi : la date reste la même partout où on la lit. */
export const toDateInput = (ms: number | null | undefined): string => (ms ? dateKey(ms) : "");
export const fromDateInput = (v: string): number | null => parseSlot(v, "12:00");
