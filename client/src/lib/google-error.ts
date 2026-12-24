/** Retour de connexion Google en échec : code reçu dans l'adresse, traduit. Le code brut n'est jamais affiché. */
const MESSAGES = new Map([
  ["access_denied", "Vous avez refusé l'accès à votre agenda. Recommencez et acceptez la demande de Google."],
  ["invalid_state", "La demande de connexion a expiré. Recommencez."],
  ["invalid_grant", "La demande de connexion a expiré. Recommencez."],
  ["not_configured", "La connexion Google n'est pas encore ouverte."],
]);

export const googleErrorMessage = (reason: string | null): string =>
  MESSAGES.get(reason ?? "") ?? "La connexion n'a pas abouti. Recommencez dans un instant.";
