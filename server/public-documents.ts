/**
 * server/public-documents.ts — page publique d'un devis ou d'une facture (lot 2b).
 *
 * Un document porte un jeton (invoices.public_token). Le lien envoyé à la cliente
 * ouvre une page où elle consulte le document, télécharge le PDF et :
 *   - accepte un devis (nom saisi + case « bon pour accord ») ou le refuse ;
 *   - règle une facture par carte (Stripe Checkout, clé de la praticienne).
 * Rendu HTML côté serveur (habillage de html-shell.ts), fonctions pures testées.
 */
import { zonedDateKey } from "./timezone";
import { escapeHtml as esc, htmlPage, notice } from "./html-shell";
import { htmlFeedbackPage } from "./routes/helpers/html";
import { emailButtons, emailShell, FOOTER_SYSTEM } from "./email-templates/defaults";
import { formatDateCabinet, formatPrice } from "@shared/format";
import { invoiceClientName } from "@shared/display-name";
import { dueCents } from "@shared/invoice-amounts";
import { hasFullAccess, type PlanFields } from "@shared/plan-access";
import { appUrl } from "./app-url";

type DocLike = {
  docType?: string | null;
  status: string;
  number: string;
  issueDate: number;
  dueDate?: number | null;
  paidAt?: number | null;
  updatedAt?: number | null;
  prepaidCents?: number | null;
  totalCents: number;
  subtotalCents: number;
  vatCents: number;
  vatEnabled?: boolean | null;
  clientFirstName?: string | null;
  clientLastName?: string | null;
  clientCompanyName?: string | null;
  quoteDecidedAt?: number | null;
  quoteSignerName?: string | null;
  notes?: string | null;
};
type ItemLike = { description: string; quantity: number; unitPriceCents: number; totalCents: number };

export type QuoteState = "open" | "accepted" | "refused" | "expired" | "cancelled";

/** Un devis est valable jusqu'au jour inclus de sa date de validité (heure de Paris). */
export function quoteIsExpired(doc: Pick<DocLike, "dueDate">, now = Date.now()): boolean {
  return !!doc.dueDate && zonedDateKey(now) > zonedDateKey(doc.dueDate);
}

export function quoteState(doc: DocLike, now = Date.now()): QuoteState {
  if (doc.status === "cancelled") return "cancelled";
  if (doc.status === "accepted") return "accepted";
  if (doc.status === "refused") return "refused";
  if (doc.status === "expired" || quoteIsExpired(doc, now)) return "expired";
  return "open";
}

/** Facture émise dont il reste une somme à régler, acompte et avoirs déduits. */
export function invoicePayable(doc: DocLike, creditedCents = 0): boolean {
  return dueCents(doc, creditedCents) > 0;
}

/** Ce que la cliente a sous les yeux : un devis modifié depuis ne peut pas être accepté sans relecture. */
export function quoteVersion(doc: Pick<DocLike, "totalCents" | "updatedAt">): string {
  return `${doc.totalCents}-${doc.updatedAt ?? 0}`;
}

/** Visible publiquement : un devis (même brouillon) ou un document émis. */
export function publiclyVisible(doc: DocLike): boolean {
  return doc.docType === "devis" || doc.status !== "draft";
}

/** `base` vide : un lien relatif, pour une page déjà ouverte sur l'application. */
export function publicDocumentUrl(token: string, base = appUrl()): string {
  return `${base}/api/public/doc/${token}`;
}

/**
 * Lien envoyé à la praticienne. Les pages Factures sont réservées à l'abonnement : sans lui, le lien
 * ouvrirait une page d'offre au lieu du document.
 */
export function practitionerDocumentUrl(user: PlanFields, inv: { id: number; publicToken?: string | null }): string {
  return hasFullAccess(user) || !inv.publicToken ? `${appUrl()}/#/app/invoices/${inv.id}` : publicDocumentUrl(inv.publicToken);
}

