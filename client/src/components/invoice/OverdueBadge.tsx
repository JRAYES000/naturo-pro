import { plural } from "@/lib/format";
import { RED, STATUS_PILL } from "@/lib/status";

/** « En retard de 12 jours ». Rien si la facture n'est pas en retard. */
export function OverdueBadge({ days, testid }: { days: number; testid?: string }) {
  if (days <= 0) return null;
  return (
    <span className={`${STATUS_PILL} ${RED}`} data-testid={testid}>
      En retard de {plural(days, "jour")}
    </span>
  );
}
