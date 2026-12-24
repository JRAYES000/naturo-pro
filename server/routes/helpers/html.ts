/** Pages de retour des liens reçus par e-mail (présence, annulation, paiement). */
import { escapeHtml, htmlPage, noticeIcon, type NoticeTone } from "../../html-shell";

export { escapeHtml as escapeHtmlMin };

export interface FeedbackAction {
  href: string;
  label: string;
  /** Une seule action principale par page. */
  secondary?: boolean;
}

/** `message` est inséré tel quel : échapper les données avant. */
export function htmlFeedbackPage(
  tone: Exclude<NoticeTone, "info">,
  title: string,
  message: string,
  actions: FeedbackAction[] = [],
): string {
  const buttons = actions
    .map((a) => `<a class="btn ${a.secondary ? "secondary" : "primary"}" href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`)
    .join("");
  return htmlPage({
    title,
    narrow: true,
    css: `.badge { display:inline-flex; padding:12px; border:1px solid; border-radius:50%; margin-bottom:12px; } .badge .icon { width:28px; height:28px; margin:0; }
main.wrap { display:flex; flex-direction:column; justify-content:center; min-height:100vh; }`,
    body: `<div class="card center"><div class="badge ${tone}">${noticeIcon(tone)}</div>
<h1>${escapeHtml(title)}</h1>
<p>${message}</p>${buttons ? `\n<div class="actions">${buttons}</div>` : ""}</div>`,
  });
}
