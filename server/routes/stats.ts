/**
 * server/routes/stats.ts — Statistiques & exports comptables (lecture seule)
 *
 * GET /api/stats/overview?from=&to=     — indicateurs de la période
 * GET /api/stats/revenue-monthly        — encaissé des 12 derniers mois
 * GET /api/stats/recettes.csv?from=&to= — livre des recettes (encaissements)
 * GET /api/stats/ventes.csv?from=&to=   — journal des factures émises
 *
 * Les montants viennent de shared/invoice-amounts.ts : l'écran, le graphique et les fichiers
 * comptables disent donc la même chose. Mois et dates sont ceux du cabinet, pas du serveur.
 */

import type { Express, Request, Response } from "express";
import { requireAuth, type AuthedRequest } from "../auth";
import { storage, type InvoiceSummary } from "../storage";
import { errorSummary } from "../errors";
import { isProvisionalNumber } from "../einvoicing/document";
import { formatDateFR, paymentMethodLabel } from "../invoices";
import { monthKey, monthRange, type Period } from "@shared/cabinet-period";
import { toCsv, type CsvValue } from "@shared/csv";
import { invoiceClientName } from "@shared/display-name";
import {
  outstandingCents, receiptDate, receiptsIn, receivedCents, refundsDueCents, signedTotalCents,
} from "@shared/invoice-amounts";

/** Période demandée, ou mois en cours. */
export function periodOf(query: Request["query"], now = Date.now()): Period {
  const month = monthRange(0, now);
  return { from: Number(query.from) || month.from, to: Number(query.to) || month.to };
}

type Appt = { id: number; status: string | null; endAt: number; categoryId: number | null };

/** Séance honorée : terminée, ou confirmée et déjà passée. Une demande en attente n'en est pas une. */
export const isHonoured = (a: Pick<Appt, "status" | "endAt">, now: number): boolean =>
  a.status === "completed" || (a.status === "confirmed" && a.endAt <= now);

/** Facture dont une recette tient sa prestation : un avoir n'a pas de rendez-vous, celle qu'il corrige en a un. */
const sourceOf = (i: InvoiceSummary, byId: Map<number, InvoiceSummary>): InvoiceSummary =>
  (i.creditedInvoiceId && byId.get(i.creditedInvoiceId)) || i;
const indexById = (invoices: InvoiceSummary[]) => new Map(invoices.map((i) => [i.id, i]));

/** `categoryByAppt` : prestation des rendez-vous encaissés sur la période, même s'ils ont eu lieu avant. */
export function computeOverview(
  invoices: InvoiceSummary[], appts: Appt[], categoryByAppt: Map<number, number | null>,
  categoryNames: Map<number, string>, period: Period, now = Date.now(),
) {
  const honoured = appts.filter((a) => isHonoured(a, now));
  const byCategory = new Map<number, { count: number; caCents: number }>();
  const row = (id: number) => byCategory.get(id) ?? byCategory.set(id, { count: 0, caCents: 0 }).get(id)!;
  for (const a of honoured) if (a.categoryId) row(a.categoryId).count++;

  const byId = indexById(invoices);
  for (const i of receiptsIn(invoices, period)) {
    const { appointmentId } = sourceOf(i, byId);
    const categoryId = appointmentId ? categoryByAppt.get(appointmentId) : null;
    if (categoryId) row(categoryId).caCents += signedTotalCents(i);
  }

  return {
    caEncaisseCents: receivedCents(invoices, period),
    // Toutes dates confondues : une facture impayée de novembre manque encore en décembre.
    caPrevuCents: outstandingCents(invoices),
    avoirsARembourserCents: refundsDueCents(invoices),
    nbRdv: honoured.length,
    nbRdvAnnules: appts.filter((a) => a.status === "cancelled" && a.endAt <= now).length,
    topPrestations: Array.from(byCategory, ([id, r]) => ({ name: categoryNames.get(id) || "Prestation supprimée", ...r }))
      .sort((a, b) => b.count - a.count || b.caCents - a.caCents)
      .slice(0, 5),
  };
}

const NATURE: Record<string, string> = { services: "Prestation de services", goods: "Vente de biens", mixed: "Mixte" };
const STATUS_LABELS: Record<string, string> = { issued: "Émise", sent: "Envoyée", paid: "Payée", cancelled: "Annulée" };

/**
 * Livre des recettes : registre CHRONOLOGIQUE des encaissements, obligatoire en micro-entreprise. Il se
 * tient par date de PAIEMENT : une facture de décembre réglée en janvier est une recette de janvier.
 */