const CSS = `
  h1 .number { display:inline-block; max-width:100%; overflow-wrap:anywhere; }
  table { width:100%; border-collapse:collapse; margin-top:16px; font-size:15px; }
  th, td { padding:8px 0 8px 16px; border-bottom:1px solid var(--line); }
  th:first-child, td:first-child { padding-left:0; }
  th { text-align:left; color:var(--muted); font-weight:600; }
  td { vertical-align:top; overflow-wrap:anywhere; }
  tbody tr:last-child td { border-bottom:0; }
  .num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .totals { margin:4px 0 0 auto; max-width:320px; border-top:1px solid var(--line); padding-top:8px; }
  .totals div { display:flex; justify-content:space-between; gap:16px; padding:3px 0; font-variant-numeric:tabular-nums; }
  .totals .grand { font-weight:700; font-size:18px; color:var(--heading); }
  .totals .grand:not(:first-child) { border-top:1px solid var(--line); margin-top:4px; padding-top:8px; }
  .notes { white-space:pre-line; overflow-wrap:anywhere; margin:16px 0 0; }
  .check { display:flex; gap:10px; align-items:flex-start; font-weight:400; margin:6px 0 0; padding:10px 0; }
  .check input { width:20px; height:20px; margin:3px 0 0; flex:none; accent-color:var(--primary); }
  dl { display:grid; grid-template-columns:auto 1fr; align-items:baseline; gap:8px 16px; margin:12px 0 0; }
  dt { color:var(--muted); }
  dd { margin:0; font-weight:600; overflow-wrap:anywhere; }
  dd button { padding:6px 12px; font-size:15px; margin:4px 0; }
  .iban { display:block; font-variant-numeric:tabular-nums; }
  /* Téléphone : quantité et prix unitaire passent sous la désignation, sinon le tableau sort de l'écran. */
  .unit { display:none; color:var(--muted); font-size:14px; }
  @media (max-width:480px) { .wide { display:none; } .unit { display:block; } .totals { max-width:none; } }
  /* Sous le doigt, l'adresse et le numéro se suivent : 44 px chacun. */
  @media (max-width:480px), (pointer:coarse) { dl { row-gap:4px; } dd a { display:inline-flex; align-items:center; min-height:44px; } }
  .late { color:var(--danger); font-weight:600; }
  details summary { cursor:pointer; color:var(--danger); font-weight:600; margin-top:16px; padding:10px 0; }
`;

const ERRORS = {
  closed: "Ce devis n'attend plus de réponse.",
  changed: "Ce devis a été modifié depuis que vous l'avez ouvert. Relisez-le avant de répondre.",
  consent: "Indiquez votre nom et cochez « bon pour accord » pour accepter.",
  not_payable: "Cette facture ne peut pas être réglée en ligne.",
  pay_unavailable: "Le paiement en ligne est momentanément indisponible. Réessayez plus tard.",
  bad_return: "Lien de retour invalide.",
  unverified: "Le paiement n'a pas encore pu être vérifié. S'il a été débité, il apparaîtra ici sous peu : ne payez pas une seconde fois.",
};
export type PageNotice = "accepted" | "refused" | "paid" | "cancelled_payment" | keyof typeof ERRORS;

/** Code lu dans l'adresse. Tout autre texte est ignoré : l'adresse ne dicte jamais ce que la page affiche. */
export function pageNotice(code: unknown): PageNotice | null {
  const known = ["accepted", "refused", "paid", "cancelled_payment", ...Object.keys(ERRORS)];
  return known.includes(String(code)) ? (code as PageNotice) : null;
}

