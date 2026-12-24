/**
 * Logique pure de la page publique, partagée par l'éditeur (PublicPageEditor),
 * son aperçu et la page publique elle-même. Sans dépendance React : testée
 * dans public-page.test.ts.
 */

export const DEFAULT_PRIMARY = "#186749";
export const DEFAULT_ACCENT = "#17EC9B";

/** Palettes proposées en un clic, toutes lisibles en texte blanc sur la couleur principale. */
export const COLOR_PRESETS: Array<{ name: string; primary: string; accent: string }> = [
  { name: "Forêt", primary: DEFAULT_PRIMARY, accent: DEFAULT_ACCENT },
  { name: "Sauge", primary: "#3f6b4e", accent: "#a3c9a8" },
  { name: "Océan", primary: "#1d5a6e", accent: "#5ec4d6" },
  { name: "Lavande", primary: "#5b3f8c", accent: "#c4b5fd" },
  { name: "Terracotta", primary: "#9c4221", accent: "#f4a261" },
  { name: "Prune", primary: "#7a2e4f", accent: "#f0a6ca" },
];

/** Parse défensif des spécialités stockées (JSON array en DB). Ne plante jamais. */
export function parseSpecialties(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Brouillon repris après un rechargement : un champ encore égal à `base` prend la valeur
 * enregistrée, un champ touché depuis garde la saisie.
 */
export function mergeDraft<T extends object>(draft: T, base: T, saved: T): T {
  const same = (key: keyof T) => JSON.stringify(draft[key]) === JSON.stringify(base[key]);
  return Object.fromEntries((Object.keys(saved) as Array<keyof T>).map((key) => [key, same(key) ? saved[key] : draft[key]])) as T;
}

/** Validation de format du slug (la disponibilité est vérifiée par le serveur, 409). */
export function slugError(slug: string): string | null {
  if (!slug) return "L'adresse ne peut pas être vide.";
  if (slug.length < 3) return "Au moins 3 caractères.";
  if (!/^[a-z0-9-]+$/.test(slug)) return "Lettres minuscules, chiffres et tirets uniquement.";
  if (/^-|-$/.test(slug)) return "Ne doit pas commencer ni finir par un tiret.";
  return null;
}

/** Adresse en cours de frappe : accents retirés, espaces en tirets. Le tiret final reste, sinon « marie- » ne se tape pas. */
export function typeSlug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, 60);
}

/** Transforme un nom en adresse valide. */
export const slugify = (text: string): string => typeSlug(text).replace(/-$/, "");

export const BIO_RECOMMENDED = 300;
/** Sur la page et dans l'aperçu tant que la présentation est vide. */
export const DEFAULT_BIO = "Naturopathe à votre écoute pour vous accompagner vers une santé naturelle.";
/** Présentation telle qu'elle s'affiche : une ligne vide sépare deux paragraphes, jamais plus. */
export const displayBio = (bio: string | null | undefined): string => bio?.trim().replace(/\n\s*\n\s*/g, "\n\n") || DEFAULT_BIO;

export type CompletenessField = "name" | "photoUrl" | "bio" | "city" | "specialties";

/** Complétude du profil public : champs qui valorisent la page, dans l'ordre du formulaire. */
export function completeness(draft: any): {
  pct: number;
  missing: Array<{ field: CompletenessField; label: string }>;
} {
  const checks: Array<[boolean, CompletenessField, string]> = [
    [!!draft.name?.trim(), "name", "Nom"],
    [!!draft.photoUrl?.trim(), "photoUrl", "Photo"],
    [(draft.bio?.trim().length || 0) >= BIO_RECOMMENDED, "bio", `Présentation (${BIO_RECOMMENDED} caractères)`],
    [!!draft.city?.trim(), "city", "Ville"],
    [(draft.specialties?.length || 0) > 0, "specialties", "Spécialités"],
  ];
  const done = checks.filter(([ok]) => ok).length;
  return {
    pct: Math.round((done / checks.length) * 100),
    missing: checks.filter(([ok]) => !ok).map(([, field, label]) => ({ field, label })),
  };
}

function withProtocol(value: string): string {
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function validUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Lien cliquable à partir de la saisie libre de la praticienne :
 * « @pseudo », « pseudo », « instagram.com/pseudo » ou une URL complète.
 * Renvoie null si la saisie est vide ou inexploitable.
 */
export function socialHref(kind: "instagram" | "facebook" | "website", raw: string | null | undefined): string | null {
  const value = (raw || "").trim();
  if (!value) return null;
  if (kind === "website") return validUrl(withProtocol(value));
  const host = kind === "instagram" ? "instagram.com" : "facebook.com";
  if (/^(https?:\/\/)?([a-z0-9-]+\.)*(instagram\.com|facebook\.com|fb\.com)\//i.test(value)) {
    return validUrl(withProtocol(value));
  }
  const handle = value.replace(/^@/, "");
  if (!/^[A-Za-z0-9._-]+$/.test(handle)) return null;
  return `https://www.${host}/${handle}`;
}

function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Rapport de contraste WCAG entre deux couleurs hexadécimales (1 à 21), null si invalide. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
