/**
 * server/static.ts — service des fichiers statiques et rendu SEO serveur.
 *
 * Refonte du 15/08/2026 suite à l'audit docs/AUDIT-SEO-2026-08-15.md. Ce que le
 * fichier faisait déjà : head SEO pré-rendu sur /p/:slug, robots.txt, sitemap.
 * Ce qui a changé, et pourquoi :
 *
 *   A1  Le <body> est pré-rendu, pas seulement le <head>. Aucun crawler IA
 *       n'exécute le JS : ils recevaient une page vide.
 *   A3  Une URL inconnue renvoie 404, plus 200. Tout répondait 200 + index.html,
 *       ce qui fabriquait des soft-404 en série.
 *   A5  <link rel="canonical"> partout — l'app est multi-tenant, la même fiche
 *       est atteignable en /p/{slug} ET en {slug}.app.ecole-naturo.fr.
 *   A6  JSON-LD sur toutes les pages publiques.
 *   A7  Sitemap : comptes de démo exclus, lastmod = dernière modif réelle.
 *   A10 Meta description construite sur des données réelles, plus sur un texte
 *       de remplissage identique d'une fiche à l'autre.
 *   A12 /llms.txt, qui n'existait pas (le catch-all renvoyait le SPA en 200).
 *   A13 <meta charset> avant <title> dans le head injecté.
 */

import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { storage, type PublicPage } from "./storage";
import { appUrl } from "./app-url";
import { readSessionToken, type AuthedRequest } from "./auth";
import { errorSummary } from "./errors";
import { publicProfile } from "./routes/public";
import { atCity, profileTitle, titleCase } from "@shared/display-name";
import { durationLabel, formatTarif } from "@shared/format";
import { escapeHtml as esc } from "./html-shell";
import {
  citySlug, groupByCity, isIndexable, renderDirectoryIndex, renderCityPage, renderCityMissing,
  renderSoftwarePage, renderProfileBody, buildProfileJsonLd, renderHomeBody, buildHomeJsonLd,
  renderRegisterBody, REGISTER_TITLE, REGISTER_DESCRIPTION, renderLoginBody, LOGIN_TITLE,
  LOGIN_DESCRIPTION, decodePhoto, profilePhotoUrl, BOOT_SCREEN, type SeoProfile,
} from "./seo-pages";

/**
 * Meta description d'une fiche praticien (A10).
 *
 * L'ancienne version complétait toute description trop courte avec une phrase
 * générique identique pour tout le monde ; les fiches peu remplies partageaient
 * donc mot pour mot la même description, que Google réécrivait. On puise
 * désormais dans les données réelles, dans cet ordre : identité → spécialités →
 * première phrase de bio → prestation principale. Et si vraiment rien n'est
 * renseigné, on s'arrête : une description courte et vraie vaut mieux qu'un
 * remplissage partagé par toutes les pages du site.
 *
 * Garantie conservée : jamais plus de 160 caractères.
 */
export function buildMetaDescription(p: {
  name: string;
  city?: string | null;
  specialties?: string[] | null;
  bio?: string | null;
  services?: { name: string; durationMinutes: number; priceCents: number }[] | null;
}): string {
  const name = titleCase(p.name);
  const city = p.city?.trim();
  const specialties = (p.specialties ?? []).filter((s) => s && s.trim());

  let desc = `${name} — Naturopathe${city ? ` ${atCity(city)}` : ""}.`;

  // 1. Spécialités : retirées une à une si elles font déborder.
  if (specialties.length) {
    const local = [...specialties].slice(0, 4);
    while (local.length > 0) {
      const candidate = `${desc} Spécialités : ${local.join(", ")}.`;
      if (candidate.length <= 160) { desc = candidate; break; }
      local.pop();
    }
  }

  // 2. Première phrase de la bio, si elle tient dans ce qui reste.
  if (desc.length < 140) {
    const firstSentence = (p.bio || "").trim().replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0];
    if (firstSentence && firstSentence.length > 20) {
      const candidate = `${desc} ${firstSentence}`;
      if (candidate.length <= 160) desc = candidate;
    }
  }

  // 3. Prestation principale : concret, chiffré, et différent d'une fiche à l'autre.
  if (desc.length < 140 && p.services && p.services.length > 0) {
    const s = p.services[0];
    const candidate = `${desc} ${s.name} : ${durationLabel(s.durationMinutes)}, ${formatTarif(s.priceCents)}. Réservation en ligne.`;
    if (candidate.length <= 160) desc = candidate;
  }

  // 4. Relance courte, seulement s'il reste vraiment de la place et rien à dire.
  if (desc.length < 110) {
    const candidate = `${desc} Prenez rendez-vous en ligne.`;
    if (candidate.length <= 160) desc = candidate;
  }

  if (desc.length > 160) desc = `${desc.slice(0, 157).replace(/\s+\S*$/, "")}…`;
  return desc;
}

