import { STATUS_PILL } from "@/lib/status";

/** « En retard de 12 jours ». Rien si la facture n'est pas en retard. */
export function OverdueBadge({ days, testid }: { days: number; testid?: string }) {
  if (days <= 0) return null;
  return (
    <span className={`${STATUS_PILL} bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300`} data-testid={testid}>
      En retard de {days} jour{days > 1 ? "s" : ""}
    </span>
  );
}
