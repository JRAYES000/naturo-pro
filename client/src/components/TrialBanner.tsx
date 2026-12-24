import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { CreditCard, Loader2, Mail, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { useBillingReturn } from "@/lib/billing";
import { SUBSCRIBE_LABEL, useSubscribe } from "@/components/FeatureGate";
import { Notice } from "@/components/Notice";

/** Une page verrouillée (`locked`) porte déjà l'offre au centre de l'écran : le bandeau ne la répète pas. */
export function TrialBanner({ locked = false }: { locked?: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [resending, setResending] = useState(false);
  const { subscribe, pending } = useSubscribe("banniere");
  const activation = useBillingReturn();

  if (!user) return null;

  const isTrial = user.plan === "trial";
  const days = typeof user.daysUntilTrialEnds === "number" ? user.daysUntilTrialEnds : null;
  const left = `${days} jour${(days ?? 0) > 1 ? "s" : ""}`;
  // En contour : le bouton plein de la page reste le geste du jour.
  const subscribeButton = (label: string) => (
    <Button size="sm" variant="outline" className="bg-card" onClick={subscribe} disabled={pending} data-testid="button-activate-trial">
      {pending ? "Redirection…" : label}
    </Button>
  );

  let trialBanner: ReactNode = null;
  // Paiement tout juste fait : ne pas lui proposer de payer à nouveau pendant que l'accès s'ouvre.
  if (activation === "waiting") {
    trialBanner = <Notice className="mb-4" icon={Loader2} spin testid="billing-banner-waiting">Activation en cours…</Notice>;
  } else if (activation === "late") {
    trialBanner = (
      <Notice className="mb-4" tone="warning" testid="billing-banner-late">
        Stripe n'a pas encore confirmé votre abonnement. Rechargez cette page dans quelques minutes, sans payer une seconde fois.
      </Notice>
    );
  } else if (user.plan === "suspended") {
    trialBanner = (
      <Notice className="mb-4" tone="warning" testid="trial-banner-suspended">
        Votre compte est suspendu. Écrivez à l'équipe Naturo Pro pour le rouvrir.
      </Notice>
    );
  } else if (user.plan === "active" && user.subscriptionStatus === "past_due") {
    trialBanner = (
      <Notice
        className="mb-4" icon={CreditCard} tone="warning" testid="billing-banner-past-due"
        action={<Button asChild size="sm" variant="outline" className="bg-card"><Link href="/app/settings?section=compte" data-testid="link-change-card">Changer de carte</Link></Button>}
      >
        Votre dernier paiement a été refusé. Stripe réessaiera : changez de carte, ou voyez avec votre banque, pour garder l'accès.
      </Notice>
    );
  // Lot 1 — essai expiré ou plan gratuit : le compte reste utilisable (socle
  // gratuit, décision 5) ; la bannière l'explique et mène à l'abonnement 19 €.
  } else if ((isTrial && days === 0) || user.plan === "free") {
    trialBanner = locked ? null : (
      <Notice className="mb-4" tone="warning" testid="trial-banner-expired" action={subscribeButton(SUBSCRIBE_LABEL)}>
        {isTrial ? "Votre essai est terminé. " : ""}Compte gratuit : agenda, réservation en ligne et une prestation.
      </Notice>
    );
  } else if (isTrial && days !== null && days <= 3) {
    trialBanner = (
      <Notice className="mb-4" tone="warning" testid="trial-banner-warning" action={subscribeButton("M'abonner")}>
        Plus que {left} d'essai. Abonnez-vous pour garder toutes les fonctionnalités.
      </Notice>
    );
  } else if (isTrial && days !== null) {
    trialBanner = (
      <Notice className="mb-4" icon={Sparkles} testid="trial-banner-info" action={subscribeButton("M'abonner")}>
        Essai gratuit : encore {left}.
      </Notice>
    );
  }

  const address = user.pendingEmail || user.email;
  async function resend() {
    setResending(true);
    try {
      const r = await (await apiRequest("POST", "/api/auth/resend-verification")).json();
      if (r.alreadyVerified) {
        await queryClient.invalidateQueries({ queryKey: SESSION_KEY });
        toast({ title: "Votre adresse est déjà confirmée", variant: "success" });
      } else {
        toast({ title: "E-mail envoyé", description: `Ouvrez le message reçu à ${address}. Pensez aux indésirables.` });
      }
    } catch (e: any) {
      toast({ title: "E-mail non envoyé", description: e?.message || "Réessayez dans quelques minutes.", variant: "destructive" });
    } finally {
      setResending(false);
    }
  }

  return (
    <>
      {trialBanner}
      {(!user.emailVerifiedAt || user.pendingEmail) && (
        <Notice
          className="mb-4"
          icon={Mail}
          tone="warning"
          testid="email-verify-banner"
          action={
            <Button size="sm" variant="outline" className="bg-card" onClick={resend} disabled={resending} data-testid="button-resend-verification-banner">
              {resending ? "Envoi…" : "Renvoyer le lien"}
            </Button>
          }
        >
          Confirmez votre adresse : ouvrez le lien envoyé à {address}.{" "}
          <Link href="/app/settings?section=compte" className="underline underline-offset-2" data-testid="link-fix-email">Corriger l'adresse</Link>
        </Notice>
      )}
    </>
  );
}
