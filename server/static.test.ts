import { test, after, before, describe, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { fitTitle, profileTitle, titleCase } from "@shared/display-name";
import { TRIAL_DAYS } from "@shared/plan-access";
import { storage } from "./storage";
import {
  buildSitemapXml, buildRobotsTxt, buildMetaDescription, buildLlmsTxt,
  buildSeoHead, applySeoHead, applySeoBody, applyNoindex, isSpaPath, publicDataScript, registerSeoRoutes, serveStatic,
} from "./static";
import {
  citySlug, isIndexable, missingForIndexing, groupByCity,
  MIN_PROFILES_PER_CITY, renderRegisterBody, renderHomeBody,
  renderDirectoryIndex, renderSoftwarePage, REGISTER_TITLE, renderLoginBody,
  renderCityMissing, renderCityPage, buildHomeJsonLd, buildProfileJsonLd, LOGIN_TITLE, LOGIN_DESCRIPTION, REGISTER_DESCRIPTION,
  renderProfileBody, photoLink, type SeoProfile,
} from "./seo-pages";
import { publicProfile } from "./routes/public";

/** Compte les mots d'un fragment HTML (balises et entités retirées). */
function countWords(html: string): number {
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length ? text.split(" ").length : 0;
}

/** Extrait le contenu de <title>…</title>. */
function extractTitle(html: string): string {
  return (html.match(/<title>([^<]*)<\/title>/) || [, ""])[1];
}

/** Profil complet, donc indexable. Les tests en dérivent par surcharge. */
function profile(over: Partial<SeoProfile> = {}): SeoProfile {
  return {
    slug: "marie-dupont",
    name: "Marie Dupont",
    city: "Lyon",
    address: "12 rue des Lilas",
    bio: "Naturopathe installée à Lyon depuis 2015, j'accompagne mes clients sur l'alimentation, le sommeil et la gestion du stress. ".repeat(3),
    photoUrl: "https://images.unsplash.com/photo-1",
    specialties: ["Gestion du stress", "Sommeil"],
    createdAt: Date.UTC(2026, 0, 15),
    publicPageUpdatedAt: null,
    isDemo: false,
    services: [{ name: "Bilan de vitalité", durationMinutes: 90, priceCents: 7000, description: null }],
    ...over,
  };
}

// ── A11 — critère d'indexation ────────────────────────────────────────────────

test("isIndexable — profil complet : oui", () => {
  assert.equal(isIndexable(profile()), true);
});

test("isIndexable — un compte de démo n'est jamais indexable (A7)", () => {
  assert.equal(isIndexable(profile({ isDemo: true })), false);
});

test("isIndexable — sans ville, sans spécialité, sans bio ou sans prestation : non", () => {
  assert.equal(isIndexable(profile({ city: null })), false);
  assert.equal(isIndexable(profile({ specialties: [] })), false);
  assert.equal(isIndexable(profile({ bio: "Trop court." })), false);
  assert.equal(isIndexable(profile({ services: [] })), false);
});

test("missingForIndexing — nomme précisément ce qui manque", () => {
  const missing = missingForIndexing(profile({ city: null, specialties: [] }));
  assert.equal(missing.length, 2);
  assert.match(missing.join(" "), /ville/);
  assert.match(missing.join(" "), /spécialité/);
  assert.deepEqual(missingForIndexing(profile()), []);
});

// ── A2 — seuil par ville ──────────────────────────────────────────────────────

test("groupByCity — une ville sous le seuil ne produit pas de page", () => {
  const profiles = Array.from({ length: MIN_PROFILES_PER_CITY - 1 }, (_, i) =>
    profile({ slug: `p${i}`, city: "Nantes" }));
  assert.equal(groupByCity(profiles).size, 0);
});

test("groupByCity — au seuil, la ville apparaît avec tous ses praticiens", () => {
  const profiles = Array.from({ length: MIN_PROFILES_PER_CITY }, (_, i) =>
    profile({ slug: `p${i}`, city: "Nantes" }));
  const cities = groupByCity(profiles);
  assert.equal(cities.size, 1);
  assert.equal(cities.get("nantes")?.profiles.length, MIN_PROFILES_PER_CITY);
});

test("groupByCity — les profils non indexables ne comptent pas dans le seuil", () => {
  const profiles = [
    ...Array.from({ length: MIN_PROFILES_PER_CITY }, (_, i) => profile({ slug: `p${i}`, city: "Nantes", bio: "court" })),
    profile({ slug: "ok", city: "Nantes" }),
  ];
  assert.equal(groupByCity(profiles).size, 0);
});

test("citySlug — sans accent ni caractère non-ASCII", () => {
  assert.equal(citySlug("Saint-Étienne"), "saint-etienne");
  assert.equal(citySlug("ST LEGER AUX BOIS"), "st-leger-aux-bois");
});

test("titleCase — corrige le tout-majuscules et le tout-minuscules, laisse la casse mixte", () => {
  assert.equal(titleCase("RAYES"), "Rayes");
  assert.equal(titleCase("nourmo"), "Nourmo");
  assert.equal(titleCase("Fanny Paret-Solet"), "Fanny Paret-Solet");
});

// ── A7 — sitemap ──────────────────────────────────────────────────────────────

test("buildSitemapXml — accueil et page produit toujours présents", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", []);
  assert.match(xml, /<loc>https:\/\/app\.ecole-naturo\.fr\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/app\.ecole-naturo\.fr\/logiciel-naturopathe<\/loc>/);
});

