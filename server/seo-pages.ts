/**
 * server/seo-pages.ts
 *
 * Pages rendues ENTIÈREMENT côté serveur, en HTML pur — pas de SPA, pas de React.
 * Nées de l'audit SEO du 15/08/2026 (docs/AUDIT-SEO-2026-08-15.md) :
 *
 *   - A2  : /naturopathes et /naturopathes/{ville} — l'annuaire. Les pages
 *           praticiens étaient orphelines (aucun lien entrant depuis le site).
 *   - A8  : /logiciel-naturopathe — la seule page ciblant la requête produit.
 *   - A1  : le corps de /p/{slug}, injecté dans le HTML servi avant hydratation.
 *
 * Pourquoi du HTML pur et pas des pages React : ces pages n'existent que pour les
 * moteurs et pour les crawlers IA, qui n'exécutent pas le JS. Les faire passer par
 * le SPA rendait leur contenu invisible — le problème même que l'audit a relevé.
 * En prime : pas de route Wouter, pas de bundle en plus, pas de flash au chargement.
 *
 * Le style est inline à dessein : les classes Tailwind sont purgées à partir des
 * seuls fichiers de client/src, donc une classe écrite ici n'existerait pas dans
 * le CSS livré. Polices, couleurs et rayons viennent de `SHELL_CSS` (server/html-shell.ts).
 */

// Normalisation de casse partagée avec le client (A4) : les deux côtés doivent
// produire exactement le même nom, sinon Google — qui indexe le DOM après
// exécution du JS — retient la version client, non normalisée.
import { atCity, fitTitle, practitionerTitle, titleCase } from "@shared/display-name";
import { durationLabel, formatTarif } from "@shared/format";
import { TRIAL_DAYS } from "@shared/plan-access";
import { escapeHtml as esc, SHELL_CSS } from "./html-shell";

export { esc };

/** Profil praticien tel que les pages SEO en ont besoin. */
export type SeoProfile = {
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  bio: string | null;
  /** Vide dans les listes : seule la fiche seule porte la photo. */
  photoUrl: string | null;
  /** Pays de facturation, en toutes lettres (« France » par défaut en base). */
  country?: string | null;
  specialties: string[];
  createdAt: number;
  publicPageUpdatedAt: number | null;
  isDemo: boolean;
  services: { name: string; durationMinutes: number; priceCents: number; description: string | null }[];
};

export const BRAND = { primary: "#186749", accent: "#17EC9B", dark: "#1b4332" } as const;

/**
 * Nombre minimum de praticiens pour qu'une page ville existe (A2).
 *
 * Garde-fou anti-pénalité, pas un réglage esthétique : publier des pages ville à
 * un seul praticien sur un site santé (YMYL), c'est du thin content à l'échelle,
 * et Google le sanctionne plus durement sur la santé qu'ailleurs. La page ville
 * apparaît d'elle-même quand la ville atteint le seuil — l'annuaire suit
 * l'acquisition de praticiens, il ne la précède pas.
 */
export const MIN_PROFILES_PER_CITY = 3;

/**
 * Slug ASCII d'une ville : "Saint-Étienne" → "saint-etienne".
 * Pas d'accent dans un identifiant d'URL (convention projet).
 */