/** Règlement hors ligne : virement si un IBAN est connu, sinon auprès de la praticienne. */
function howToPayCard(opts: {
  number: string; practitionerName: string; onlinePayment: boolean;
  iban?: string | null; bic?: string | null; email?: string | null; phone?: string | null;
}): string {
  const rows: Array<[string, string]> = [];
  const iban = opts.iban?.replace(/\s+/g, "");
  if (iban) {
    rows.push(["IBAN", `<span class="iban">${esc(iban.replace(/(.{4})(?=.)/g, "$1 "))}</span><button type="button" class="secondary" data-copy="${esc(iban)}" hidden>Copier l'IBAN</button>`]);
    if (opts.bic) rows.push(["BIC", esc(opts.bic)]);
    rows.push(["Référence", esc(opts.number)]);
  }
  if (opts.email) rows.push(["E-mail", `<a href="mailto:${esc(opts.email)}?subject=${encodeURIComponent(`Facture ${opts.number}`)}">${esc(opts.email)}</a>`]);
  if (opts.phone) rows.push(["Téléphone", `<a href="tel:${esc(opts.phone.replace(/[^\d+]/g, ""))}">${esc(opts.phone)}</a>`]);
  const question = opts.onlinePayment && !iban;
  if (question && !rows.length) return "";
  const intro = question ? `Contactez ${esc(opts.practitionerName)}.` : opts.onlinePayment
    ? "Vous préférez le virement ? Voici les coordonnées."
    : `Le paiement en ligne n'est pas proposé pour cette facture. ${iban
      ? `Réglez-la par virement, ou directement auprès de ${esc(opts.practitionerName)}.`
      : `Réglez-la directement auprès de ${esc(opts.practitionerName)}.`}`;
  return `<div class="card"><h2>${question ? "Une question ?" : "Comment régler"}</h2><p class="muted">${intro}</p>${
    rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}</div>${
    iban ? `<script src="/copy.js" defer></script>` : ""}`;
}

