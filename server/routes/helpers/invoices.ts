/**
 * server/routes/helpers/invoices.ts
 *
 * Création d'une facture brouillon à partir d'un rendez-vous, et recopie des
 * coordonnées de facturation d'une fiche cliente.
 *
 * NB : distinct de server/invoices.ts (qui contient les helpers de calcul/PDF).
 * Ce module est la couche d'orchestration côté routes.
 */

import { storage, serialiserParUser } from "../../storage";
import {
  computeInvoiceTotals, computeItemTotal, buildPractitionerSnapshot,
  type InvoiceItemDraft,
} from "../../invoices";
import { provisionalNumber, clientKind } from "../../einvoicing/document";
import { sirenFrom, siretFrom, normalizeVatNumber } from "../../einvoicing/identifiers";
import { appointmentInvoiceAmounts, creditedByInvoice, isAwaiting, isInvoice } from "@shared/invoice-amounts";
import type { Appointment, Client, Invoice } from "@shared/schema-active";

/** Cumul des avoirs émis sur une facture. */
export async function creditedCentsOf(inv: Pick<Invoice, "id" | "docType">): Promise<number> {
  if (!isInvoice(inv)) return 0;
  return creditedByInvoice(await storage.listCreditNotes(inv.id)).get(inv.id) || 0;
}

/**
 * Règlement d'une facture en partie créditée : la cliente n'a payé que le reste, ses avoirs sont donc
 * imputés le même jour. Sans cela, le chiffre d'affaires compterait la facture entière.
 */
export async function settleCreditNotes(inv: Invoice): Promise<void> {
  if (!isInvoice(inv) || inv.status !== "paid") return;
  for (const c of await storage.listCreditNotes(inv.id)) {
    if (!isAwaiting(c)) continue;
    await storage.updateInvoice(c.id, { status: "paid", paidAt: inv.paidAt, paymentMethod: inv.paymentMethod } as any);
  }
}

/** Règlement annulé : les avoirs imputés ce jour-là redeviennent à imputer. */
export async function unsettleCreditNotes(inv: Invoice): Promise<void> {
  for (const c of await storage.listCreditNotes(inv.id)) {
    if (c.status !== "paid" || c.paidAt !== inv.paidAt) continue;
    await storage.updateInvoice(c.id, { status: c.sentAt ? "sent" : "issued", paidAt: null, paymentMethod: null } as any);
  }
}

/**
 * Coordonnées de facturation recopiées d'une fiche cliente dans la facture (figées
 * ensuite). Une cliente « entreprise », « association » ou « public » porte sa
 * raison sociale, son SIREN/SIRET et son n° de TVA dans des champs structurés —
 * ils alimentent le Factur-X (BT-44, BT-47, BT-48) au lieu d'être collés dans l'adresse.
 */
export function clientBillingFields(c: Client): Record<string, any> {
  const kind = clientKind(c.clientType);
  const pro = kind !== "particulier";
  return {
    clientFirstName: c.firstName || "",
    clientLastName: c.lastName || "",
    clientEmail: c.email || "",
    clientAddress: c.address || null,
    clientPostalCode: c.postalCode || null,
    clientCity: c.city || null,
    clientCountry: null,
    clientType: kind,
    clientCompanyName: pro ? c.companyName || null : null,
    clientSiren: pro ? sirenFrom(c.companySiret) : null,
    clientSiret: pro ? siretFrom(c.companySiret) : null,
    clientVatNumber: pro ? normalizeVatNumber(c.companyVatNumber) : null,
  };
}

/**
 * Règlement à porter sur la facture d'une séance. Réglée en entier : le reçu couvre le total, ou le prix
 * de la séance à l'arrondi de TVA près. L'émission marquera alors la facture payée.
 */
function appointmentPayment(appt: Appointment, amounts: { priceCents: number; prepaidCents: number }, totalCents: number, now: number) {
  const { priceCents, prepaidCents: received } = amounts;
  const settled = received > 0 && totalCents > 0
    && (received >= totalCents || (received >= priceCents && Math.abs(totalCents - priceCents) <= 1));
  if (!settled) return { prepaidCents: received || null, paidAt: null, paymentMethod: null };
  // Un acompte en ligne complété au cabinet n'est pas un règlement par carte du jour de la réservation.
  const paidOnline = !!appt.stripeSessionId && (appt.depositAmountCents || received) >= received;
  return {
    prepaidCents: totalCents,
    paidAt: Math.min(now, (paidOnline ? appt.createdAt : appt.startAt) ?? now),
    paymentMethod: paidOnline ? "card" : null,
  };
}