export function citySlug(city: string): string {
  return city
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Phrase unique sur l'essai, la même que sur l'accueil et l'inscription. */
const TRIAL_SENTENCE = `Essai de ${TRIAL_DAYS} jours avec toutes les fonctions, sans carte bancaire.`;

// Liste fermée : un SVG servi sur le domaine de l'application pourrait exécuter du script.
const PHOTO_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

/** Photo importée (enregistrée en base64), prête à être servie, ou `null` pour tout autre contenu. */
export function decodePhoto(photoUrl: string | null): { type: string; bytes: Buffer } | null {
  const m = photoUrl?.match(PHOTO_DATA_URL);
  return m ? { type: m[1], bytes: Buffer.from(m[2], "base64") } : null;
}

type PhotoOwner = Pick<SeoProfile, "slug" | "photoUrl" | "publicPageUpdatedAt" | "createdAt">;

/** Adresse de la photo importée. Elle change avec la page : une nouvelle photo se voit aussitôt. */
const photoPath = (p: PhotoOwner) =>
  p.photoUrl && PHOTO_DATA_URL.test(p.photoUrl) ? `/p/${p.slug}/photo?v=${p.publicPageUpdatedAt ?? p.createdAt}` : null;

/** Adresse publique, complète, de la photo d'une fiche. */
export function profilePhotoUrl(p: SeoProfile, base: string): string | null {
  if (/^https?:\/\//.test(p.photoUrl ?? "")) return p.photoUrl;
  const photo = photoPath(p);
  return photo && base.replace(/\/$/, "") + photo;
}

/**
 * Photo à mettre dans une réponse : son adresse plutôt que l'image, qui pèse plusieurs centaines
 * de Ko et repartirait à chaque appel. Page non publiée : cette adresse ne répond pas, l'image reste.
 */
export const photoLink = (u: PhotoOwner & { publicPageEnabled: boolean | null }): string | null =>
  (u.publicPageEnabled && photoPath(u)) || u.photoUrl;

/**
 * Un profil est-il assez complet pour être indexé (A11) ?
 *
 * En dessous du seuil, la page reste accessible par son lien direct — la
 * praticienne peut la partager — mais elle sort du sitemap et de l'annuaire, et
 * part en noindex. Douze pages quasi vides sur un site santé, c'est le profil de
 * risque décrit en A2.
 */
export function isIndexable(p: SeoProfile): boolean {
  if (p.isDemo) return false;
  if (!p.city || !p.city.trim()) return false;
  if (p.specialties.length === 0) return false;
  if ((p.bio || "").trim().length < 300) return false;
  if (p.services.length === 0) return false;
  return true;
}

/** Ce qui manque à un profil pour être indexable — affiché dans l'éditeur. */
export function missingForIndexing(p: SeoProfile): string[] {
  const out: string[] = [];
  if (!p.city || !p.city.trim()) out.push("la ville du cabinet");
  if (p.specialties.length === 0) out.push("au moins une spécialité");
  if ((p.bio || "").trim().length < 300) out.push("une présentation d'au moins 300 caractères");
  if (p.services.length === 0) out.push("au moins une prestation active");
  return out;
}

/** Regroupe les profils indexables par ville, seuil MIN_PROFILES_PER_CITY appliqué. */
export function groupByCity(profiles: SeoProfile[]): Map<string, { city: string; profiles: SeoProfile[] }> {
  const byCity = new Map<string, { city: string; profiles: SeoProfile[] }>();
  for (const p of profiles) {
    if (!isIndexable(p) || !p.city) continue;
    const key = citySlug(p.city);
    if (!key) continue;
    const entry = byCity.get(key);
    if (entry) entry.profiles.push(p);
    else byCity.set(key, { city: titleCase(p.city), profiles: [p] });
  }
  // Array.from plutôt qu'une itération directe sur la Map : la cible TS du projet
  // est antérieure à es2015 côté downlevelIteration.
  for (const [key, entry] of Array.from(byCity.entries())) {
    if (entry.profiles.length < MIN_PROFILES_PER_CITY) byCity.delete(key);
  }
  return byCity;
}

// ─── Gabarit commun ───────────────────────────────────────────────────────────

const LOGO = `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#186749"/><path d="M16 7c-4 5-4 10 0 14 4-4 4-9 0-14z" fill="#17EC9B"/><path d="M16 7v18" stroke="#FAF8F4" stroke-width="1.5" stroke-linecap="round"/></svg>`;

// Tracé lucide chevron-down, le même que dans la liste de l'accueil.
const CHEVRON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

const PAGE_CSS = `${SHELL_CSS}
body{min-height:100vh;display:flex;flex-direction:column}
main{flex:1}
.wrap{max-width:960px;padding:0 20px}
h1{font-size:34px;line-height:1.2;margin:0 0 14px}
h2{font-size:24px;margin:44px 0 12px}
h3{font-size:18px;margin:0 0 2px}
.site{background:var(--card);border-bottom:1px solid var(--line)}
.site .wrap{display:flex;align-items:center;justify-content:space-between;gap:4px 24px;flex-wrap:wrap;padding-top:10px;padding-bottom:10px}
.site .brand{display:inline-flex;align-items:center;gap:8px;min-height:44px;margin:0;font-size:18px;letter-spacing:-.025em;text-decoration:none}
.site .brand b{color:#17EC9B}
.site nav{margin-left:auto}
.site .btn{margin:0;padding:10px 16px;font-size:14px}
nav a{display:inline-flex;align-items:center;min-height:44px;margin-right:20px;font-weight:700;font-size:15px;text-decoration:none}
nav a:last-child{margin-right:0}
nav a[aria-current]{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:6px}
a:hover{text-decoration:underline}
.hero{background:#f7f3ed;padding:48px 0 44px}
.lead{font-size:17px;max-width:58ch;margin:0 0 16px}
.hero .lead{color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,272px),1fr));gap:16px;margin:20px 0}
.grid .card{padding:20px;margin:0;text-decoration:none;color:inherit;overflow-wrap:anywhere}
.grid .card:hover{border-color:var(--field);text-decoration:none}
.card p{margin:8px 0 0;font-size:15px}
.card .where{margin:0;font-weight:700;color:var(--primary)}
.card .specialties{color:var(--muted)}
.cities{display:flex;flex-wrap:wrap;gap:0 24px;margin:8px 0;padding:0;list-style:none}
.cities a{display:inline-flex;align-items:center;min-height:44px;font-weight:700}
.btn{margin-top:8px}
.primary:hover{text-decoration:none}
table{width:100%;border-collapse:collapse;margin:14px 0}
th,td{text-align:left;vertical-align:top;padding:14px 24px 14px 0;border-bottom:1px solid var(--line)}
th{color:var(--heading);width:30%}
details{border-bottom:1px solid var(--line)}
summary{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:44px;font-weight:700;cursor:pointer;color:var(--heading);padding:14px 0;list-style:none}
summary::-webkit-details-marker{display:none}
summary svg{flex:none;color:var(--primary)}
details[open] summary svg{transform:rotate(180deg)}
details p{max-width:58ch;margin:0 0 16px}
footer{margin-top:56px;padding:24px 0 36px;border-top:1px solid var(--line);font-size:15px;color:var(--muted)}
footer nav a{font-weight:400}
@media(max-width:600px){.site nav{order:1;flex-basis:100%;margin:0}
h1{font-size:28px}.hero{padding:32px 0 28px}h2{font-size:21px;margin-top:36px}
th,td{display:block;width:auto;padding-right:0}th{border:0;padding-bottom:0}td{padding-top:4px}}
@media(max-width:359px){.site .brand span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}
`.trim();

/**
 * Enveloppe HTML complète d'une page SEO serveur.
 * `<meta charset>` en toute première balise (A13), canonical systématique (A5),
 * JSON-LD optionnel (A6).
 */
export function renderSeoPage(opts: {
  title: string;
  description: string;
  canonical: string;
  jsonLd?: unknown;
  bodyHtml: string;
  noindex?: boolean;
}): string {
  const ld = opts.jsonLd
    ? `\n<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";
  const path = new URL(opts.canonical).pathname;
  const menuLink = (href: string, label: string) =>
    `<a href="${href}"${path === href ? ' aria-current="page"' : path.startsWith(`${href}/`) ? ' aria-current="true"' : ""}>${label}</a>`;
  // Espace insécable avant la ponctuation double : jamais de « ? » seul en début de ligne.
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}">
<link rel="canonical" href="${esc(opts.canonical)}">${opts.noindex ? '\n<meta name="robots" content="noindex, follow">' : ""}
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Naturo Pro">
<meta property="og:locale" content="fr_FR">
<meta property="og:title" content="${esc(opts.title)}">
<meta property="og:description" content="${esc(opts.description)}">
<meta property="og:url" content="${esc(opts.canonical)}">
<meta property="og:image" content="https://app.ecole-naturo.fr/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<style>${PAGE_CSS}</style>${ld}
</head>
<body>
<header class="site"><div class="wrap">
  <a class="brand" href="/">${LOGO}<span>Naturo<b>Pro</b></span></a>
  <nav aria-label="Menu principal">
    ${menuLink("/naturopathes", "Annuaire")}
    ${menuLink("/logiciel-naturopathe", "Le logiciel")}
    <a href="/login">Connexion</a>
  </nav>
  <a class="btn primary" href="/inscription">Créer mon compte</a>
</div></header>
<main>
${opts.bodyHtml.replace(/ ([:;?!»])/g, "\u00a0$1")}
</main>
<footer><div class="wrap">
  <p>Naturo Pro, le logiciel des naturopathes.</p>
  <nav aria-label="Pied de page"><a href="/">Accueil</a> <a href="/naturopathes">Annuaire des naturopathes</a>
  <a href="/logiciel-naturopathe">Logiciel pour naturopathe</a></nav>
</div></footer>
</body>
</html>`;
}

// ─── A2 — Annuaire ────────────────────────────────────────────────────────────

/** Carte d'un praticien, réutilisée par l'index et par les pages ville. */
function profileCard(p: SeoProfile): string {
  const bio = (p.bio || "").trim().replace(/\s+/g, " ");
  const extract = bio.length > 155 ? `${esc(bio.slice(0, 152))}…` : esc(bio);
  return `<a class="card" href="/p/${esc(p.slug)}">
  <h3>${esc(titleCase(p.name))}</h3>
  <p class="where">Naturopathe${p.city ? ` ${esc(atCity(p.city))}` : ""}</p>
  <p>${extract}</p>
  ${p.specialties.length ? `<p class="specialties">${p.specialties.slice(0, 3).map(esc).join(" · ")}</p>` : ""}
</a>`;
}

export function renderDirectoryIndex(base: string, profiles: SeoProfile[]): string {
  const cities = groupByCity(profiles);
  const indexable = profiles.filter(isIndexable);
  const total = indexable.length;

  const cityList = Array.from(cities.entries())
    .sort((a, b) => b[1].profiles.length - a[1].profiles.length)
    .map(([slug, e]) => `<li><a href="/naturopathes/${esc(slug)}">${esc(e.city)} (${e.profiles.length})</a></li>`)
    .join("");

  const lead = total === 0
    ? "L'annuaire ouvre bientôt. Votre naturopathe vous a donné un lien ? Utilisez-le directement."
    : `${total} naturopathe${total > 1 ? "s proposent" : " propose"} la réservation en ligne. Consultez leur présentation,
  leurs spécialités et leurs tarifs, puis choisissez un créneau, sans créer de compte.`;

  const body = `<section class="hero"><div class="wrap">
  <h1>Annuaire des naturopathes</h1>
  <p class="lead">${lead}</p>
</div></section>
<div class="wrap">
  ${cityList ? `<h2>Par ville</h2><ul class="cities">${cityList}</ul>` : ""}
  ${total === 0 ? "" : `<h2>Tous les naturopathes</h2>
  <div class="grid">${indexable.map(profileCard).join("\n")}</div>`}

  <h2>Comment choisir un naturopathe</h2>
  <p class="lead">La naturopathie n'est pas un titre protégé en France : la formation et l'expérience varient
  beaucoup d'un praticien à l'autre. Avant de prendre rendez-vous, quelques points valent la peine d'être
  vérifiés : la présentation du praticien mentionne-t-elle sa formation et ses certifications, ses spécialités
  correspondent-elles à ce que vous cherchez (alimentation, sommeil, gestion du stress, accompagnement
  sportif...), et les tarifs des prestations sont-ils affichés clairement avant la réservation. Un praticien
  sérieux explique aussi ce que la naturopathie peut et ne peut pas faire : elle relève du bien-être et de la
  prévention, elle ne remplace ni un diagnostic ni un traitement médical, et elle s'articule avec un suivi
  médical plutôt qu'elle ne s'y substitue.</p>

  ${total === 0 ? `<h2>Ce que contiendra chaque fiche</h2>
  <p class="lead">Chaque fiche réunira une présentation, les spécialités, l'adresse du cabinet quand il y en a un,
  et la liste des prestations avec leur durée et leur tarif. Le bouton de réservation montrera les créneaux
  encore libres dans l'agenda : pas de rappel téléphonique, et la réponse arrivera par e-mail.</p>`
    : `<h2>Ce que vous trouvez sur chaque fiche</h2>
  <p class="lead">Chaque fiche réunit une présentation, les spécialités, l'adresse du cabinet quand il y en a un,
  et la liste des prestations avec leur durée et leur tarif. Le bouton de réservation montre les créneaux
  encore libres dans l'agenda : pas de rappel téléphonique, et la réponse arrive par e-mail.</p>`}

  <h2>Vous ne trouvez pas votre naturopathe ?</h2>
  <p class="lead">Toutes les fiches n'apparaissent pas dans cet annuaire. Si votre naturopathe vous a donné un lien
  de réservation, dans un message, sur son site ou sur ses réseaux, ouvrez-le directement : il fonctionne, même
  quand la fiche n'est pas listée ici.</p>

  <h2>Vous êtes naturopathe ?</h2>
  <p class="lead">Créez votre page de réservation en ligne et gérez votre agenda, vos dossiers clients et votre
  facturation avec un seul outil. Votre fiche rejoint l'annuaire quand elle est complète : votre ville, une
  spécialité au moins, une présentation de 300 caractères et une prestation active.</p>
  <p><a class="btn primary" href="/logiciel-naturopathe">Découvrir le logiciel</a></p>
</div>`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Annuaire des naturopathes",
    url: `${base}/naturopathes`,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: total,
      itemListElement: indexable.map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${base}/p/${p.slug}`,
        name: titleCase(p.name),
      })),
    },
  };

  return renderSeoPage({
    title: "Annuaire des naturopathes — rendez-vous en ligne | Naturo Pro",
    description: `Trouvez un naturopathe et réservez votre consultation en ligne. ${total ? `${total} naturopathe${total > 1 ? "s" : ""} avec spécialités` : "Spécialités"}, tarifs et disponibilités à jour.`,
    canonical: `${base}/naturopathes`,
    jsonLd,
    bodyHtml: body,
    // Une page d'annuaire vide n'a rien à faire dans l'index de Google : elle
    // reviendrait d'elle-même en indexable dès la première fiche complète.
    noindex: total === 0,
  });
}