test("buildSitemapXml — un compte de démo est exclu (A7)", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", [profile({ isDemo: true })]);
  assert.doesNotMatch(xml, /marie-dupont/);
});

test("buildSitemapXml — une fiche incomplète est exclue (A11)", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", [profile({ city: null })]);
  assert.doesNotMatch(xml, /\/p\/marie-dupont/);
});

test("buildSitemapXml — lastmod suit la dernière modification réelle, pas la création", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", [
    profile({ publicPageUpdatedAt: Date.UTC(2026, 7, 10) }),
  ]);
  assert.match(xml, /<lastmod>2026-08-10<\/lastmod>/);
  assert.doesNotMatch(xml, /<lastmod>2026-01-15<\/lastmod>/);
});

test("buildSitemapXml — sans modification connue, lastmod retombe sur la création", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", [profile()]);
  assert.match(xml, /<lastmod>2026-01-15<\/lastmod>/);
});

test("buildSitemapXml — les pages ville au-dessus du seuil y figurent", () => {
  const profiles = Array.from({ length: MIN_PROFILES_PER_CITY }, (_, i) =>
    profile({ slug: `p${i}`, city: "Nantes" }));
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", profiles);
  assert.match(xml, /<loc>https:\/\/app\.ecole-naturo\.fr\/naturopathes\/nantes<\/loc>/);
});

test("buildSitemapXml — un slash final sur `base` n'aboutit pas à un double slash", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr/", []);
  assert.doesNotMatch(xml, /\.fr\/\//);
});

test("buildSitemapXml — un slug est échappé (XML valide même avec des caractères spéciaux)", () => {
  const xml = buildSitemapXml("https://app.ecole-naturo.fr", [profile({ slug: "a&b" })]);
  assert.match(xml, /<loc>https:\/\/app\.ecole-naturo\.fr\/p\/a&amp;b<\/loc>/);
});

// ── robots.txt et llms.txt ────────────────────────────────────────────────────

