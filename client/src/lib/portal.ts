/** Espace cliente : ce que la cliente lit, avec ses mots à elle. Sans React, testé dans portal.test.ts. */
import { CABINET_TZ } from "@shared/format";
import type { StatusMeta } from "@/lib/status";

const DUE = "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300";
const DONE = "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300";
const LATE = "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300";
const NEUTRAL = "bg-muted text-muted-foreground";

const QUOTE: Record<string, StatusMeta> = {
  sent: { label: "En attente de votre réponse", className: DUE },
  accepted: { label: "Accepté", className: DONE },
  refused: { label: "Refusé", className: NEUTRAL },
  expired: { label: "Expiré", className: NEUTRAL },
};

const cabinetDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: CABINET_TZ });

/**
 * État d'une facture ou d'un devis pour la cliente. « Émise » ou « Envoyée » ne lui dit pas si elle
 * doit payer. Un avoir n'attend rien d'elle : pas d'état.
 */
export function clientDocumentStatus(
  doc: { docType: string; status: string; dueDate?: number | null; dueCents?: number },
  now: number = Date.now(),
): StatusMeta | null {
  if (doc.docType === "avoir") return null;
  if (doc.docType === "devis") return QUOTE[doc.status] ?? QUOTE.sent;
  if (doc.status === "paid") return { label: "Réglée", className: DONE };
  if (doc.status === "cancelled") return { label: "Annulée", className: NEUTRAL };
  // Acompte et avoirs couvrent toute la facture.
  if (doc.dueCents === 0) return { label: "Rien à régler", className: NEUTRAL };
  // Le jour de l'échéance, elle est encore à temps.
  if (doc.dueDate && cabinetDay(doc.dueDate) < cabinetDay(now)) return { label: "En retard", className: LATE };
  return { label: "À régler", className: DUE };
}

export type PortalFailure = "expired" | "missing" | "failed";

/** Pourquoi une page de l'espace ne s'affiche pas : la suite à proposer n'est pas la même. */
export function portalFailure(error: unknown): PortalFailure {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 410) return "expired";
  return status === 404 ? "missing" : "failed";
}
