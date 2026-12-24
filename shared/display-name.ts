/**
 * shared/display-name.ts — normalisation de la casse d'un nom saisi librement.
 *
 * Partagé serveur/client à dessein (audit SEO du 15/08/2026, A4) : le serveur
 * pré-rend le <title> et l'annuaire, le client réécrit le title après hydratation
 * et affiche le H1. Si les deux ne normalisent pas de la même façon, Google —
 * qui indexe le DOM APRÈS exécution du JS — retient la version client, et le
 * travail fait côté serveur ne sert qu'aux crawlers sans JS.
 *
 * Relevé en production le 15/08/2026 : « RAYES », « nourmo », « Eliane arnal »,
 * « ST LEGER AUX BOIS ». Un titre tout en majuscules ou tout en minuscules
 * dégrade le taux de clic dans les résultats de recherche.
 */

/**
 * « RAYES » → « Rayes », « nourmo » → « Nourmo », « ST LEGER AUX BOIS » → « St Leger Aux Bois ».
 *
 * Une casse DÉJÀ mixte est laissée telle quelle : « Paret-Solet », « McDonald »,
 * « Vanessa DESWERT » sont probablement voulus ainsi, et deviner mieux que la
 * personne concernée ferait plus de dégâts que le problème traité. Les données
 * stockées ne sont jamais modifiées — la normalisation est un effet d'affichage.
 */
export function titleCase(s: string): string {
  const trimmed = s.trim().replace(/\s+/g, " ");
  if (trimmed !== trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase()) return trimmed;
  return trimmed.replace(/[^\s'-]+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/** Destinataire d'un devis, d'une facture ou d'un avoir : la société, sinon le prénom et le nom. */
export const invoiceClientName = (
  i: { clientCompanyName?: string | null; clientFirstName?: string | null; clientLastName?: string | null },
): string => i.clientCompanyName || `${i.clientFirstName || ""} ${i.clientLastName || ""}`.trim();

/** « à Lyon », « au Mans », « aux Sables-d'Olonne », « à La Rochelle ». Casse normalisée comme `titleCase`. */
export function atCity(city: string): string {
  const name = titleCase(city);
  if (/^le\s/i.test(name)) return `au ${name.slice(3)}`;
  if (/^les\s/i.test(name)) return `aux ${name.slice(4)}`;
  return `à ${name}`;
}

/**
 * Titre d'onglet et de résultat de recherche, 65 caractères au plus : `core` et son suffixe s'ils
 * tiennent, sinon `core` seul, sinon une coupe entre deux mots.
 */
export function fitTitle(core: string, suffix = " | Naturo Pro", max = 65): string {
  if (core.length + suffix.length <= max) return `${core}${suffix}`;
  if (core.length <= max) return core;
  const cut = core.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}…`;
}

/** « Naturopathe à Lyon ». Jamais « certifiée » : rien ne le vérifie. */
export const practitionerTitle = (city?: string | null): string =>
  `Naturopathe${city?.trim() ? ` ${atCity(city)}` : ""}`;

/** Titre de la page d'une praticienne, identique côté serveur et côté navigateur. Une ville trop longue est retirée entière. */
export function profileTitle(name: string, city?: string | null): string {
  const full = `${titleCase(name)} — ${practitionerTitle(city)}`;
  return fitTitle(full.length <= 65 ? full : `${titleCase(name)} — Naturopathe`);
}
