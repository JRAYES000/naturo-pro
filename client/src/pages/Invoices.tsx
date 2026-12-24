import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Download, FileDown, FileText, Inbox, MoreHorizontal, Plus, Receipt, Send } from "lucide-react";
import { isSettledByCredit, outstandingCents, receiptsIn, receivedCents, refundsDueCents, signedTotalCents } from "@shared/invoice-amounts";
import { yearOf, yearRange } from "@shared/cabinet-period";
import { invoiceClientName } from "@shared/display-name";
import { AppLayout } from "@/components/AppLayout";
import type { EInvoicingStatusData } from "@/components/EInvoicingStatus";
import { EmptyState } from "@/components/EmptyState";
import { FeatureGate } from "@/components/FeatureGate";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { PageHeader } from "@/components/PageHeader";
import { StatBand, StatCell } from "@/components/StatBand";
import { StatusBadge } from "@/components/StatusBadge";
import { OverdueBadge } from "@/components/invoice/OverdueBadge";
import { PaymentFields } from "@/components/invoice/PaymentFields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { fromDateInput, invalidateBilling, toDateInput } from "@/lib/invoicing";
import { formatDateCourteCabinet, formatPrice } from "@/lib/format";
import {
  filtersFromIntent, matchesFilters, NO_FILTERS, statusDisplay, withBalances, type InvoiceRow, type ListedInvoice,
} from "@/lib/invoices-list";
import { apiRequest } from "@/lib/queryClient";
import { consumeIntent } from "@/lib/url-intent";

/** Brouillon : numéro provisoire, le numéro légal est attribué à l'émission. */
const isDraftNumber = (n: string) => n.startsWith("BROUILLON-");
const docLabel = (i: InvoiceRow) => (isDraftNumber(i.number) ? "Brouillon" : i.number);

/** Facture transmise par la plateforme agréée : icône, rouge si échec. */
function EInvoiceMark({ inv }: { inv: InvoiceRow }) {
  if (!inv.einvoiceStatus) return null;
  const label = `Facture électronique : ${inv.einvoiceStatusLabel || inv.einvoiceStatus}`;
  return (
    <span title={label} role="img" aria-label={label} className={`inline-flex ${inv.einvoiceError ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`} data-testid={`icon-einvoice-${inv.id}`}>
      <Send className="h-3.5 w-3.5" aria-hidden="true" />
    </span>
  );
}

function DocTypeBadge({ inv }: { inv: InvoiceRow }) {
  const label = { devis: "Devis", avoir: "Avoir" }[inv.docType || "invoice"];
  return label ? <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs font-semibold text-muted-foreground">{label}</span> : null;
}

/** Statut, et retard ou solde par avoir s'il y a lieu. */
function InvoiceState({ inv }: { inv: ListedInvoice }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 py-1">
      {inv.lateDays > 0
        ? <OverdueBadge days={inv.lateDays} testid={`text-overdue-${inv.id}`} />
        : <StatusBadge {...statusDisplay(inv)} status={inv.status} />}
      {isSettledByCredit(inv, inv.creditedCents) && <span className="text-xs text-muted-foreground">Soldée par avoir</span>}
    </span>
  );
}

const payLabel = (i: InvoiceRow) =>
  i.docType === "avoir" ? "Marquer remboursé" : i.status === "draft" ? "Émettre et marquer payée" : "Marquer payée";
const canConvert = (i: InvoiceRow) => i.docType === "devis" && i.status === "accepted" && !i.convertedInvoiceId;

type RowProps = { inv: ListedInvoice; busy: boolean; onPay: (inv: ListedInvoice) => void; onConvert: (inv: ListedInvoice) => void };

/** L'action du document, s'il en attend une. Sa place reste vide sinon : aucune autre ne la prend. */
function RowAction({ inv, busy, onPay, onConvert }: RowProps) {
  if (canConvert(inv)) {
    return <Button variant="outline" size="sm" disabled={busy} onClick={() => onConvert(inv)} data-testid={`button-convert-${inv.id}`}>Convertir en facture</Button>;
  }
  if (!inv.payable) return null;
  return <Button variant="outline" size="sm" className={inv.status === "draft" ? "w-36 sm:whitespace-normal" : "whitespace-nowrap"} disabled={busy} onClick={() => onPay(inv)} data-testid={`button-mark-paid-${inv.id}`}>{payLabel(inv)}</Button>;
}

