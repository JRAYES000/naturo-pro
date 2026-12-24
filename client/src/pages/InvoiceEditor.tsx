import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import {
  Ban, Download, FileCode2, FileMinus2, FileX2, Link2, Mail, MoreHorizontal, Pencil, Receipt, Save, Stamp, Trash2, Undo2,
} from "lucide-react";
import type { Client, Invoice, InvoiceItem } from "@shared/schema";
import { canMarkPaid, isSettledByCredit, overdueDays, remainingCents } from "@shared/invoice-amounts";
import { AppLayout } from "@/components/AppLayout";
import { ClientCombobox } from "@/components/ClientCombobox";
import type { EInvoicingStatusData } from "@/components/EInvoicingStatus";
import { EmptyState } from "@/components/EmptyState";
import { FeatureGate } from "@/components/FeatureGate";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { PageHeader } from "@/components/PageHeader";
import { SaveBar } from "@/components/SaveBar";
import { StatusBadge } from "@/components/StatusBadge";
import {
  ComplianceCard, EInvoiceCard, MarkPaidCard, PaidOnline, PublicLinkCard, type ComplianceIssue,
} from "@/components/invoice/InvoiceCards";
import {
  InvoiceClientForm, InvoiceClientView, clientDisplayName, type InvoiceClientFields,
} from "@/components/invoice/InvoiceClient";
import { InvoiceLinesEditor, InvoiceLinesView } from "@/components/invoice/InvoiceLines";
import { OverdueBadge } from "@/components/invoice/OverdueBadge";
import { PaymentFields } from "@/components/invoice/PaymentFields";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useLocked } from "@/hooks/use-locked";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { fromDateInput, invalidateBilling, toDateInput, type ClientKind } from "@/lib/invoicing";
import { formatDateCabinet, formatPrice } from "@/lib/format";
import { checkLines, draftTotals, newLine, vatFor, type DraftLine, type LineKind, type LineProblem } from "@/lib/invoice-draft";
import { statusDisplay } from "@/lib/invoices-list";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { consumeIntent } from "@/lib/url-intent";

interface InvoiceDetail extends Invoice {
  items: InvoiceItem[];
  credited?: { id: number; number: string; issueDate: number; status: string } | null;
  /** Cumul des avoirs émis sur cette facture. */
  creditedCents: number;
  creditNotes: Array<{ id: number; number: string; status: string; totalCents: number }>;
  compliance?: ComplianceIssue[];
  publicUrl?: string | null;
  convertedInvoice?: { id: number; number: string; status: string } | null;
}

interface Form extends InvoiceClientFields {
  serviceDate: string;
  dueDate: string;
  notes: string;
  lines: DraftLine[];
  paymentMethod: string;
  paidAt: string;
}

const EMPTY_FORM: Form = {
  clientType: "particulier", clientCompanyName: "", clientCompanyId: "", clientVatNumber: "", clientFirstName: "", clientLastName: "",
  clientEmail: "", clientAddress: "", clientPostalCode: "", clientCity: "", serviceDate: "", dueDate: "", notes: "",
  lines: [newLine("Consultation")], paymentMethod: "", paidAt: "",
};

function formOf(inv: InvoiceDetail): Form {
  return {
    clientType: (inv.clientType as ClientKind) || "particulier",
    clientCompanyName: inv.clientCompanyName || "",
    clientCompanyId: inv.clientSiret || inv.clientSiren || "",
    clientVatNumber: inv.clientVatNumber || "",
    clientFirstName: inv.clientFirstName || "",
    clientLastName: inv.clientLastName || "",
    clientEmail: inv.clientEmail || "",
    clientAddress: inv.clientAddress || "",
    clientPostalCode: inv.clientPostalCode || "",
    clientCity: inv.clientCity || "",
    serviceDate: toDateInput(inv.serviceDate),
    dueDate: toDateInput(inv.dueDate),
    notes: inv.notes || "",
    lines: inv.items.length
      ? inv.items.map((it) => ({ description: it.description, quantity: it.quantity, unitPriceCents: it.unitPriceCents, kind: (it.kind as LineKind) || "service" }))
      : [newLine()],
    paymentMethod: inv.paymentMethod || "",
    paidAt: toDateInput(inv.paidAt),
  };
}

/** Coordonnées reprises de la fiche. Une cliente professionnelle apporte sa raison sociale et ses numéros. */
function clientFieldsOf(c: Client): InvoiceClientFields {
  const pro = ["entreprise", "association", "public"].includes(c.clientType || "");
  return {
    clientType: pro ? (c.clientType as ClientKind) : "particulier",
    clientCompanyName: (pro && c.companyName) || "",
    clientCompanyId: (pro && c.companySiret) || "",
    clientVatNumber: (pro && c.companyVatNumber) || "",
    clientFirstName: c.firstName || "",
    clientLastName: c.lastName || "",
    clientEmail: c.email || "",
    clientAddress: c.address || "",
    clientPostalCode: c.postalCode || "",
    clientCity: c.city || "",
  };
}

/** Barre du total collée en bas : un champ atteint au clavier ne passe pas dessous. */
const KEEP_ABOVE_BAR = "[&_button]:scroll-mb-28 [&_input]:scroll-mb-28 [&_textarea]:scroll-mb-28";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Réessayez dans un instant.");