/**
 * Ville sans page : trop peu de fiches (MIN_PROFILES_PER_CITY) ou aucune. Servie en 404 et
 * hors index, avec les fiches qui existent et le chemin vers l'annuaire.
 */
export function renderCityMissing(base: string, slug: string, profiles: SeoProfile[]): string {
  const here = profiles.filter((p) => isIndexable(p) && p.city && citySlug(p.city) === slug);
  // L'adresse est écrite par n'importe qui : seul un nom plausible est repris à l'écran.
  const place = here.length ? atCity(here[0].city!) : /^[a-z][a-z-]{1,40}$/.test(slug) ? atCity(slug.replace(/^(les?)-/, "$1 ")) : "dans cette ville";
  const title = here.length ? `Naturopathe ${place}` : `Pas encore de naturopathe ${place}`;
  // Annuaire vide lui aussi : y envoyer la visiteuse serait une seconde impasse.
  const exit = here.length ? ["secondary", "/naturopathes", "Voir tout l'annuaire"]
    : profiles.some(isIndexable) ? ["primary", "/naturopathes", "Voir tout l'annuaire"] : ["primary", "/", "Revenir à l'accueil"];
  return renderSeoPage({
    title: fitTitle(title),
    description: `${title}. Retrouvez les autres fiches dans l'annuaire Naturo Pro.`,
    canonical: `${base}/naturopathes`,
    noindex: true,
    bodyHtml: `<section class="hero"><div class="wrap">
  <h1>${esc(title)}</h1>
  <p class="lead">${here.length
    ? "Consultez la présentation et les tarifs, puis réservez en ligne."
    : "Aucune fiche n'est publiée ici pour le moment. Votre naturopathe vous a donné un lien ? Utilisez-le directement."}</p>
  <p><a class="btn ${exit[0]}" href="${exit[1]}">${exit[2]}</a></p>
</div></section>
${here.length ? `<div class="wrap"><h2>Les naturopathes ${esc(place)}</h2><div class="grid">${here.map(profileCard).join("\n")}</div></div>` : ""}`,
  });
}

