/**
 * Factures fournisseurs reçues par la plateforme agréée (Super PDP).
 * La réception électronique est obligatoire depuis le 1er septembre 2026.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Inbox, Download } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { PA_LIST_URL } from "@/components/EInvoicingStatus";
import { EmptyState } from "@/components/EmptyState";
import { HelpNote } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { FeatureGate } from "@/components/FeatureGate";

interface Received {
  id: number;
  receivedAt: string;
  number: string | null;
  issueDate: string | null;
  sellerName: string | null;
  total: string | null;
  currency: string;
  status: string | null;
}

function money(v: string | null, currency: string) {
  if (v == null) return "—";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("fr-FR", { style: "currency", currency: currency || "EUR" }) : v;
}

function day(v: string | null) {
  return v ? new Date(v).toLocaleDateString("fr-FR") : "—";
}

function ReceivedInvoicesPage() {
  const { data, isLoading, error, refetch } = useQuery<{ connected: boolean; invoices: Received[] }>({
    queryKey: ["/api/einvoicing/received"],
  });

  return (
    <AppLayout>
      <PageHeader
        title="Factures reçues"
        subtitle="Les factures électroniques de vos fournisseurs."
        icon={Inbox}
        backTo={{ href: "/app/invoices", label: "Factures" }}
      />
      <HelpNote title="Comment ces factures arrivent-elles ici ?">
        <p>
          Par votre <strong>plateforme agréée</strong> : le service agréé par l'État qui reçoit les factures de vos
          fournisseurs. La vôtre est <strong>Super PDP</strong>, à relier dans Paramètres.
        </p>
        <p>
          <a href={PA_LIST_URL} target="_blank" rel="noreferrer" className="font-semibold text-primary underline">
            La liste officielle des plateformes agréées (impots.gouv.fr)
          </a>
        </p>
      </HelpNote>
      {isLoading ? (
        <Loading variant="list" />
      ) : error ? (
        <LoadError what="vos factures reçues" error={error} onRetry={refetch} />
      ) : !data?.connected ? (
        <EmptyState
          icon={Inbox}
          title="Aucune plateforme connectée"
          description="Reliez votre compte Super PDP dans Paramètres pour recevoir ici les factures de vos fournisseurs."
          action={<Button asChild><Link href="/app/settings?section=facturation">Ouvrir Paramètres</Link></Button>}
          testid="empty-received-not-connected"
        />
      ) : data.invoices.length === 0 ? (
        <EmptyState icon={Inbox} title="Aucune facture reçue" description="Les factures de vos fournisseurs apparaîtront ici." testid="empty-received" />
      ) : (
        <div className="card-naturo overflow-x-auto p-0">
          <table className="table-naturo">
            <thead>
              <tr>
                <th>Reçue le</th>
                <th>Fournisseur</th>
                <th>Numéro</th>
                <th>Date</th>
                <th className="text-right">Montant</th>
                <th className="w-1"><span className="sr-only">Fichier</span></th>
              </tr>
            </thead>
            <tbody>
              {data.invoices.map((i) => (
                <tr key={i.id} data-testid={`row-received-${i.id}`}>
                  <td className="text-muted-foreground">{day(i.receivedAt)}</td>
                  <td className="font-semibold">{i.sellerName || "—"}</td>
                  <td>{i.number || "—"}</td>
                  <td className="text-muted-foreground">{day(i.issueDate)}</td>
                  <td className="text-right font-bold">{money(i.total, i.currency)}</td>
                  <td>
                    <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
                      <a href={`/api/einvoicing/received/${i.id}/file`} title="Télécharger la facture" aria-label={`Télécharger la facture${i.sellerName ? ` de ${i.sellerName}` : ""}`} data-testid={`button-received-download-${i.id}`}><Download /></a>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppLayout>
  );
}

export default function ReceivedInvoicesGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="La facture électronique" description="La réception et la transmission des factures électroniques sont réservées à l'abonnement Naturo Pro." />;
  }
  return <ReceivedInvoicesPage />;
}
