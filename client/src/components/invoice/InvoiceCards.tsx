import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, CircleAlert, Copy, CreditCard, Send } from "lucide-react";
import type { Invoice } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PaymentFields } from "@/components/invoice/PaymentFields";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useToast } from "@/hooks/use-toast";
import { formatDate } from "@/lib/format";
import { apiRequest } from "@/lib/queryClient";
import { fromDateInput, invalidateBilling, toDateInput } from "@/lib/invoicing";

export interface ComplianceIssue { code: string; level: "erreur" | "attention"; where: string; message: string }

export function ComplianceCard({ issues }: { issues: ComplianceIssue[] }) {
  return (
    <section className="card-naturo" data-testid="card-compliance">
      <h2 className="mb-2 text-lg">Contrôle de conformité</h2>
      {issues.length === 0 ? (
        <p className="flex gap-2 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          Mentions obligatoires complètes.
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {issues.map((i) => (
            <li key={i.code} className="flex gap-2" data-testid={`text-compliance-${i.code}`}>
              {i.level === "erreur"
                ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="À corriger" />
                : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-label="À vérifier" />}
              <span>
                {i.message}
                {i.where === "reglages" && (
                  <> <Link href="/app/settings?section=facturation" className="font-semibold text-primary hover:underline">Ouvrir Paramètres</Link></>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Transmission d'une facture B2B émise par la plateforme agréée (Super PDP). */
export function EInvoiceCard({ invoice: inv, canTransmit }: { invoice: Invoice; canTransmit: boolean }) {
  const { toast } = useToast();
  const transmit = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/invoices/${inv.id}/einvoice`, {}),
    onSuccess: () => toast({ title: "Facture transmise", description: "Déposée chez Super PDP. Les statuts suivants arriveront ici.", variant: "success" }),
    onError: (e: Error) => toast({ title: "Transmission impossible", description: e.message, variant: "destructive" }),
    onSettled: invalidateBilling,
  });
  // Une facture déjà déposée ne se redépose pas, même refusée : son numéro y est pris.
  const canSend = canTransmit && !inv.einvoiceExternalId && inv.status !== "cancelled";
  if (!inv.einvoiceStatus && !canSend) return null;
  return (
    <section className="card-naturo space-y-2" data-testid="card-einvoice">
      <h2 className="text-lg">Facture électronique</h2>
      {inv.einvoiceStatus ? (
        <p className="flex gap-2 text-sm" data-testid="text-einvoice-status">
          {inv.einvoiceError
            ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
          <span>
            {inv.einvoiceStatusLabel || inv.einvoiceStatus}
            {inv.einvoiceStatusAt ? `, le ${formatDate(inv.einvoiceStatusAt)}` : ""}
            {inv.einvoicePaidReportedAt ? " · encaissement transmis" : ""}
          </span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Cliente professionnelle : vous pouvez déposer cette facture sur la plateforme agréée, qui la remettra à celle de
          votre cliente (obligatoire à partir du 1er septembre 2027).
        </p>
      )}
      {inv.einvoiceError && (
        <p className="text-sm text-destructive">
          {inv.einvoiceError}
          {inv.einvoiceExternalId && " Pour la corriger, créez un avoir puis une nouvelle facture."}
        </p>
      )}
      {canSend && (
        <Button variant="outline" onClick={() => transmit.mutate()} disabled={transmit.isPending} className="w-full" data-testid="button-einvoice-transmit">
          <Send /> {transmit.isPending ? "Transmission…" : "Transmettre par Super PDP"}
        </Button>
      )}
    </section>
  );
}

export function PublicLinkCard({ url, text }: { url: string; text: string }) {
  const copy = useCopy();
  return (
    <section className="card-naturo" data-testid="card-public-link">
      <h2 className="mb-2 text-lg">Lien en ligne</h2>
      <div className="flex gap-2">
        <Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Lien en ligne du document" data-testid="input-public-url" />
        <Button type="button" variant="outline" size="icon" aria-label="Copier le lien" onClick={() => copy(url, "Lien copié")}><Copy /></Button>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{text}</p>
    </section>
  );
}

/**
 * Règlement d'une facture émise, ou remboursement d'un avoir. Rien ne part tant que le bouton n'est
 * pas cliqué : une date saisie sans lui laissait la facture « Envoyée », hors du livre des recettes.
 */
export function MarkPaidCard({ refund, transmitted, hint, busy, onConfirm }: {
  refund: boolean;
  /** Facture déposée : l'encaissement sera déclaré à la plateforme. */
  transmitted: boolean;
  hint?: string;
  busy: boolean;
  onConfirm: (payment: { paymentMethod: string | null; paidAt: number }) => void;
}) {
  const confirm = useConfirm();
  const [payment, setPayment] = useState({ method: "", date: toDateInput(Date.now()) });
  async function submit() {
    if (transmitted && !(await confirm({
      title: "Marquer cette facture payée ?",
      description: "L'encaissement sera aussi déclaré à la plateforme agréée. Cette déclaration ne se retire pas.",
      confirmLabel: "Marquer payée",
    }))) return;
    onConfirm({ paymentMethod: payment.method || null, paidAt: fromDateInput(payment.date) ?? Date.now() });
  }
  return (
    <section className="card-naturo space-y-3">
      <h2 className="text-lg">{refund ? "Remboursement" : "Règlement"}</h2>
      {hint && <p className="text-sm text-muted-foreground" data-testid="text-online-payment-hint">{hint}</p>}
      <PaymentFields method={payment.method} date={payment.date} refund={refund} onChange={(p) => setPayment((v) => ({ ...v, ...p }))} />
      <Button className="w-full" onClick={submit} disabled={busy} data-testid="button-mark-paid">
        {refund ? "Marquer remboursé" : "Marquer payée"}
      </Button>
    </section>
  );
}

export const PaidOnline = () => (
  <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300" data-testid="text-paid-online">
    <CreditCard className="h-4 w-4" aria-hidden="true" /> Réglée en ligne par carte (Stripe).
  </p>
);