export function renderCityPage(base: string, city: string, slug: string, profiles: SeoProfile[]): string {
  const place = atCity(city);
  const n = profiles.length;
  const body = `<section class="hero"><div class="wrap">
  <h1>Naturopathe ${esc(place)}</h1>
  <p class="lead">${n} naturopathe${n > 1 ? "s" : ""} ${esc(place)} ${n > 1 ? "reçoivent" : "reçoit"} sur
  rendez-vous et ${n > 1 ? "proposent" : "propose"} la réservation en ligne. Comparez les spécialités et les
  tarifs, puis choisissez votre créneau.</p>
  <p><a href="/naturopathes">Tous les naturopathes</a></p>
</div></section>
<div class="wrap">
  <h2>Les naturopathes ${esc(place)}</h2>
  <div class="grid">${profiles.map(profileCard).join("\n")}</div>
  <h2>Comment se passe une consultation de naturopathie ${esc(place)} ?</h2>
  <p class="lead">La première séance est un bilan de vitalité : le praticien passe en revue votre hygiène de
  vie, votre alimentation, votre sommeil et votre niveau de stress, puis construit avec vous un programme
  d'hygiène de vie personnalisé. Comptez en général une heure à une heure et demie. La naturopathie est une
  approche de bien-être et de prévention : elle ne remplace ni un diagnostic ni un traitement médical.</p>
</div>`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `Naturopathe ${place}`,
    url: `${base}/naturopathes/${slug}`,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: n,
      itemListElement: profiles.map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${base}/p/${p.slug}`,
        name: titleCase(p.name),
      })),
    },
  };

  return renderSeoPage({
    title: fitTitle(`Naturopathe ${place} : ${n} fiche${n > 1 ? "s" : ""}`),
    description: `Trouvez un naturopathe ${place} : ${n} fiche${n > 1 ? "s" : ""}, spécialités, tarifs et prise de rendez-vous en ligne directe.`,
    canonical: `${base}/naturopathes/${slug}`,
    jsonLd,
    bodyHtml: body,
  });
}

// ─── A8 — Page produit ────────────────────────────────────────────────────────

const FAQ: { q: string; a: string }[] = [
  {
    q: "Quel logiciel choisir quand on démarre en naturopathie ?",
    a: "Un outil qui couvre l'agenda, les dossiers clients et la facturation suffit à démarrer. L'erreur la plus courante est d'empiler un agenda, un tableur et un outil de facturation séparés : la double saisie coûte plus de temps que le logiciel n'en fait gagner. Naturo Pro réunit les trois, avec la page de réservation en ligne incluse.",
  },
  {
    q: "Combien coûte un logiciel pour naturopathe ?",
    a: `Le marché français se situe entre 15 et 40 € par mois selon les fonctions incluses. Naturo Pro s'essaie gratuitement pendant ${TRIAL_DAYS} jours, avec toutes les fonctions et sans carte bancaire.`,
  },
  {
    q: "Peut-on gérer l'anamnèse dans le logiciel ?",
    a: "Oui. Le questionnaire d'anamnèse est envoyé avant la séance, votre cliente le remplit en ligne, et ses réponses arrivent directement dans son dossier. Vous n'avez plus à ressaisir un formulaire papier après la consultation.",
  },
  {
    q: "Mes clients peuvent-ils prendre rendez-vous seuls ?",
    a: "Oui. Vous disposez d'une page publique de réservation à votre nom, avec vos prestations, vos tarifs et vos disponibilités réelles. Votre cliente choisit son créneau, reçoit sa confirmation par e-mail, et le rendez-vous apparaît dans votre agenda.",
  },
  {
    q: "Les données de santé de mes clients sont-elles protégées ?",
    a: "Les données sont hébergées en Europe, l'accès est protégé par mot de passe, avec une vérification en deux étapes si vous l'activez, et chaque naturopathe ne voit que ses propres dossiers. Vous restez responsable du traitement de vos données clients au sens du RGPD ; le logiciel vous permet d'exporter ou de supprimer un dossier à tout moment.",
  },
  {
    q: "Est-ce que le logiciel gère la facturation et les forfaits ?",
    a: "Oui : facture PDF à votre en-tête, numérotation continue, forfaits de plusieurs séances, encaissement en ligne par Stripe si vous l'activez, et suivi de ce qui reste à régler.",
  },
];

