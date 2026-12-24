/** Abonnement : formule, dates, souscription, résiliation et reprise. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { LoadError } from "@/components/LoadError";
import { Skeleton } from "@/components/ui/skeleton";
import { SUBSCRIBE_LABEL, useSubscribe } from "@/components/FeatureGate";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { BILLING_KEY, type BillingStatus } from "@/lib/billing";
import { formatDateCabinet } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";

const FREE_KEEPS = "Le compte gratuit garde l'agenda, la page de réservation, une prestation et les coordonnées de vos clientes.";

export function SubscriptionCard() {
  const { user } = useAuth();
  const { data, error, refetch } = useQuery<BillingStatus>({ queryKey: BILLING_KEY });
  if (error) return <LoadError what="votre abonnement" error={error} onRetry={refetch} />;
  return (
    <SettingsCard icon={CreditCard} title="Abonnement" testid="card-subscription">
      {!data || !user ? <Skeleton className="h-16 w-full" /> : <SubscriptionState status={data} />}
    </SettingsCard>
  );
}

function SubscriptionState({ status }: { status: BillingStatus }) {
  const { user } = useAuth();
  const plan = status.user.plan;
  if (plan === "suspended") {
    return <p className="text-sm" data-testid="text-plan">Votre compte est suspendu. Écrivez à l'équipe Naturo Pro pour le rouvrir.</p>;
  }
  if (plan === "active") {
    return status.subscription ? <Subscribed subscription={status.subscription} /> : (
      <div className="space-y-1 text-sm">
        <p className="font-semibold" data-testid="text-plan">Accès complet</p>
        <p className="text-muted-foreground">Il a été ouvert par l'équipe Naturo Pro : aucun abonnement par carte n'est en cours, rien n'est prélevé.</p>
      </div>
    );
  }
  const trial = status.user.hasFullAccess;
  const days = user?.daysUntilTrialEnds ?? 0;
  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        <p className="font-semibold" data-testid="text-plan">
          {trial ? `Essai gratuit : encore ${days} jour${days > 1 ? "s" : ""}` : "Compte gratuit"}
        </p>
        <p className="max-w-[75ch] text-muted-foreground">
          {trial && user?.trialEndsAt ? `Il se termine le ${formatDateCabinet(user.trialEndsAt)}, puis votre compte passe en gratuit. ` : ""}
          {FREE_KEEPS}
        </p>
      </div>
      {status.subscription && <PortalButton />}
      {status.checkoutAvailable ? <Subscribe firstChargeAt={status.firstChargeAt} /> : (
        <p className="text-sm" data-testid="text-checkout-unavailable">
          L'abonnement en ligne n'est pas encore ouvert. Pour l'activer, écrivez à l'équipe Naturo Pro.
        </p>
      )}
    </div>
  );
}

function Subscribe({ firstChargeAt }: { firstChargeAt: number | null }) {
  const { subscribe, pending } = useSubscribe("parametres");
  return (
    <div className="space-y-2">
      <Button onClick={subscribe} disabled={pending} data-testid="button-subscribe-settings">
        {pending ? "Redirection…" : SUBSCRIBE_LABEL}
      </Button>
      <p className="text-sm text-muted-foreground" data-testid="text-first-charge">
        {firstChargeAt ? `Premier prélèvement le ${formatDateCabinet(firstChargeAt)}, à la fin de votre essai.` : "19 € débités aujourd'hui, puis chaque mois."}
        {" "}Vous pouvez résilier ici à tout moment.
      </p>
    </div>
  );
}

/** Page de Stripe où changer de carte et retrouver ses factures. */
function PortalButton({ urgent = false }: { urgent?: boolean }) {
  const { toast } = useToast();
  const portal = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/billing/portal")).json() as Promise<{ url: string }>,
    onSuccess: ({ url }) => { window.location.href = url; },
    onError: (e: any) => toast({ title: "Page de paiement indisponible", description: e.message, variant: "destructive" }),
  });
  return (
    <Button variant={urgent ? "default" : "outline"} onClick={() => portal.mutate()} disabled={portal.isPending} data-testid="button-billing-portal">
      <CreditCard aria-hidden="true" /> {portal.isPending ? "Ouverture…" : "Carte et factures"}
    </Button>
  );
}

function Subscribed({ subscription: s }: { subscription: NonNullable<BillingStatus["subscription"]> }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const change = useMutation({
    mutationFn: async (action: "cancel" | "resume") =>
      (await apiRequest("POST", `/api/billing/${action}`)).json() as Promise<{ endsAt: number | null }>,
    onSuccess: (r) => {
      queryClient.setQueryData<BillingStatus>(BILLING_KEY, (old) =>
        old?.subscription ? { ...old, subscription: { ...old.subscription, endsAt: r.endsAt } } : old);
      toast(r.endsAt
        ? { title: "Abonnement résilié", description: `Vous gardez l'accès complet jusqu'au ${formatDateCabinet(r.endsAt)}.` }
        : { title: "Abonnement repris", variant: "success" });
    },
    onError: (e: any) => toast({ title: "Demande non enregistrée", description: e.message, variant: "destructive" }),
  });

  const cancel = async () => {
    const until = s.periodEndsAt ? `jusqu'au ${formatDateCabinet(s.periodEndsAt)}` : "jusqu'à la fin de la période déjà payée";
    if (await confirm({
      title: "Résilier votre abonnement ?",
      description: `Vous gardez l'accès complet ${until}. Ensuite, votre compte passe en gratuit et vos données restent en place.`,
      confirmLabel: "Résilier",
      cancelLabel: "Garder mon abonnement",
      destructive: true,
    })) change.mutate("cancel");
  };

  const detail = s.endsAt
    ? `Résilié : vous gardez l'accès complet jusqu'au ${formatDateCabinet(s.endsAt)}, sans nouveau prélèvement.`
    : s.status === "past_due"
      ? "Votre dernier paiement a été refusé. Stripe réessaiera : changez de carte ici, ou voyez avec votre banque, pour garder l'accès."
      : !s.periodEndsAt
        ? "Stripe ne répond pas pour le moment : la date du prochain prélèvement s'affichera plus tard."
        : `${s.status === "trialing" ? "Premier" : "Prochain"} prélèvement de 19 € le ${formatDateCabinet(s.periodEndsAt)}.`;
  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        <p className="font-semibold" data-testid="text-plan">Naturo Pro, 19 € par mois</p>
        <p className="max-w-[75ch] text-muted-foreground" data-testid="text-subscription-detail">{detail}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {s.endsAt && (
          <Button onClick={() => change.mutate("resume")} disabled={change.isPending} data-testid="button-resume-subscription">Reprendre mon abonnement</Button>
        )}
        <PortalButton urgent={!s.endsAt && s.status === "past_due"} />
        {!s.endsAt && (
          <Button variant="outline" onClick={cancel} disabled={change.isPending} data-testid="button-cancel-subscription">Résilier</Button>
        )}
      </div>
    </div>
  );
}
