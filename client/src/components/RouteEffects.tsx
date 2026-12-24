import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "wouter";

/** Identifiant du contenu principal, posé par AppLayout. */
export const MAIN_ID = "contenu";

/** Titre d'onglet du document servi ; chaque page le remplace par le sien. */
const DOCUMENT_TITLE = typeof document === "undefined" ? "" : document.title;

/**
 * Au changement de page : titre d'onglet remis à neuf, retour en haut, et le clavier repart du
 * contenu. Le bouton Retour du navigateur garde la position qu'il restaure lui-même.
 */
export function RouteEffects() {
  const [route] = useLocation();
  const previous = useRef(route);
  const backAt = useRef(-Infinity);

  // Avant les pages, qui posent leur titre dans leurs propres effets.
  useLayoutEffect(() => { document.title = DOCUMENT_TITLE; }, [route]);

  useEffect(() => {
    const onBack = () => { backAt.current = performance.now(); };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  useEffect(() => {
    if (previous.current === route) return;
    previous.current = route;
    if (performance.now() - backAt.current < 500) return;
    window.scrollTo(0, 0);
    document.getElementById(MAIN_ID)?.focus({ preventScroll: true });
  }, [route]);

  return null;
}