export function renderSoftwarePage(base: string): string {
  const faqHtml = FAQ.map(
    (f) => `<details><summary>${esc(f.q)}${CHEVRON}</summary><p>${esc(f.a)}</p></details>`,
  ).join("\n");

  const body = `<section class="hero"><div class="wrap">
  <h1>Logiciel pour naturopathe : agenda, dossiers clients et facturation</h1>
  <p class="lead">Naturo Pro est le logiciel de gestion pensé pour les naturopathes et les praticiens du
  bien-être. Agenda, réservation en ligne, anamnèse, comptes-rendus de séance, forfaits et facturation :
  tout est au même endroit, en français, sans engagement.</p>
  <p><a class="btn primary" href="/inscription">Créer mon compte</a></p>
  <p class="muted">${TRIAL_SENTENCE}</p>
</div></section>
<div class="wrap">
  <h2>Ce que le logiciel prend en charge</h2>
  <table>
    <tr><th>Agenda et rendez-vous</th><td>Vue jour, semaine et mois, créneaux récurrents, jours bloqués, synchronisation avec Google Agenda, rappel automatique la veille par e-mail.</td></tr>
    <tr><th>Réservation en ligne</th><td>Une page publique à votre nom, avec vos prestations, vos tarifs et vos disponibilités réelles. Vos clientes réservent seules, vous recevez le rendez-vous.</td></tr>
    <tr><th>Dossiers clients</th><td>Une fiche par cliente, historique des séances, documents, comptes-rendus, et questionnaire d'anamnèse rempli en ligne avant la consultation.</td></tr>
    <tr><th>Facturation</th><td>Facture PDF à votre en-tête, numérotation continue, forfaits de plusieurs séances, TVA optionnelle, encaissement par Stripe.</td></tr>
    <tr><th>Programmes et conseils</th><td>Programmes d'hygiène de vie réutilisables, base de solutions naturelles, réponses types pour vos échanges courants.</td></tr>
  </table>

  <h2>Pourquoi un logiciel spécialisé plutôt qu'un agenda généraliste</h2>
  <p class="lead">Un agenda généraliste sait poser un rendez-vous, mais il ne connaît ni l'anamnèse, ni le
  bilan de vitalité, ni le suivi d'un programme d'hygiène de vie sur plusieurs semaines. Résultat : le
  dossier client finit dans un tableur à côté, et la facturation dans un troisième outil. Naturo Pro est
  construit sur le déroulé réel d'un cabinet de naturopathie, du premier contact à la facture.</p>

  <h2>Essayer avant de décider</h2>
  <p class="lead">L'essai dure ${TRIAL_DAYS} jours et ne demande pas de carte bancaire. Vous testez toutes les
  fonctions, page de réservation en ligne comprise, avec vos vraies prestations et vos vrais horaires.</p>

  <h2>Questions fréquentes</h2>
  ${faqHtml}

  <h2>Voir un exemple</h2>
  <p class="lead">Chaque naturopathe dispose de sa page publique de réservation. Celles qui sont complètes sont
  réunies dans <a href="/naturopathes">l'annuaire</a>.</p>
  <p><a class="btn primary" href="/inscription">Créer mon compte</a></p>
</div>`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Naturo Pro",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: `${base}/logiciel-naturopathe`,
        inLanguage: "fr",
        description:
          "Logiciel de gestion pour naturopathes : agenda, réservation en ligne, dossiers clients, anamnèse, forfaits et facturation.",
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQ.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };

  return renderSeoPage({
    title: "Logiciel naturopathe : agenda, clients, facturation | Naturo Pro",
    description:
      "Le logiciel de gestion des naturopathes : agenda, réservation en ligne, dossiers clients, anamnèse et facturation. En français, essai gratuit sans carte bancaire.",
    canonical: `${base}/logiciel-naturopathe`,
    jsonLd,
    bodyHtml: body,
  });
}

