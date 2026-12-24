/** Événements de conversion (server/analytics.ts), en français pour l'administration. */
const EVENT_LABELS: Record<string, string> = {
  signup: "Inscription",
  signup_referral: "Inscription par parrainage",
  paid_screen_viewed: "Écran payant affiché",
  paid_feature_blocked: "Fonction payante refusée",
  subscribe_click: "Clic sur l'abonnement",
  subscription_started: "Abonnement souscrit",
  subscription_canceled: "Abonnement résilié",
  compte_rendu_envoye: "Compte-rendu envoyé",
  programme_ia_genere: "Programme préparé par Naturobot",
  relance_envoyee: "Relance envoyée",
  impersonation: "Connexion à la place d'un compte",
};

/** Le parcours, dans l'ordre où il se vit. */
export const EVENT_ORDER = ["signup", "signup_referral", "paid_screen_viewed", "paid_feature_blocked", "subscribe_click", "subscription_started", "subscription_canceled"];

// Premier segment de l'adresse refusée (paidFeatureFromPath, shared/plan-access.ts).
const FEATURE_LABELS: Record<string, string> = {
  invoices: "factures", einvoicing: "facture électronique", broadcasts: "message à toutes", integrations: "Brevo",
  programmes: "programmes", "anamnesis-templates": "questionnaires", "anamnesis-responses": "questionnaires",
  reminders: "rappels", "email-templates": "modèles d'e-mails", packages: "forfaits", google: "Google Agenda",
  solutions: "solutions naturelles", discussions: "Naturobot", content: "Studio contenu", stats: "statistiques",
  documents: "documents", "saved-replies": "réponses enregistrées", categories: "deuxième prestation",
  "notes-consultation": "comptes-rendus",
};

/** Un événement ajouté plus tard côté serveur reste lisible : « nouvel_evenement » → « Nouvel evenement ». */
export function eventLabel(event: string): string {
  const text = event.replace(/_/g, " ");
  return EVENT_LABELS[event] ?? text.charAt(0).toUpperCase() + text.slice(1);
}

/** Ce qu'il faut savoir en plus : la fonction refusée ou le compte ouvert. Les numéros internes restent en base. */
export function eventDetail(metadata: string | null): string | null {
  try {
    const m = JSON.parse(metadata ?? "null");
    if (typeof m?.targetName === "string") return m.targetName;
    return typeof m?.feature === "string" ? FEATURE_LABELS[m.feature] ?? m.feature : null;
  } catch {
    return null;
  }
}
