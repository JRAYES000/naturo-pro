import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, Mail, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SUBSCRIBE_LABEL, useSubscribe } from "@/components/FeatureGate";

const TONES = {
  warning: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100",
  info: "border-primary/25 bg-accent/10 text-heading",
};

/** Message d'un bandeau, bouton à droite ; sur téléphone le bouton passe dessous, sur toute la largeur. */
function Banner({ icon: Icon, tone, action, children, testid }: {
  icon: LucideIcon; tone: keyof typeof TONES; action?: ReactNode; children: ReactNode; testid: string;
}) {
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 ${TONES[tone]}`} data-testid={testid}>
      <p className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5 text-sm font-semibold">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{children}</span>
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
  // Lot 1 — essai expiré ou plan gratuit : le compte reste utilisable (socle
  // gratuit, décision 5) ; la bannière l'explique et mène à l'abonnement 19 €.
  if ((isTrial && days === 0) || user.plan === "free") {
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

  async function resend() {
    setResending(true);
    try {
      await apiRequest("POST", "/api/auth/resend-verification");
      toast({ title: "E-mail envoyé", description: "Vérifiez votre boîte de réception." });
    } catch (e: any) {
      toast({ title: "E-mail non envoyé", description: e?.message || "Réessayez dans quelques minutes.", variant: "destructive" });
    } finally {
      setResending(false);
    }
  }

  return (
    <>
      {trialBanner}
      {!user.emailVerifiedAt && (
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
          Confirmez votre adresse e-mail pour sécuriser votre compte.
        </Banner>
      )}
    </>
  );
}