// ─── A1 — Corps pré-rendu de /p/{slug} ────────────────────────────────────────

/**
 * Contenu HTML injecté dans #root avant hydratation. React l'écrase au montage :
 * il n'existe que pour les crawlers qui n'exécutent pas le JS — c'est-à-dire tous
 * les crawlers IA, et Googlebot avant sa passe de rendu.
 *
 * Styles inline uniquement : ce balisage ne passe pas par Tailwind (classes purgées).
 */
export function renderProfileBody(p: SeoProfile): string {
  const name = titleCase(p.name);
  const where = [p.address, p.city ? titleCase(p.city) : null].filter(Boolean).join(" · ");
  const bio = (p.bio || "").trim();
  const specialties = p.specialties.length
    ? `<p><strong>Spécialités :</strong> ${p.specialties.map(esc).join(", ")}</p>`
    : "";
  const services = p.services.length
    ? `<h2 style="font-size:1.2rem;margin:22px 0 8px">Prestations</h2><ul>${p.services
        .map(
          (s) =>
            `<li><strong>${esc(s.name)}</strong> — ${durationLabel(s.durationMinutes)} · ${formatTarif(s.priceCents)}${
              s.description ? ` — ${esc(s.description.trim())}` : ""
            }</li>`,
        )
        .join("")}</ul>`
    : "";

  return `<div style="max-width:760px;margin:0 auto;padding:28px 20px;font-family:'Nunito',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a;line-height:1.65">
  <h1 style="font-size:1.9rem;margin:0 0 4px;color:${BRAND.dark}">${esc(name)}</h1>
  <p style="margin:0 0 14px;font-weight:700;color:${BRAND.primary}">${esc(practitionerTitle(p.city))}</p>
  ${where ? `<p>${esc(where)}</p>` : ""}
  ${bio.split(/\n\s*\n/).filter(Boolean).map((para) => `<p>${esc(para.trim())}</p>`).join("\n  ")}
  ${specialties}
  ${services}
  <p><a href="/naturopathes">Annuaire des naturopathes</a></p>
</div>`;
}

/** Logo centré, montré pendant que l'application se charge : sans lui, la page reste blanche. */
export const BOOT_SCREEN = `<div aria-hidden="true" style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#faf8f4">${LOGO.replace('width="32" height="32"', 'width="56" height="56"')}</div>`;

/**
 * Corps pré-rendu de l'accueil, de l'inscription et de la connexion (A1). Il existe pour les
 * robots qui n'exécutent pas le JavaScript ; React l'écrase au montage.
 *
 * « / » est aussi l'adresse de tout ce qui vit derrière le hash (l'agenda, un lien de
 * rendez-vous) : sans l'écran d'attente placé devant, ce texte brut s'affichait un instant à
 * chaque ouverture de l'application. Il reste lisible dessous, rien n'est masqué aux moteurs.
 */
function prerenderedBody(title: string, html: string): string {
  return `${BOOT_SCREEN}
<div style="max-width:720px;margin:0 auto;padding:28px 20px;line-height:1.65">
  <h1 style="font-size:1.75rem;margin:0 0 12px">${title}</h1>
  ${html}
</div>`;
}

