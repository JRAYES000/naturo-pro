import { useEffect, useRef } from "react";

interface Guard { ask: () => boolean | Promise<boolean>; held: boolean }

/** Fenêtres et saisies ouvertes, la dernière au-dessus : elle seule répond au retour. */
const guards: Guard[] = [];
/** Retours que nous avons provoqués nous-mêmes en rendant une entrée d'historique. */
let ours = 0;
let listening = false;

function hold(guard: Guard) {
  window.history.pushState({ backGuard: true }, "");
  guard.held = true;
}

async function onPop() {
  if (ours) { ours--; return; }
  const top = guards[guards.length - 1];
  if (!top) return;
  top.held = false;
  const left = await top.ask();
  const at = guards.indexOf(top);
  if (at < 0) return;
  if (left) guards.splice(at, 1);
  else hold(top);
}

/**
 * Bouton ou geste « retour » pendant qu'une fenêtre ou une saisie est ouverte : `onBack` est appelé
 * au lieu de changer de page. Il rend `false` quand la praticienne choisit de rester.
 * Une entrée d'historique à la même adresse absorbe le retour ; elle est rendue à la fermeture.
 */
export function useBackGuard(active: boolean, onBack: () => boolean | Promise<boolean>): void {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    if (!active) return;
    if (!listening) {
      listening = true;
      window.addEventListener("popstate", () => void onPop());
    }
    const guard: Guard = { ask: () => latest.current(), held: false };
    guards.push(guard);
    hold(guard);
    return () => {
      const at = guards.indexOf(guard);
      if (at >= 0) guards.splice(at, 1);
      // Page déjà quittée : l'entrée courante n'est plus la nôtre, on n'y touche pas.
      if (guard.held && window.history.state?.backGuard) {
        ours++;
        window.history.back();
      }
    };
  }, [active]);
}
