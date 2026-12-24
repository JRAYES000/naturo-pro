import { useHashLocation as useWouterHash } from "wouter/use-hash-location";

type NavigateOptions = { state?: unknown; replace?: boolean };

/**
 * Navigation derrière le hash, comme celle de wouter, à une différence près : wouter garde les
 * paramètres d'une page à l'autre. Un `?fromAppointment=12` ou un `?billing=success` restait
 * donc actif sur toutes les pages suivantes ; ici, seule l'adresse demandée décide.
 */
export function navigate(to: string, { state = null, replace = false }: NavigateOptions = {}): void {
  const oldURL = location.href;
  const [path, search = ""] = to.replace(/^#?\/?/, "").split("?");
  const url = new URL(oldURL);
  url.hash = `/${path}`;
  url.search = search;
  if (replace) history.replaceState(state, "", url.href);
  else history.pushState(state, "", url.href);
  dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: url.href }));
}

export function useHashLocation(): [string, typeof navigate] {
  return [useWouterHash()[0], navigate];
}
useHashLocation.hrefs = (href: string) => `#${href}`;