export function renderHomeBody(profileCount: number): string {
  return prerenderedBody("Le logiciel des naturopathes, tout votre cabinet au même endroit", `
  <p>Fini les fichiers éparpillés. Naturo Pro réunit votre agenda, vos dossiers clients, vos anamnèses, vos
  comptes-rendus, votre facturation et votre réservation en ligne. Il s'adresse aux naturopathes et, plus
  largement, aux praticiens du bien-être qui reçoivent sur rendez-vous.</p>
  <p>Côté agenda, vous retrouvez vos rendez-vous par jour, par semaine ou par mois, avec les séances récurrentes,
  les jours bloqués et la synchronisation avec Google Agenda. Un rappel part automatiquement par e-mail la veille
  de chaque séance, et un lien Google Meet peut être créé pour vos rendez-vous à distance.</p>
  <p>Votre page publique de réservation porte votre nom, votre présentation, vos spécialités et vos prestations
  avec leur durée et leur tarif. Vos clientes y choisissent seules un créneau libre, sans créer de compte, puis
  peuvent déplacer ou annuler leur rendez-vous depuis le lien reçu par e-mail. Vous pouvez demander un acompte
  par Stripe pour limiter les absences.</p>
  <p>Le dossier de chaque cliente rassemble ses coordonnées, ses antécédents, les comptes-rendus de séance, ses
  documents et le questionnaire d'anamnèse qu'elle a rempli en ligne avant de venir. Les programmes d'hygiène de
  vie et la bibliothèque de solutions naturelles servent d'une cliente à l'autre.</p>
  <p>La facturation suit : factures en PDF à votre en-tête, numérotation automatique, forfaits de plusieurs
  séances, suivi des règlements et export du journal des recettes pour votre comptable. Le Studio contenu vous
  aide à préparer vos publications Instagram et Facebook, dans le ton que vous choisissez.</p>
  <p>L'interface est entièrement en français. ${TRIAL_SENTENCE} Vous pouvez commencer par l'agenda, puis reprendre
  vos dossiers au fil des semaines : rien n'oblige à tout basculer le même jour. Le logiciel s'ouvre dans
  le navigateur, sur ordinateur, tablette ou téléphone.</p>
  <ul>
    <li><a href="/logiciel-naturopathe">Le logiciel pour naturopathe en détail : fonctions et questions fréquentes</a></li>
    <li><a href="/naturopathes">Annuaire des naturopathes${profileCount > 0 ? ` (${profileCount} fiche${profileCount > 1 ? "s" : ""})` : ""}</a></li>
    <li><a href="/inscription">Créer mon compte</a></li>
    <li><a href="/login">Se connecter</a></li>
  </ul>`);
}

/** Titres et descriptions de /inscription et de /login, distincts de ceux de l'accueil (A10). */
export { LOGIN_TITLE, REGISTER_TITLE } from "@shared/page-titles";
export const REGISTER_DESCRIPTION =
  `Créez votre compte Naturo Pro en une minute : ${TRIAL_DAYS} jours d'essai avec toutes les fonctions, agenda, réservation en ligne et facturation, sans carte bancaire.`;

export function renderRegisterBody(): string {
  return prerenderedBody("Créer mon compte", `
  <p>Naturo Pro est le logiciel de gestion pensé pour les naturopathes et les praticiens du bien-être. Le formulaire
  demande votre nom, votre adresse e-mail et un mot de passe : il se remplit en une minute.</p>
  <p>Un e-mail de confirmation part aussitôt, puis trois étapes courtes préparent votre cabinet : vos coordonnées
  et une présentation, vos spécialités, votre première prestation avec sa durée et son prix. Vous pouvez passer
  ces étapes et tout compléter plus tard, depuis vos paramètres et l'éditeur de votre page publique.</p>
  <p>Pour que votre page de réservation fonctionne dès le premier jour, des horaires sont déjà enregistrés : du
  lundi au vendredi, de 9 h à 12 h et de 14 h à 18 h. Vous les ajustez ensuite dans la rubrique Disponibilités, où
  vous bloquez aussi vos congés. Quelques prestations d'exemple sont créées de la même façon, à renommer ou à
  désactiver.</p>
  <p>L'essai dure ${TRIAL_DAYS} jours. Toutes les fonctions sont ouvertes : l'agenda, la page publique de réservation à
  votre nom, le dossier de chaque cliente avec l'historique des séances, le questionnaire d'anamnèse rempli en
  ligne avant la consultation, la facturation et les forfaits de plusieurs séances. Aucune carte bancaire n'est
  demandée, et rien n'est prélevé à la fin de l'essai.</p>
  <p>Les données de votre cabinet et de vos clients sont hébergées en Europe. Chaque naturopathe ne voit que ses
  propres dossiers, protégés par mot de passe. Vous restez responsable du traitement de vos données clients au
  sens du RGPD ; vous pouvez exporter vos données ou supprimer un dossier à tout moment. Un compte gratuit
  inactif pendant 12 mois est supprimé automatiquement, avec toutes ses données.</p>
  <p>Vous hésitez encore ? <a href="/logiciel-naturopathe">La présentation du logiciel</a> détaille chaque fonction et
  répond aux questions les plus fréquentes. Les fiches déjà publiées sont dans
  <a href="/naturopathes">l'annuaire des naturopathes</a>.</p>
  <p>Vous avez déjà un compte ? <a href="/login">Se connecter</a></p>`);
}

