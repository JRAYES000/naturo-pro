// Source UNIQUE des libellés et styles de statut, pour tous les domaines.
// Élimine les définitions dupliquées/divergentes (factures, RDV, programmes).

export type StatusMeta = { label: string; className: string };

/** Classe de base d'une pilule de statut (fond clair teinté + texte foncé). */
export const STATUS_PILL = "inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-bold whitespace-nowrap";

// Tons, avec leur variante sombre (fond translucide, texte clair).
export const AMBER = "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300";
export const EMERALD = "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300";
export const RED = "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300";
export const NEUTRAL = "bg-muted text-muted-foreground";
export const SKY = "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300";

export const INVOICE_STATUS: Record<string, StatusMeta> = {
  draft: { label: "Brouillon", className: NEUTRAL },
  issued: { label: "Émise", className: SKY },
  sent: { label: "Envoyée", className: AMBER },
  paid: { label: "Payée", className: EMERALD },
  cancelled: { label: "Annulée", className: RED },
  // Statuts propres au devis (repli si un devis passe par le domaine « invoice »).
  accepted: { label: "Accepté", className: EMERALD },
  refused: { label: "Refusé", className: RED },
  expired: { label: "Expiré", className: NEUTRAL },
};

// Lot 2b — devis : accord ou refus de la cliente (en ligne ou saisi), expiration.
export const QUOTE_STATUS: Record<string, StatusMeta> = {
  draft: { label: "Brouillon", className: NEUTRAL },
  sent: { label: "Envoyé", className: AMBER },
  accepted: { label: "Accepté", className: EMERALD },
  refused: { label: "Refusé", className: RED },
  expired: { label: "Expiré", className: NEUTRAL },
  cancelled: { label: "Annulé", className: RED },
};

export const APPOINTMENT_STATUS: Record<string, StatusMeta> = {
  confirmed: { label: "Confirmé", className: "bg-secondary text-secondary-foreground" },
  pending: { label: "En attente", className: AMBER },
  completed: { label: "Terminé", className: EMERALD },
  cancelled: { label: "Annulé", className: RED },
  blocked: { label: "Bloqué", className: NEUTRAL },
};

export const PROGRAM_STATUS: Record<string, StatusMeta> = {
  draft: { label: "Brouillon", className: NEUTRAL },
  sent: { label: "Partagé", className: EMERALD },
};

/** Rappel de la veille, tel que le tableau des rappels le montre. */
export const REMINDER_STATUS: Record<string, StatusMeta> = {
  sent: { label: "Envoyé", className: EMERALD },
  pending: { label: "À envoyer", className: AMBER },
  disabled: { label: "Sans e-mail", className: NEUTRAL },
  // L'heure d'envoi est passée et rien n'est parti.
  failed: { label: "Échec", className: RED },
  cancelled: { label: "Annulé", className: NEUTRAL },
  late: { label: "Pris trop tard", className: NEUTRAL },
  past: { label: "Non envoyé", className: NEUTRAL },
};

/** Questionnaire envoyé à une cliente. */
export const QUESTIONNAIRE_STATUS: Record<string, StatusMeta> = {
  pending: { label: "En attente", className: AMBER },
  received: { label: "Reçu", className: EMERALD },
};

/** Élément que la praticienne active ou met de côté (modèle, prestation, forfait). */
export const AVAILABILITY_STATUS: Record<string, StatusMeta> = {
  active: { label: "Actif", className: EMERALD },
  inactive: { label: "Inactif", className: NEUTRAL },
};

/** Forfait de séances d'une cliente. */
export const PACKAGE_STATUS: Record<string, StatusMeta> = {
  active: { label: "En cours", className: EMERALD },
  done: { label: "Terminé", className: NEUTRAL },
};

/** Formule d'un compte. « expired » se déduit de la date (planStatus), la base ne le stocke pas. */
export const PLAN_STATUS: Record<string, StatusMeta> = {
  active: { label: "Abonnée", className: EMERALD },
  trial: { label: "Essai", className: SKY },
  expired: { label: "Essai terminé", className: AMBER },
  free: { label: "Gratuit", className: NEUTRAL },
  suspended: { label: "Suspendue", className: RED },
};

export function planStatus(plan: string | null | undefined, trialEndsAt: number | null | undefined, now = Date.now()): string {
  return plan === "trial" && trialEndsAt && trialEndsAt <= now ? "expired" : plan || "free";
}

export const STATUS_DOMAINS = {
  invoice: INVOICE_STATUS,
  quote: QUOTE_STATUS,
  appointment: APPOINTMENT_STATUS,
  program: PROGRAM_STATUS,
  reminder: REMINDER_STATUS,
  questionnaire: QUESTIONNAIRE_STATUS,
  availability: AVAILABILITY_STATUS,
  package: PACKAGE_STATUS,
  plan: PLAN_STATUS,
} as const;

export type StatusDomain = keyof typeof STATUS_DOMAINS;

/** Métadonnées d'un statut, avec repli neutre si statut inconnu. */
export function statusMeta(domain: StatusDomain, status: string | null | undefined): StatusMeta {
  const map = STATUS_DOMAINS[domain] as Record<string, StatusMeta>;
  if (status && map[status]) return map[status];
  return { label: status || "—", className: NEUTRAL };
}
