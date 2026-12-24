/**
 * server/routes/invoices.ts — domaine Invoices (facturation)
 *
 * CRUD facture + émission + PDF Factur-X + XML + envoi email.
 *
 * Réforme facturation électronique 2026 :
 *  - un brouillon porte un numéro PROVISOIRE (BROUILLON-…) ; le numéro légal FACT-
 *    n'est attribué qu'à l'émission (storage.issueInvoice) ;
 *  - une facture ou un avoir émis se télécharge en Factur-X (PDF/A-3 + XML EN 16931) ;
 *  - un avoir est un document à part entière (docType « avoir », montants positifs)
 *    qui cite la facture qu'il corrige (creditedInvoiceId → BT-25/BT-26).
 *
 * ⚠️ GET /api/invoices/:id/pdf renvoie du binaire (application/pdf via res.send).
 */

import type { Express } from "express";
import { z } from "zod";
import { isDuplicateKeyError, errorSummary, messageForUser } from "../errors";
import { storage, serialiserParUser } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import { sendEmail } from "../email";
import { getClientEmailConfig } from "./helpers/email-sending";
import {
  computeInvoiceTotals, computeItemTotal, buildPractitionerSnapshot,
  getYearFromMs, generateInvoicePdf, generateFacturxXml, renderInvoiceEmail,
  buildDevisNumber, devisNumberPrefix, nextDevisSeq, formatPriceCents,
  type PractitionerSnapshot,
} from "../invoices";
import {
  buildInvoiceDocument, categoryFromKinds, isProvisionalNumber, provisionalNumber, CLIENT_KINDS,
} from "../einvoicing/document";
import { checkInvoice } from "../einvoicing/compliance";
import { sirenFrom, siretFrom, normalizeVatNumber } from "../einvoicing/identifiers";
import {
  createInvoiceFromAppointment, clientBillingFields, creditedCentsOf, settleCreditNotes, syncDraftPayment, unsettleCreditNotes,
} from "./helpers/invoices";
import { reportPaymentIfTransmitted } from "../einvoicing/service";
import { publicDocumentUrl, invoicePayable } from "../public-documents";
import { zodMessage } from "../zod-message";
import { dueCents, isRefundable } from "@shared/invoice-amounts";
import type { Invoice, User } from "@shared/schema-active";

