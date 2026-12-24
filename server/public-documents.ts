/**
 * server/public-documents.ts — page publique d'un devis ou d'une facture (lot 2b).
 *
 * Un document porte un jeton (invoices.public_token). Le lien envoyé à la cliente
 * ouvre une page où elle consulte le document, télécharge le PDF et :
 *   - accepte un devis (nom saisi + case « bon pour accord ») ou le refuse ;
 *   - règle une facture par carte (Stripe Checkout, clé de la praticienne).
 * Rendu HTML côté serveur (habillage de html-shell.ts), fonctions pures testées.
 */
import { formatPriceCents } from "./invoices";
import { zonedDateKey } from "./timezone";
import { escapeHtml as esc, htmlPage, notice } from "./html-shell";
import { emailButtons, emailShell, FOOTER_SYSTEM } from "./email-templates/defaults";
import { formatDateCabinet } from "@shared/format";
import { dueCents } from "@shared/invoice-amounts";
import { hasFullAccess, type PlanFields } from "@shared/plan-access";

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
};
type ItemLike = { description: string; quantity: number; unitPriceCents: number; totalCents: number };

export type QuoteState = "open" | "accepted" | "refused" | "expired" | "cancelled";

const dateFr = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" }) : "";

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

export function publicDocumentUrl(token: string, appUrl = process.env.APP_URL || "https://app.ecole-naturo.fr"): string {
  return `${appUrl}/api/public/doc/${token}`;
}

/**
 * Lien envoyé à la praticienne. Les pages Factures sont réservées à l'abonnement : sans lui, le lien
 * ouvrirait une page d'offre au lieu du document.
 */
export function practitionerDocumentUrl(
  user: PlanFields, inv: { id: number; publicToken?: string | null }, appUrl = process.env.APP_URL || "https://app.ecole-naturo.fr",
): string {
  return hasFullAccess(user) || !inv.publicToken ? `${appUrl}/#/app/invoices/${inv.id}` : publicDocumentUrl(inv.publicToken, appUrl);
}

const CSS = `
  table { width:100%; border-collapse:collapse; margin-top:16px; font-size:15px; }
  th { text-align:left; color:var(--muted); font-weight:600; border-bottom:1px solid var(--line); padding:8px 4px; }
  td { padding:8px 4px; border-bottom:1px solid var(--line); vertical-align:top; overflow-wrap:anywhere; }
  .num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .totals { margin:12px 0 0 auto; max-width:280px; }
  .totals div { display:flex; justify-content:space-between; gap:16px; padding:3px 0; font-variant-numeric:tabular-nums; }
  .totals .grand { font-weight:700; font-size:18px; color:var(--heading); border-top:1px solid var(--line); margin-top:4px; padding-top:8px; }
  .check { display:flex; gap:10px; align-items:flex-start; font-weight:400; }
  .check input { width:20px; height:20px; margin:3px 0 0; flex:none; accent-color:var(--primary); }
  dl { display:grid; grid-template-columns:auto 1fr; gap:8px 16px; margin:12px 0 0; }
  dt { color:var(--muted); }
  dd { margin:0; font-weight:600; overflow-wrap:anywhere; }
  dd button { min-height:44px; padding:6px 12px; font-size:15px; margin:4px 0; }
  /* Téléphone : quantité et prix unitaire passent sous la désignation, sinon le tableau sort de l'écran. */
  .unit { display:none; color:var(--muted); font-size:14px; }
  @media (max-width:480px) { .wide { display:none; } .unit { display:block; } }
  .late { color:var(--danger); font-weight:600; }
  details summary { cursor:pointer; color:var(--danger); font-weight:600; margin-top:16px; padding:10px 0; }
`;