export function renderPublicDocumentPage(opts: {
  doc: DocLike;
  items: ItemLike[];
  token: string;
  practitionerName: string;
  practitionerEmail?: string | null;
  practitionerPhone?: string | null;
  iban?: string | null;
  bic?: string | null;
  onlinePayment: boolean;
  /** Avoirs émis sur cette facture. */
  creditedCents?: number;
  notice?: PageNotice | null;
  now?: number;
}): string {
  const { doc, token } = opts;
  const now = opts.now ?? Date.now();
  const kind = doc.docType === "devis" ? "devis" : doc.docType === "avoir" ? "avoir" : "facture";
  const label = kind === "devis" ? "Devis" : kind === "avoir" ? "Avoir" : "Facture";
  const client = invoiceClientName(doc);
  const base = `/api/public/doc/${encodeURIComponent(token)}`;
  const contactText = opts.practitionerEmail || opts.practitionerPhone;
  const contact = contactText ? ` (${esc(contactText)})` : "";
  const credited = opts.creditedCents || 0;
  const due = dueCents(doc, credited);
  // Un succès ne s'affiche que s'il est vrai : l'adresse se recopie et se modifie.
  const shown = opts.notice === "paid" && doc.status !== "paid" ? "unverified"
    : opts.notice === "accepted" && doc.status !== "accepted" ? null
    : opts.notice === "refused" && doc.status !== "refused" ? null
    : opts.notice;

  const notices: Partial<Record<PageNotice, string>> = {
    accepted: notice("success", `Merci ! Votre accord est enregistré. ${esc(opts.practitionerName)} en est informée.`),
    refused: notice("warning", `Votre réponse est enregistrée. ${esc(opts.practitionerName)} en est informée.`),
    paid: notice("success", `Paiement reçu, merci ! Votre facture est réglée.`),
    cancelled_payment: notice("warning", `Paiement annulé : rien n'a été débité. Vous pouvez réessayer quand vous le souhaitez.`),
  };

  const meta = [`${kind === "facture" ? "Émise" : "Émis"} le ${formatDateCabinet(doc.issueDate)}`];
  if (kind === "devis" && doc.dueDate) meta.push(`valable jusqu'au ${formatDateCabinet(doc.dueDate)}`);

  const rows = opts.items.map((it) => `<tr><td>${esc(it.description)}`
    + `<span class="unit">${it.quantity} × ${esc(formatPrice(it.unitPriceCents))}</span></td><td class="num wide">${it.quantity}</td>`
    + `<td class="num wide">${esc(formatPrice(it.unitPriceCents))}</td><td class="num">${esc(formatPrice(it.totalCents))}</td></tr>`).join("");
  const totals = doc.vatEnabled
    ? `<div><span>Total HT</span><span>${esc(formatPrice(doc.subtotalCents))}</span></div>`
      + `<div><span>TVA</span><span>${esc(formatPrice(doc.vatCents))}</span></div>`
      + `<div class="grand"><span>Total TTC</span><span>${esc(formatPrice(doc.totalCents))}</span></div>`
    : `<div class="grand"><span>Total</span><span>${esc(formatPrice(doc.totalCents))}</span></div>`;
  const prepaid = kind === "facture" ? doc.prepaidCents || 0 : 0;
  const settlement = (prepaid ? `<div><span>Déjà réglé</span><span>−${esc(formatPrice(prepaid))}</span></div>` : "")
    + (credited ? `<div><span>Avoir</span><span>−${esc(formatPrice(credited))}</span></div>` : "")
    + ((prepaid || credited) && due ? `<div class="grand"><span>Reste à régler</span><span>${esc(formatPrice(due))}</span></div>` : "");
  const late = due > 0 && !!doc.dueDate && zonedDateKey(now) > zonedDateKey(doc.dueDate);
  const deadline = due > 0 && doc.dueDate
    ? `<p class="${late ? "late" : "muted"}">${late ? "En retard depuis le" : "À régler avant le"} ${esc(formatDateCabinet(doc.dueDate))}</p>`
    : "";

  let action = "";
  if (kind === "devis") {
    const state = quoteState(doc, now);
    if (state === "open") {
      action = `<div class="card no-print"><h2>Votre réponse</h2>
<p class="muted">En acceptant, vous donnez votre accord sur ce devis (« bon pour accord »).</p>
<form method="post" action="${base}/accept">
  <input type="hidden" name="version" value="${esc(quoteVersion(doc))}">
  <label for="signer">Nom et prénom</label>
  <input type="text" id="signer" name="signerName" required minlength="2" maxlength="120" autocomplete="name" value="${esc(`${doc.clientFirstName || ""} ${doc.clientLastName || ""}`.trim())}">
  <label class="check"><input type="checkbox" name="consent" value="1" required> J'accepte ce devis : bon pour accord.</label>
  <div class="actions"><button type="submit" class="primary">Accepter le devis</button></div>
</form>
<details><summary>Refuser le devis</summary>
<form method="post" action="${base}/refuse">
  <label for="reason">Motif (facultatif)</label>
  <textarea id="reason" name="reason" rows="3" maxlength="1000"></textarea>
  <div class="actions"><button type="submit" class="danger">Refuser le devis</button></div>
</form></details></div>`;
    } else if (shown === state) {
      action = "";
    } else if (state === "accepted") {
      action = notice("success", `Devis accepté${doc.quoteDecidedAt ? ` le ${formatDateCabinet(doc.quoteDecidedAt)}` : ""}${doc.quoteSignerName ? ` par ${esc(doc.quoteSignerName)}` : ""}.`);
    } else if (state === "refused") {
      action = notice("warning", `Devis refusé${doc.quoteDecidedAt ? ` le ${formatDateCabinet(doc.quoteDecidedAt)}` : ""}.`);
    } else if (state === "expired") {
      action = notice("warning", `Ce devis a expiré${doc.dueDate ? ` le ${formatDateCabinet(doc.dueDate)}` : ""}. Contactez ${esc(opts.practitionerName)}${contact} pour en obtenir un nouveau.`);
    } else {
      action = notice("warning", `Ce devis a été annulé.`);
    }
  } else if (kind === "facture") {
    if (doc.status === "paid" && shown === "paid") {
      action = "";
    } else if (doc.status === "paid") {
      action = notice("success", `Facture réglée${doc.paidAt ? ` le ${formatDateCabinet(doc.paidAt)}` : ""}. Merci !`);
    } else if (doc.status === "cancelled") {
      action = notice("warning", `Cette facture a été annulée.`);
    } else if (due > 0) {
      const online = opts.onlinePayment ? `<div class="card no-print"><h2>Régler en ligne</h2>
<p class="muted">Paiement sécurisé par carte bancaire (Stripe).</p>
<form method="post" action="${base}/pay"><div class="actions"><button type="submit" class="primary">Payer ${esc(formatPrice(due))} par carte</button></div></form></div>` : "";
      action = online + howToPayCard({
        number: doc.number, practitionerName: opts.practitionerName, onlinePayment: opts.onlinePayment,
        iban: opts.iban, bic: opts.bic, email: opts.practitionerEmail, phone: opts.practitionerPhone,
      });
    } else if (doc.totalCents > 0) {
      action = notice("info", credited ? "Cette facture est soldée par un avoir : vous n'avez rien à régler." : "Cette facture est déjà réglée : vous n'avez rien à payer.");
    }
  }

  const top = shown ? notices[shown] ?? notice("error", esc(ERRORS[shown as keyof typeof ERRORS])) : "";
  const body = `${top}
<div class="card">
  <p class="brand">${esc(opts.practitionerName)}</p>
  <h1>${label} <span class="number">${esc(doc.number)}</span></h1>
  <p class="muted">${esc(meta.join(" · "))}${client ? ` · pour ${esc(client)}` : ""}</p>
  ${deadline}
  <table><thead><tr><th>Désignation</th><th class="num wide">Qté</th><th class="num wide">Prix unitaire</th><th class="num">Total</th></tr></thead>
  <tbody>${rows}</tbody></table>
  <div class="totals">${totals}${settlement}</div>
  ${doc.notes?.trim() ? `<p class="notes">${esc(doc.notes.trim())}</p>` : ""}
  <div class="actions"><a class="btn secondary" href="${base}/pdf">Télécharger le PDF</a></div>
</div>
${action}`;
  return htmlPage({
    title: `${label} ${doc.number} — ${opts.practitionerName}`, body, css: CSS,
    footer: `Envoyé avec Naturo Pro pour ${esc(opts.practitionerName)}`,
  });
}

