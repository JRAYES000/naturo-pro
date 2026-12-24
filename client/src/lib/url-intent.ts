/**
 * Intention passée par l'adresse depuis un raccourci : « nouveau rendez-vous pour cette cliente »,
 * « ouvrir ce rendez-vous », « factures en retard ». Lue une fois à l'arrivée sur la page puis
 * effacée : sinon un retour en arrière rouvrirait la même fenêtre.
 */
export type UrlIntent = {
  /** `new=1` : ouvrir la création. */
  isNew: boolean;
  /** `client=ID` : cliente à présélectionner. */
  client: number | null;
  /** `id=ID` : élément à ouvrir. */
  id: number | null;
  /** `filtre=…` : filtre de liste à appliquer. */
  filter: string | null;
};

const PARAMS = { isNew: "new", client: "client", id: "id", filter: "filtre" } as const;
const idOf = (v: string | null) => (v && /^[1-9]\d*$/.test(v) ? Number(v) : null);

export function readIntent(search: string): UrlIntent {
  const p = new URLSearchParams(search);
  return {
    isNew: p.get(PARAMS.isNew) === "1",
    client: idOf(p.get(PARAMS.client)),
    id: idOf(p.get(PARAMS.id)),
    filter: p.get(PARAMS.filter) || null,
  };
}

/** Adresse d'une page avec une intention : `withIntent("/app/agenda", { isNew: true, client: 12 })`. */
export function withIntent(path: string, intent: Partial<UrlIntent>): string {
  const p = new URLSearchParams();
  if (intent.isNew) p.set(PARAMS.isNew, "1");
  if (intent.client) p.set(PARAMS.client, String(intent.client));
  if (intent.id) p.set(PARAMS.id, String(intent.id));
  if (intent.filter) p.set(PARAMS.filter, intent.filter);
  const search = p.toString();
  return search ? `${path}?${search}` : path;
}

/** Lit l'intention de l'adresse courante et l'efface. À appeler une fois, au montage de la page. */
export function consumeIntent(): UrlIntent {
  const intent = readIntent(window.location.search);
  const rest = new URLSearchParams(window.location.search);
  Object.values(PARAMS).forEach((name) => rest.delete(name));
  const search = rest.toString();
  window.history.replaceState(window.history.state, "", window.location.pathname + (search ? `?${search}` : "") + window.location.hash);
  return intent;
}
