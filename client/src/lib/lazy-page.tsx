import { lazy, useState, type ComponentType } from "react";

type Load<P> = () => Promise<{ default: ComponentType<P> }>;

const preloads = new Map<string, () => void>();

/**
 * Onglet resté ouvert pendant une mise en ligne : le fichier de la page n'existe plus. L'adresse
 * demandée est déjà en place, il suffit de recharger pour obtenir la nouvelle version.
 */
function openNewVersion(error: unknown): Promise<never> {
  // Page tout juste ouverte, donc à jour, ou réseau coupé : recharger n'y changerait rien.
  if (performance.now() < 10_000 || !navigator.onLine) throw error;
  window.location.reload();
  return new Promise<never>(() => {});
}

/**
 * Page chargée à la demande, que l'on peut charger d'avance. Une fois son code présent, elle
 * s'affiche du premier coup, sans repasser par l'écran d'attente de `React.lazy`.
 *
 * `route` : adresse du menu qui y mène, pour `preloadRoute`.
 */
export function lazyPage<P extends object>(load: Load<P>, route?: string) {
  let loaded: ComponentType<P> | null = null;
  const preload = () =>
    load().then((module) => {
      loaded = module.default;
      return module;
    });
  const Deferred = lazy(() => preload().catch(openNewVersion));

  function LazyPage(props: P) {
    // Choisi au montage puis gardé : changer de composant en cours de route remonterait la
    // page et effacerait la saisie.
    const [Page] = useState<ComponentType<P>>(() => loaded ?? (Deferred as unknown as ComponentType<P>));
    return <Page {...props} />;
  }

  if (route) preloads.set(route, () => { void preload().catch(() => {}); });
  return Object.assign(LazyPage, { preload, isLoaded: () => loaded !== null });
}

/** Charge le code d'une page dès que le pointeur ou le clavier arrive sur son lien. */
export function preloadRoute(route: string) {
  preloads.get(route)?.();
}
