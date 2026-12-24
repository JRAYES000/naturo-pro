/** Pages de retour des liens reçus par e-mail (présence, annulation, paiement). */
import { escapeHtml, htmlPage, noticeIcon, type NoticeTone } from "../../html-shell";

export { escapeHtml as escapeHtmlMin };

export interface FeedbackAction {
  href: string;
  label: string;
  /** Une seule action principale par page. */
  secondary?: boolean;
  /** Bouton de formulaire (POST) : pour ce qui modifie quelque chose, les messageries ouvrant seules les liens. */
  post?: boolean;
}

/** `message` est inséré tel quel : échapper les données avant. */
export function htmlFeedbackPage(
  tone: NoticeTone,
  title: string,
  message: string,
  actions: FeedbackAction[] = [],
): string {
  const buttons = actions
    .map((a) => {
      const look = a.secondary ? "secondary" : "primary";
      return a.post
        ? `<form method="post" action="${escapeHtml(a.href)}"><button type="submit" class="${look}">${escapeHtml(a.label)}</button></form>`
        : `<a class="btn ${look}" href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`;
    })
    .join("");
  return htmlPage({
    title,
    narrow: true,
    footer: "Page propulsée par Naturo Pro",
    // Même dessin que PublicMessage, la page suivante du parcours.
    css: `body { background:#f7f4ed; } h1 { font-size:24px; }
.badge { display:inline-flex; padding:12px; border-radius:50%; margin-bottom:12px; } .badge .icon { width:24px; height:24px; margin:0; }
.day { display:block; } .day::first-letter { text-transform:uppercase; }
.badge.info { background:var(--soft); color:var(--primary); }
.center .actions { flex-direction:column; align-items:stretch; margin-top:24px; } .actions .btn, .actions button { width:100%; min-height:48px; }
main.wrap { display:flex; flex-direction:column; justify-content:center; min-height:100vh; }`,
    body: `<div class="card center"><div class="badge ${tone}">${noticeIcon(tone)}</div>
<h1>${escapeHtml(title)}</h1>
<p>${message}</p>${buttons ? `\n<div class="actions">${buttons}</div>` : ""}</div>`,
  });
}