/** Facture d'un rendez-vous : créée par le serveur, qui rend celle qui existe déjà le cas échéant. */
function FromAppointment({ appointmentId }: { appointmentId: string }) {
  const [, navigate] = useLocation();
  const { data, error, refetch } = useQuery<{ id: number }>({
    queryKey: ["/api/invoices/from-appointment", appointmentId],
    queryFn: async () => (await apiRequest("POST", `/api/invoices/from-appointment/${appointmentId}`, {})).json(),
    gcTime: 0,
  });
  useEffect(() => {
    if (!data?.id) return;
    invalidateBilling();
    navigate(`/app/invoices/${data.id}`, { replace: true });
  }, [data, navigate]);
  return <AppLayout>{error ? <LoadError what="la facture de ce rendez-vous" error={error} onRetry={refetch} /> : <Loading variant="inline" />}</AppLayout>;
}

function InvoiceEditor({ id }: { id: number | null }) {
  const isNew = id === null;
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const confirm = useConfirm();
  const copy = useCopy();

  const { data: invoice, error, isLoading, refetch } = useQuery<InvoiceDetail>({ queryKey: ["/api/invoices", id], enabled: !isNew });
  const { data: clients = [] } = useQuery<Client[]>({ queryKey: ["/api/clients"], enabled: isNew });
  const { data: einvoicing } = useQuery<EInvoicingStatusData>({ queryKey: ["/api/einvoicing/status"] });
  // Régime de TVA d'un brouillon, et paiement en ligne si la praticienne a branché Stripe.
  const { data: profile } = useQuery<{ user: { hasStripeSecretKey?: boolean; billingVatEnabled?: boolean; billingVatRate?: number } }>({ queryKey: ["/api/profile"] });
  const stripeReady = !!profile?.user.hasStripeSecretKey;

  const [newDocType, setNewDocType] = useState<"invoice" | "devis">("invoice");
  const [clientId, setClientId] = useState<number | null>(null);
  const [intentClient] = useState(() => (isNew ? consumeIntent().client : null));
  // La saisie en cours, ou rien : un rechargement du document ne l'écrase jamais.
  const [edited, setEdited] = useState<Form | null>(null);
  const [problem, setProblem] = useState<LineProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const saved = useMemo(() => (invoice ? formOf(invoice) : EMPTY_FORM), [invoice]);
  const form = edited ?? saved;
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(saved);
  const change = (patch: Partial<Form>) => {
    if (patch.lines) setProblem(null);
    setEdited((v) => ({ ...(v ?? saved), ...patch }));
  };
  useUnsavedGuard(dirty);

  useEffect(() => {
    const c = intentClient && clients.find((x) => x.id === intentClient);
    if (!c) return;
    setClientId(c.id);
    setEdited((v) => v ?? { ...EMPTY_FORM, ...clientFieldsOf(c) });
  }, [intentClient, clients]);

  if (!isNew && isLoading) return <AppLayout><Loading variant="inline" /></AppLayout>;
  if (!isNew && !invoice) {
    const missing = (error as { status?: number } | null)?.status === 404;
    return (
      <AppLayout>
        <PageHeader title={missing ? "Facture introuvable" : "Facture"} icon={Receipt} backTo={{ href: "/app/invoices", label: "Factures" }} />
        {missing
          ? <EmptyState icon={FileX2} title="Ce document n'existe pas ou a été supprimé" action={<Button asChild variant="outline"><Link href="/app/invoices">Voir toutes les factures</Link></Button>} />
          : <LoadError what="cette facture" error={error} onRetry={refetch} />}
      </AppLayout>
    );
  }

  const status = invoice?.status ?? "draft";
  const docType = isNew ? newDocType : invoice!.docType || "invoice";
  const isDevis = docType === "devis";
  const isAvoir = docType === "avoir";
  const isDraft = !isNew && status === "draft";
  // Une fois émis, le client et les lignes sont figés : le PDF détenu par la cliente fait foi.
  const isLocked = !isNew && !isDraft;
  const isAwaiting = status === "issued" || status === "sent";
  const transmitted = !!invoice?.einvoiceExternalId;
  const quoteAccepted = isDevis && status === "accepted";
  /** Notes et échéance imprimées sur un document que la plateforme détient, ou que la cliente a signé. */
  const frozen = transmitted || quoteAccepted || !!invoice?.quoteSignerName;
  const credited = invoice?.creditedCents ?? 0;
  const noun = isDevis ? "devis" : isAvoir ? "avoir" : "facture";
  const theDoc = isDevis ? "le devis" : isAvoir ? "l'avoir" : "la facture";
  const thisDoc = isDevis ? "ce devis" : isAvoir ? "cet avoir" : "cette facture";

  const vat = vatFor(invoice, profile?.user);
  const totals = isLocked
    ? { subtotalCents: invoice!.subtotalCents, vatCents: invoice!.vatCents, totalCents: invoice!.totalCents, vatEnabled: !!invoice!.vatEnabled, vatRate: invoice!.vatRate }
    : draftTotals(form.lines, vat ?? { vatEnabled: false, vatRate: 0 });
  const prepaid = (!isDevis && !isAvoir && invoice?.prepaidCents) || 0;
  const remaining = remainingCents({ totalCents: totals.totalCents, prepaidCents: prepaid }, credited);
  const showsRemaining = (isDraft || isAwaiting) && (prepaid > 0 || credited > 0);
  const lateDays = invoice ? overdueDays(invoice, credited) : 0;

  /** Une action à la fois, son échec toujours dit, et le document relu : l'envoi a pu l'émettre avant d'échouer. */
  async function run(name: string, failure: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(name);
    try {
      await work();
    } catch (e) {
      toast({ title: failure, description: errorText(e), variant: "destructive" });
    } finally {
      invalidateBilling();
      setBusy(null);
    }
  }

  /** Lignes prêtes à partir. Sinon, l'erreur s'affiche sous le champ, qui vient au milieu de l'écran, curseur dedans. */
  function linesReady(): boolean {
    const found = checkLines(form.lines).problem;
    setProblem(found);
    if (found) {
      const field = document.getElementById(`line-${found.index}-${found.field}`);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
    }
    return !found;
  }

  function content() {
    const pro = form.clientType !== "particulier";
    return {
      clientType: form.clientType,
      clientCompanyName: (pro && form.clientCompanyName) || null,
      clientCompanyId: (pro && form.clientCompanyId) || null,
      clientVatNumber: (pro && form.clientVatNumber) || null,
      clientFirstName: form.clientFirstName,
      clientLastName: form.clientLastName,
      clientEmail: form.clientEmail.trim(),
      clientAddress: form.clientAddress || null,
      clientPostalCode: form.clientPostalCode || null,
      clientCity: form.clientCity || null,
      serviceDate: fromDateInput(form.serviceDate),
      dueDate: fromDateInput(form.dueDate),
      notes: form.notes || null,
      items: checkLines(form.lines).items,
    };
  }
  const payment = () => (isDevis || isAvoir ? {} : { paymentMethod: form.paymentMethod || null, paidAt: fromDateInput(form.paidAt) });
  /** Ce qui reste ouvert sur un document émis. */
  const printed = () => (frozen ? {} : { dueDate: fromDateInput(form.dueDate), notes: form.notes || null });
  const tracking = () => ({
    ...printed(),
    ...(status === "paid" ? { paymentMethod: form.paymentMethod || null, paidAt: fromDateInput(form.paidAt) } : {}),
  });

  async function patch(body: Record<string, unknown>): Promise<InvoiceDetail> {
    const data = await (await apiRequest("PATCH", `/api/invoices/${id}`, body)).json();
    queryClient.setQueryData<InvoiceDetail>(["/api/invoices", id], (old) => (old ? { ...old, ...data } : old));
    setEdited(null);
    return data;
  }

  /** Avant d'émettre, d'envoyer, de partager ou de convertir : ce qui part est toujours ce qui est affiché. */
  async function saveEdits() {
    if (!isDraft && !dirty) return;
    try {
      await patch(isDraft ? { ...content(), ...payment() } : tracking());
    } catch (e) {
      throw new Error(`Votre saisie n'a pas pu être enregistrée, rien n'est parti : ${errorText(e)}`);
    }
  }

  function save() {
    if (!isLocked && !linesReady()) return;
    void run("save", "Enregistrement impossible", async () => {
      if (isNew) {
        const created = await (await apiRequest("POST", "/api/invoices", { ...content(), clientId, docType })).json();
        setEdited(null);
        toast({
          title: isDevis ? "Devis créé" : "Brouillon créé",
          description: isDevis ? created.number : "Relisez-le puis émettez-le : il recevra alors son numéro définitif.",
          variant: "success",
        });
        navigate(`/app/invoices/${created.id}`, { replace: true });
      } else if (isDraft) {
        await patch({ ...content(), ...payment() });
        toast({ title: "Enregistré", variant: "success" });
      } else {
        await patch(tracking());
        toast({ title: "Enregistré", variant: "success" });
      }
    });
  }

  const recipient = clientDisplayName(form);
  const summary = `${theDoc} de ${formatPrice(totals.totalCents)}${recipient ? ` pour ${recipient}` : ""}`;

  async function issue(paid: boolean) {
    if (!linesReady()) return;
    if (!(await confirm({
      title: `Émettre ${summary}${paid ? " et la marquer payée" : ""} ?`,
      description: `${isAvoir ? "Il" : "Elle"} reçoit son numéro définitif et ne pourra plus être ${isAvoir ? "modifié" : "modifiée : une correction passera par un avoir"}.`,
      confirmLabel: paid ? "Émettre et marquer payée" : "Émettre",
    }))) return;
    void run("issue", "Émission impossible", async () => {
      // Payée : contenu, numéro et règlement dans la même requête.
      const issued = paid
        ? await patch({ ...content(), status: "paid", paymentMethod: form.paymentMethod || null, paidAt: fromDateInput(form.paidAt) ?? Date.now() })
        : await saveEdits().then(async () => (await apiRequest("POST", `/api/invoices/${id}/issue`, {})).json());
      toast({ title: isAvoir ? "Avoir émis" : issued.status === "paid" ? "Facture émise et payée" : "Facture émise", description: `Numéro ${issued.number}`, variant: "success" });
    });
  }

  async function send() {
    if (isDraft && !linesReady()) return;
    if (isDraft && !isDevis && !(await confirm({
      title: `Émettre et envoyer ${summary} ?`,
      description: `Envoi à ${form.clientEmail}. L'envoi émet le document : il reçoit son numéro définitif et ne pourra plus être modifié.`,
      confirmLabel: "Émettre et envoyer",
    }))) return;
    void run("send", "Envoi impossible", async () => {
      await saveEdits();
      await apiRequest("POST", `/api/invoices/${id}/send`, {});
      toast({ title: "E-mail envoyé", description: `À ${form.clientEmail}, avec le PDF en pièce jointe.`, variant: "success" });
    });
  }

  function share() {
    if (isDraft && !linesReady()) return;
    void run("share", "Lien indisponible", async () => {
      await saveEdits();
      const { url, payable } = await (await apiRequest("POST", `/api/invoices/${id}/share-link`, {})).json();
      await copy(url, "Lien copié", isDevis
        ? "La cliente peut y lire le devis et l'accepter en ligne."
        : payable ? "La cliente peut y lire la facture et la régler par carte." : "La cliente peut y lire et télécharger le document.");
    });
  }

  function convert() {
    if (isDraft && !linesReady()) return;
    void run("convert", "Conversion impossible", async () => {
      await saveEdits();
      const created = await (await apiRequest("POST", `/api/invoices/${id}/convert`, {})).json();
      toast({
        title: created.alreadyConverted ? "Facture déjà créée pour ce devis" : "Brouillon de facture créé",
        description: "Relisez-la puis émettez-la. Le devis est conservé.",
        variant: "success",
      });
      navigate(`/app/invoices/${created.id}`);
    });
  }

  /** L'aperçu d'un brouillon montre la saisie en cours. L'onglet s'ouvre avant l'enregistrement, sinon le navigateur le bloque. */
  function previewPdf() {
    if (!linesReady()) return;
    const tab = window.open("", "_blank");
    void run("pdf", "Aperçu impossible", async () => {
      try {
        await saveEdits();
      } catch (e) {
        tab?.close();
        throw e;
      }
      const url = `/api/invoices/${id}/pdf`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
    });
  }

  function createAvoir() {
    void run("avoir", "Avoir impossible", async () => {
      const created = await (await apiRequest("POST", `/api/invoices/${id}/avoir`, {})).json();
      toast({ title: created.alreadyExists ? "Un avoir est déjà en brouillon" : "Avoir créé en brouillon", description: "Ajustez les lignes si l'avoir est partiel, puis émettez-le.", variant: "success" });
      navigate(`/app/invoices/${created.id}`);
    });
  }

  function markPaid(p: { paymentMethod: string | null; paidAt: number }) {
    void run("paid", "Règlement non enregistré", async () => {
      await patch({ status: "paid", ...p, ...printed() });
      toast({ title: isAvoir ? "Avoir marqué remboursé" : "Facture marquée payée", description: `Au ${formatDateCabinet(p.paidAt)}, dans votre livre des recettes.`, variant: "success" });
    });
  }

  async function changeStatus(next: string, ask: { title: string; description: string; confirmLabel: string; destructive?: boolean } | null, done: string) {
    if (next === status || (ask && !(await confirm(ask)))) return;
    void run("status", "Changement impossible", async () => {
      if (isDraft) await saveEdits();
      await patch({ status: next, ...(dirty && !isDraft ? printed() : {}) });
      toast({ title: done, variant: "success" });
    });
  }
  const unpay = () => changeStatus(invoice!.sentAt ? "sent" : "issued", {
    title: isAvoir ? "Annuler le remboursement ?" : "Annuler le règlement ?",
    description: `${isAvoir ? "L'avoir" : "La facture"} redevient à ${isAvoir ? "rembourser" : "régler"} et sort de votre livre des recettes. La date et le mode sont effacés.${invoice!.onlinePaymentSessionId ? " Le paiement par carte, lui, reste encaissé chez Stripe." : ""}`,
    confirmLabel: isAvoir ? "Annuler le remboursement" : "Annuler le règlement",
    destructive: true,
  }, isAvoir ? "Remboursement annulé" : "Règlement annulé");
  /** Accord donné en ligne : « En attente » ou « Refusé » l'efface pour de bon, une annulation le garde. */
  const signed = invoice?.quoteSignerName ? {
    title: "Effacer l'accord de la cliente ?",
    description: `Le nom de ${invoice.quoteSignerName} et la date de sa signature seront perdus.`,
    confirmLabel: "Effacer l'accord",
    destructive: true,
  } : null;
  const cancelDoc = () => changeStatus("cancelled", {
    title: `Annuler ${thisDoc} ?`,
    description: isDevis
      ? "La cliente ne pourra plus l'accepter."
      : isAvoir ? "Il ne viendra plus en déduction de la facture."
        : "Elle sort de votre chiffre d'affaires et son PDF porte la mention « Annulée ». Si votre cliente l'a déjà reçue, créez plutôt un avoir.",
    confirmLabel: `Annuler ${theDoc}`,
    destructive: true,
  }, isDevis ? "Devis annulé" : isAvoir ? "Avoir annulé" : "Facture annulée");
  const reopenQuote = () => changeStatus("draft", {
    title: "Modifier ce devis ?",
    description: "Il repasse en brouillon. Votre cliente ne pourra pas accepter la version qu'elle a déjà sous les yeux : prévenez-la, puis renvoyez-le.",
    confirmLabel: "Modifier le devis",
  }, "Devis repassé en brouillon");

  async function remove() {
    if (!(await confirm({
      title: `Supprimer ce ${isDevis ? "devis" : "brouillon"} ?`,
      description: isDevis ? "Il disparaît de votre liste." : "Il n'a pas été émis : sa suppression ne laisse aucune trace comptable.",
      confirmLabel: "Supprimer",
      destructive: true,
    }))) return;
    void run("delete", "Suppression impossible", async () => {
      await apiRequest("DELETE", `/api/invoices/${id}`);
      setEdited(null);
      toast({ title: isDevis ? "Devis supprimé" : "Brouillon supprimé", variant: "success" });
      navigate("/app/invoices");
    });
  }

  /** « Facture (brouillon) » : le titre dit déjà le statut. */
  const titledDraft = isDraft && !isDevis;
  const title = isNew
    ? (isDevis ? "Nouveau devis" : "Nouvelle facture")
    : titledDraft ? (isAvoir ? "Avoir (brouillon)" : "Facture (brouillon)")
      : `${isAvoir ? "Avoir" : isDevis ? "Devis" : "Facture"} ${invoice!.number}`;
  const canConvert = isDevis && !isNew && !["refused", "cancelled"].includes(status);
  const converted = invoice?.convertedInvoice?.status !== "cancelled" ? invoice?.convertedInvoice : null;
  const canCredit = docType === "invoice" && isLocked && status !== "cancelled" && credited < totals.totalCents;
  const canCancel = isLocked && !isDevis && status !== "cancelled" && !transmitted;
  const canReopenQuote = isDevis && !converted && ["sent", "refused", "expired"].includes(status);
  const hasMenu = isDraft || (isLocked && (!isDevis || canReopenQuote));
  const noEmail = !isNew && status !== "cancelled" && !form.clientEmail.trim();
  const sendIsMain = isDevis && isDraft;

  /** Ce qu'on attend d'une facture émise : en tête de colonne. */
  const settlement = isAwaiting && !isDevis && (canMarkPaid(invoice!, credited, invoice!.credited?.status) ? (
    <MarkPaidCard
      refund={isAvoir}
      transmitted={transmitted && !isAvoir}
      busy={!!busy}
      hint={isAvoir ? undefined : stripeReady
        ? "Votre cliente peut régler par carte depuis l'e-mail ou le lien : la facture passe alors seule en « Payée »."
        : "Pour proposer le règlement par carte, ajoutez votre clé Stripe dans Paramètres."}
      onConfirm={markPaid}
    />
  ) : isAvoir && (
    <section className="card-naturo" data-testid="text-no-refund">
      <h2 className="mb-2 text-lg">Rien à rembourser</h2>
      <p className="text-sm">La facture n° {invoice!.credited?.number} n'est pas réglée : cet avoir se déduit de ce qu'elle reste devoir.</p>
    </section>
  ));
  /** Réponse à un devis, notée à la main. En tête tant qu'elle est attendue. */
  const quoteReply = isDevis && !isNew && !converted && (
    <section className="card-naturo">
      <h2 className="text-lg">Réponse de la cliente</h2>
      <p className="mb-3 text-sm text-muted-foreground">À noter si elle vous a répondu de vive voix ou par e-mail.</p>
      <div className="flex flex-wrap gap-2">
        {([["sent", "En attente"], ["accepted", "Accepté"], ["refused", "Refusé"], ["cancelled", "Annulé"]] as const).map(([s, label]) => (
          <Button
            key={s}
            variant={status === s ? "secondary" : "outline"}
            aria-pressed={status === s}
            disabled={!!busy}
            onClick={() => (s === "cancelled" ? cancelDoc() : changeStatus(s, s === "accepted" ? null : signed, `Devis : ${label.toLowerCase()}`))}
            data-testid={`button-status-${s}`}
          >
            {label}
          </Button>
        ))}
      </div>
    </section>
  );

  return (
    <AppLayout>
      <PageHeader
        title={title}
        subtitle={titledDraft ? "Le numéro définitif sera attribué à l'émission." : undefined}
        icon={Receipt}
        backTo={{ href: "/app/invoices", label: "Factures" }}
        actions={!isNew && (
          <>
            {titledDraft && (
              <Button className="max-sm:px-3" onClick={() => issue(false)} disabled={!!busy} data-testid="button-issue"><Stamp /> Émettre</Button>
            )}
            {canConvert && (converted ? (
              <Button asChild variant="outline" data-testid="link-converted-invoice">
                <Link href={`/app/invoices/${converted.id}`}><Receipt /> Voir la facture</Link>
              </Button>
            ) : (
              <Button variant={quoteAccepted ? "default" : "outline"} onClick={convert} disabled={!!busy} data-testid="button-convert-devis">
                {busy === "convert" ? "Conversion…" : "Convertir en facture"}
              </Button>
            ))}
            {status !== "cancelled" && (
              <Button variant={sendIsMain ? "default" : "outline"} className="max-sm:px-3" onClick={send} disabled={!!busy || noEmail} data-testid="button-send-email">
                <Mail /> {busy === "send" ? "Envoi…" : invoice!.sentAt ? <span>Renvoyer<span className="max-sm:hidden"> {theDoc}</span></span> : "Envoyer"}
              </Button>
            )}
            {(isDevis ? status !== "cancelled" : isLocked) && (
              <Button variant="outline" className="max-sm:px-3" onClick={share} disabled={!!busy} aria-label="Copier le lien" data-testid="button-share-link">
                <Link2 /><span className="sm:hidden">Lien</span><span className="max-sm:hidden">Copier le lien</span>
              </Button>
            )}
            {isDraft ? (
              <Button variant="outline" className="max-sm:px-3" onClick={previewPdf} disabled={!!busy} data-testid="button-download-pdf"><Download /> PDF</Button>
            ) : (
              <Button asChild variant="outline" className="max-sm:px-3">
                <a href={`/api/invoices/${id}/pdf`} target="_blank" rel="noreferrer" data-testid="button-download-pdf"><Download /> PDF</a>
              </Button>
            )}
            {hasMenu && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Autres actions" data-testid="button-invoice-menu"><MoreHorizontal /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={16} className="w-72">
                  {isLocked && !isDevis && (
                    <DropdownMenuItem asChild>
                      <a href={`/api/invoices/${id}/facturx.xml`} data-testid="button-download-xml"><FileCode2 /> Fichier pour logiciel comptable (XML)</a>
                    </DropdownMenuItem>
                  )}
                  {canCredit && <DropdownMenuItem onSelect={createAvoir} data-testid="button-create-avoir"><FileMinus2 /> Créer un avoir</DropdownMenuItem>}
                  {canReopenQuote && <DropdownMenuItem onSelect={reopenQuote} data-testid="button-reopen-quote"><Pencil /> Modifier le devis</DropdownMenuItem>}
                  {isLocked && !isDevis && status === "paid" && (
                    <DropdownMenuItem onSelect={unpay} data-testid="button-unpay"><Undo2 /> {isAvoir ? "Annuler le remboursement" : "Annuler le règlement"}</DropdownMenuItem>
                  )}
                  {canCancel && (
                    <DropdownMenuItem onSelect={cancelDoc} className="text-destructive focus:text-destructive" data-testid="button-cancel-invoice">
                      <Ban /> Annuler {theDoc}
                    </DropdownMenuItem>
                  )}
                  {isDraft && (
                    <DropdownMenuItem onSelect={remove} className="text-destructive focus:text-destructive" data-testid="button-delete">
                      <Trash2 /> Supprimer le {isDevis ? "devis" : "brouillon"}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        )}
      />

      {!isNew && (!titledDraft || noEmail) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground" data-testid="text-invoice-summary">
          {!titledDraft && <StatusBadge {...statusDisplay({ docType, status })} status={status} />}
          <OverdueBadge days={lateDays} testid="text-overdue" />
          {isSettledByCredit(invoice!, credited) && <span className="font-semibold text-foreground">Soldée par avoir</span>}
          {isAwaiting && docType === "invoice" && remaining > 0 && <span><strong className="text-foreground">{formatPrice(remaining)}</strong> à régler</span>}
          {noEmail && <span>{isDraft ? "Ajoutez l'e-mail de la cliente pour envoyer." : `Pas d'e-mail sur ${thisDoc} : copiez le lien ou téléchargez le PDF.`}</span>}
        </div>
      )}

      {isNew && (
        <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Type de document" data-testid="toggle-doc-type">
          {(["invoice", "devis"] as const).map((t) => (
            <Button key={t} type="button" variant={newDocType === t ? "secondary" : "outline"} aria-pressed={newDocType === t} onClick={() => setNewDocType(t)} data-testid={`button-doctype-${t}`}>
              {t === "invoice" ? "Facture" : "Devis"}
            </Button>
          ))}
          {isDevis && <p className="text-sm text-muted-foreground">Un devis ne compte pas dans votre chiffre d'affaires. Vous le convertirez en facture en un clic.</p>}
        </div>
      )}

      {isDevis && isLocked && (
        <p className="mb-4 text-sm" data-testid="text-quote-decision">
          {status === "accepted" && <>Accepté{invoice!.quoteDecidedAt ? ` le ${formatDateCabinet(invoice!.quoteDecidedAt)}` : ""}{invoice!.quoteSignerName ? ` en ligne par ${invoice!.quoteSignerName} (bon pour accord)` : ""}. Ce devis est une pièce à garder : il ne se modifie plus.</>}
          {status === "refused" && <>Refusé{invoice!.quoteDecidedAt ? ` le ${formatDateCabinet(invoice!.quoteDecidedAt)}` : ""}{invoice!.quoteDecisionNote ? ` : « ${invoice!.quoteDecisionNote} »` : "."}</>}
          {status === "expired" && "Sa date de validité est passée."}
          {status === "sent" && "Votre cliente peut l'accepter en ligne. Pour changer son contenu, ouvrez le menu « Autres actions », puis « Modifier le devis »."}
        </p>
      )}

      {invoice?.credited && (
        <p className="mb-4 text-sm" data-testid="banner-avoir">
          Avoir sur la facture{" "}
          <Link href={`/app/invoices/${invoice.credited.id}`} className="font-semibold text-primary underline">n° {invoice.credited.number}</Link>{" "}
          du {formatDateCabinet(invoice.credited.issueDate)}. Il vient en déduction de votre chiffre d'affaires.
        </p>
      )}
      {!!invoice?.creditNotes?.length && (
        <p className="mb-4 text-sm" data-testid="text-credit-notes">
          {invoice.creditNotes.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ", "}
              <Link href={`/app/invoices/${c.id}`} className="font-semibold text-primary underline">
                {c.status === "draft" ? "Avoir en brouillon" : `Avoir n° ${c.number}`}
              </Link>{" "}
              de {formatPrice(Math.abs(c.totalCents))}{c.status === "cancelled" ? " (annulé)" : ""}
            </span>
          ))}
        </p>
      )}

      {/* Téléphone : une seule pile, où les notes d'un document émis passent après le règlement et les dates. */}
      <div className={`grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6 ${isLocked ? (dirty ? "pb-24" : "") : KEEP_ABOVE_BAR}`}>
        <div className="contents lg:col-span-2 lg:block lg:space-y-4">
          <section className="card-naturo">
            <h2 className="mb-3 text-lg">Client</h2>
            {isNew && clients.length > 0 && (
              <div className="mb-4 space-y-1.5">
                <Label htmlFor="invoice-client">Reprendre une fiche cliente</Label>
                <ClientCombobox
                  id="invoice-client"
                  clients={clients}
                  value={clientId ? String(clientId) : ""}
                  emptyLabel="Aucune fiche"
                  onChange={(v) => {
                    const c = clients.find((x) => String(x.id) === v);
                    setClientId(c?.id ?? null);
                    if (c) change(clientFieldsOf(c));
                  }}
                />
              </div>
            )}
            {isLocked ? <InvoiceClientView value={form} /> : <InvoiceClientForm value={form} onChange={change} />}
          </section>

          <section className="card-naturo">
            <h2 className="mb-3 text-lg">Lignes</h2>
            {isLocked
              ? <InvoiceLinesView lines={form.lines} />
              : <InvoiceLinesEditor lines={form.lines} onChange={(lines) => change({ lines })} problem={problem} />}
            <dl className="ml-auto mt-4 space-y-1 border-t pt-4 text-sm tabular-nums sm:w-80">
              {totals.vatEnabled && (
                <>
                  <div className="flex justify-between gap-4"><dt>Total HT</dt><dd className="font-semibold">{formatPrice(totals.subtotalCents)}</dd></div>
                  <div className="flex justify-between gap-4 text-muted-foreground"><dt>TVA ({(totals.vatRate / 100).toLocaleString("fr-FR")} %)</dt><dd>{formatPrice(totals.vatCents)}</dd></div>
                </>
              )}
              <div className="flex justify-between gap-4 text-base font-bold">
                <dt>{isAvoir ? "Total de l'avoir" : totals.vatEnabled ? "Total TTC" : "Total"}</dt>
                <dd className="text-heading" data-testid="text-total">{vat ? formatPrice(totals.totalCents) : "…"}</dd>
              </div>
              {showsRemaining && (
                <>
                  {prepaid > 0 && <div className="flex justify-between gap-4 text-muted-foreground"><dt>Déjà réglé</dt><dd>−{formatPrice(prepaid)}</dd></div>}
                  {credited > 0 && <div className="flex justify-between gap-4 text-muted-foreground"><dt>Avoir</dt><dd>−{formatPrice(credited)}</dd></div>}
                  <div className="flex justify-between gap-4 text-base font-bold"><dt>Reste à régler</dt><dd data-testid="text-remaining">{formatPrice(remaining)}</dd></div>
                </>
              )}
            </dl>
            {vat && !totals.vatEnabled && <p className="mt-2 text-right text-xs text-muted-foreground">TVA non applicable, art. 293 B du CGI</p>}
            {isDraft && prepaid > 0 && remaining === 0 && (
              <p className="mt-2 text-right text-sm text-muted-foreground">Séance déjà réglée : la facture sera marquée payée dès son émission.</p>
            )}
          </section>

          <section className={`card-naturo ${isLocked ? "max-lg:order-last" : ""}`}>
            <h2 id="invoice-notes" className="mb-3 text-lg">Notes</h2>
            <Textarea aria-labelledby="invoice-notes" aria-describedby="invoice-notes-help" value={form.notes} onChange={(e) => change({ notes: e.target.value })} rows={3} maxLength={5000} disabled={frozen} placeholder="Message à la cliente, référence de commande…" data-testid="input-notes" />
            <p id="invoice-notes-help" className="mt-1.5 text-xs text-muted-foreground">
              {transmitted
                ? "Facture transmise à la plateforme agréée : ses notes et son échéance ne changent plus."
                : frozen ? "Votre cliente a donné son accord : les notes et la validité ne changent plus."
                : `Imprimées sur ${theDoc}${isLocked ? ". Après une modification, renvoyez le PDF à votre cliente." : " et reprises dans l'e-mail."}`}
            </p>
          </section>
        </div>

        <div className="contents lg:block lg:space-y-4">
          {settlement}
          {status === "sent" && quoteReply}
          <section className="card-naturo space-y-3">
            <h2 className="text-lg">Dates</h2>
            <div>
              <p className="text-sm font-medium">Date d'émission</p>
              <p className="py-1 text-sm text-muted-foreground" data-testid="text-issue-date">
                {isNew || (isDraft && !isDevis) ? "Fixée le jour de l'émission" : formatDateCabinet(invoice!.issueDate)}
              </p>
            </div>
            {!isDevis && (isLocked ? (
              invoice!.serviceDate && (
                <div>
                  <p className="text-sm font-medium">Date de la prestation</p>
                  <p className="py-1 text-sm text-muted-foreground">{formatDateCabinet(invoice!.serviceDate)}</p>
                </div>
              )
            ) : (
              <Field label="Date de la prestation" help="Mention obligatoire si elle diffère de la date d'émission.">
                <Input type="date" value={form.serviceDate} onChange={(e) => change({ serviceDate: e.target.value })} data-testid="input-service-date" />
              </Field>
            ))}
            {!isAvoir && (
              <Field label={isDevis ? "Valable jusqu'au" : "Échéance"} optional={!isDevis} help={isDevis ? undefined : `Imprimée sur la facture.${form.dueDate || !isAwaiting ? "" : " Sans échéance, elle est dite en retard 30 jours après son émission."}`}>
                <Input type="date" value={form.dueDate} onChange={(e) => change({ dueDate: e.target.value })} disabled={frozen} data-testid="input-due-date" />
              </Field>
            )}
          </section>

          {!isNew && !isDevis && invoice!.compliance && <ComplianceCard issues={invoice!.compliance} />}
          {isLocked && !isDevis && (
            <EInvoiceCard invoice={invoice!} canTransmit={!!einvoicing?.platform.connected && form.clientType === "entreprise"} />
          )}

          {isDraft && docType === "invoice" && (
            <section className="card-naturo space-y-3">
              <h2 className="text-lg">Déjà payée ?</h2>
              <p className="text-sm text-muted-foreground">Indiquez le mode et la date, puis émettez-la directement comme payée.</p>
              <PaymentFields
                method={form.paymentMethod}
                date={form.paidAt}
                onChange={(p) => change({ ...(p.method !== undefined && { paymentMethod: p.method }), ...(p.date !== undefined && { paidAt: p.date }) })}
              />
              <Button variant="outline" onClick={() => issue(true)} disabled={!!busy} className="w-full" data-testid="button-issue-paid">Émettre et marquer payée</Button>
            </section>
          )}
          {status === "paid" && !isDevis && (
            <section className="card-naturo space-y-3">
              <h2 className="text-lg">{isAvoir ? "Remboursement" : "Règlement"}</h2>
              {invoice!.onlinePaymentSessionId && <PaidOnline />}
              <PaymentFields
                method={form.paymentMethod}
                date={form.paidAt}
                refund={isAvoir}
                onChange={(p) => change({ ...(p.method !== undefined && { paymentMethod: p.method }), ...(p.date && { paidAt: p.date }) })}
              />
            </section>
          )}

          {status !== "sent" && quoteReply}

          {invoice?.publicUrl && status !== "cancelled" && (
            <PublicLinkCard
              url={invoice.publicUrl}
              text={isDevis ? "La cliente y lit le devis et l'accepte en ligne."
                : stripeReady && remaining > 0 && isAwaiting ? "La cliente y lit la facture et la règle par carte."
                  : "La cliente y lit et télécharge le document."}
            />
          )}
        </div>
      </div>

      {isLocked ? (
        <SaveBar
          dirty={dirty}
          saving={busy === "save"}
          canSave={!busy && (status !== "paid" || !!form.paidAt)}
          onSave={save}
          onDiscard={() => setEdited(null)}
        />
      ) : (
        <div className="sticky bottom-0 z-30 -mx-4 mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-background px-4 py-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0" data-testid="bar-invoice-draft">
          <p className="mr-auto text-sm text-muted-foreground">
            Total {noun} <span className="block text-xl font-bold tabular-nums text-heading">{vat ? formatPrice(totals.totalCents) : "…"}</span>
          </p>
          {dirty && !isNew && (
            <Button variant="ghost" onClick={() => { setEdited(null); setProblem(null); }} disabled={!!busy} data-testid="button-discard-changes"><Undo2 /> Annuler</Button>
          )}
          <Button variant={isNew ? "default" : "outline"} onClick={save} disabled={!!busy || (!isNew && !dirty)} data-testid="button-save">
            <Save /> {busy === "save" ? "Enregistrement…" : isNew ? (isDevis ? "Créer le devis" : "Créer le brouillon") : dirty ? "Enregistrer" : "Enregistré"}
          </Button>
        </div>
      )}
    </AppLayout>
  );
}

// Écran payant remplacé par un état bloqué explicite pour un compte gratuit, jamais un bouton mort.
export default function InvoiceEditorPage() {
  const locked = useLocked();
  const [, params] = useRoute("/app/invoices/:id");
  const param = params?.id ?? "new";
  const [fromAppointment] = useState(() => new URLSearchParams(window.location.search).get("fromAppointment"));
  if (locked) {
    return <FeatureGate feature="La facturation" description="Création de factures, PDF, envoi par e-mail et suivi des paiements sont réservés à l'abonnement Naturo Pro." />;
  }
  if (param === "new" && fromAppointment) return <FromAppointment appointmentId={fromAppointment} />;
  const id = param === "new" ? null : Number(param);
  // `key` : passer du brouillon au document créé repart d'une page vierge.
  return <InvoiceEditor key={param} id={id} />;
}