/** Erreur à montrer telle quelle : le gestionnaire commun en reprend le statut et le message. */
function refuse(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

function parseSnapshot(inv: Invoice): PractitionerSnapshot {
  try {
    return JSON.parse(inv.practitionerSnapshot || "{}");
  } catch {
    return {} as PractitionerSnapshot;
  }
}

/** Facture corrigée par un avoir (numéro + date), si elle existe chez la même praticienne. */
async function creditedOf(inv: Invoice): Promise<Invoice | null> {
  if (!inv.creditedInvoiceId) return null;
  const c = await storage.getInvoice(inv.creditedInvoiceId);
  return c && c.userId === inv.userId ? c : null;
}

/** Normalise SIREN/SIRET saisis dans un même champ. */
function companyIds(raw: string | null | undefined): { clientSiren: string | null; clientSiret: string | null } {
  return { clientSiren: sirenFrom(raw), clientSiret: siretFrom(raw) };
}

/** Régime de TVA du moment : celui que recevra un brouillon à son émission. */
const vatOf = (user: User) => ({ vatEnabled: !!user.billingVatEnabled, vatRate: user.billingVatRate ?? 2000 });

/** Une fiche cliente ou un rendez-vous d'un autre compte ne s'attache pas à une facture. */
async function assertOwnReferences(userId: number, clientId?: number | null, appointmentId?: number | null) {
  if (clientId) {
    const c = await storage.getClient(clientId);
    if (!c || c.userId !== userId) throw refuse(400, "Fiche cliente introuvable.");
  }
  if (appointmentId) {
    const a = await storage.getAppointment(appointmentId);
    if (!a || a.userId !== userId) throw refuse(400, "Rendez-vous introuvable.");
  }
}

const tooLong = (what: string, max: number) => `${what} : ${max} caractères au maximum.`;
const text = (what: string, max: number) => z.string().max(max, tooLong(what, max));
const LABELS = { quantity: "Quantité", unitPriceCents: "Prix unitaire", discountCents: "Remise", issueDate: "Date d'émission", dueDate: "Échéance", clientId: "Cliente" };

export function registerInvoiceRoutes(app: Express): void {
  // GET /api/invoices?status=&from=&to=&clientId=
  app.get("/api/invoices", requireAuth, async (req: AuthedRequest, res) => {
    const opts: any = {};
    if (req.query.status) opts.status = String(req.query.status);
    if (req.query.from) opts.from = Number(req.query.from);
    if (req.query.to) opts.to = Number(req.query.to);
    if (req.query.clientId) opts.clientId = Number(req.query.clientId);
    const list = await storage.listInvoices(req.userId!, opts);
    res.json(list);
  });

  // GET /api/invoices/:id — facture + lignes + contrôle de conformité
  app.get("/api/invoices/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const items = await storage.getInvoiceItems(id);
    const credited = await creditedOf(inv);
    // Brouillon : contrôle avec l'identité ACTUELLE de la praticienne (le snapshot
    // sera rafraîchi à l'émission). Émise : avec l'identité figée dans la facture.
    let seller: PractitionerSnapshot = parseSnapshot(inv);
    if (inv.status === "draft") {
      const user = await storage.getUserById(req.userId!);
      if (user) seller = buildPractitionerSnapshot(user);
    }
    const doc = buildInvoiceDocument(inv, items, seller, credited);
    const converted = inv.convertedInvoiceId ? await storage.getInvoice(inv.convertedInvoiceId) : null;
    const creditNotes = inv.docType === "invoice" ? await storage.listCreditNotes(id) : [];
    res.json({
      ...inv,
      items,
      credited: credited ? { id: credited.id, number: credited.number, issueDate: credited.issueDate, status: credited.status } : null,
      creditedCents: await creditedCentsOf(inv),
      creditNotes: creditNotes.map((c) => ({ id: c.id, number: c.number, status: c.status, totalCents: c.totalCents })),
      compliance: checkInvoice(doc, seller),
      // Lot 2b — lien public (devis à accepter, facture à régler) et facture issue du devis.
      publicUrl: inv.publicToken ? publicDocumentUrl(inv.publicToken) : null,
      convertedInvoice: converted && converted.userId === inv.userId ? { id: converted.id, number: converted.number, status: converted.status } : null,
    });
  });

  const invoiceItemSchema = z.object({
    description: text("Désignation", 2000).trim().min(1, "Chaque ligne a besoin d'une désignation."),
    // Entier : la colonne invoice_items.quantity est un INT. Le schéma acceptait un
    // décimal, que computeItemTotal tronquait ensuite en silence — saisir « 1,5 »
    // facturait 1 et « 0,5 » facturait 0,00 €, sans le moindre avertissement.
    quantity: z.number().int().min(1, "Quantité : 1 au minimum.").max(1_000_000, "Quantité trop grande.").default(1),
    unitPriceCents: z.number().int().nonnegative("Un prix ne peut pas être négatif : pour une remise, baissez le prix de la ligne.").max(100_000_000, "Prix trop élevé.").default(0),
    kind: z.enum(["service", "goods"]).default("service"),
  });
  // Bornes des colonnes : au-delà, la base refuse l'enregistrement entier.
  const clientFieldsSchema = {
    clientFirstName: text("Prénom", 255).optional(),
    clientLastName: text("Nom", 255).optional(),
    clientEmail: text("E-mail", 255).optional(),
    clientAddress: text("Adresse", 2000).nullable().optional(),
    clientPostalCode: text("Code postal", 20).nullable().optional(),
    clientCity: text("Ville", 255).nullable().optional(),
    clientCountry: text("Pays", 100).nullable().optional(),
    clientType: z.enum(CLIENT_KINDS as [string, ...string[]]).nullable().optional(),
    clientCompanyName: text("Raison sociale", 255).nullable().optional(),
    // SIREN ou SIRET : un seul champ de saisie, normalisé côté serveur.
    clientCompanyId: text("SIREN ou SIRET", 40).nullable().optional(),
    clientVatNumber: text("N° de TVA", 32).nullable().optional(),
  };
  const invoiceCreateSchema = z.object({
    clientId: z.number().int().positive().nullable().optional(),
    appointmentId: z.number().int().positive().nullable().optional(),
    ...clientFieldsSchema,
    issueDate: z.number().optional(),
    dueDate: z.number().nullable().optional(),
    serviceDate: z.number().nullable().optional(),
    notes: text("Notes", 10_000).nullable().optional(),
    items: z.array(invoiceItemSchema).min(1, "Ajoutez au moins une ligne."),
    // Devis : même structure, numérotation séparée, hors comptabilité.
    docType: z.enum(["invoice", "devis"]).optional(),
  });

  const itemRows = (items: z.infer<typeof invoiceItemSchema>[]) =>
    items.map((it, i) => ({
      position: i,
      description: it.description,
      quantity: it.quantity,
      unitPriceCents: it.unitPriceCents,
      totalCents: computeItemTotal(it.quantity, it.unitPriceCents),
      kind: it.kind,
    }));

  // POST /api/invoices — brouillon de facture (numéro provisoire) ou devis
  app.post("/api/invoices", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = invoiceCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const data = parsed.data;
    await assertOwnReferences(req.userId!, data.clientId, data.appointmentId);
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });

    let client: Record<string, any> = {};
    if (data.clientId) {
      const c = await storage.getClient(data.clientId);
      if (c && c.userId === req.userId) client = clientBillingFields(c);
    }
    const pick = <T>(v: T | undefined, fallback: T) => (v !== undefined ? v : fallback);
    const ids = data.clientCompanyId !== undefined
      ? companyIds(data.clientCompanyId)
      : { clientSiren: client.clientSiren ?? null, clientSiret: client.clientSiret ?? null };

    const { vatEnabled, vatRate } = vatOf(user);
    const totals = computeInvoiceTotals(data.items, vatEnabled, vatRate);
    const now = Date.now();
    const issueDate = data.docType === "devis" ? (data.issueDate || now) : now;
    const year = getYearFromMs(issueDate);

    const base = {
      userId: req.userId!,
      status: "draft",
      issueDate,
      dueDate: data.dueDate ?? null,
      serviceDate: data.serviceDate ?? null,
      appointmentId: data.appointmentId ?? null,
      clientId: data.clientId ?? null,
      clientFirstName: pick(data.clientFirstName, client.clientFirstName ?? ""),
      clientLastName: pick(data.clientLastName, client.clientLastName ?? ""),
      clientEmail: pick(data.clientEmail, client.clientEmail ?? ""),
      clientAddress: pick(data.clientAddress, client.clientAddress ?? null),
      clientPostalCode: pick(data.clientPostalCode, client.clientPostalCode ?? null),
      clientCity: pick(data.clientCity, client.clientCity ?? null),
      clientCountry: pick(data.clientCountry, client.clientCountry ?? null),
      clientType: pick(data.clientType, client.clientType ?? "particulier"),
      clientCompanyName: pick(data.clientCompanyName, client.clientCompanyName ?? null),
      clientSiren: ids.clientSiren,
      clientSiret: ids.clientSiret,
      clientVatNumber: normalizeVatNumber(pick(data.clientVatNumber, client.clientVatNumber ?? null)),
      subtotalCents: totals.subtotalCents,
      vatCents: totals.vatCents,
      totalCents: totals.totalCents,
      vatRate,
      vatEnabled,
      paymentMethod: null,
      paidAt: null,
      sentAt: null,
      notes: data.notes ?? null,
      practitionerSnapshot: JSON.stringify(buildPractitionerSnapshot(user)),
      createdAt: now,
      updatedAt: now,
    };

    let inv;
    if (data.docType === "devis") {
      // Numérotation devis : max existant + 1 sur le préfixe DEVIS-YYYY-, retry
      // sur l'index UNIQUE(user_id, number) en cas de course.
      // ponytail: pas de sérialisation par user ici — l'index unique suffit à ce volume.
      const numbers = await storage.listInvoiceNumbers(req.userId!, devisNumberPrefix(year));
      let derniere: unknown;
      for (let seq = nextDevisSeq(numbers, year), tentative = 0; tentative < 8; tentative++, seq++) {
        try {
          inv = await storage.createInvoiceWithItems({ ...base, docType: "devis", number: buildDevisNumber(year, seq) } as any, itemRows(data.items));
          break;
        } catch (e: any) {
          if (!isDuplicateKeyError(e)) throw e;
          derniere = e;
        }
      }
      if (!inv) throw derniere;
    } else {
      // Brouillon : numéro provisoire, hors séquence légale. Le numéro FACT- est
      // attribué à l'émission (POST /api/invoices/:id/issue, envoi ou changement de statut).
      inv = await storage.createInvoiceWithItems({ ...base, docType: "invoice", number: provisionalNumber(now) } as any, itemRows(data.items));
    }

    const items = await storage.getInvoiceItems(inv.id);
    res.status(201).json({ ...inv, items });
  });

  // POST /api/invoices/from-appointment/:id  (brouillon pré-rempli depuis un RDV)
  app.post("/api/invoices/from-appointment/:id", requireAuth, async (req: AuthedRequest, res) => {
    const apptId = Number(req.params.id);
    const appt = await storage.getAppointment(apptId);
    if (!appt || appt.userId !== req.userId) return res.status(404).json({ message: "RDV introuvable" });
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    // Deux clics rapides : le second retrouve la facture du premier.
    const { inv, alreadyExists } = await serialiserParUser(req.userId!, async () => {
      const existing = await storage.getInvoiceByAppointment(req.userId!, apptId);
      return existing
        ? { inv: await syncDraftPayment(appt) ?? existing, alreadyExists: true }
        : { inv: await createInvoiceFromAppointment(req.userId!, appt, user), alreadyExists: false };
    });
    const items = await storage.getInvoiceItems(inv.id);
    res.status(alreadyExists ? 200 : 201).json({ ...inv, items, ...(alreadyExists ? { alreadyExists } : {}) });
  });

  /**
   * Émission d'un brouillon : numéro légal, date d'émission, identité de la praticienne
   * figée à jour, catégorie d'opération et totaux recalculés avec le régime de TVA en
   * vigueur (un avoir garde la TVA de la facture qu'il corrige).
   *
   * Seul passage vers un numéro légal, donc seul endroit où refuser un document vide, un avoir qui
   * dépasse sa facture ou un total qui ne serait plus celui affiché à la praticienne.
   */
  async function issueDraft(draft: Invoice, userId: number, status: "issued" | "sent" | "paid", extra: Record<string, unknown> = {}) {
    // Relu dans la file : un autre onglet a pu changer les lignes ou le règlement depuis.
    return serialiserParUser(userId, async () => {
      const inv = await storage.getInvoice(draft.id);
      if (inv?.status !== "draft") return inv;
      const user = await storage.getUserById(userId);
      if (!user) throw new Error("Praticienne introuvable");
      const items = await storage.getInvoiceItems(inv.id);
      if (!items.some((i) => i.totalCents)) {
        throw refuse(400, "Ajoutez au moins une ligne d'un montant positif avant d'émettre.");
      }
      if (inv.creditedInvoiceId) {
        const source = await creditedOf(inv);
        const left = source ? Math.abs(source.totalCents) - (await creditedCentsOf(source)) : null;
        if (source?.status === "cancelled") throw refuse(409, `La facture ${source.number} est annulée : elle n'a plus besoin d'avoir.`);
        if (left !== null && Math.abs(inv.totalCents) > left) {
          throw refuse(409, left > 0
            ? `Cet avoir dépasse le montant encore créditable sur la facture ${source!.number} : ${formatPriceCents(left)}.`
            : `La facture ${source!.number} est déjà entièrement créditée.`);
        }
      }
      const patch: Record<string, unknown> = {
        ...extra,
        status,
        practitionerSnapshot: JSON.stringify(buildPractitionerSnapshot(user)),
        operationCategory: categoryFromKinds(items.map((i) => i.kind)),
      };
      if (inv.docType !== "avoir") {
        const { vatEnabled, vatRate } = vatOf(user);
        const totals = computeInvoiceTotals(items as any, vatEnabled, vatRate);
        if (totals.totalCents !== inv.totalCents) {
          throw refuse(409, `Votre régime de TVA a changé : ce brouillon passe de ${formatPriceCents(inv.totalCents)} à ${formatPriceCents(totals.totalCents)}. Ouvrez-le et enregistrez-le avant de l'émettre.`);
        }
        Object.assign(patch, { vatEnabled, vatRate, ...totals });
        // Séance déjà réglée en entier : la facture naît payée, sans rien réclamer à la cliente.
        if ((inv.prepaidCents || 0) >= totals.totalCents) patch.status = "paid";
      }
      const now = Date.now();
      // Un document émis sans être réglé ne garde pas la date de règlement préparée sur le brouillon.
      patch.paidAt = patch.status === "paid" ? patch.paidAt ?? inv.paidAt ?? now : null;
      return storage.issueInvoice(inv.id, userId, now, patch as any);
    });
  }

  // POST /api/invoices/:id/issue — émission explicite (sans envoi)
  app.post("/api/invoices/:id/issue", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (inv.docType === "devis") return res.status(400).json({ message: "Un devis ne s'émet pas : convertissez-le en facture." });
    if (inv.status !== "draft") return res.status(409).json({ message: "Ce document est déjà émis." });
    const updated = await issueDraft(inv, req.userId!, "issued");
    res.json({ ...updated, items: await storage.getInvoiceItems(id) });
  });

  // POST /api/invoices/:id/avoir — avoir (brouillon) sur une facture émise
  app.post("/api/invoices/:id/avoir", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (inv.docType === "devis") return res.status(400).json({ message: "Un devis ne donne pas lieu à un avoir : modifiez-le directement." });
    if (inv.docType === "avoir") return res.status(400).json({ message: "On ne crée pas d'avoir sur un avoir." });
    if (inv.status === "draft") return res.status(400).json({ message: "Cette facture est encore en brouillon : modifiez-la directement plutôt que de créer un avoir." });
    if (inv.status === "cancelled") return res.status(409).json({ message: "Cette facture est déjà annulée." });

    const { avoir, alreadyExists } = await serialiserParUser(req.userId!, async () => {
      const pending = (await storage.listCreditNotes(id)).find((c) => c.status === "draft");
      const existing = pending && (await storage.getInvoice(pending.id));
      if (existing) return { avoir: existing, alreadyExists: true };
      if ((await creditedCentsOf(inv)) >= Math.abs(inv.totalCents || 0)) {
        throw refuse(409, "Cette facture est déjà entièrement créditée.");
      }
      const now = Date.now();
      const sourceItems = await storage.getInvoiceItems(id);
      const avoir = await storage.createInvoiceWithItems({
        userId: req.userId!,
        status: "draft",
        docType: "avoir",
        number: provisionalNumber(now),
        issueDate: now,
        dueDate: null,
        serviceDate: inv.serviceDate ?? null,
        appointmentId: null,
        clientId: inv.clientId ?? null,
        clientFirstName: inv.clientFirstName,
        clientLastName: inv.clientLastName,
        clientEmail: inv.clientEmail,
        clientAddress: inv.clientAddress,
        clientPostalCode: inv.clientPostalCode,
        clientCity: inv.clientCity,
        clientCountry: inv.clientCountry ?? null,
        clientType: inv.clientType ?? "particulier",
        clientCompanyName: inv.clientCompanyName ?? null,
        clientSiren: inv.clientSiren ?? null,
        clientSiret: inv.clientSiret ?? null,
        clientVatNumber: inv.clientVatNumber ?? null,
        // Montants positifs : c'est le type « avoir » qui porte le sens (déduction).
        subtotalCents: Math.abs(inv.subtotalCents || 0),
        vatCents: Math.abs(inv.vatCents || 0),
        totalCents: Math.abs(inv.totalCents || 0),
        vatRate: inv.vatRate,
        vatEnabled: inv.vatEnabled,
        paymentMethod: null,
        paidAt: null,
        sentAt: null,
        notes: null,
        creditedInvoiceId: inv.id,
        practitionerSnapshot: inv.practitionerSnapshot,
        createdAt: now,
        updatedAt: now,
      } as any, sourceItems.map((it, i) => ({
        position: i,
        description: it.description,
        quantity: Math.abs(it.quantity || 1),
        unitPriceCents: Math.abs(it.unitPriceCents || 0),
        totalCents: Math.abs(it.totalCents || 0),
        kind: it.kind || "service",
      })));
      return { avoir, alreadyExists: false };
    });
    const items = await storage.getInvoiceItems(avoir.id);
    res.status(alreadyExists ? 200 : 201).json({ ...avoir, items, ...(alreadyExists ? { alreadyExists } : {}) });
  });

  // POST /api/invoices/:id/convert — devis → NOUVEAU brouillon de facture (numéro à
  // l'émission). Le devis est conservé (accepté, relié à la facture) : un devis signé
  // est une pièce à garder, il n'est plus transformé en place.
  app.post("/api/invoices/:id/convert", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const devis = await storage.getInvoice(id);
    if (!devis || devis.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (devis.docType !== "devis") return res.status(400).json({ message: "Seul un devis peut être converti en facture." });
    if (devis.status === "refused" || devis.status === "cancelled") {
      return res.status(409).json({ message: "Ce devis est refusé ou annulé : il ne se convertit pas en facture." });
    }
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    // Relu dans la file : un double clic retrouve la facture du premier au lieu d'en créer une seconde.
    const { facture, alreadyConverted } = await serialiserParUser(req.userId!, async () => {
      const convertedId = (await storage.getInvoice(id))?.convertedInvoiceId;
      const existante = convertedId ? await storage.getInvoice(convertedId) : null;
      if (existante && existante.userId === req.userId && existante.status !== "cancelled") {
        return { facture: existante, alreadyConverted: true };
      }
      const now = Date.now();
      const sourceItems = await storage.getInvoiceItems(id);
      const { vatEnabled, vatRate } = vatOf(user);
      const totals = computeInvoiceTotals(sourceItems as any, vatEnabled, vatRate);
      const practitionerSnapshot = JSON.stringify(buildPractitionerSnapshot(user));
      const facture = await storage.createInvoiceWithItems({
        userId: req.userId!, status: "draft", docType: "invoice", number: provisionalNumber(now),
        issueDate: now, dueDate: null, serviceDate: devis.serviceDate ?? null,
        appointmentId: devis.appointmentId ?? null, clientId: devis.clientId ?? null,
        clientFirstName: devis.clientFirstName, clientLastName: devis.clientLastName, clientEmail: devis.clientEmail,
        clientAddress: devis.clientAddress, clientPostalCode: devis.clientPostalCode, clientCity: devis.clientCity,
        clientCountry: devis.clientCountry ?? null, clientType: devis.clientType ?? "particulier",
        clientCompanyName: devis.clientCompanyName ?? null, clientSiren: devis.clientSiren ?? null,
        clientSiret: devis.clientSiret ?? null, clientVatNumber: devis.clientVatNumber ?? null,
        ...totals, vatRate, vatEnabled,
        paymentMethod: null, paidAt: null, sentAt: null,
        notes: [`Selon devis ${devis.number}.`, devis.notes].filter(Boolean).join("\n"),
        practitionerSnapshot,
        createdAt: now, updatedAt: now,
      } as any, sourceItems.map((it, i) => ({
        position: i, description: it.description, quantity: it.quantity,
        unitPriceCents: it.unitPriceCents, totalCents: it.totalCents, kind: it.kind || "service",
      })));
      await storage.updateInvoice(id, {
        convertedInvoiceId: facture.id,
        ...(devis.status === "accepted" ? {} : { status: "accepted", quoteDecidedAt: now }),
        ...(devis.status === "draft" ? { practitionerSnapshot } : {}),
      } as any);
      return { facture, alreadyConverted: false };
    });
    const items = await storage.getInvoiceItems(facture.id);
    res.status(alreadyConverted ? 200 : 201).json({ ...facture, items, ...(alreadyConverted ? { alreadyConverted } : {}) });
  });

  // POST /api/invoices/:id/share-link — lien public du document (créé au premier appel) :
  // la cliente y accepte le devis ou règle la facture en ligne.
  app.post("/api/invoices/:id/share-link", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (inv.docType !== "devis" && inv.status === "draft") {
      return res.status(409).json({ message: "Émettez d'abord ce document : un brouillon n'a pas de lien public." });
    }
    const user = await storage.getUserById(req.userId!);
    const token = await storage.ensureInvoicePublicToken(id);
    // Partager un devis, c'est l'envoyer : la cliente lit une version figée, à l'identité du jour.
    if (inv.docType === "devis" && inv.status === "draft" && user) {
      await storage.updateInvoice(id, { status: "sent", practitionerSnapshot: JSON.stringify(buildPractitionerSnapshot(user)) } as any);
    }
    res.json({
      url: publicDocumentUrl(token),
      payable: invoicePayable(inv, await creditedCentsOf(inv)) && !!user?.stripeSecretKey,
    });
  });

  // PATCH /api/invoices/:id  (contenu du brouillon, statut, paiement, notes)
  const invoicePatchSchema = z.object({
    // accepted / refused / expired : statuts propres au devis (lot 2b).
    status: z.enum(["draft", "issued", "sent", "paid", "cancelled", "accepted", "refused", "expired"]).optional(),
    paymentMethod: z.enum(["cash", "check", "transfer", "card"]).nullable().optional(),
    paidAt: z.number().nullable().optional(),
    dueDate: z.number().nullable().optional(),
    serviceDate: z.number().nullable().optional(),
    notes: text("Notes", 10_000).nullable().optional(),
    items: z.array(invoiceItemSchema).min(1, "Ajoutez au moins une ligne.").optional(),
    ...clientFieldsSchema,
  });
  app.patch("/api/invoices/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const parsed = invoicePatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(zodMessage(parsed.error, LABELS));
    const data = parsed.data;

    // Statuts du devis : réservés au devis, et un devis n'est jamais « émis » ni « payé ».
    const quoteOnly = ["accepted", "refused", "expired"];
    if (data.status && inv.docType !== "devis" && quoteOnly.includes(data.status)) {
      return res.status(400).json({ message: "Ce statut ne s'applique qu'à un devis." });
    }
    if (data.status && inv.docType === "devis" && (data.status === "issued" || data.status === "paid")) {
      return res.status(400).json({ message: "Un devis ne s'émet pas et ne se règle pas : convertissez-le en facture." });
    }

    if (data.status === "cancelled" && inv.status === "draft" && inv.docType !== "devis") {
      return res.status(400).json({ message: "Un brouillon ne s'annule pas : supprimez-le." });
    }
    if (data.paidAt === null && (data.status ?? inv.status) === "paid") {
      return res.status(400).json({ message: "Une facture payée a besoin d'une date de règlement." });
    }

    // Rien n'a été encaissé : un « remboursement » ferait baisser le chiffre d'affaires sans raison.
    if (inv.docType === "avoir" && data.status === "paid" && inv.status !== "paid") {
      const source = await creditedOf(inv);
      if (!isRefundable(source?.status)) {
        return res.status(409).json({ message: `La facture ${source!.number} n'est pas réglée : cet avoir se déduit de ce qu'elle reste devoir, il n'y a rien à rembourser.` });
      }
    }

    // ── Immuabilité d'une facture ÉMISE ────────────────────────────────────
    // Une facture émise ne se modifie plus : le PDF détenu par la cliente ferait foi
    // contre un document que l'application ressortirait différent (montant, lignes,
    // identité). En France, une facture émise se corrige par un avoir, pas en la
    // réécrivant. Seuls le suivi de règlement et les notes restent ouverts.
    const contentFields = ["items", "clientFirstName", "clientLastName", "clientEmail", "clientAddress",
      "clientPostalCode", "clientCity", "clientCountry", "clientType", "clientCompanyName", "clientCompanyId",
      "clientVatNumber", "serviceDate"] as const;
    if (inv.status !== "draft") {
      const touches = contentFields.filter((c) => (data as any)[c] !== undefined);
      if (touches.length) {
        return res.status(409).json({
          message: `Ce document est ${inv.status === "paid" ? "payé" : "émis"} : son contenu ne peut plus être modifié. `
            + `Créez un avoir ou un nouveau document. (champs refusés : ${touches.join(", ")})`,
        });
      }
      // Un devis pas encore accepté se corrige ; la page publique refuse un accord donné sur l'ancienne version.
      const reopenable = inv.docType === "devis" && !inv.convertedInvoiceId && ["sent", "refused", "expired"].includes(inv.status);
      if (data.status === "draft" && !reopenable) {
        return res.status(409).json({ message: "Un document émis ne repasse pas en brouillon : créez un avoir pour le corriger." });
      }
      if (data.status && inv.docType !== "devis" && data.status !== "cancelled" && isProvisionalNumber(inv.number)) {
        return res.status(409).json({ message: "Ce document n'a jamais été émis : créez-en un nouveau." });
      }
      if (inv.einvoiceExternalId && data.status === "cancelled") {
        return res.status(409).json({ message: "Cette facture est transmise à la plateforme agréée : créez un avoir pour l'annuler." });
      }
      // L'échéance et les notes s'impriment sur le document : la plateforme agréée détient déjà l'original,
      // et la cliente a donné son accord sur ce qu'elle a lu.
      if ((data.dueDate !== undefined && data.dueDate !== inv.dueDate) || (data.notes !== undefined && (data.notes || null) !== (inv.notes || null))) {
        if (inv.einvoiceExternalId) {
          return res.status(409).json({ message: "Cette facture est transmise à la plateforme agréée : son échéance et ses notes ne changent plus." });
        }
        if (inv.docType === "devis" && (inv.status === "accepted" || inv.quoteSignerName)) {
          return res.status(409).json({ message: "Votre cliente a accepté ce devis : ses notes et sa validité ne changent plus." });
        }
      }
    }

    // Contenu du brouillon (avant une éventuelle émission dans la même requête).
    if (inv.status === "draft") {
      const content: Record<string, unknown> = {};
      for (const f of ["clientFirstName", "clientLastName", "clientEmail", "clientAddress", "clientPostalCode",
        "clientCity", "clientCountry", "clientType", "clientCompanyName", "serviceDate"] as const) {
        if (data[f] !== undefined) content[f] = data[f];
      }
      if (data.clientCompanyId !== undefined) Object.assign(content, companyIds(data.clientCompanyId));
      if (data.clientVatNumber !== undefined) content.clientVatNumber = normalizeVatNumber(data.clientVatNumber);
      if (data.items) {
        // Régime de TVA du jour, celui de l'émission ; un avoir garde celui de la facture qu'il corrige.
        const user = inv.docType === "avoir" ? null : await storage.getUserById(req.userId!);
        const vat = user ? vatOf(user) : { vatEnabled: !!inv.vatEnabled, vatRate: inv.vatRate ?? 0 };
        Object.assign(content, vat, computeInvoiceTotals(data.items, vat.vatEnabled, vat.vatRate));
      }
      if (Object.keys(content).length) {
        // Un onglet à la fois : deux enregistrements simultanés doublaient les lignes, sous le total d'un seul.
        await serialiserParUser(req.userId!, async () => {
          if ((await storage.getInvoice(id))?.status !== "draft") throw refuse(409, "Ce document n'est plus un brouillon : rechargez la page.");
          // L'en-tête d'abord : s'il est refusé, les lignes enregistrées restent en place.
          await storage.updateInvoice(id, content as any);
          if (data.items) await storage.replaceInvoiceItems(id, itemRows(data.items) as any);
        });
      }
    }

    const tracking: Record<string, unknown> = {};
    if (data.paymentMethod !== undefined) tracking.paymentMethod = data.paymentMethod;
    if (data.paidAt !== undefined) tracking.paidAt = data.paidAt;
    if (data.dueDate !== undefined) tracking.dueDate = data.dueDate;
    if (data.notes !== undefined) tracking.notes = data.notes;

    let updated: Invoice | undefined;
    const issuing = inv.docType !== "devis" && inv.status === "draft"
      && (data.status === "issued" || data.status === "sent" || data.status === "paid");
    if (issuing) {
      updated = await issueDraft(inv, req.userId!, data.status as "issued" | "sent" | "paid", tracking);
    } else {
      if (data.status !== undefined) tracking.status = data.status;
      // Devis : décision saisie par la praticienne (accord oral, email…) ou devis rouvert.
      if (inv.docType === "devis" && data.status && data.status !== inv.status) {
        // Sorti du brouillon, il se lit figé : à l'identité du jour, comme à l'envoi.
        const user = inv.status === "draft" ? await storage.getUserById(req.userId!) : undefined;
        if (user) tracking.practitionerSnapshot = JSON.stringify(buildPractitionerSnapshot(user));
        // Annulé puis remis « Accepté » : la signature donnée en ligne garde son nom et sa date.
        if (data.status === "refused" || (data.status === "accepted" && !inv.quoteSignerName)) {
          Object.assign(tracking, { quoteDecidedAt: Date.now(), quoteSignerName: null, quoteDecisionNote: null });
        } else if (data.status === "sent") {
          Object.assign(tracking, { quoteDecidedAt: null, quoteSignerName: null, quoteDecisionNote: null });
        }
      }
      if (data.status === "paid" && !inv.paidAt && data.paidAt === undefined) tracking.paidAt = Date.now();
      // Règlement annulé : plus de date ni de mode, sinon la facture garderait la trace d'une recette.
      if (inv.status === "paid" && (data.status === "issued" || data.status === "sent")) {
        Object.assign(tracking, { paidAt: null, paymentMethod: null });
      }
      if (inv.status === "paid" && data.status && data.status !== "paid") await unsettleCreditNotes(inv);
      updated = Object.keys(tracking).length ? await storage.updateInvoice(id, tracking as any) : await storage.getInvoice(id);
    }
    if (!updated) return res.status(404).json({ message: "Introuvable" });
    if (updated.status === "paid" && inv.status !== "paid") await settleCreditNotes(updated);
    if (updated.status === "paid" && updated.einvoiceExternalId && !updated.einvoicePaidReportedAt) {
      // Statut « Encaissée » transmis à la plateforme agréée ; un échec n'empêche pas
      // d'enregistrer le règlement (nouvel essai au prochain enregistrement).
      await reportPaymentIfTransmitted(updated).catch((e) => console.error("[einvoicing] encaissement :", errorSummary(e)));
      updated = (await storage.getInvoice(id)) ?? updated;
    }
    const items = await storage.getInvoiceItems(id);
    res.json({ ...updated, items });
  });

  // DELETE /api/invoices/:id
  app.delete("/api/invoices/:id", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    // Une facture émise ne se supprime pas : elle porte un numéro de la séquence légale.
    // On l'annule (statut « cancelled ») ou on émet un avoir. Un brouillon, lui, n'a
    // jamais reçu de numéro légal : le supprimer ne crée aucun trou.
    if (inv.status !== "draft") {
      return res.status(409).json({
        message: "Une facture émise ne peut pas être supprimée. Créez un avoir pour l'annuler tout en conservant sa trace comptable.",
      });
    }
    await storage.deleteInvoice(id);
    res.json({ ok: true });
  });

  // GET /api/invoices/:id/pdf — Factur-X (PDF/A-3 + XML) pour un document émis
  app.get("/api/invoices/:id/pdf", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    const items = await storage.getInvoiceItems(id);
    let snapshot = parseSnapshot(inv);
    if (inv.status === "draft") {
      const user = await storage.getUserById(req.userId!);
      if (user) snapshot = buildPractitionerSnapshot(user);
    }
    try {
      const pdf = await generateInvoicePdf(inv, items, snapshot, await creditedOf(inv));
      const name = inv.status === "draft" && inv.docType !== "devis" ? `brouillon-${inv.id}` : inv.number;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${name}.pdf"`);
      res.send(pdf);
    } catch (e: any) {
      console.error("[invoice pdf]", errorSummary(e));
      res.status(500).json({ message: "Le PDF n'a pas pu être préparé. Réessayez dans un instant." });
    }
  });

  // GET /api/invoices/:id/facturx.xml — XML CII seul (logiciel comptable, plateforme)
  app.get("/api/invoices/:id/facturx.xml", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (inv.docType === "devis" || inv.status === "draft") {
      return res.status(409).json({ message: "Le XML Factur-X n'existe que pour une facture ou un avoir émis." });
    }
    const items = await storage.getInvoiceItems(id);
    const xml = generateFacturxXml(inv, items, parseSnapshot(inv), await creditedOf(inv));
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${inv.number}.xml"`);
    res.send(xml);
  });

  // POST /api/invoices/:id/send  (envoi par email, PDF Factur-X en pièce jointe ;
  // un brouillon est d'abord émis)
  app.post("/api/invoices/:id/send", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    let inv = await storage.getInvoice(id);
    if (!inv || inv.userId !== req.userId) return res.status(404).json({ message: "Introuvable" });
    if (!inv.clientEmail) return res.status(400).json({ message: "Ajoutez l'adresse e-mail de la cliente avant d'envoyer." });
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    const cfg = getClientEmailConfig(user);
    if (!cfg) return res.status(400).json({ message: "L'envoi d'e-mails n'est pas disponible. Téléchargez le PDF ou copiez le lien du document." });

    const wasDraft = inv.status === "draft";
    if (wasDraft && inv.docType !== "devis") inv = (await issueDraft(inv, req.userId!, "issued"))!;
    // À partir d'ici une facture porte son numéro légal : un échec d'envoi doit le dire.
    const failed = (reason: string) => wasDraft && inv!.docType !== "devis"
      ? `${inv!.docType === "avoir" ? "Avoir émis" : "Facture émise"} sous le n° ${inv!.number}, mais l'e-mail n'est pas parti : ${reason} Vous pouvez la renvoyer.`
      : `L'e-mail n'est pas parti : ${reason}`;
    try {
      const items = await storage.getInvoiceItems(id);
      const snapshot = inv.docType === "devis" && wasDraft ? buildPractitionerSnapshot(user) : parseSnapshot(inv);
      const pdf = await generateInvoicePdf(inv, items, snapshot, await creditedOf(inv));
      const credited = await creditedCentsOf(inv);
      // Lot 2b — lien public : un devis s'accepte en ligne ; une facture s'y règle, par carte si la
      // praticienne a branché Stripe, sinon avec les coordonnées de virement.
      let action: { url: string; label: string } | null = null;
      if (inv.docType === "devis" && inv.status !== "cancelled") {
        action = { url: publicDocumentUrl(await storage.ensureInvoicePublicToken(id)), label: "Consulter et accepter le devis" };
      } else if (invoicePayable(inv, credited) && user.stripeSecretKey) {
        action = { url: publicDocumentUrl(await storage.ensureInvoicePublicToken(id)), label: "Régler en ligne" };
      }
      const email = renderInvoiceEmail({
        invoiceNumber: inv.number,
        clientFirstName: inv.clientFirstName || "",
        practitionerName: snapshot.companyName || user.name || "votre naturopathe",
        totalCents: inv.totalCents,
        paidCents: (inv.prepaidCents || 0) + credited,
        settled: inv.docType === "invoice" && dueCents(inv, credited) === 0,
        dueDate: inv.dueDate,
        notes: inv.notes,
        isDevis: inv.docType === "devis",
        isAvoir: inv.docType === "avoir",
        actionUrl: action?.url ?? null,
        actionLabel: action?.label ?? null,
      });
      const r = await sendEmail(cfg, inv.clientEmail!, email.subject, email.html, email.text, [{
        filename: `${inv.number}.pdf`,
        content: pdf,
        contentType: "application/pdf",
      }]);
      if (!r.ok) {
        console.error(`[invoice send] facture=${id} : ${r.error}`);
        return res.status(502).json({ message: failed("le service d'envoi l'a refusé. Vérifiez l'adresse de la cliente, puis l'envoi d'e-mails dans Paramètres.") });
      }
      const patch: Record<string, unknown> = { sentAt: Date.now() };
      if (inv.status === "draft" || inv.status === "issued") patch.status = "sent";
      // Devis : la page en ligne doit porter la même identité que le PDF qui vient de partir.
      if (wasDraft && inv.docType === "devis") patch.practitionerSnapshot = JSON.stringify(snapshot);
      const updated = await storage.updateInvoice(id, patch as any);
      res.json({ ok: true, invoice: updated });
    } catch (e) {
      console.error("[invoice send]", errorSummary(e));
      res.status(500).json({ message: failed(`${messageForUser(e, "une erreur est survenue").replace(/[.\s]*$/, "")}.`) });
    }
  });
}
