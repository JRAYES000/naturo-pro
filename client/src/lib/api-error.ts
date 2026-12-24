/**
 * Erreurs renvoyées par le serveur, traduites pour l'écran.
 * Sans dépendance au navigateur : testé dans api-error.test.ts.
 */

export type ApiError = Error & {
  /** Statut HTTP. */
  status?: number;
  /** Code métier du serveur (PLAN_UPGRADE_REQUIRED…). */
  code?: string;
  /** Corps JSON complet, pour les écrans qui lisent un autre champ (conflictId…). */
  body?: any;
};

export const OFFLINE_MESSAGE = "Connexion au serveur impossible. Vérifiez votre réseau, puis réessayez.";
export const UNAVAILABLE_MESSAGE = "Le service est momentanément indisponible, réessayez dans un instant.";

/** Deux nouveaux essais après une coupure ou une panne (le serveur redémarre à chaque mise en ligne) ; un refus ne change pas en réessayant. */
export const retryTransient = (count: number, { status }: ApiError): boolean => count < 2 && (status === undefined || status >= 500);

/** Pendant une mise en ligne, le proxy répond une page HTML : elle ne doit pas finir à l'écran. */
const isReadable = (raw: string) => raw.length > 0 && raw.length < 400 && !raw.trimStart().startsWith("<");

export function toApiError(status: number, raw: string): ApiError {
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    body = undefined;
  }
  const fallback = status >= 500 ? UNAVAILABLE_MESSAGE : "La demande n'a pas pu aboutir.";
  const message =
    (typeof body?.message === "string" && body.message) ||
    (body === undefined && isReadable(raw) && raw) ||
    fallback;
  return Object.assign(new Error(message), {
    status,
    body,
    ...(typeof body?.code === "string" ? { code: body.code as string } : {}),
  });
}

/**
 * Un 401 veut dire « session expirée », sauf là où il a un autre sens : connexion et double
 * authentification (mauvais mot de passe), pages publiques, espace cliente.
 */
export function isSessionLoss(status: number, url: string): boolean {
  return status === 401 && url.startsWith("/api/") && !/^\/api\/(auth|public|portal)(\/|$)/.test(url);
}