function MobileInvoiceCard(props: RowProps) {
  const { inv } = props;
  // Brouillon : l'émission demande une relecture, elle se fait dans la facture.
  const action = inv.status !== "draft" && RowAction(props);
  return (
    <li className="card-naturo relative p-4" data-testid={`card-invoice-${inv.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/app/invoices/${inv.id}`} className="font-bold text-heading after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring" data-testid={`button-open-${inv.id}`}>
            {docLabel(inv)}
          </Link>
          <DocTypeBadge inv={inv} />
          <EInvoiceMark inv={inv} />
        </div>
        <p className="shrink-0 font-bold tabular-nums text-heading">{formatPrice(signedTotalCents(inv))}</p>
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {invoiceClientName(inv) || "Sans nom"} <span className="whitespace-nowrap">· {isDraftNumber(inv.number) ? "non émise" : formatDateCourteCabinet(inv.issueDate)}</span>
      </p>
      <div className="-mb-1 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <InvoiceState inv={inv} />
        <div className="relative z-10 -mr-2 ml-auto flex items-center gap-1">
          {action}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Autres actions, ${docLabel(inv)}`} data-testid={`button-menu-${inv.id}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <a href={`/api/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer" data-testid={`button-pdf-${inv.id}`}><Download /> Ouvrir le PDF</a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={`/app/invoices/${inv.id}`}><FileText /> Ouvrir le document</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </li>
  );
}

/** Mode et date demandés à chaque règlement : le livre des recettes attend les deux. */
function PaymentDialog({ inv, onClose }: { inv: ListedInvoice; onClose: () => void }) {
  const { toast } = useToast();
  const [payment, setPayment] = useState({ method: inv.paymentMethod || "", date: toDateInput(inv.paidAt || Date.now()) });
  const draft = inv.status === "draft";
  const pay = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `/api/invoices/${inv.id}`, {
      status: "paid", paymentMethod: payment.method || null, paidAt: fromDateInput(payment.date) ?? Date.now(),
    })).json(),
    onSuccess: (data: InvoiceRow) => {
      invalidateBilling();
      toast({ title: inv.docType === "avoir" ? "Avoir marqué remboursé" : draft ? `Facture ${data.number} émise et payée` : "Facture marquée payée", variant: "success" });
      onClose();
    },
    onError: (e: Error) => { invalidateBilling(); toast({ title: "Règlement non enregistré", description: e.message, variant: "destructive" }); },
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{payLabel(inv)}</DialogTitle>
          <DialogDescription>
            {docLabel(inv)}{invoiceClientName(inv) ? `, ${invoiceClientName(inv)}` : ""} : {formatPrice(Math.abs(inv.totalCents))}.
            {draft && " La facture reçoit son numéro définitif et ne pourra plus être modifiée."}
            {inv.einvoiceExternalId && inv.docType !== "avoir" && " L'encaissement sera aussi déclaré à la plateforme agréée."}
          </DialogDescription>
        </DialogHeader>
        <PaymentFields method={payment.method} date={payment.date} refund={inv.docType === "avoir"} onChange={(p) => setPayment((v) => ({ ...v, ...p }))} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Annuler</Button>
          <Button onClick={() => pay.mutate()} disabled={pay.isPending} data-testid="button-confirm-payment">{pay.isPending ? "Enregistrement…" : payLabel(inv)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Fichiers comptables d'une année entière, y compris la précédente au moment de déclarer. */
function ExportMenu({ invoices }: { invoices: InvoiceRow[] }) {
  const current = yearOf(Date.now());
  const [year, setYear] = useState(current);
  const first = invoices.reduce((min, i) => Math.min(min, yearOf(i.paidAt ?? i.issueDate), yearOf(i.issueDate)), current);
  const { from, to } = yearRange(year);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" data-testid="button-export-menu"><FileDown /> Exporter</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-72 overflow-y-auto">
        <DropdownMenuLabel>Année à exporter</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(year)} onValueChange={(y) => setYear(Number(y))}>
          {Array.from({ length: Math.min(10, current - first + 1) }, (_, i) => current - i).map((y) => (
            <DropdownMenuRadioItem key={y} value={String(y)} onSelect={(e) => e.preventDefault()} data-testid={`export-year-${y}`}>{y}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={`/api/stats/recettes.csv?from=${from}&to=${to}`} data-testid="button-export-csv"><Download /> Livre des recettes {year} (CSV)</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={`/api/stats/ventes.csv?from=${from}&to=${to}`} data-testid="button-export-ventes"><Download /> Journal des ventes {year} (CSV)</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const STATUS_OPTIONS: Array<[string, string]> = [
  ["all", "Tous statuts"], ["late", "En retard"], ["draft", "Brouillon"], ["issued", "Émise"], ["sent", "Envoyée"], ["paid", "Payée"],
  ["cancelled", "Annulée"], ["accepted", "Devis accepté"], ["refused", "Devis refusé"], ["expired", "Devis expiré"],
];
const TYPE_OPTIONS: Array<[string, string]> = [["all", "Tous types"], ["invoice", "Factures"], ["avoir", "Avoirs"], ["devis", "Devis"]];

function InvoicesPage() {
  const [filters, setFilters] = useState(() => filtersFromIntent(consumeIntent().filter));
  const [paying, setPaying] = useState<ListedInvoice | null>(null);
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const { data: invoices = [], isLoading, error, refetch } = useQuery<InvoiceRow[]>({ queryKey: ["/api/invoices"] });
  const { data: einvoicing } = useQuery<EInvoicingStatusData>({ queryKey: ["/api/einvoicing/status"] });

  const convert = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/invoices/${id}/convert`, {})).json(),
    onSuccess: (created: { id: number }) => {
      toast({ title: "Brouillon de facture créé", description: "Relisez-le puis émettez-le. Le devis est conservé.", variant: "success" });
      navigate(`/app/invoices/${created.id}`);
    },
    onError: (e: Error) => toast({ title: "Conversion impossible", description: e.message, variant: "destructive" }),
    onSettled: invalidateBilling,
  });

  const rows = useMemo(() => withBalances(invoices), [invoices]);
  const filtered = useMemo(() => rows.filter((i) => matchesFilters(i, filters)), [rows, filters]);
  const year = yearOf(Date.now());
  const kpis = useMemo(() => {
    const period = yearRange(year);
    const late = rows.filter((i) => i.lateDays > 0);
    return {
      received: receivedCents(invoices, period),
      paidCount: receiptsIn(invoices, period).filter((i) => i.docType !== "avoir").length,
      outstanding: outstandingCents(invoices),
      refunds: refundsDueCents(invoices),
      lateCount: late.length,
    };
  }, [invoices, rows, year]);
  const isEmpty = !isLoading && !error && invoices.length === 0;
  const isFiltered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const rowProps = { busy: convert.isPending, onPay: setPaying, onConvert: (i: ListedInvoice) => convert.mutate(i.id) };

  return (
    <AppLayout>
      <PageHeader
        title="Factures"
        subtitle="Émettez et suivez vos factures."
        icon={Receipt}
        actions={
          <>
            {!isEmpty && (
              <>
                <Button asChild className="sm:order-last" data-testid="button-new-invoice"><Link href="/app/invoices/new"><Plus /> Nouvelle facture</Link></Button>
                <ExportMenu invoices={invoices} />
              </>
            )}
            {einvoicing?.platform.connected && (
              <Button asChild variant="outline" data-testid="button-received-invoices"><Link href="/app/invoices/received"><Inbox /> Factures reçues</Link></Button>
            )}
          </>
        }
      />

      <HelpNote>
        <p>
          Cette page rassemble <strong>toutes vos factures au même endroit</strong> : ce que vous avez déjà encaissé et ce
          qu'il reste à encaisser.
        </p>
        <div>
          <p className="font-semibold text-foreground mb-2">Ce que vous pouvez faire ici :</p>
          <ul>
            <li><strong>Créer une facture ou un devis</strong> pour une cliente (bouton « Nouvelle facture »).</li>
            <li>La <strong>télécharger en PDF</strong> ou l'<strong>envoyer par e-mail</strong> à votre cliente.</li>
            <li>La <strong>marquer payée</strong> une fois le règlement reçu, avec sa date et son mode.</li>
            <li><strong>Exporter</strong> le livre des recettes et le journal des ventes, année par année.</li>
          </ul>
        </div>
        <HelpTip>« <strong>Brouillon</strong> » : pas encore de numéro, encore modifiable. « <strong>Émise</strong> » ou
          « <strong>Envoyée</strong> » : en attente de règlement. Vos coordonnées viennent de <strong>Paramètres</strong>.</HelpTip>
      </HelpNote>

      {isLoading ? <Loading variant="list" /> : error ? <LoadError what="vos factures" error={error} onRetry={refetch} /> : isEmpty ? (
        <EmptyState
          icon={Receipt}
          title="Aucune facture"
          description="Créez votre première facture, ou activez la facturation automatique des rendez-vous terminés dans Paramètres."
          action={<Button asChild data-testid="button-new-invoice"><Link href="/app/invoices/new"><Plus /> Nouvelle facture</Link></Button>}
          testid="empty-invoices"
        />
      ) : (
        <>
          <StatBand className="mb-6 lg:grid-cols-3">
            <StatCell
              label={`Encaissé en ${year}`}
              value={formatPrice(kpis.received)}
              sub={`${kpis.paidCount} facture${kpis.paidCount > 1 ? "s" : ""} payée${kpis.paidCount > 1 ? "s" : ""}, avoirs déduits`}
              testid="text-kpi-paid"
            />
            <StatCell
              label="En attente"
              value={formatPrice(kpis.outstanding)}
              sub={kpis.refunds ? `reste à régler, toutes années. ${formatPrice(kpis.refunds)} d'avoirs à rembourser` : "reste à régler, toutes années"}
              testid="text-kpi-pending"
            />
            <StatCell
              label="En retard"
              value={kpis.lateCount}
              valueClassName={kpis.lateCount ? "text-destructive" : "text-heading"}
              sub={kpis.lateCount
                ? <button type="button" className="font-semibold text-primary underline tactile:-my-3 tactile:min-h-11" onClick={() => setFilters(filtersFromIntent("retard"))} data-testid="button-show-late">Voir {kpis.lateCount > 1 ? "ces factures" : "cette facture"}</button>
                : "aucune facture"}
              testid="text-kpi-late"
            />
          </StatBand>

          <div className="mb-4 flex flex-wrap gap-3">
            <Input
              placeholder="Rechercher (numéro ou cliente)"
              aria-label="Rechercher une facture par numéro ou par cliente"
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
              className="sm:max-w-xs lg:w-auto lg:flex-1"
              data-testid="input-search-invoices"
            />
            <Select value={filters.status} onValueChange={(status) => setFilters({ ...filters, status })}>
              <SelectTrigger className="min-w-0 flex-1 basis-32 sm:w-44 sm:flex-none" aria-label="Statut" data-testid="select-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>{STATUS_OPTIONS.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={filters.type} onValueChange={(type) => setFilters({ ...filters, type })}>
              <SelectTrigger className="min-w-0 flex-1 basis-32 sm:w-48 sm:flex-none" aria-label="Type de document" data-testid="select-type-filter"><SelectValue /></SelectTrigger>
              <SelectContent>{TYPE_OPTIONS.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
            </Select>
            {isFiltered && <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)} data-testid="button-reset-filters">Tout afficher</Button>}
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={filters.status === "late" ? "Aucune facture en retard" : "Aucun document ne correspond"}
              action={<Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>Voir toutes les factures</Button>}
              testid="empty-invoices"
            />
          ) : (
            <>
              <ul className="grid gap-3 lg:grid-cols-2 xl:hidden">
                {filtered.map((inv) => <MobileInvoiceCard key={inv.id} inv={inv} {...rowProps} />)}
              </ul>

              <div className="card-naturo relative hidden overflow-x-auto p-0 xl:block">
                <table className="table-naturo [&_tbody_td]:px-3 [&_thead_th]:px-3">
                  <thead>
                    <tr>
                      <th>Numéro</th>
                      <th>Date</th>
                      <th>Client</th>
                      <th className="text-right">Total</th>
                      <th>Statut</th>
                      <th><span className="sr-only">Action</span></th>
                      <th className="w-1"><span className="sr-only">PDF</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((inv) => (
                      <tr key={inv.id} data-testid={`row-invoice-${inv.id}`}>
                        <td className="font-bold">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Link href={`/app/invoices/${inv.id}`} className="whitespace-nowrap text-heading hover:underline" data-testid={`button-open-${inv.id}`}>{docLabel(inv)}</Link>
                            <DocTypeBadge inv={inv} />
                            <EInvoiceMark inv={inv} />
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-muted-foreground">{isDraftNumber(inv.number) ? "Non émise" : formatDateCourteCabinet(inv.issueDate)}</td>
                        <td className="min-w-36 break-words">{invoiceClientName(inv) || <span className="text-muted-foreground">Sans nom</span>}</td>
                        <td className="whitespace-nowrap text-right font-bold">{formatPrice(signedTotalCents(inv))}</td>
                        <td><InvoiceState inv={inv} /></td>
                        <td className="!py-1.5 text-right"><RowAction inv={inv} {...rowProps} /></td>
                        <td className="!py-1.5 !pl-0">
                          <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
                            <a href={`/api/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer" title="Ouvrir le PDF" aria-label={`Ouvrir le PDF, ${docLabel(inv)}`} data-testid={`button-pdf-${inv.id}`}><Download /></a>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {paying && <PaymentDialog key={paying.id} inv={paying} onClose={() => setPaying(null)} />}
    </AppLayout>
  );
}

// Écran payant remplacé par un état bloqué explicite pour un compte gratuit, jamais un bouton mort.
export default function InvoicesPageGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="La facturation" description="Création de factures, PDF, envoi par e-mail et suivi des paiements sont réservés à l'abonnement Naturo Pro." />;
  }
  return <InvoicesPage />;
}
