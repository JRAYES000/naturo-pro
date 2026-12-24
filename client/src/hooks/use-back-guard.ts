import { useCallback, useEffect, useRef } from "react";

interface Guard { onBack: () => unknown; asking: boolean }

/** Fenêtres et saisies ouvertes, la dernière au-dessus : elle seule répond au retour. */
const guards: Guard[] = [];
/** Adresse de la page affichée : quand le navigateur prévient d'un retour, il a déjà changé la sienne. */
let shown = "";
let listening = false;

const remember = () => { shown = window.location.href; };

/** Annule le retour avant que le routeur ne le voie : la page et sa saisie restent en place. */
function onPop(e: PopStateEvent) {
  const top = guards[guards.length - 1];
  if (!top || window.location.href === shown) return;
  e.stopImmediatePropagation();
  const { scrollX, scrollY } = window;
  window.history.pushState(null, "", shown);
  requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
  if (top.asking) return;
  top.asking = true;
  void Promise.resolve(top.onBack()).finally(() => { top.asking = false; });
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("popstate", onPop, true);
  // Émis par wouter : la page a changé elle-même son adresse (paramètre lu, puis effacé).
  window.addEventListener("pushState", remember);
  window.addEventListener("replaceState", remember);
}

/**
 * Bouton ou geste « retour » tant que `active` : `onBack` est appelé et la page ne change pas.
 * Pour la quitter ensuite : `release()`, puis `history.back()`.
 */
export function useBackGuard(active: boolean, onBack: () => unknown): () => void {
  const latest = useRef(onBack);
  latest.current = onBack;
  const mine = useRef<Guard | null>(null);
  const release = useCallback(() => {
    const at = mine.current ? guards.indexOf(mine.current) : -1;
    if (at >= 0) guards.splice(at, 1);
  }, []);
  useEffect(() => {
    if (!active) return;
    listen();
    remember();
    mine.current = { onBack: () => latest.current(), asking: false };
    guards.push(mine.current);
    return release;
  }, [active, release]);
  return release;
}