const HOME = { href: "/", label: "Revenir à l'accueil", secondary: true };
const DEAD_LINK = "Ce lien n'est plus valable";
const UNAVAILABLE = {
  document: [DEAD_LINK, "Le lien est peut-être incomplet. Vérifiez-le, ou contactez votre naturopathe."],
  unsubscribe: [DEAD_LINK, "Le lien est peut-être incomplet. Ouvrez-le depuis le dernier e-mail reçu, ou répondez à cet e-mail pour demander votre désinscription."],
  pdf: ["Le PDF n'a pas pu être préparé", "Le document existe toujours. Réessayez dans un instant."],
} as const;

/** Page d'un lien sans suite. `backUrl` : page du document, quand seul son PDF a échoué. */
export function renderUnavailablePage(kind: keyof typeof UNAVAILABLE = "document", backUrl?: string): string {
  const [title, message] = UNAVAILABLE[kind];
  return htmlFeedbackPage("error", title, message, [backUrl ? { href: backUrl, label: "Revenir au document" } : HOME]);
}

/** Page de désinscription des messages groupés (bouton, puis confirmation). */
export function renderUnsubscribePage(opts: { practitionerName: string; token: string; done: boolean }): string {
  const name = esc(opts.practitionerName);
  return opts.done
    ? htmlFeedbackPage("success", "Désinscription enregistrée",
      `C'est fait : vous ne recevrez plus les messages groupés ni les relances de ${name}. Les e-mails liés à vos rendez-vous (confirmation, rappel) continuent d'arriver.`, [HOME])
    : htmlFeedbackPage("info", "Se désinscrire",
      `Vous ne recevrez plus les messages groupés ni les relances de ${name}. Les e-mails liés à vos rendez-vous continueront d'arriver.`,
      [{ href: `/api/public/unsubscribe/${encodeURIComponent(opts.token)}`, label: "Me désinscrire", post: true }]);
}

/** Notification à la praticienne (devis accepté ou refusé, facture réglée en ligne). */
export function renderPractitionerNotice(opts: { subject: string; lines: string[]; linkUrl?: string | null; linkLabel?: string | null }): { subject: string; html: string; text: string } {
  const html = emailShell(opts.subject, opts.lines.map((l) => `<p>${esc(l)}</p>`).join("")
    + (opts.linkUrl ? emailButtons({ href: opts.linkUrl, label: opts.linkLabel || "Ouvrir" }) : ""), { footer: FOOTER_SYSTEM });
  const text = [...opts.lines, ...(opts.linkUrl ? ["", `${opts.linkLabel || "Lien"} : ${opts.linkUrl}`] : [])].join("\n");
  return { subject: opts.subject, html, text };
}
