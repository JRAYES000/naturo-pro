import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { AlertTriangle, CreditCard, Loader2, Mail, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { useBillingReturn } from "@/lib/billing";
import { SUBSCRIBE_LABEL, useSubscribe } from "@/components/FeatureGate";

const TONES = {
  warning: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100",
  info: "border-primary/25 bg-accent/10 text-heading",
};

/** Message d'un bandeau, bouton à droite ; sur téléphone le bouton passe dessous, sur toute la largeur. */
function Banner({ icon: Icon, tone, action, children, testid, spin = false }: {
  icon: LucideIcon; tone: keyof typeof TONES; action?: ReactNode; children: ReactNode; testid: string; spin?: boolean;
}) {
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 ${TONES[tone]}`} data-testid={testid} role={spin ? "status" : undefined}>
      <p className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5 text-sm font-semibold">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${spin ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      </p>
      {action}
    </div>
  );
}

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
  const subscribeButton = (label: string, variant: "default" | "outline") => (
    <Button size="sm" variant={variant} className={`w-full sm:w-auto ${variant === "outline" ? "bg-card" : ""}`} onClick={subscribe} disabled={pending} data-testid="button-activate-trial">
      {pending ? "Redirection…" : label}
    </Button>
  );

  let trialBanner: ReactNode = null;
  // Paiement tout juste fait : ne pas lui proposer de payer à nouveau pendant que l'accès s'ouvre.
  if (activation === "waiting") {
    trialBanner = <Banner icon={Loader2} spin tone="info" testid="billing-banner-waiting">Activation en cours…</Banner>;
  } else if (activation === "late") {
    trialBanner = (
      <Banner icon={AlertTriangle} tone="warning" testid="billing-banner-late">
        Stripe n'a pas encore confirmé votre abonnement. Rechargez cette page dans quelques minutes, sans payer une seconde fois.
      </Banner>
    );
  } else if (user.plan === "suspended") {
    trialBanner = (
      <Banner icon={AlertTriangle} tone="warning" testid="trial-banner-suspended">
        Votre compte est suspendu. Écrivez à l'équipe Naturo Pro pour le rouvrir.
      </Banner>
    );
  } else if (user.plan === "active" && user.subscriptionStatus === "past_due") {
    trialBanner = (
      <Banner icon={CreditCard} tone="warning" testid="billing-banner-past-due">
        Votre dernier paiement a été refusé. Stripe réessaiera : vérifiez votre carte avec votre banque pour garder l'accès.
      </Banner>
    );
  // Lot 1 — essai expiré ou plan gratuit : le compte reste utilisable (socle
  // gratuit, décision 5) ; la bannière l'explique et mène à l'abonnement 19 €.
  } else if ((isTrial && days === 0) || user.plan === "free") {
    trialBanner = locked ? null : (
      <Banner icon={AlertTriangle} tone="warning" testid="trial-banner-expired" action={subscribeButton(SUBSCRIBE_LABEL, "default")}>
        {isTrial ? "Votre essai est terminé. " : ""}Compte gratuit : agenda, réservation en ligne et une prestation.
      </Banner>
    );
  } else if (isTrial && days !== null && days <= 3) {
    trialBanner = (
      <Banner icon={AlertTriangle} tone="warning" testid="trial-banner-warning" action={subscribeButton("M'abonner", "default")}>
        Plus que {left} d'essai. Abonnez-vous pour garder toutes les fonctionnalités.
      </Banner>
    );
  } else if (isTrial && days !== null) {
    trialBanner = (
      <Banner icon={Sparkles} tone="info" testid="trial-banner-info" action={subscribeButton("M'abonner", "outline")}>
        Essai gratuit : encore {left}.
      </Banner>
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
        <Banner
          icon={Mail}
          tone="warning"
          testid="email-verify-banner"
          action={
            <Button size="sm" variant="outline" className="w-full bg-card sm:w-auto" onClick={resend} disabled={resending} data-testid="button-resend-verification-banner">
              {resending ? "Envoi…" : "Renvoyer le lien"}
            </Button>
          }
        >
          Confirmez votre adresse : ouvrez le lien envoyé à {address}.{" "}
          <Link href="/app/settings?section=compte" className="underline underline-offset-2" data-testid="link-fix-email">Corriger l'adresse</Link>
        </Banner>
      )}
    </>
  );
}
