import { STATUS_PILL, statusMeta, type StatusDomain } from "@/lib/status";

interface StatusBadgeProps {
  domain: StatusDomain;
  status: string | null | undefined;
  /** Remplace le libellé, par exemple pour l'accorder (« Active »). */
  label?: string;
  className?: string;
}

/**
 * Badge de statut unifié (factures, rendez-vous, programmes, rappels, questionnaires).
 * Traduit et style le statut depuis la source unique lib/status.ts.
 */
export function StatusBadge({ domain, status, label, className = "" }: StatusBadgeProps) {
  const meta = statusMeta(domain, status);
  return (
    <span className={`${STATUS_PILL} ${meta.className} ${className}`} data-testid={`status-${status ?? "unknown"}`}>
      {label ?? meta.label}
    </span>
  );
}