/**
 * Règlement saisi, corrigé ou retiré dans l'agenda : la facture encore en brouillon le suit, sinon elle
 * réclamerait à la cliente ce qu'elle a déjà payé. Rend le brouillon mis à jour, ou rien s'il n'a pas changé.
 */
export function syncDraftPayment(appt: Appointment): Promise<Invoice | undefined> {
  return serialiserParUser(appt.userId, async () => {
    const inv = await storage.getInvoiceByAppointment(appt.userId, appt.id);
    if (inv?.status !== "draft") return undefined;
    const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
    const payment = appointmentPayment(appt, appointmentInvoiceAmounts(appt, cat?.priceCents), inv.totalCents, Date.now());
    if ((payment.prepaidCents || 0) === Math.min(inv.prepaidCents || 0, inv.totalCents)) return undefined;
    // Date et mode déjà choisis : gardés, sauf quand le règlement qu'ils décrivaient est réduit ou retiré.
    if (payment.paidAt || !inv.prepaidCents) {
      payment.paidAt = inv.paidAt ?? payment.paidAt;
      payment.paymentMethod = inv.paymentMethod ?? payment.paymentMethod;
    }
    return storage.updateInvoice(inv.id, payment);
  });
}

export async function createInvoiceFromAppointment(
  userId: number,
  appt: any,
  user: any,
): Promise<Invoice> {
  // Fiche cliente si liée, sinon les coordonnées saisies sur le RDV
  let client: Record<string, any> = {
    clientFirstName: appt.clientFirstName || "",
    clientLastName: appt.clientLastName || "",
    clientEmail: appt.clientEmail || "",
    clientType: "particulier",
  };
  if (appt.clientId) {
    const c = await storage.getClient(appt.clientId);
    if (c && c.userId === userId) client = clientBillingFields(c);
  }

  const cat = appt.categoryId ? await storage.getCategory(appt.categoryId) : null;
  const amounts = appointmentInvoiceAmounts(appt, cat?.priceCents);
  const { priceCents } = amounts;
  const vatEnabled = !!user.billingVatEnabled;
  const vatRate = user.billingVatRate ?? 2000;
  // Le tarif affiché et encaissé est TTC, une ligne de facture est HT. À 10 % et 5,5 %, le total
  // peut s'écarter d'un centime du tarif : la norme EN 16931 interdit de le rattraper sur la TVA.
  const unitPriceCents = vatEnabled ? Math.round((priceCents * 10000) / (10000 + vatRate)) : priceCents;
  const items: InvoiceItemDraft[] = [{ description: cat?.name || "Consultation", quantity: 1, unitPriceCents }];
  const totals = computeInvoiceTotals(items, vatEnabled, vatRate);
  const now = Date.now();

  // Brouillon : numéro provisoire, le numéro légal est attribué à l'émission.
  return storage.createInvoiceWithItems({
    userId,
    status: "draft",
    docType: "invoice",
    number: provisionalNumber(now),
    issueDate: now,
    dueDate: null,
    // La séance est la date de la prestation (mention obligatoire si elle diffère
    // de la date d'émission).
    serviceDate: appt.startAt ?? null,
    appointmentId: appt.id,
    clientId: appt.clientId || null,
    ...client,
    subtotalCents: totals.subtotalCents,
    vatCents: totals.vatCents,
    totalCents: totals.totalCents,
    vatRate,
    vatEnabled,
    ...appointmentPayment(appt, amounts, totals.totalCents, now),
    sentAt: null,
    notes: null,
    practitionerSnapshot: JSON.stringify(buildPractitionerSnapshot(user)),
    createdAt: now,
    updatedAt: now,
  } as any, items.map((it, i) => ({
    position: i,
    description: it.description,
    quantity: it.quantity,
    unitPriceCents: it.unitPriceCents,
    totalCents: computeItemTotal(it.quantity, it.unitPriceCents),
    kind: "service",
  })));
}
