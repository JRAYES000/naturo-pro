/**
 * Résolue quand la feuille de style de la page est là. Le serveur la place après le logo d'attente,
 * et Safari lance le code sans l'attendre : l'écran paraîtrait un instant sans mise en forme.
 * Si elle échoue, l'application s'ouvre quand même, une fois le reste de la page chargé.
 */
export function styleReady(win: Pick<Window, "document" | "addEventListener">): Promise<unknown> {
  // Absente en développement : Vite y pose les styles par le code.
  const link = win.document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
  if (!link || link.sheet) return Promise.resolve();
  return new Promise((ready) => {
    link.addEventListener("load", ready);
    win.addEventListener("load", ready);
  });
}
