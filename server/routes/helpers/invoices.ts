/**
 * server/routes/helpers/invoices.ts
 *
 * Création d'une facture brouillon à partir d'un rendez-vous, et recopie des
 * coordonnées de facturation d'une fiche cliente.
 *
 * NB : distinct de server/invoices.ts (qui contient les helpers de calcul/PDF).
 * Ce module est la couche d'orchestration côté routes.
 */

import { storage } from "../../storage";
import {
  computeInvoiceTotals, computeItemTotal, buildPractitionerSnapshot,
  type InvoiceItemDraft,
} from "../../invoices";
import { provisionalNumber, clientKind } from "../../einvoicing/document";
import { sirenFrom, siretFrom, normalizeVatNumber } from "../../einvoicing/identifiers";
import { getSystemEmailConfig, type EmailConfig } from "../../email";
import { getEmailConfigForUser } from "./email-sending";
import { appointmentInvoiceAmounts, creditedByInvoice } from "@shared/invoice-amounts";
import type { Client, Invoice } from "@shared/schema-active";

/**
 * Envoi d'un devis ou d'une facture. Sans clé personnelle, le système envoie, mais au nom de la
 * praticienne et avec son adresse de réponse : la cliente doit la reconnaître et pouvoir répondre.
 */
export function documentEmailConfig(
  user: { name?: string | null; email?: string | null; emailFromName?: string | null; emailReplyTo?: string | null },
  system = getSystemEmailConfig(),
): EmailConfig | null {
  const own = getEmailConfigForUser(user);
  if (own || !system) return own;
  return { ...system, fromName: user.emailFromName || user.name || system.fromName, replyTo: user.emailReplyTo || user.email };
}

/** Cumul des avoirs émis sur une facture. */
export async function creditedCentsOf(inv: Pick<Invoice, "id" | "docType">): Promise<number> {
  if ((inv.docType || "invoice") !== "invoice") return 0;
  return creditedByInvoice(await storage.listCreditNotes(inv.id)).get(inv.id) || 0;
}

/**
 * Règlement d'une facture en partie créditée : la cliente n'a payé que le reste, ses avoirs sont donc
 * imputés le même jour. Sans cela, le chiffre d'affaires compterait la facture entière.
 */
export async function settleCreditNotes(inv: Invoice): Promise<void> {
  if ((inv.docType || "invoice") !== "invoice" || inv.status !== "paid") return;
  for (const c of await storage.listCreditNotes(inv.id)) {
    if (c.status !== "issued" && c.status !== "sent") continue;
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
  const { priceCents, prepaidCents } = appointmentInvoiceAmounts(appt, cat?.priceCents);
  const vatEnabled = !!user.billingVatEnabled;
  const vatRate = user.billingVatRate ?? 2000;
  // Le tarif affiché et encaissé est TTC, une ligne de facture est HT. À 10 % et 5,5 %, le total
  // peut s'écarter d'un centime du tarif : la norme EN 16931 interdit de le rattraper sur la TVA.
  const unitPriceCents = vatEnabled ? Math.round((priceCents * 10000) / (10000 + vatRate)) : priceCents;
  const items: InvoiceItemDraft[] = [{ description: cat?.name || "Consultation", quantity: 1, unitPriceCents }];
  const totals = computeInvoiceTotals(items, vatEnabled, vatRate);
  const now = Date.now();
  const settled = priceCents > 0 && prepaidCents >= priceCents;
  const paidOnline = !!appt.stripeSessionId;

  // Brouillon : numéro provisoire, le numéro légal est attribué à l'émission.
  const inv = await storage.createInvoice({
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
    prepaidCents: settled ? totals.totalCents : prepaidCents || null,
    // Séance déjà réglée : le règlement est prêt, et l'émission marquera la facture payée.
    paymentMethod: settled && paidOnline ? "card" : null,
    paidAt: settled ? Math.min(now, (paidOnline ? appt.createdAt : appt.startAt) ?? now) : null,
    sentAt: null,
    notes: null,
    practitionerSnapshot: JSON.stringify(buildPractitionerSnapshot(user)),
    createdAt: now,
    updatedAt: now,
  } as any);

  await storage.replaceInvoiceItems(inv.id, items.map((it, i) => ({
    invoiceId: inv.id,
    position: i,
    description: it.description,
    quantity: it.quantity,
    unitPriceCents: it.unitPriceCents,
    totalCents: computeItemTotal(it.quantity, it.unitPriceCents),
    kind: "service",
  })) as any);

  return inv;
}