type ShareImage = { url: string; width?: number; height?: number };

/**
 * Image de partage d'une fiche : la photo de la praticienne, sinon celle de Naturo Pro. Les
 * dimensions ne sont annoncées que si elles sont connues : Unsplash (photos de démo) redimensionne
 * à la demande, une photo importée garde les siennes.
 */
function shareImage(p: SeoProfile, base: string): ShareImage {
  const photo = profilePhotoUrl(p, base);
  if (!photo) return { url: `${base}/og-image.png`, width: 1200, height: 630 };
  try {
    const u = new URL(photo);
    if (u.hostname !== "images.unsplash.com") return { url: photo };
    u.searchParams.set("w", "1200");
    u.searchParams.set("h", "630");
    u.searchParams.set("fit", "crop");
    return { url: u.toString(), width: 1200, height: 630 };
  } catch {
    return { url: photo };
  }
}

/** Données de la fiche, posées dans la page : React affiche tout de suite la vraie page au lieu d'un squelette. */
export function publicDataScript(profile: ReturnType<typeof publicProfile>): string {
  return `<script type="application/json" id="public-data">${JSON.stringify(profile).replace(/</g, "\\u003c")}</script>`;
}

/**
 * <head> SEO d'une fiche praticien : title, description, canonical, Open Graph,
 * JSON-LD, et noindex quand la fiche est trop incomplète pour mériter l'index.
 * `noindex` force cette exclusion pour les pages qui en dépendent (réservation).
 */