export const LOGIN_DESCRIPTION =
  "Connectez-vous à Naturo Pro pour retrouver votre agenda, vos dossiers clients et vos factures. Mot de passe oublié : un nouveau lien arrive par e-mail.";

export function renderLoginBody(): string {
  return prerenderedBody("Se connecter à Naturo Pro", `
  <p>Cette page ouvre votre espace de travail. Votre identifiant est l'adresse e-mail saisie à la création du
  compte, avec le mot de passe choisi ce jour-là. Si vous avez activé la vérification en deux étapes dans vos
  paramètres, un code à 6 chiffres vous est demandé ensuite : il s'affiche dans votre application
  d'authentification. Un code de secours peut le remplacer si vous n'avez pas votre téléphone.</p>
  <p>Une fois la connexion faite, vous arrivez sur votre tableau de bord : les prochains rendez-vous, ce qui attend
  une réponse et les chiffres du mois. De là, vous ouvrez le dossier d'une cliente avant la séance, vous rédigez le
  compte-rendu qui suit, vous préparez une facture ou vous modifiez les créneaux proposés sur votre page de
  réservation. Un changement d'horaires est visible tout de suite par les personnes qui réservent en ligne.</p>
  <p>Mot de passe oublié : le lien situé sous le formulaire vous envoie un e-mail pour en choisir un nouveau. Il
  est valable une heure. S'il n'arrive pas, regardez d'abord dans les indésirables, puis vérifiez que l'adresse
  saisie est bien celle du compte : avec plusieurs adresses professionnelles, l'erreur vient souvent de là.</p>
  <p>La session reste ouverte trente jours sur l'appareil utilisé, ce qui évite de se reconnecter avant chaque
  consultation. Sur un ordinateur partagé au cabinet, déconnectez-vous en fin de journée depuis le menu. Les mots
  de passe ne sont jamais enregistrés en clair : personne chez Naturo Pro ne peut lire le vôtre.</p>
  <p>L'espace s'ouvre aussi bien sur un ordinateur que sur un téléphone. Vous pouvez l'ajouter à l'écran d'accueil de
  votre mobile : il s'ouvre alors comme une application, pratique pour consulter votre planning entre deux
  rendez-vous ou en déplacement.</p>
  <p>Pas encore de compte ? <a href="/inscription">L'inscription est gratuite</a>. Pour savoir ce que couvre le logiciel
  avant de vous lancer, lisez <a href="/logiciel-naturopathe">sa présentation</a>.</p>`);
}

/** JSON-LD de l'accueil (A6) : l'éditeur et le produit. */
export function buildHomeJsonLd(base: string): unknown {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        name: "Naturo Pro",
        url: base,
        description: "Éditeur du logiciel de gestion Naturo Pro, destiné aux naturopathes et praticiens du bien-être.",
        logo: `${base}/icon-512.png`,
      },
      {
        "@type": "SoftwareApplication",
        name: "Naturo Pro",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: base,
        inLanguage: "fr",
        description: "Le logiciel tout-en-un pour naturopathes : agenda, dossiers clients, page publique de réservation, et gestion en ligne.",
      },
    ],
  };
}

const COUNTRY_CODES: Record<string, string> = { belgique: "BE", suisse: "CH", canada: "CA", luxembourg: "LU" };

/**
 * Pays du cabinet, seulement s'il est sûr : « France » est la valeur par défaut du compte, elle
 * ne prouve rien. Un code postal à 5 chiffres dans l'adresse, si.
 */
function countryCode(p: SeoProfile): string | undefined {
  const abroad = COUNTRY_CODES[(p.country ?? "").trim().toLowerCase()];
  return abroad ?? (/\b\d{5}\b/.test(`${p.address ?? ""} ${p.city ?? ""}`) ? "FR" : undefined);
}

/** JSON-LD d'une page praticien (A6) : Person, plus LocalBusiness si adresse connue. */
export function buildProfileJsonLd(p: SeoProfile, url: string): unknown {
  const name = titleCase(p.name);
  const image = profilePhotoUrl(p, new URL(url).origin) ?? undefined;
  const person: Record<string, unknown> = {
    "@type": "Person",
    name,
    jobTitle: "Naturopathe",
    url,
    knowsAbout: p.specialties.length ? p.specialties : undefined,
    description: (p.bio || "").trim().slice(0, 500) || undefined,
    image,
  };

  const graph: Record<string, unknown>[] = [
    { "@type": "ProfilePage", url, mainEntity: person },
  ];

  // LocalBusiness n'a de sens qu'avec un lieu réel : sans ville, il n'apporte rien
  // au pack local et donne à Google une entité incomplète.
  if (p.city) {
    graph.push({
      "@type": "HealthAndBeautyBusiness",
      name: `${name} — Naturopathe`,
      url,
      address: {
        "@type": "PostalAddress",
        streetAddress: p.address || undefined,
        addressLocality: titleCase(p.city),
        addressCountry: countryCode(p),
      },
      image,
      makesOffer: p.services.map((s) => ({
        "@type": "Offer",
        name: s.name,
        price: (s.priceCents / 100).toFixed(2),
        priceCurrency: "EUR",
      })),
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}
