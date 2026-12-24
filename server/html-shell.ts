/**
 * Habillage des pages rendues par le serveur (retour de paiement, présence confirmée, devis,
 * facture, désinscription) : mêmes police, couleurs et rayons que l'application.
 */
export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type NoticeTone = "success" | "warning" | "error" | "info";

// Tracés lucide : les mêmes icônes que dans l'application.
const ICONS: Record<NoticeTone, string> = {
  success: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
};

export function noticeIcon(tone: NoticeTone): string {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[tone]}</svg>`;
}

/** Encart d'information. `html` est inséré tel quel : échapper les données avant. */
export function notice(tone: NoticeTone, html: string): string {
  return `<div class="notice ${tone}" role="${tone === "error" ? "alert" : "status"}">${noticeIcon(tone)}<div>${html}</div></div>`;
}

const FONT_FACES = [400, 600, 700, 800]
  .map((w) => `@font-face{font-family:Nunito;font-weight:${w};font-display:swap;src:url(/fonts/nunito-${w}.woff2) format("woff2")}`)
  .join("\n");

/** Jetons et éléments communs, repris de client/src/index.css. */
export const SHELL_CSS = `
${FONT_FACES}
:root { --bg:#faf8f4; --card:#fff; --text:#33373d; --heading:#1b4332; --muted:#526f5d; --line:#cff2da; --field:#749a85;
  --primary:#186749; --primary-hover:#125039; --soft:#d8f3dc; --danger:#b42318; }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:400 16px/1.6 Nunito,ui-sans-serif,system-ui,sans-serif; }
h1, h2, h3 { color:var(--heading); font-weight:700; line-height:1.25; text-wrap:balance; }
p, li { text-wrap:pretty; }
h1 { font-size:26px; margin:0 0 8px; }
h2 { font-size:19px; margin:0 0 4px; }
p { margin:0 0 12px; }
a { color:var(--primary); }
.wrap { max-width:720px; margin:0 auto; padding:24px 16px 40px; }
.narrow { max-width:480px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:24px; margin-bottom:16px; }
.brand { color:var(--primary); font-weight:700; margin:0 0 4px; }
.muted { color:var(--muted); font-size:15px; margin:0; }
.icon { width:22px; height:22px; flex:none; margin-top:2px; }
.notice { display:flex; gap:10px; align-items:flex-start; border:1px solid; border-radius:10px; padding:14px 16px; margin-bottom:16px; }
.notice p:last-child { margin-bottom:0; }
.success { background:#e3f6ea; border-color:#a9dcbf; color:#0f4d35; }
.warning { background:#fff6df; border-color:#ecd28c; color:#6b4d00; }
.error { background:#fdeceb; border-color:#f0b4b0; color:#8f1d14; }
.info { background:var(--card); border-color:var(--line); }
.btn, button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:10px 18px; border:1px solid transparent;
  border-radius:10px; font-family:inherit; font-size:16px; font-weight:700; line-height:1.3; text-align:center; text-decoration:none; cursor:pointer; }
.primary { background:var(--primary); color:#fff; }
.primary:hover { background:var(--primary-hover); }
.secondary { background:var(--card); color:var(--primary); border-color:var(--field); }
.secondary:hover { background:var(--soft); }
.danger { background:var(--card); color:var(--danger); border-color:#e3a3a0; }
.danger:hover { background:#fdeceb; }
:focus-visible { outline:2px solid var(--primary); outline-offset:2px; }
.actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; }
label { display:block; font-weight:600; margin:14px 0 6px; }
input[type=text], input[type=email], textarea { width:100%; border:1px solid var(--field); border-radius:10px; padding:10px 12px; font:inherit; color:inherit; background:var(--card); }
.footer { text-align:center; font-size:14px; color:var(--muted); margin-top:24px; }
.center { text-align:center; }
.center .actions { justify-content:center; }
.logo { display:flex; align-items:center; justify-content:center; gap:8px; margin:0 0 16px; color:var(--heading); font-size:18px; font-weight:800; }
@media print { body { background:#fff; } .wrap { max-width:none; padding:0; } .card { border:0; padding:0; } .actions, button, .no-print, .footer { display:none !important; } }
`;

export function htmlPage(opts: {
  title: string;
  body: string;
  footer?: string;
  /** Règles propres à la page, ajoutées après les règles communes. */
  css?: string;
  /** Page à message unique : colonne étroite, logo au-dessus de la carte. */
  narrow?: boolean;
}): string {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(opts.title)}</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>${SHELL_CSS}${opts.css ?? ""}</style></head>
<body><main class="wrap${opts.narrow ? " narrow" : ""}">${opts.narrow ? `<p class="logo"><img src="/favicon.svg" width="28" height="28" alt="">Naturo Pro</p>\n` : ""}${opts.body}
<p class="footer">${opts.footer ?? "Envoyé avec Naturo Pro"}</p>
</main></body></html>`;
}