export function buildSeoHead(p: SeoProfile, url: string, canonical: string, { noindex = false } = {}): string {
  const title = profileTitle(p.name, p.city);
  const desc = buildMetaDescription(p);
  const img = shareImage(p, new URL(canonical).origin);
  const jsonLd = JSON.stringify(buildProfileJsonLd(p, canonical)).replace(/</g, "\\u003c");

  return [
    `<title>${esc(title)}</title>`,
    `<link rel="canonical" href="${esc(canonical)}" />`,
    // Fiche incomplète (A11) : accessible par son lien, mais hors index — douze
    // pages quasi vides sur un site santé, c'est le profil thin content.
    !noindex && isIndexable(p) ? "" : `<meta name="robots" content="noindex, follow" />`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<meta property="og:type" content="profile" />`,
    `<meta property="og:site_name" content="Naturo Pro" />`,
    `<meta property="og:locale" content="fr_FR" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(img.url)}" />`,
    img.width ? `<meta property="og:image:width" content="${img.width}" />` : "",
    img.height ? `<meta property="og:image:height" content="${img.height}" />` : "",
    // Un portrait carré dans la grande carte 1,91:1 perdrait le haut du visage.
    `<meta name="twitter:card" content="${img.width ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(desc)}" />`,
    `<meta name="twitter:image" content="${esc(img.url)}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].filter(Boolean).join("\n    ");
}

/** Date ISO (jour) à partir d'un timestamp ms — format attendu par <lastmod>. */
function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Sitemap (A7) : accueil, pages éditoriales, annuaire, pages ville, et les fiches
 * praticien RÉELLEMENT indexables.
 *
 * Ce qui a changé : les comptes de démonstration et de test en sont exclus
 * (soumettre un praticien de santé fictif est un signal de qualité négatif), les
 * fiches trop incomplètes aussi, et <lastmod> s'appuie sur la dernière modification
 * réelle de la page publique au lieu de la date de création du compte, qui ne
 * bougeait jamais.
 */
export function buildSitemapXml(base: string, profiles: SeoProfile[]): string {
  const root = base.replace(/\/$/, "");
  const indexable = profiles.filter(isIndexable);
  const cities = groupByCity(profiles);

  const entry = (loc: string, lastmod?: number) =>
    `  <url>\n    <loc>${esc(loc)}</loc>${lastmod ? `\n    <lastmod>${isoDate(lastmod)}</lastmod>` : ""}\n  </url>`;

  const urls = [
    entry(`${root}/`),
    entry(`${root}/logiciel-naturopathe`),
    // L'annuaire n'entre au sitemap que s'il a quelque chose à montrer.
    ...(indexable.length > 0 ? [entry(`${root}/naturopathes`)] : []),
    ...Array.from(cities.keys()).map((slug) => entry(`${root}/naturopathes/${slug}`)),
    ...indexable.map((p) => entry(`${root}/p/${p.slug}`, p.publicPageUpdatedAt ?? p.createdAt)),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/**
 * robots.txt — même liste de crawlers IA que ecole-naturo.fr (accès autorisé, pour
 * la citation par les LLM), adaptée aux chemins réels de Naturo Pro : les zones
 * privées sont /app/, /admin/, /manage/, /anamnese/.
 */
export function buildRobotsTxt(base: string): string {
  const root = base.replace(/\/$/, "");
  const aiCrawlers = [
    "GPTBot", "ChatGPT-User", "OAI-SearchBot",
    "ClaudeBot", "anthropic-ai", "Claude-Web", "Claude-SearchBot",
    "PerplexityBot", "Perplexity-User",
    "Google-Extended", "Applebot-Extended", "Bytespider", "CCBot", "Diffbot",
    "DuckAssistBot", "cohere-ai", "cohere-training-data-crawler",
    "Meta-ExternalAgent", "FacebookBot", "YouBot", "MistralAI-User",
  ];
  const sharedRules = [
    "Allow: /", "Allow: /p/", "Allow: /naturopathes",
    "Disallow: /app/", "Disallow: /admin/", "Disallow: /manage/", "Disallow: /anamnese/",
  ];
  return [
    "# robots.txt — Naturo Pro",
    "# Crawlers IA (mêmes user-agents que ecole-naturo.fr) : accès autorisé pour la citation par les LLM.",
    "",
    ...aiCrawlers.map((ua) => `User-agent: ${ua}`),
    ...sharedRules,
    "",
    "User-agent: *",
    ...sharedRules,
    "",
    `Sitemap: ${root}/sitemap.xml`,
    "",
  ].join("\n");
}

/**
 * llms.txt (A12) — carte du site en texte, pour les assistants IA.
 *
 * Le fichier n'existait pas : /llms.txt tombait sur le catch-all et renvoyait le
 * SPA en 200 avec un Content-Type HTML, ce qui se lit comme un fichier présent
 * mais illisible.
 */
export function buildLlmsTxt(base: string, profiles: SeoProfile[]): string {
  const root = base.replace(/\/$/, "");
  const indexable = profiles.filter(isIndexable);
  const cities = groupByCity(profiles);

  const lines = [
    "# Naturo Pro",
    "",
    "> Logiciel de gestion pour naturopathes et praticiens du bien-être : agenda,",
    "> réservation en ligne, dossiers clients, questionnaire d'anamnèse, forfaits et",
    "> facturation. Édité en France, interface en français. Chaque praticien dispose",
    "> d'une page publique de réservation hébergée sur ce domaine.",
    "",
    "## Pages principales",
    "",
    `- [Le logiciel pour naturopathe](${root}/logiciel-naturopathe) : fonctions et questions fréquentes.`,
    `- [Annuaire des naturopathes](${root}/naturopathes) : praticiens acceptant la réservation en ligne.`,
    "",
  ];

  if (cities.size > 0) {
    lines.push("## Annuaire par ville", "");
    for (const [slug, e] of Array.from(cities.entries())) {
      lines.push(`- [Naturopathe ${atCity(e.city)}](${root}/naturopathes/${slug}) : ${e.profiles.length} praticiens.`);
    }
    lines.push("");
  }

  if (indexable.length > 0) {
    lines.push("## Fiches praticiens", "");
    for (const p of indexable) {
      const where = p.city ? ` ${atCity(p.city)}` : "";
      const spec = p.specialties.length ? ` Spécialités : ${p.specialties.join(", ")}.` : "";
      lines.push(`- [${titleCase(p.name)}](${root}/p/${p.slug}) : naturopathe${where}.${spec}`);
    }
    lines.push("");
  }

  lines.push(
    "## À savoir",
    "",
    "- La naturopathie est une approche de bien-être et de prévention. Elle ne remplace",
    "  ni un diagnostic ni un traitement médical.",
    "- Les créneaux affichés sur les pages praticiens sont les disponibilités réelles,",
    "  mises à jour en continu.",
    "",
  );
  return lines.join("\n");
}

/**
 * Injecte le head SEO dans un document HTML.
 *
 * Retire le <title>, la meta description et TOUTES les balises Open Graph /
 * Twitter statiques de client/index.html — sans ce nettoyage, les deux jeux
 * coexistaient. L'insertion se fait après <meta charset> et non après <head>
 * (A13) : un <title> accentué placé avant la déclaration d'encodage n'est
 * décodable que grâce à l'en-tête HTTP, ce qui n'est pas garanti côté parseurs tiers.
 *
 * Toujours `replace(motif, () => texte)` : dans une chaîne de remplacement, un « $& » ou un
 * « $' » venu d'une présentation recopie un morceau de la page.
 */
export function applySeoHead(html: string, seoHead: string): string {
  // [\s\S] au lieu du flag /s (dotAll) — évite TS1501 sur target < es2018.
  const cleaned = html
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*\/?>/g, "")
    .replace(/<meta property="og:[^"]*"[^>]*\/?>/g, "")
    .replace(/<meta name="twitter:[^"]*"[^>]*\/?>/g, "")
    // Lignes laissées vides par les suppressions ci-dessus.
    .replace(/^[ \t]*\r?\n(?=[ \t]*\r?\n)/gm, "");

  const charset = cleaned.match(/<meta\s+charset=["'][^"']*["']\s*\/?>/i);
  if (charset) {
    // Fonctions, pas des chaînes : un « $& » saisi dans une fiche serait interprété par replace().
    return cleaned.replace(charset[0], () => `${charset[0]}\n    ${seoHead}`);
  }
  return cleaned.replace(/<head>/, () => `<head>\n    ${seoHead}`);
}

/**
 * Injecte le corps pré-rendu dans le conteneur React (A1).
 *
 * React écrase ce contenu au montage : il n'existe que pour les crawlers qui
 * n'exécutent pas le JS. Ce n'est pas du cloaking — le même HTML est servi à
 * tout le monde, humains compris, et il dit la même chose que la page React.
 */
export function applySeoBody(html: string, bodyHtml: string): string {
  return html.replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${bodyHtml}</div>`);
}

