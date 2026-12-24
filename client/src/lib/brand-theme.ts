import type { CSSProperties } from "react";
import { contrastRatio, DEFAULT_ACCENT, DEFAULT_PRIMARY } from "./public-page";

// White-label : convertit la couleur (hex) choisie par le praticien en
// surcharges de variables CSS, pour que TOUTE la page publique adopte sa
// couleur (text-primary, bg-primary, btn-primary-naturo, focus, hover…)
// sans réécrire chaque élément. À poser en `style` sur la racine de la page.

function normalizeHex(hex: string): string {
  let h = (hex || "").trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return /^[0-9a-fA-F]{6}$/.test(h) ? h : "186749"; // repli : vert de marque
}

export function hexToHsl(hex: string): Hsl {
  const norm = normalizeHex(hex);
  const r = parseInt(norm.slice(0, 2), 16) / 255;
  const g = parseInt(norm.slice(2, 4), 16) / 255;
  const b = parseInt(norm.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case r: h = (((g - b) / d) % 6 + 6) % 6; break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4; break;
    }
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

type Hsl = { h: number; s: number; l: number };

function hslToHex({ h, s, l }: Hsl): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * Texte lisible sur un fond donné : blanc s'il atteint 4,5, sinon le plus contrasté du blanc et du
 * vert sombre. La clarté HSL ne suffit pas : un jaune et un bleu de même clarté n'ont rien de
 * comparable à l'œil.
 */
function readableOn(hex: string): string {
  const background = `#${normalizeHex(hex)}`;
  const onWhite = contrastRatio(background, "#ffffff") ?? 0;
  const onDark = contrastRatio(background, "#1b4332") ?? 0;
  return onWhite >= 4.5 || onWhite >= onDark ? "0 0% 100%" : "154 43% 18%";
}

/** Fond de page, et teinte pâle de la couleur elle-même : les deux fonds où elle sert de texte. */
const PAGE_BACKGROUND = "#FAF8F4";
const paleTint = ({ h, s }: Hsl): Hsl => ({ h, s: Math.min(s, 60), l: 90 });

/**
 * Couleur principale, foncée juste assez pour rester lisible en texte (nom, prix, liens), sans
 * changer de teinte. Les couleurs déjà lisibles, dont les six palettes, ne bougent pas.
 */
export function readablePrimary(hex?: string | null): Hsl {
  const color = hexToHsl(hex || DEFAULT_PRIMARY);
  const pale = hslToHex(paleTint(color));
  let l = color.l;
  const readable = () => {
    const text = hslToHex({ ...color, l });
    return (contrastRatio(text, PAGE_BACKGROUND) ?? 21) >= 4.5 && (contrastRatio(text, pale) ?? 21) >= 4.5;
  };
  while (l > 0 && !readable()) l--;
  return { ...color, l };
}

/** La couleur choisie sera-t-elle foncée à l'affichage ? */
export const isPrimaryDarkened = (hex: string): boolean => readablePrimary(hex).l !== hexToHsl(hex).l;

/**
 * Variables CSS dérivées des couleurs du praticien, à poser en `style`
 * sur la racine d'une page publique (white-label).
 */
export function brandThemeVars(primaryHex?: string | null, accentHex?: string | null): CSSProperties {
  const p = readablePrimary(primaryHex);
  const a = hexToHsl(accentHex || DEFAULT_ACCENT);
  const pale = paleTint(p);
  const line = (l: number) => `${pale.h} ${Math.min(pale.s, 40)}% ${l}%`;
  return {
    // Les filets verts du thème détonnent autour d'une page prune ou océan.
    ...((primaryHex || DEFAULT_PRIMARY).toLowerCase() !== DEFAULT_PRIMARY && { "--border": line(85), "--card-border": line(88) }),
    "--primary": `${p.h} ${p.s}% ${p.l}%`,
    // Lisible sur le crème de la page, donc aussi sous du texte blanc.
    "--primary-foreground": "0 0% 100%",
    // Calculée sur `:root` à partir du vert : sans elle, un bouton prune garde un bord vert.
    "--primary-border": `hsl(${p.h} ${p.s}% ${Math.max(p.l - 8, 0)}%)`,
    // Teinte claire dérivée de la couleur primaire (chips, fonds doux, hover).
    "--secondary": `${pale.h} ${pale.s}% ${pale.l}%`,
    "--secondary-foreground": `${p.h} ${p.s}% ${Math.max(p.l, 22)}%`,
    "--ring": `${p.h} ${p.s}% ${p.l}%`,
    "--accent": `${a.h} ${a.s}% ${a.l}%`,
    "--accent-foreground": readableOn(accentHex || DEFAULT_ACCENT),
  } as CSSProperties;
}
