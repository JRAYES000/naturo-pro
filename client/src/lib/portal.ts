/** Espace cliente : ce que la cliente lit, avec ses mots à elle. Sans React, testé dans portal.test.ts. */
import { dayKey } from "@shared/cabinet-period";
import { AMBER, EMERALD, NEUTRAL, RED, type StatusMeta } from "@/lib/status";

const QUOTE: Record<string, StatusMeta> = {
  sent: { label: "En attente de votre réponse", className: AMBER },
  accepted: { label: "Accepté", className: EMERALD },
  refused: { label: "Refusé", className: NEUTRAL },
  expired: { label: "Expiré", className: NEUTRAL },
};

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
  if (doc.status === "paid") return { label: "Payée", className: EMERALD };
  if (doc.status === "cancelled") return { label: "Annulée", className: NEUTRAL };
  // Acompte et avoirs couvrent toute la facture.
  if (doc.dueCents === 0) return { label: "Rien à régler", className: NEUTRAL };
  // Le jour de l'échéance, elle est encore à temps.
  if (doc.dueDate && dayKey(doc.dueDate) < dayKey(now)) return { label: "En retard", className: RED };
  return { label: "À régler", className: AMBER };
}

/**
 * Programme pas encore commencé, ou terminé : le jour à annoncer à la cliente. Rien entre deux étapes,
 * ni sans date. Une étape sans durée n'a pas de fin : le programme non plus.
 */
export function programmeTiming(
  stages: Array<{ start: string | null; end: string | null }>,
  today: string,
): { state: "before" | "after"; day: string } | null {
  const starts = stages.flatMap((s) => s.start ?? []).sort();
  if (!starts.length) return null;
  if (today < starts[0]) return { state: "before", day: starts[0] };
  const ends = stages.flatMap((s) => s.end ?? []).sort();
  const last = ends[ends.length - 1];
  return ends.length === stages.length && today > last ? { state: "after", day: last } : null;
}

export type PortalFailure = "expired" | "missing" | "failed";

/** Pourquoi une page de l'espace ne s'affiche pas : la suite à proposer n'est pas la même. */
export function portalFailure(error: unknown): PortalFailure {
  const status = (error as { status?: number } | null)?.status;
  // 400 : lien coupé par la messagerie. La suite est la même, demander un nouveau lien.
  if (status === 400 || status === 401 || status === 410) return "expired";
  return status === 404 ? "missing" : "failed";
}
