/**
 * Règlement d'un rendez-vous, lu pareil dans l'agenda, les rappels, la fiche et la facture.
 *
 * Un acompte payé en ligne a longtemps été enregistré « paid » avec son seul montant : il ne vaut
 * paiement complet que s'il couvre le prix de la séance.
 */
import { formatTarif } from "./format";

export type AppointmentPayment = {
  kind: "free" | "unpaid" | "deposit" | "partial" | "paid";
  /** Déjà reçu, en centimes. */
  paidCents: number;
  /** Reste à régler ; null quand le prix de la séance est inconnu. */
  dueCents: number | null;
  label: string;
};

type PaidAppointment = {
  paymentStatus?: string | null;
  paymentAmountCents?: number | null;
  depositAmountCents?: number | null;
};

/** `priceCents` : prix de la prestation, `null` si elle est inconnue (événement importé, prestation supprimée). */
export function appointmentPayment(appt: PaidAppointment, priceCents: number | null | undefined): AppointmentPayment {
  const settled = appt.paymentStatus === "paid" || appt.paymentStatus === "partial";
  const received = settled ? appt.paymentAmountCents || 0 : 0;
  const deposit = appt.depositAmountCents || 0;

  if (settled && deposit > 0 && received <= deposit && !(priceCents && deposit >= priceCents)) {
    const dueCents = priceCents ? priceCents - deposit : null;
    return { kind: "deposit", paidCents: deposit, dueCents, label: `Acompte de ${formatTarif(deposit)} payé` };
  }
  if (appt.paymentStatus === "paid") {
    return { kind: "paid", paidCents: received || priceCents || 0, dueCents: 0, label: "Payé" };
  }
  if (appt.paymentStatus === "partial") {
    const dueCents = priceCents ? Math.max(0, priceCents - received) : null;
    return { kind: "partial", paidCents: received, dueCents, label: received ? `${formatTarif(received)} déjà réglés` : "Payé en partie" };
  }
  if (priceCents === 0) return { kind: "free", paidCents: 0, dueCents: 0, label: "Gratuit" };
  return { kind: "unpaid", paidCents: 0, dueCents: priceCents ?? null, label: "Non payé" };
}
