/**
 * client/src/components/FeatureGate.tsx — état bloqué explicite (Lot 1, action 7)
 *
 * Affiché à la place d'un écran payant quand le compte n'a pas l'accès complet
 * (essai expiré, plan gratuit). Jamais d'erreur technique, jamais d'écran vide,
 * jamais de bouton sans effet : un message clair + le chemin vers l'abonnement.
 *
 * <FeatureGate />        → pleine page (dans AppLayout), pour les écrans payants.
 * <FeatureGateInline />  → encart, pour un bloc payant dans un écran gratuit
 *                          (ex. champs santé de la fiche client).
 */

import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Lock } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, subNavForRoute } from "@/components/SubNav";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { BILLING_KEY } from "@/lib/billing";
import { useAuth } from "@/lib/auth";

export const SUBSCRIBE_LABEL = "Passer à Naturo\u00a0Pro (19\u00a0€/mois)";

/**
 * Démarre la souscription : trace le clic (analytics, action 9) puis redirige
 * vers Stripe Checkout. Si les clés plateforme ne sont pas configurées (501),
 * on l'explique au lieu de laisser un bouton mort.
 */
export function useSubscribe(source: string) {
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  const subscribe = async () => {
    setPending(true);
    try {
      await apiRequest("POST", "/api/billing/track", { event: "subscribe_click", source }).catch(() => {});
      const res = await apiRequest("POST", "/api/billing/create-checkout-session");
      const data = await res.json();
      if (data?.url) window.location.href = data.url;
    } catch (e: any) {
      if (e?.code === "ALREADY_SUBSCRIBED") {
        // Payée dans un autre onglet, ou confirmation arrivée entre-temps : l'écran se met à jour.
        await queryClient.invalidateQueries({ queryKey: SESSION_KEY });
        await queryClient.invalidateQueries({ queryKey: BILLING_KEY });
        toast({ title: "Votre abonnement est déjà actif", description: "Toutes les fonctions sont ouvertes.", variant: "success" });
        return;
      }
      toast({
        title: e?.status === 501 ? "Abonnement bientôt disponible" : "Abonnement impossible pour l'instant",
        description: e?.message || "Le paiement en ligne n'est pas encore ouvert. Réessayez plus tard.",
        variant: e?.status === 501 ? "default" : "destructive",
      });
    } finally {
      setPending(false);
    }
  };
  return { subscribe, pending };
}

export function FeatureGate({ feature, description }: { feature: string; description?: string }) {
  const [location] = useLocation();
  const source = feature.toLowerCase().replace(/\s+/g, "-").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const { subscribe, pending } = useSubscribe(source);
  const subNav = subNavForRoute(location);
  const suspended = useAuth().user?.plan === "suspended";
  useEffect(() => {
    void apiRequest("POST", "/api/billing/track", { event: "paid_screen_viewed", source }).catch(() => {});
  }, [source]);
  return (
    <AppLayout locked>
      {subNav && <SubNav {...subNav} />}
      <div className="card-naturo mx-auto mt-4 max-w-xl px-6 py-10 text-center" data-testid={`feature-gate-${source}`}>
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-secondary text-primary">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="text-2xl">{feature}</h1>
        <p className="mx-auto mb-6 mt-2 max-w-[52ch] text-muted-foreground">
          {suspended
            ? "Votre compte est suspendu. Écrivez à l'équipe Naturo Pro pour le rouvrir."
            : description || "Cette fonctionnalité fait partie de l'abonnement Naturo Pro : 19 €/mois, sans engagement."}
        </p>
        <div className="flex flex-col items-stretch justify-center gap-2 sm:flex-row sm:items-center">
          {!suspended && (
            <Button onClick={subscribe} disabled={pending} size="lg" data-testid="button-subscribe">
              {pending ? "Redirection…" : SUBSCRIBE_LABEL}
            </Button>
          )}
          <Button asChild variant="outline" size="lg"><Link href="/app/agenda">Ouvrir mon agenda</Link></Button>
        </div>
        <p className="mx-auto mt-6 max-w-[52ch] text-sm text-muted-foreground">
          Votre compte gratuit garde l'agenda, la page de réservation, une prestation et les coordonnées de vos clientes.
        </p>
      </div>
    </AppLayout>
  );
}

export function FeatureGateInline({ title, description, source }: { title: string; description: string; source: string }) {
  const { subscribe, pending } = useSubscribe(source);
  const suspended = useAuth().user?.plan === "suspended";
  return (
    <div
      className="rounded-lg border border-dashed border-primary/40 bg-secondary/40 px-4 py-5 text-center"
      data-testid={`feature-gate-inline-${source}`}
    >
      <p className="mb-1 flex items-center justify-center gap-2 text-sm font-bold text-primary">
        <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
        {title}
      </p>
      <p className="mx-auto mb-3 max-w-[52ch] text-sm text-muted-foreground">{description}</p>
      {!suspended && (
        <Button size="sm" variant="outline" className="bg-card" onClick={subscribe} disabled={pending} data-testid="button-subscribe-inline">
          {pending ? "Redirection…" : SUBSCRIBE_LABEL}
        </Button>
      )}
    </div>
  );
}