test("buildRobotsTxt — autorise /, /p/ et l'annuaire, bloque les zones privées", () => {
  const txt = buildRobotsTxt("https://app.ecole-naturo.fr");
  assert.match(txt, /User-agent: \*\nAllow: \/\nAllow: \/p\/\nAllow: \/naturopathes/);
  assert.match(txt, /Disallow: \/app\//);
  assert.match(txt, /Disallow: \/admin\//);
  assert.match(txt, /Disallow: \/manage\//);
  assert.match(txt, /Disallow: \/anamnese\//);
  assert.match(txt, /User-agent: GPTBot/);
  assert.match(txt, /User-agent: ClaudeBot/);
});

test("buildLlmsTxt — décrit le produit et liste les fiches indexables (A12)", () => {
  const txt = buildLlmsTxt("https://app.ecole-naturo.fr", [profile(), profile({ slug: "demo", isDemo: true })]);
  assert.match(txt, /^# Naturo Pro/);
  assert.match(txt, /\/logiciel-naturopathe/);
  assert.match(txt, /\/p\/marie-dupont/);
  assert.doesNotMatch(txt, /\/p\/demo/); // les comptes de démo n'y sont pas non plus
});

// ── A10 — meta description ────────────────────────────────────────────────────

test("buildMetaDescription — jamais plus de 160 caractères, quelles que soient les données", () => {
  for (const p of [
    profile(),
    profile({ city: null }),
    profile({ specialties: [] }),
    profile({ bio: null, specialties: [], services: [] }),
    profile({ name: "X".repeat(200) }),
    profile({ specialties: ["A".repeat(80), "B".repeat(80), "C".repeat(80)] }),
  ]) {
    const desc = buildMetaDescription(p);
    assert.ok(desc.length <= 160, `longueur = ${desc.length} pour ${desc}`);
  }
});

test("buildMetaDescription — deux fiches vides ne partagent plus la même description (A10)", () => {
  const a = buildMetaDescription(profile({ name: "Alexandra Chouan", city: null, specialties: [], bio: null, services: [] }));
  const b = buildMetaDescription(profile({ name: "Charlotte Lavisse", city: null, specialties: [], bio: null, services: [] }));
  assert.notEqual(a, b);
  // Et surtout : plus de phrase de remplissage générique héritée de l'ancienne version.
  assert.doesNotMatch(a, /bienveillant/);
});

test("buildMetaDescription — puise dans les données réelles quand elles existent", () => {
  const desc = buildMetaDescription(profile());
  assert.match(desc, /^Marie Dupont — Naturopathe à Lyon\./);
  assert.match(desc, /Spécialités : Gestion du stress, Sommeil\./);
});

test("buildMetaDescription — normalise la casse du nom (A4)", () => {
  assert.match(buildMetaDescription(profile({ name: "RAYES" })), /^Rayes —/);
});

// ── A13 / A1 — injection dans le HTML ─────────────────────────────────────────

const TEMPLATE = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <title>Naturo Pro</title>
    <meta name="description" content="générique" />
    <meta property="og:title" content="générique" />
    <meta name="twitter:card" content="summary" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

test("applySeoHead — le charset reste AVANT le title injecté (A13)", () => {
  const out = applySeoHead(TEMPLATE, "<title>Fiche</title>");
  assert.ok(out.indexOf("<meta charset") < out.indexOf("<title>Fiche</title>"));
});

test("applySeoHead — les balises génériques sont retirées, pas doublées", () => {
  const out = applySeoHead(TEMPLATE, `<title>Fiche</title>\n<meta name="description" content="vraie" />`);
  assert.equal((out.match(/<title>/g) || []).length, 1);
  assert.equal((out.match(/name="description"/g) || []).length, 1);
  assert.doesNotMatch(out, /générique/);
});

test("applySeoBody — le corps pré-rendu atterrit dans #root (A1)", () => {
  const out = applySeoBody(TEMPLATE, "<h1>Marie Dupont</h1>");
  assert.match(out, /<div id="root"><h1>Marie Dupont<\/h1><\/div>/);
});

// ── applyNoindex — écrans transactionnels et 404 ──────────────────────────────

test("applyNoindex — pose un seul noindex, follow et n'en ajoute pas un second", () => {
  const once = applyNoindex(TEMPLATE);
  assert.match(once, /<meta name="robots" content="noindex, follow" \/>/);
  assert.equal((applyNoindex(once).match(/name="robots"/g) || []).length, 1);
});

test("applyNoindex — respecte une directive robots déjà présente", () => {
  const withRobots = TEMPLATE.replace(/<head>/, `<head>\n    <meta name="robots" content="noindex" />`);
  assert.equal(applyNoindex(withRobots), withRobots);
});

// ── A3 — 404 ──────────────────────────────────────────────────────────────────

test("isSpaPath — les chemins réels de l'app sont servis en 200", () => {
  for (const p of ["/", "/login", "/inscription", "/app", "/app/agenda", "/admin/users", "/manage/abc", "/anamnese/xyz", "/reset-password/tok", "/book/3", "/espace", "/espace/acces/abc"]) {
    assert.equal(isSpaPath(p), true, `${p} devrait être servi par le SPA`);
  }
});

test("isSpaPath — tout le reste part en 404 (A3)", () => {
  for (const p of ["/inexistant-abc123", "/annuaire", "/trouver-un-naturopathe", "/wp-admin", "/index.php", "/application", "/admin.php", "/appli/agenda"]) {
    assert.equal(isSpaPath(p), false, `${p} devrait répondre 404`);
  }
});

// ── fitTitle — titres de gabarit à 65 caractères maximum (audit Ubersuggest 15/09/2026) ──

test("fitTitle — core + suffixe si ça tient", () => {
  assert.equal(fitTitle("Naturopathe à Paris"), "Naturopathe à Paris | Naturo Pro");
});

test("fitTitle — suffixe retiré si core seul tient mais pas avec le suffixe", () => {
  const core = "Naturopathe à Saint-Léger-Aux-Bois - (76340) — 3 praticiens";
  assert.equal(fitTitle(core), core);
  assert.ok(fitTitle(core).length <= 65);
});

test("fitTitle — troncature propre sur une frontière de mot si core seul dépasse aussi max", () => {
  const core = "Un nom de praticien extrêmement long qui dépasse la limite fixée pour un titre";
  const out = fitTitle(core);
  assert.ok(out.length <= 65, `longueur = ${out.length}`);
  assert.ok(out.endsWith("…"));
  // Pas coupé au milieu d'un mot : la coupe tombe sur une espace du texte d'origine.
  assert.equal(core[out.length - 1], " ");
});

test("fitTitle — respecte un max personnalisé", () => {
  assert.equal(fitTitle("abc", " | X", 10), "abc | X");
  assert.equal(fitTitle("abc", " | Suffixe trop long", 6), "abc");
});

// ── Titres ≤ 65 caractères (audit Ubersuggest 15/09/2026) ────────────────────

test("titres fixes — /logiciel-naturopathe, /naturopathes, /inscription et /login ≤ 65 caractères", () => {
  const software = extractTitle(renderSoftwarePage("https://app.ecole-naturo.fr"));
  const directory = extractTitle(renderDirectoryIndex("https://app.ecole-naturo.fr", []));
  assert.ok(software.length <= 65, `logiciel-naturopathe = ${software.length} : "${software}"`);
  assert.ok(directory.length <= 65, `naturopathes = ${directory.length} : "${directory}"`);
  assert.ok(REGISTER_TITLE.length <= 65, `inscription = ${REGISTER_TITLE.length} : "${REGISTER_TITLE}"`);
  assert.ok(LOGIN_TITLE.length <= 65, `login = ${LOGIN_TITLE.length} : "${LOGIN_TITLE}"`);
});

// Ubersuggest compare l'URL au titre (seo_non_friendly_url, 16/09/2026).
test("titre de /inscription — contient le mot « inscription »", () => {
  assert.match(REGISTER_TITLE, /inscription/i);
});

// ── Doublons de title / meta description (erreurs Ubersuggest du 16/09/2026) ──
// "/" et "/login" servaient le même client/index.html, donc le même couple
// title + description. Chaque page pré-rendue doit porter le sien.

test("title et meta description — /inscription et /login diffèrent de l'accueil et entre eux", () => {
  // Le vrai client/index.html, pas le TEMPLATE de test : c'est bien son couple
  // title/description que le catch-all servait sur /login.
  const indexHtml = readFileSync(resolve(process.cwd(), "client/index.html"), "utf-8");
  const homeTitle = extractTitle(indexHtml);
  const homeDesc = (indexHtml.match(/<meta name="description" content="([^"]*)"/) || [, ""])[1];
  assert.ok(homeTitle && homeDesc, "client/index.html doit porter un title et une description");
  const titles = [homeTitle, REGISTER_TITLE, LOGIN_TITLE];
  const descs = [homeDesc, REGISTER_DESCRIPTION, LOGIN_DESCRIPTION];
  assert.equal(new Set(titles).size, titles.length, `titres dupliqués : ${JSON.stringify(titles)}`);
  assert.equal(new Set(descs).size, descs.length, `descriptions dupliquées : ${JSON.stringify(descs)}`);
  for (const d of [REGISTER_DESCRIPTION, LOGIN_DESCRIPTION]) {
    assert.ok(d.length >= 70 && d.length <= 160, `description hors bornes (${d.length}) : "${d}"`);
  }
});

// ── /inscription — contenu (défaut Ubersuggest 15/09/2026 : catch-all SPA, 0 mot, 0 H1) ──

test("renderRegisterBody — exactement un <h1> et au moins 300 mots", () => {
  const body = renderRegisterBody();
  assert.equal((body.match(/<h1[\s>]/g) || []).length, 1);
  assert.ok(countWords(body) >= 300, `mots = ${countWords(body)}`);
});

// ── /login — contenu (erreur Ubersuggest 16/09/2026 : catch-all SPA, 0 mot) ──

test("renderLoginBody — exactement un <h1> et au moins 300 mots", () => {
  const body = renderLoginBody();
  assert.equal((body.match(/<h1[\s>]/g) || []).length, 1);
  assert.ok(countWords(body) >= 300, `mots = ${countWords(body)}`);
});

test("renderHomeBody et renderDirectoryIndex — au moins 300 mots chacun", () => {
  assert.ok(countWords(renderHomeBody(0)) >= 300, `accueil = ${countWords(renderHomeBody(0))} mots`);
  assert.ok(
    countWords(renderDirectoryIndex("https://app.ecole-naturo.fr", [])) >= 300,
    "l'annuaire doit tenir 300 mots hors fiches praticiens (0 profil ici)",
  );
});

test("accueil, annuaire, inscription et login — aucun paragraphe recopié d'une page à l'autre", () => {
  const extractParagraphs = (html: string) =>
    Array.from(html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)).map((m) => m[1].replace(/\s+/g, " ").trim());
  const home = extractParagraphs(renderHomeBody(0));
  const register = extractParagraphs(renderRegisterBody());
  const login = extractParagraphs(renderLoginBody());
  const directory = extractParagraphs(renderDirectoryIndex("https://app.ecole-naturo.fr", []));
  const all = [...home, ...register, ...login, ...directory];
  assert.equal(new Set(all).size, all.length, "un même paragraphe apparaît sur plusieurs pages");
});

test("annuaire — phrase juste pour 0, 1 et 2 fiches", () => {
  const page = (n: number) => renderDirectoryIndex("https://app.ecole-naturo.fr", Array.from({ length: n }, (_, i) => profile({ slug: `p${i}` })));
  assert.match(page(0), /L'annuaire ouvre bientôt/);
  assert.doesNotMatch(page(0), /\b0 naturopathe|Tous les naturopathes/);
  assert.match(page(1), /1 naturopathe propose la réservation en ligne/);
  assert.match(page(2), /2 naturopathes proposent la réservation en ligne/);
});

test("menu — la page ouverte est repérée, une page de ville rattachée à l'annuaire", () => {
  const base = "https://app.ecole-naturo.fr";
  assert.match(renderSoftwarePage(base), /href="\/logiciel-naturopathe" aria-current="page"/);
  assert.match(renderCityPage(base, "Lyon", "lyon", [profile()]), /href="\/naturopathes" aria-current="true"/);
});

test("ville sans page — nomme la ville, renvoie à l'annuaire, montre les fiches qui existent", () => {
  const base = "https://app.ecole-naturo.fr";
  const vide = renderCityMissing(base, "le-mans", [profile()]);
  assert.match(vide, /Pas encore de naturopathe au Mans/);
  assert.match(vide, /href="\/naturopathes"/);
  assert.match(vide, /noindex/);
  assert.match(renderCityMissing(base, "lyon", [profile()]), /Naturopathe à Lyon[\s\S]*<h2>Les naturopathes à Lyon<\/h2>[\s\S]*\/p\/marie-dupont/);
  assert.match(vide, /class="btn primary" href="\/naturopathes"/);
  assert.match(renderCityMissing(base, "le-mans", []), /class="btn primary" href="\/">Revenir à l'accueil/);
  assert.match(renderCityMissing(base, "appelez-le-0800-123", []), /dans cette ville/);
});

test("essai — la même durée partout, aucun prix à 0 € dans les données structurées", () => {
  const base = "https://app.ecole-naturo.fr";
  for (const html of [renderHomeBody(0), renderRegisterBody(), renderSoftwarePage(base)]) {
    assert.match(html, new RegExp(`${TRIAL_DAYS} jours`));
  }
  assert.doesNotMatch(renderSoftwarePage(base) + JSON.stringify(buildHomeJsonLd(base)), /"price":"0"/);
});

test("fiche — « $& » et « $' » dans une présentation ressortent tels quels", () => {
  const bio = "Bilan à 60 $& puis $' et $$ : tout est dit.";
  const html = applySeoBody(applySeoHead(TEMPLATE, buildSeoHead(profile({ bio }), "https://x.fr/p/m", "https://x.fr/p/m")), `<p>${bio}</p>`);
  assert.ok(html.includes(`<div id="root"><p>${bio}</p></div>`));
  assert.equal((html.match(/<\/html>/g) || []).length, 1);
  assert.equal((html.match(/<meta charset/g) || []).length, 1);
});

test("fiche — image de partage : photo importée à son adresse, repli Naturo Pro, dimensions seulement si connues", () => {
  const head = (photoUrl: string | null) => buildSeoHead(profile({ photoUrl }), "https://x.fr/p/m", "https://x.fr/p/m");
  const importee = head("data:image/jpeg;base64,/9j/4AAQ");
  assert.match(importee, /og:image" content="https:\/\/x\.fr\/p\/marie-dupont\/photo\?v=\d+"/);
  assert.doesNotMatch(importee, /og:image:width|base64/);
  assert.match(head(null), /og:image" content="https:\/\/x\.fr\/og-image\.png"/);
  assert.match(head("data:image/svg+xml;base64,PHN2Zz4="), /og-image\.png/);
  assert.match(head("https://images.unsplash.com/photo-1"), /og:image:width" content="1200"/);
  assert.doesNotMatch(head("https://exemple.fr/moi.jpg"), /og:image:width/);
});

test("fiche — pays déclaré seulement s'il est sûr", () => {
  const pays = (over: Partial<SeoProfile>) => JSON.stringify(buildProfileJsonLd(profile(over), "https://x.fr/p/m")).match(/"addressCountry":"(\w+)"/)?.[1];
  assert.equal(pays({ country: "France" }), undefined, "« France » est la valeur par défaut du compte");
  assert.equal(pays({ country: "France", address: "12 rue des Lilas, 69003 Lyon" }), "FR");
  assert.equal(pays({ country: "Belgique", city: "Namur" }), "BE");
});

// ── Storage — ce que les listes publiques lisent en base ─────────────────────

test("listPublicProfilesForSeo — ni photo, ni praticienne sans prestation active", async () => {
  const slug = `seo-${Date.now()}`;
  const u = await storage.createUser({
    email: `${slug}@example.invalid`, passwordHash: "x", name: "Seo Test", slug, city: "Lyon", createdAt: Date.now(),
    bio: "b".repeat(320), specialties: '["Sommeil"]', photoUrl: "data:image/png;base64,iVBORw0KGgo=", publicPageEnabled: true, plan: "trial",
  } as any);
  try {
    const cat = await storage.createCategory({ userId: u.id, name: "Bilan", durationMinutes: 60, priceCents: 6000, isActive: true } as any);
    const lire = async () => (await storage.listPublicProfilesForSeo()).find((p) => p.slug === slug)!;
    const active = await lire();
    assert.equal(active.photoUrl, null);
    assert.equal(isIndexable(active), true);
    assert.match((await storage.getSeoProfileBySlug(slug))!.photoUrl!, /^data:image\/png/);
    await storage.updateCategory(cat.id, { isActive: false });
    assert.equal(isIndexable(await lire()), false, "en pause : hors annuaire et plan du site");
  } finally {
    await storage.deleteUserCascade(u.id);
  }
});

// ── Routes en mode production ────────────────────────────────────────────────

describe("routes publiques en production", () => {
  let server: Server;
  let base = "";
  let tenant: { tenantSlug?: string; tenantNotFound?: boolean } = {};
  const get = (path: string) => fetch(base + path, { redirect: "manual" });
  const envs = { NODE_ENV: process.env.NODE_ENV, PUBLIC_URL: process.env.PUBLIC_URL };
  const PNG = "iVBORw0KGgo=";

  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), "naturo-static-"));
    writeFileSync(join(dir, "index.html"), TEMPLATE.replace("</head>",
      `<script type="module" src="/assets/index-a0.js"></script><link rel="stylesheet" crossorigin href="/assets/index-a0.css"></head>`));
    mkdirSync(join(dir, "fonts"));
    writeFileSync(join(dir, "fonts", "nunito-400.woff2"), "police");
    mkdirSync(join(dir, "assets"));
    for (const [file, code] of Object.entries({
      "index-a0.js": "", "index-a0.css": "body{color:red}", "socle-a1.js": "", "plus-tard-a2.js": "",
      "icone-a3.js": `import{b}from"./socle-a1.js";import"./index-a0.js";`,
      "Landing-a4.js": `import{a}from"./icone-a3.js";import"./socle-a1.js";const x=()=>import("./plus-tard-a2.js");`,
      "Login-a5.js": "", "LoginSettings-a6.js": "", "Register-a6.js": "", "PublicPage-a7.js": "", "BookingFlow-a8.js": "", "AppShell-a9.js": "",
    })) writeFileSync(join(dir, "assets", file), code);
    const fiches: Record<string, SeoProfile> = {
      marie: profile({ slug: "marie", photoUrl: `data:image/png;base64,${PNG}`, bio: `Séance à 60 $& ${"x".repeat(320)}` }),
      "ancien-nom": profile({ slug: "marie" }),
      svg: profile({ slug: "svg", photoUrl: "data:image/svg+xml;base64,PHN2Zz4=" }),
    };
    const lire = async (slug: string) => {
      if (slug === "panne") throw new Error("base injoignable");
      return fiches[slug];
    };
    mock.method(storage, "getSeoProfileBySlug", lire);
    mock.method(storage, "getPublicPage", async (slug: string) => {
      const p = await lire(slug);
      return p && { profile: p, user: { ...p, publicPageEnabled: true, specialties: JSON.stringify(p.specialties) }, categories: [] };
    });
    mock.method(storage, "listPublicProfilesForSeo", async () => [profile()]);
    mock.method(console, "error", () => {});
    process.env.NODE_ENV = "production";
    process.env.PUBLIC_URL = "https://app.ecole-naturo.fr";
    const app = express();
    app.use((req, _res, next) => { Object.assign(req, tenant); next(); });
    registerSeoRoutes(app, dir);
    serveStatic(app, dir);
    server = app.listen(0);
    await new Promise<void>((ok) => server.once("listening", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.close();
    mock.restoreAll();
    for (const [k, v] of Object.entries(envs)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  test("réservation : 200 et hors index pour une fiche publiée, 404 sinon", async () => {
    for (const path of ["/p/marie/book", "/p/marie/book/3"]) {
      const res = await get(path);
      const html = await res.text();
      assert.equal(res.status, 200, path);
      assert.match(html, /name="robots" content="noindex/);
      assert.match(html, /<title>Marie Dupont/);
      assert.match(html, /rel="canonical" href="https:\/\/app\.ecole-naturo\.fr\/p\/marie"/);
      assert.match(html, /<div id="root"><div aria-hidden="true"[^>]*><svg/, "pas de page blanche pendant le chargement");
    }
    assert.equal((await get("/p/inconnue/book")).status, 404);
    assert.equal((await get("/p/marie/book/abc")).status, 404);
    assert.equal((await get("/p/inconnue")).status, 404);
  });

  test("ancienne adresse : 301 vers la nouvelle, réservation et paramètres compris", async () => {
    for (const [from, to] of [["/p/ancien-nom", "/p/marie"], ["/p/ancien-nom/book/3?utm=insta", "/p/marie/book/3?utm=insta"]]) {
      const res = await get(from);
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), to);
    }
  });

  test("photo : servie telle quelle, jamais un SVG ni une fiche absente", async () => {
    const res = await get("/p/marie/photo?v=1");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("cache-control")!, /max-age=86400/);
    assert.equal(Buffer.from(await res.arrayBuffer()).toString("base64"), PNG);
    assert.equal((await get("/p/svg/photo")).status, 404);
    assert.equal((await get("/p/inconnue/photo")).status, 404);
  });

  test("base injoignable : 503 à réessayer, sans noindex ; l'accueil reste servi", async () => {
    const res = await get("/p/panne");
    assert.equal(res.status, 503);
    assert.ok(res.headers.get("retry-after"));
    assert.doesNotMatch(await res.text(), /noindex/);
  });

  test("application hors index, adresses inventées en 404, une seule adresse d'accueil", async () => {
    const espace = await get("/espace");
    assert.equal(espace.status, 200);
    assert.match(await espace.text(), /noindex/);
    for (const path of ["/application", "/admin.php", "/annuaire"]) assert.equal((await get(path)).status, 404, path);
    assert.equal((await get("/index.html")).headers.get("location"), "/");
    const ville = await get("/naturopathes/nantes");
    assert.equal(ville.status, 404);
    assert.match(await ville.text(), /Pas encore de naturopathe à Nantes/);
  });

  test("accueil : texte dans le HTML, derrière un écran d'attente ; HTML revalidé, polices gardées un an", async () => {
    const res = await get("/");
    const html = await res.text();
    assert.equal(res.headers.get("cache-control"), "no-cache");
    assert.doesNotMatch(html, /noindex/);
    assert.match(html, /<div id="root"><div aria-hidden="true" style="min-height:100vh/);
    assert.match(html, /<h1[^>]*>Le logiciel des naturopathes/);
    assert.match(html, /href="\/naturopathes"/);
    assert.match((await get("/fonts/nunito-400.woff2")).headers.get("cache-control")!, /max-age=31536000, immutable/);
  });

  test("chaque page annonce les fichiers de son écran, ceux dont ils dépendent, et rien d'autre", async () => {
    const announced = async (path: string, headers: Record<string, string> = {}) => {
      const html = await (await fetch(base + path, { headers })).text();
      return Array.from(html.matchAll(/<link rel="(?:modulepreload|preload)"[^>]* href="\/(?:assets|fonts)\/([^"]+)"/g), (m) => m[1]);
    };
    const css = "index-a0.css";
    assert.deepEqual(await announced("/"), [css, "Landing-a4.js", "icone-a3.js", "socle-a1.js", "spectral-600.woff2"]);
    assert.deepEqual(await announced("/", { authorization: `Bearer ${"a".repeat(64)}` }), [css, "AppShell-a9.js"]);
    assert.deepEqual(await announced("/login"), [css, "Login-a5.js"]);
    assert.deepEqual(await announced("/p/marie/book/3"), [css, "BookingFlow-a8.js"]);
    assert.deepEqual(await announced("/p/marie"), [], "son texte est déjà là : rien ne passe devant");
    assert.deepEqual(await announced("/espace"), []);
  });

  test("feuille de style : après le logo d'attente, une seule fois ; dans le <head> d'une fiche", async () => {
    const place = async (path: string) => {
      const html = await (await get(path)).text();
      assert.equal(html.match(/rel="stylesheet"/g)?.length, 1, path);
      return html.indexOf('rel="stylesheet"') < html.indexOf("</head>") ? "head" : html.indexOf('rel="stylesheet"') > html.indexOf("<svg") ? "après le logo" : "?";
    };
    for (const path of ["/", "/login", "/inscription", "/p/marie/book"]) assert.equal(await place(path), "après le logo", path);
    assert.equal(await place("/p/marie"), "head");
  });

  test("code et styles : compressés d'avance, lisibles aussi sans brotli", async () => {
    const file = (accept: string) => fetch(`${base}/assets/index-a0.css`, { headers: { "accept-encoding": accept } });
    let res = await file("br");
    for (let i = 0; i < 40 && !res.headers.get("content-encoding"); i++) { await new Promise((ok) => setTimeout(ok, 25)); res = await file("br"); }
    assert.equal(res.headers.get("content-encoding"), "br");
    assert.match(res.headers.get("content-type")!, /^text\/css/);
    assert.match(res.headers.get("cache-control")!, /max-age=31536000, immutable/);
    assert.equal(await res.text(), "body{color:red}");
    res = await file("identity");
    assert.equal(res.headers.get("content-encoding"), null);
    assert.equal(await res.text(), "body{color:red}");
  });

  test("sous-domaine : la page de la praticienne, ou 404", async () => {
    try {
      tenant = { tenantSlug: "marie" };
      const html = await (await get("/")).text();
      assert.match(html, /<title>Marie Dupont/);
      assert.match(html, /rel="canonical" href="https:\/\/app\.ecole-naturo\.fr\/p\/marie"/);
      assert.ok(html.includes("Séance à 60 $&amp;"));
      tenant = { tenantNotFound: true };
      assert.equal((await get("/")).status, 404);
    } finally {
      tenant = {};
    }
  });

  test("/register redirige en 301 vers /inscription, parrainage et suivi compris", async () => {
    const res = await get("/register?parrain=ABCD2345&utm_source=ads");
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("location"), "/inscription?parrain=ABCD2345&utm_source=ads");
    assert.equal((await get("/register")).headers.get("location"), "/inscription");
  });
});

// ── Données de la fiche posées dans la page ──────────────────────────────────

test("publicDataScript — la bio ne peut pas fermer le script, la photo importée y est par son adresse", () => {
  const user = {
    name: "Claire", slug: "claire", bio: "</script><b>x</b>", photoUrl: "data:image/jpeg;base64,AAAA", stripeSecretKey: "sk_test_x",
    publicPageEnabled: true, createdAt: 5, publicPageUpdatedAt: 9,
  };
  const html = publicDataScript(publicProfile(user, []));
  assert.equal(html.match(/<\/script>/g)?.length, 1);
  assert.doesNotMatch(html, /base64|sk_test_x/);
  const data = JSON.parse(html.replace(/^<script[^>]*>|<\/script>$/g, ""));
  assert.equal(data.naturo.bio, user.bio);
  assert.equal(data.naturo.photoUrl, "/p/claire/photo?v=9");
});

test("photoLink — l'image ne reste dans la réponse que si son adresse ne répondrait pas", () => {
  const jpeg = "data:image/jpeg;base64,AAAA", svg = "data:image/svg+xml;base64,AAAA", web = "https://images.unsplash.com/photo-1";
  const link = (photoUrl: string | null, publicPageEnabled = true) =>
    photoLink({ slug: "claire", photoUrl, publicPageEnabled, createdAt: 5, publicPageUpdatedAt: null });
  assert.deepEqual([link(jpeg), link(jpeg, false), link(svg), link(web), link(null)], ["/p/claire/photo?v=5", jpeg, svg, web, null]);
});

test("profileTitle — une ville qui ne tient pas est retirée entière, jamais coupée après « à »", () => {
  assert.equal(profileTitle("Claire Petit", "lyon"), "Claire Petit — Naturopathe à Lyon | Naturo Pro");
  assert.equal(profileTitle("Marie-Charlotte de la Rochefoucauld", "Saint-Rémy-en-Bouzemont"), "Marie-Charlotte de la Rochefoucauld — Naturopathe | Naturo Pro");
});

test("renderProfileBody — une présentation en deux paragraphes donne deux paragraphes", () => {
  const html = renderProfileBody({ name: "Claire", bio: "Un.\n\nDeux <b>.", specialties: [], services: [] } as any);
  assert.match(html, /<p>Un\.<\/p>\s*<p>Deux &lt;b&gt;\.<\/p>/);
});