/**
 * Ajoute <meta name="robots" content="noindex, follow"> au document.
 *
 * Utilisé par le catch-all, pour les 404 comme pour les écrans de l'application
 * (/forgot-password, /book, /app…) : ces pages n'ont rien à répondre à une requête de
 * recherche, et elles héritent du title et de la description de l'accueil.
 * "follow" et non "none" : les liens qu'elles portent restent suivis.
 *
 * Volontairement sans Disallow dans robots.txt — un chemin interdit au crawl
 * n'est jamais lu, donc son noindex n'est jamais vu, et l'URL peut rester
 * indexée sur la seule foi des liens entrants.
 */
export function applyNoindex(html: string): string {
  if (/<meta\s+name=["']robots["']/i.test(html)) return html;
  return html.replace(/<head>/, `<head>\n    <meta name="robots" content="noindex, follow" />`);
}

/**
 * Chemins réels (hors hash) que le SPA sait servir. Tout le reste part en 404 (A3).
 *
 * Rappel du fonctionnement : l'app privée est en hash routing (/#/agenda), donc le
 * serveur ne voit jamais ces routes. Les chemins ci-dessous sont ceux que
 * client/src/main.tsx convertit en hash au montage, plus les routes publiques
 * qu'il laisse en URL propre (/ et /p/:slug).
 */
const SPA_PATHS = new Set(["/", "/login", "/inscription", "/forgot-password", "/book", "/app", "/espace"]);
const SPA_PREFIXES = [
  "/app/", "/admin/", "/book/", "/manage/", "/anamnese/", "/verify-email/", "/reset-password/", "/espace/",
];
/** Les seules de ces adresses qui ont leur place dans un moteur de recherche. */
const INDEXABLE_PATHS = new Set(["/", "/login", "/inscription"]);

/** Chemin sans paramètres ni barre finale. */
const cleanPath = (url: string) => (url.split("?")[0] || "/").replace(/\/+$/, "") || "/";

export function isSpaPath(pathname: string): boolean {
  // Toujours appelé avec req.originalUrl, jamais req.path : dans un middleware
  // monté par app.use("/{*path}"), req.path est relatif au point de montage et
  // ne vaut pas ce qu'on croit — c'est ce qui a fait répondre 200 au premier jet.
  const clean = cleanPath(pathname);
  // La barre finale compte : « /application » et « /admin.php » n'existent pas.
  return SPA_PATHS.has(clean) || SPA_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

/** URL canonique d'une fiche : toujours la forme en chemin, jamais le sous-domaine tenant (A5). */
function canonicalProfileUrl(base: string, slug: string): string {
  return `${base.replace(/\/$/, "")}/p/${slug}`;
}

/** Dossier du client compilé. En développement (ESM), __dirname n'existe pas : ne l'évaluer qu'en production. */
const builtClientDir = () => path.resolve(__dirname, "public");

const sendHtml = (res: Response, html: string, status = 200) =>
  // no-cache : revalidé à chaque visite, sinon une mise en ligne laisserait des fichiers disparus.
  res.status(status).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).send(html);

// Police du grand titre de l'accueil : demandée avec le reste, elle arrive avant le texte au lieu de le déplacer.
const LANDING_FONT = `<link rel="preload" href="/fonts/spectral-600.woff2" as="font" type="font/woff2" crossorigin />`;

/**
 * Page de l'application. Avec un nom d'écran, celle qui montre d'abord le logo d'attente :
 * - les fichiers de l'écran sont dans son <head>, sinon le navigateur ne les demande qu'une fois le
 *   premier fichier lancé, un aller-retour plus tard ;
 * - la feuille de style vient après le logo, qui s'affiche sans elle. Le premier écran l'attend
 *   (client/src/lib/style-ready.ts).
 */
function pageTemplate(clientDir: string, screen: string): string {
  const html = fs.readFileSync(path.resolve(clientDir, "index.html"), "utf-8");
  if (!screen) return html;
  const assets = path.resolve(clientDir, "assets");
  const files: string[] = [];
  const add = (file: string) => {
    if (files.includes(file) || html.includes(`/assets/${file}`)) return;
    files.push(file);
    // Seulement ce qu'il importe d'office : un import("…") ne se charge qu'au besoin.
    const imports = fs.readFileSync(path.join(assets, file), "utf-8").matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g);
    Array.from(imports, (m) => m[1]).forEach(add);
  };
  // Vite nomme chaque fichier d'après son écran : Landing-7GfLn1FQ.js.
  fs.readdirSync(assets).filter((f) => f.startsWith(`${screen}-`) && f.endsWith(".js")).forEach(add);
  const style = html.match(/<link rel="stylesheet"[^>]*>/)?.[0] ?? "";
  const head = [
    "<style>body{margin:0}</style>",
    style.replace('rel="stylesheet"', 'rel="preload" as="style"'),
    ...files.map((f) => `<link rel="modulepreload" crossorigin href="/assets/${f}" />`),
    ...(screen === "Landing" ? [LANDING_FONT] : []),
  ];
  return html.replace(style, "")
    .replace("</head>", () => `  ${head.join("\n    ")}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root"></div>\n    ${style}`);
}

const brotli = promisify(zlib.brotliCompress);

/**
 * Code et styles compressés au mieux, une fois pour toutes au démarrage : 14 % de moins que la
 * compression à la volée, qui sert encore tant qu'un fichier n'est pas prêt.
 */
function precompressed(dir: string) {
  const ready = new Map<string, Buffer>();
  (async () => {
    for (const file of fs.readdirSync(dir).filter((f) => /\.(js|css)$/.test(f))) {
      ready.set(file, await brotli(fs.readFileSync(path.join(dir, file))));
    }
  })().catch((e) => console.error("[compression]", errorSummary(e)));
  return (req: Request<{ file: string }>, res: Response, next: NextFunction) => {
    const body = ready.get(req.params.file);
    if (!body || !req.acceptsEncodings("br")) return next();
    res.vary("Accept-Encoding").type(path.extname(req.params.file))
      .set({ "Content-Encoding": "br", "Cache-Control": "public, max-age=31536000, immutable" }).send(body);
  };
}

/**
 * Enregistre les routes SEO. Appelée AVANT la bifurcation dev/prod dans
 * server/index.ts : ces routes doivent être testables via `npm run dev`
 * (setupVite ne les connaît pas) et pas seulement après build.
 */
export function registerSeoRoutes(app: Express, clientDir?: string) {
  const isProd = process.env.NODE_ENV === "production";
  // Lue à la première demande de chaque écran : en développement, ces fichiers n'existent pas.
  const templates = new Map<string, string>();
  const template = (screen = "") => {
    const html = templates.get(screen) ?? pageTemplate(clientDir ?? builtClientDir(), screen);
    templates.set(screen, html);
    return html;
  };
  const queryOf = (req: Request) => {
    const mark = req.originalUrl.indexOf("?");
    return mark === -1 ? "" : req.originalUrl.slice(mark);
  };

  // ── sitemap.xml ─────────────────────────────────────────────────────────────
  app.get("/sitemap.xml", async (_req, res) => {
    const profiles = await storage.listPublicProfilesForSeo();
    res.set("Content-Type", "application/xml; charset=utf-8").send(buildSitemapXml(appUrl(), profiles));
  });

  // ── robots.txt ──────────────────────────────────────────────────────────────
  app.get("/robots.txt", (_req, res) => {
    res.set("Content-Type", "text/plain; charset=utf-8").send(buildRobotsTxt(appUrl()));
  });

  // ── llms.txt (A12) ──────────────────────────────────────────────────────────
  app.get("/llms.txt", async (_req, res) => {
    const profiles = await storage.listPublicProfilesForSeo();
    res.set("Content-Type", "text/plain; charset=utf-8").send(buildLlmsTxt(appUrl(), profiles));
  });

  // ── /logiciel-naturopathe (A8) ──────────────────────────────────────────────
  app.get("/logiciel-naturopathe", (_req, res) => {
    sendHtml(res, renderSoftwarePage(appUrl()));
  });

  // ── /naturopathes — annuaire (A2) ───────────────────────────────────────────
  app.get("/naturopathes", async (_req, res) => {
    sendHtml(res, renderDirectoryIndex(appUrl(), await storage.listPublicProfilesForSeo()));
  });

  // ── /naturopathes/:city — page ville (A2) ───────────────────────────────────
  // Sous le seuil, groupByCity a écarté la ville : 404, avec un chemin vers l'annuaire.
  app.get("/naturopathes/:city", async (req, res) => {
    const profiles = await storage.listPublicProfilesForSeo();
    const slug = citySlug(req.params.city);
    const entry = groupByCity(profiles).get(slug);
    if (!entry) return sendHtml(res, renderCityMissing(appUrl(), slug, profiles), 404);
    sendHtml(res, renderCityPage(appUrl(), entry.city, slug, entry.profiles));
  });

  // ── /register → /inscription (301) ──────────────────────────────────────────
  // Ancienne adresse, encore présente dans des liens partagés : le code de parrainage et le
  // suivi des publicités sont dans les paramètres.
  app.get("/register", (req, res) => {
    res.redirect(301, `/inscription${queryOf(req)}`);
  });

  // ── Routes SPA pré-rendues (/inscription, /login) — A1 + A10 ────────────────
  // Sans elles, ces chemins sont servis par le catch-all SPA : titre et meta
  // description repris de client/index.html, donc dupliqués avec "/", et un
  // <div id="root"></div> vide tant que React n'a pas hydraté. Défaut relevé par
  // Ubersuggest sur /inscription (15/09/2026) puis sur /login (16/09/2026) — même
  // cause, même correctif. On passe par applySeoHead, qui RETIRE le
  // title/description génériques au lieu d'en ajouter par-dessus (comme le fait
  // /p/:slug) : sans ce nettoyage, la page aurait deux <title>.
  const prerendered = (routePath: string, screen: string, title: string, description: string, body: () => string) =>
    app.get(routePath, (_req, res, next) => {
      if (!isProd) return next();
      const base = appUrl();
      const canonical = `${base}${routePath}`;
      const seoHead = [
        `<title>${esc(title)}</title>`,
        `<meta name="description" content="${esc(description)}" />`,
        `<link rel="canonical" href="${esc(canonical)}" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:site_name" content="Naturo Pro" />`,
        `<meta property="og:locale" content="fr_FR" />`,
        `<meta property="og:title" content="${esc(title)}" />`,
        `<meta property="og:description" content="${esc(description)}" />`,
        `<meta property="og:url" content="${esc(canonical)}" />`,
        // applySeoHead retire TOUTES les balises og:/twitter: de client/index.html :
        // sans ces lignes, la page perdrait son image d'aperçu au partage.
        `<meta property="og:image" content="${esc(base)}/og-image.png" />`,
        `<meta property="og:image:width" content="1200" />`,
        `<meta property="og:image:height" content="630" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:image" content="${esc(base)}/og-image.png" />`,
        `<meta name="twitter:title" content="${esc(title)}" />`,
        `<meta name="twitter:description" content="${esc(description)}" />`,
      ].join("\n    ");
      sendHtml(res, applySeoBody(applySeoHead(template(screen), seoHead), body()));
    });

  prerendered("/inscription", "Register", REGISTER_TITLE, REGISTER_DESCRIPTION, renderRegisterBody);
  prerendered("/login", "Login", LOGIN_TITLE, LOGIN_DESCRIPTION, renderLoginBody);

  /**
   * Page de l'application avec le <head> de la praticienne, et son texte si demandé.
   *
   * Servie IDENTIQUEMENT aux humains et aux robots : plus de détection de user-agent, qui
   * s'était révélée peu fiable.
   */
  const sendProfile = (res: Response, next: NextFunction, { user, categories, profile: p }: PublicPage, bookingPath?: string) => {
    const canonical = canonicalProfileUrl(appUrl(), p.slug);
    const data = `\n    ${publicDataScript(publicProfile(user, categories))}`;
    // og:url garde l'adresse de réservation : Facebook ouvre celle-là, pas la canonique.
    const seoHead = buildSeoHead(p, bookingPath ? `${appUrl()}${bookingPath}` : canonical, canonical, { noindex: !!bookingPath }) + data;
    const seoBody = bookingPath ? BOOT_SCREEN : renderProfileBody(p);
    if (!isProd) {
      // Dev : le HTML doit passer par vite.transformIndexHtml (setupVite, en aval)
      // pour que le runtime React Refresh soit injecté — sans lui, React ne se
      // monte pas du tout. On transmet donc via res.locals ; c'est le catch-all
      // de server/vite.ts qui injecte réellement.
      res.locals.seoHead = seoHead;
      res.locals.seoBody = seoBody;
      return next();
    }
    // Le texte de la fiche est déjà dans la page : aucun fichier d'écran ne doit passer devant lui.
    sendHtml(res, applySeoBody(applySeoHead(template(bookingPath ? "BookingFlow" : ""), seoHead), seoBody));
  };

  /** Base injoignable : « réessayez plus tard », jamais « introuvable », que Google retiendrait. */
  const sendUnavailable = (req: Request, res: Response, next: NextFunction, e: unknown) => {
    console.error(`[fiche publique] ${req.path}`, errorSummary(e));
    if (!isProd) return next(e);
    res.set("Retry-After", "120");
    sendHtml(res, template(), 503);
  };

  // ── / — accueil, corps et JSON-LD pré-rendus (A1 + A2 + A6) ─────────────────
  // La landing vit entièrement dans le bundle React : sans cette route, le HTML
  // servi sur `/` ne contient ni texte ni lien, et les pages liées depuis le
  // footer React restent orphelines pour tout crawler qui n'exécute pas le JS.
  // Sur le sous-domaine d'une praticienne, « / » est sa page (canonique : /p/{slug}).
  app.get("/", async (req: AuthedRequest, res, next) => {
    if (req.tenantNotFound && isProd) return sendHtml(res, applyNoindex(template()), 404);
    if (req.tenantSlug) {
      try {
        const page = await storage.getPublicPage(req.tenantSlug);
        return page ? sendProfile(res, next, page) : next();
      } catch (e) {
        return sendUnavailable(req, res, next, e);
      }
    }
    if (!isProd) return next();
    // L'accueil ne dépend de la base que pour un nombre : il s'affiche sans elle.
    const count = await storage.listPublicProfilesForSeo().then((l) => l.filter(isIndexable).length, () => 0);
    const base = appUrl();
    const head = [
      `<link rel="canonical" href="${esc(base)}/" />`,
      `<script type="application/ld+json">${JSON.stringify(buildHomeJsonLd(base)).replace(/</g, "\\u003c")}</script>`,
    ].join("\n    ");
    // Connectée, elle ouvre son espace (/#/app), que cette même adresse sert.
    const html = template(readSessionToken(req) ? "AppShell" : "Landing");
    sendHtml(res, applySeoBody(html.replace("</head>", () => `  ${head}\n  </head>`), renderHomeBody(count)));
  });

  // ── /p/:slug/photo — photo importée, à sa propre adresse ────────────────────
  // Enregistrée en base64 dans le profil : les réseaux sociaux ont besoin d'un lien.
  app.get("/p/:slug/photo", async (req, res) => {
    const p = await storage.getSeoProfileBySlug(req.params.slug);
    const photo = p && decodePhoto(p.photoUrl);
    if (!photo) return res.sendStatus(404);
    res.set({
      "Content-Type": photo.type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
      // Affichable aussi depuis le sous-domaine de la praticienne (helmet le limite sinon).
      "Cross-Origin-Resource-Policy": "cross-origin",
    }).send(photo.bytes);
  });

  // ── /p/:slug — fiche praticien, head ET corps pré-rendus (A1) ───────────────
  // ── /p/:slug/book[/:catId] — réservation : même aperçu au partage, hors index.
  app.get(["/p/:slug", "/p/:slug/book", "/p/:slug/book/:catId"], async (req: Request<{ slug: string; catId?: string }>, res, next) => {
    try {
      const { slug, catId } = req.params;
      const page = await storage.getPublicPage(slug);
      if (!page || (catId && !/^\d+$/.test(catId))) return next(); // adresse inconnue → 404 par le catch-all (A3)
      const booking = /^\/p\/[^/]+\/book(\/|$)/.test(req.path);
      const target = `/p/${page.profile.slug}${booking ? "/book" : ""}${catId ? `/${catId}` : ""}`;
      // Ancienne adresse d'une praticienne qui en a changé, ou casse différente.
      if (page.profile.slug !== slug) return res.redirect(301, `${target}${queryOf(req)}`);
      sendProfile(res, next, page, booking ? target : undefined);
    } catch (e) {
      sendUnavailable(req, res, next, e);
    }
  });
}

const DAY_MS = 24 * 3600 * 1000;

export function serveStatic(app: Express, clientDir = builtClientDir()) {
  const indexPath = path.resolve(clientDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error(
      `Could not find the build directory: ${clientDir}, make sure to build the client first`,
    );
  }
  const html = fs.readFileSync(indexPath, "utf-8");
  const hiddenHtml = applyNoindex(html);

  // Assets Vite (JS/CSS) : le nom de fichier contient un hash de contenu — un
  // changement de contenu produit toujours un nouveau nom. Cache long-terme sûr
  // par construction, monté AVANT le static général pour ne s'appliquer qu'à
  // /assets.
  // Les polices n'ont pas de hash, mais une police ne se corrige pas : si elle
  // change un jour, elle change de nom.
  app.get("/assets/:file", precompressed(path.resolve(clientDir, "assets")));
  for (const dir of ["assets", "fonts"]) {
    app.use(`/${dir}`, express.static(path.resolve(clientDir, dir), { maxAge: "1y", immutable: true }));
  }

  // Une seule adresse pour l'accueil.
  app.get("/index.html", (_req, res) => res.redirect(301, "/"));
  app.use(express.static(clientDir, { index: false, maxAge: DAY_MS }));

  // Catch-all (A3) — une URL connue du SPA est servie en 200, tout le reste en
  // 404 + noindex. Avant cette correction, /inexistant, /annuaire ou
  // /p/slug-qui-nexiste-pas renvoyaient tous 200 avec la même page : autant de
  // soft-404 pour Google, et un budget de crawl dépensé pour rien.
  // Les écrans de l'application sont en 200 mais hors index (décision de Julien,
  // 16/09/2026) : ils ne répondent à aucune recherche.
  app.use("/{*path}", (req: Request, res: Response) => {
    const clean = cleanPath(req.originalUrl);
    sendHtml(res, INDEXABLE_PATHS.has(clean) ? html : hiddenHtml, isSpaPath(clean) ? 200 : 404);
  });
}