export function receiptsRows(invoices: InvoiceSummary[], period: Period): CsvValue[][] {
  return [
    ["Date d'encaissement", "Pièce", "Client", "Nature", "Mode de règlement", "Montant (€)"],
    ...receiptsIn(invoices, period)
      .sort((a, b) => receiptDate(a) - receiptDate(b) || a.id - b.id)
      .map((i) => [
        formatDateFR(receiptDate(i)),
        `${i.docType === "avoir" ? "Avoir" : "Facture"} ${i.number}`,
        invoiceClientName(i),
        NATURE[i.operationCategory || "services"] || NATURE.services,
        paymentMethodLabel(i.paymentMethod),
        { cents: signedTotalCents(i) },
      ]),
  ];
}

/** Factures et avoirs ÉMIS. Une facture annulée garde sa ligne, pour la suite des numéros, sans compter. */
export function salesRows(invoices: InvoiceSummary[]): CsvValue[][] {
  return [
    ["Date d'émission", "Numéro", "Type", "Client", "SIREN client", "HT (€)", "TVA (€)", "TTC (€)", "Statut", "Montant retenu (€)"],
    ...invoices
      .filter((i) => i.docType !== "devis" && i.status !== "draft" && !isProvisionalNumber(i.number))
      .sort((a, b) => a.issueDate - b.issueDate || a.id - b.id)
      .map((i) => {
        const signed = (cents: number | null) => ({ cents: (i.docType === "avoir" ? -1 : 1) * Math.abs(cents || 0) });
        return [
          formatDateFR(i.issueDate), i.number, i.docType === "avoir" ? "Avoir" : "Facture", invoiceClientName(i), i.clientSiren || "",
          signed(i.subtotalCents), signed(i.vatCents), signed(i.totalCents),
          STATUS_LABELS[i.status] || i.status,
          { cents: i.status === "cancelled" ? 0 : signedTotalCents(i) },
        ];
      }),
  ];
}

function sendCsv(res: Response, filename: string, rows: CsvValue[][]) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(toCsv(rows));
}

function failed(res: Response, where: string, e: unknown, message: string) {
  console.error(`[stats/${where}]`, errorSummary(e));
  res.status(500).json({ message });
}

export function registerStatsRoutes(app: Express): void {
  app.get("/api/stats/overview", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const period = periodOf(req.query);
    try {
      const [invoices, appts, categories] = await Promise.all([
        storage.listInvoices(userId), storage.listAppointments(userId, period.from, period.to), storage.listCategories(userId),
      ]);
      const byId = indexById(invoices);
      const paidAppts = receiptsIn(invoices, period).map((i) => sourceOf(i, byId).appointmentId).filter((id): id is number => !!id);
      const cited = await storage.listAppointmentCategories(userId, Array.from(new Set(paidAppts)));
      res.json(computeOverview(
        invoices, appts, new Map(cited.map((a) => [a.id, a.categoryId])),
        new Map(categories.map((c) => [c.id, c.name])), period,
      ));
    } catch (e) {
      failed(res, "overview", e, "Les statistiques n'ont pas pu être calculées.");
    }
  });

  app.get("/api/stats/revenue-monthly", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const paid = await storage.listInvoices(req.userId!, { status: "paid" });
      const now = Date.now();
      res.json(Array.from({ length: 12 }, (_, i) => {
        const month = monthRange(i - 11, now);
        return { month: monthKey(month.from), caCents: receivedCents(paid, month) };
      }));
    } catch (e) {
      failed(res, "revenue-monthly", e, "Le chiffre d'affaires mensuel n'a pas pu être calculé.");
    }
  });

  app.get("/api/stats/recettes.csv", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const paid = await storage.listInvoices(req.userId!, { status: "paid" });
      sendCsv(res, "livre-des-recettes.csv", receiptsRows(paid, periodOf(req.query)));
    } catch (e) {
      failed(res, "recettes.csv", e, "Le livre des recettes n'a pas pu être préparé.");
    }
  });

  app.get("/api/stats/ventes.csv", requireAuth, async (req: AuthedRequest, res) => {
    try {
      sendCsv(res, "journal-des-ventes.csv", salesRows(await storage.listInvoices(req.userId!, periodOf(req.query))));
    } catch (e) {
      failed(res, "ventes.csv", e, "Le journal des ventes n'a pas pu être préparé.");
    }
  });
}