function page(title: string, body: string, practitionerName?: string): string {
  return htmlPage({ title, body, css: CSS, footer: practitionerName ? `Envoyé avec Naturo Pro pour ${esc(practitionerName)}` : undefined });
}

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
  if (opts.iban) {
    rows.push(["IBAN", `${esc(opts.iban)} <button type="button" class="secondary" data-copy="${esc(opts.iban.replace(/\s+/g, ""))}" hidden>Copier l'IBAN</button>`]);
    if (opts.bic) rows.push(["BIC", esc(opts.bic)]);
    rows.push(["Référence", esc(opts.number)]);
  }
  if (opts.email) rows.push(["E-mail", `<a href="mailto:${esc(opts.email)}?subject=${encodeURIComponent(`Facture ${opts.number}`)}">${esc(opts.email)}</a>`]);
  if (opts.phone) rows.push(["Téléphone", `<a href="tel:${esc(opts.phone.replace(/[^\d+]/g, ""))}">${esc(opts.phone)}</a>`]);
  const question = opts.onlinePayment && !opts.iban;
  if (question && !rows.length) return "";
  const intro = question ? `Contactez ${esc(opts.practitionerName)}.` : opts.onlinePayment
    ? "Vous préférez le virement ? Voici les coordonnées."
    : `Le paiement en ligne n'est pas proposé pour cette facture. ${opts.iban
      ? `Réglez-la par virement, ou directement auprès de ${esc(opts.practitionerName)}.`
      : `Réglez-la directement auprès de ${esc(opts.practitionerName)}.`}`;
  return `<div class="card"><h2>${question ? "Une question ?" : "Comment régler"}</h2><p class="muted">${intro}</p>${
    rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}</div>${
    opts.iban ? `<script src="/copy.js" defer></script>` : ""}`;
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
  const client = doc.clientCompanyName || `${doc.clientFirstName || ""} ${doc.clientLastName || ""}`.trim();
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

  const meta = [`${kind === "facture" ? "Émise" : "Émis"} le ${dateFr(doc.issueDate)}`];
  if (kind === "devis" && doc.dueDate) meta.push(`valable jusqu'au ${dateFr(doc.dueDate)}`);

  const rows = opts.items.map((it) => `<tr><td>${esc(it.description)}`
    + `<span class="unit">${it.quantity} × ${esc(formatPriceCents(it.unitPriceCents))}</span></td><td class="num wide">${it.quantity}</td>`
    + `<td class="num wide">${esc(formatPriceCents(it.unitPriceCents))}</td><td class="num">${esc(formatPriceCents(it.totalCents))}</td></tr>`).join("");
  const totals = doc.vatEnabled
    ? `<div><span>Total HT</span><span>${esc(formatPriceCents(doc.subtotalCents))}</span></div>`
      + `<div><span>TVA</span><span>${esc(formatPriceCents(doc.vatCents))}</span></div>`
      + `<div class="grand"><span>Total TTC</span><span>${esc(formatPriceCents(doc.totalCents))}</span></div>`
    : `<div class="grand"><span>Total</span><span>${esc(formatPriceCents(doc.totalCents))}</span></div>`;
  const prepaid = kind === "facture" ? doc.prepaidCents || 0 : 0;
  const settlement = (prepaid ? `<div><span>Déjà réglé</span><span>−${esc(formatPriceCents(prepaid))}</span></div>` : "")
    + (credited ? `<div><span>Avoir</span><span>−${esc(formatPriceCents(credited))}</span></div>` : "")
    + ((prepaid || credited) && due ? `<div class="grand"><span>Reste à régler</span><span>${esc(formatPriceCents(due))}</span></div>` : "");
  const late = due > 0 && !!doc.dueDate && zonedDateKey(now) > zonedDateKey(doc.dueDate);
  const deadline = due > 0 && doc.dueDate
    ? `<p class="${late ? "late" : "muted"}">${late ? "En retard depuis le" : "À régler avant le"} ${esc(formatDateCabinet(doc.dueDate))}</p>`
    : "";

  let action = "";
  if (kind === "devis") {
    const state = quoteState(doc, now);
    if (state === "open") {
      action = `<div class="card"><h2>Votre réponse</h2>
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
      action = notice("success", `Devis accepté${doc.quoteDecidedAt ? ` le ${dateFr(doc.quoteDecidedAt)}` : ""}${doc.quoteSignerName ? ` par ${esc(doc.quoteSignerName)}` : ""}.`);
    } else if (state === "refused") {
      action = notice("warning", `Devis refusé${doc.quoteDecidedAt ? ` le ${dateFr(doc.quoteDecidedAt)}` : ""}.`);
    } else if (state === "expired") {
      action = notice("warning", `Ce devis a expiré${doc.dueDate ? ` le ${dateFr(doc.dueDate)}` : ""}. Contactez ${esc(opts.practitionerName)}${contact} pour en obtenir un nouveau.`);
    } else {
      action = notice("warning", `Ce devis a été annulé.`);
    }
  } else if (kind === "facture") {
    if (doc.status === "paid" && shown === "paid") {
      action = "";
    } else if (doc.status === "paid") {
      action = notice("success", `Facture réglée${doc.paidAt ? ` le ${dateFr(doc.paidAt)}` : ""}. Merci !`);
    } else if (doc.status === "cancelled") {
      action = notice("warning", `Cette facture a été annulée.`);
    } else if (due > 0) {
      const online = opts.onlinePayment ? `<div class="card"><h2>Régler en ligne</h2>
<p class="muted">Paiement sécurisé par carte bancaire (Stripe).</p>
<form method="post" action="${base}/pay"><div class="actions"><button type="submit" class="primary">Payer ${esc(formatPriceCents(due))} par carte</button></div></form></div>` : "";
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
  <h1>${label} ${esc(doc.number)}</h1>
  <p class="muted">${esc(meta.join(" · "))}${client ? ` · pour ${esc(client)}` : ""}</p>
  ${deadline}
  <table><thead><tr><th>Désignation</th><th class="num wide">Qté</th><th class="num wide">Prix unitaire</th><th class="num">Total</th></tr></thead>
  <tbody>${rows}</tbody></table>
  <div class="totals">${totals}${settlement}</div>
  <div class="actions"><a class="btn secondary" href="${base}/pdf">Télécharger le PDF</a></div>
</div>
${action}`;
  return page(`${label} ${doc.number} — ${opts.practitionerName}`, body, opts.practitionerName);
}

const UNAVAILABLE = {
  document: ["Document introuvable", "Le lien est peut-être incomplet. Vérifiez-le, ou contactez votre praticienne."],
  unsubscribe: ["Lien de désinscription invalide", "Le lien est peut-être incomplet. Ouvrez-le depuis le dernier e-mail reçu, ou répondez à cet e-mail pour demander votre désinscription."],
  pdf: ["Le PDF n'a pas pu être préparé", "Le document existe toujours. Réessayez dans un instant."],
} as const;

/** Page d'un lien sans suite. `backUrl` : page du document, quand seul son PDF a échoué. */
export function renderUnavailablePage(kind: keyof typeof UNAVAILABLE = "document", backUrl?: string): string {
  const [title, message] = UNAVAILABLE[kind];
  return page(title, `<div class="card"><h1>${title}</h1><p>${message}</p>
${backUrl ? `<div class="actions"><a class="btn primary" href="${esc(backUrl)}">Revenir au document</a></div>` : ""}</div>`);
}

/** Page de désinscription des messages groupés (bouton, puis confirmation). */
export function renderUnsubscribePage(opts: { practitionerName: string; token: string; done: boolean }): string {
  const base = `/api/public/unsubscribe/${encodeURIComponent(opts.token)}`;
  const body = opts.done
    ? notice("success", `C'est fait : vous ne recevrez plus les messages groupés ni les relances de ${esc(opts.practitionerName)}. Les e-mails liés à vos rendez-vous (confirmation, rappel) continuent d'arriver.`)
    : `<div class="card"><p class="brand">${esc(opts.practitionerName)}</p><h1>Se désinscrire</h1>
<p class="muted">Vous ne recevrez plus les messages groupés ni les relances de ${esc(opts.practitionerName)}. Les e-mails liés à vos rendez-vous continueront d'arriver.</p>
<form method="post" action="${base}"><div class="actions"><button type="submit" class="primary">Me désinscrire</button></div></form></div>`;
  return page("Désinscription", body, opts.practitionerName);
}

/** Notification à la praticienne (devis accepté ou refusé, facture réglée en ligne). */
export function renderPractitionerNotice(opts: { subject: string; lines: string[]; linkUrl?: string | null; linkLabel?: string | null }): { subject: string; html: string; text: string } {
  const html = emailShell(opts.subject, opts.lines.map((l) => `<p>${esc(l)}</p>`).join("")
    + (opts.linkUrl ? emailButtons({ href: opts.linkUrl, label: opts.linkLabel || "Ouvrir" }) : ""), { footer: FOOTER_SYSTEM });
  const text = [...opts.lines, ...(opts.linkUrl ? ["", `${opts.linkLabel || "Lien"} : ${opts.linkUrl}`] : [])].join("\n");
  return { subject: opts.subject, html, text };
}
