/**
 * Retour du paiement Stripe : l'adresse porte `?billing=success&session_id=…` ou `?billing=cancel`.
 * L'activation peut prendre quelques secondes : on la suit jusqu'à la voir, sans rechargement.
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { readBillingReturn, withoutBillingReturn } from "@/lib/billing-return";

export const BILLING_KEY = ["/api/billing/status"];

export type BillingStatus = {
  user: { plan: string; hasFullAccess: boolean };
  /** Paiement par carte ouvert sur ce serveur. */
  checkoutAvailable: boolean;
  /** Date du premier prélèvement si elle s'abonne maintenant ; `null` : tout de suite. */
  firstChargeAt: number | null;
  subscription: { status: string | null; periodEndsAt: number | null; endsAt: number | null } | null;
};

const POLL_MS = 2_000;
const GIVE_UP_MS = 30_000;

type Activation = { state: "waiting" | "active" | "late"; sessionId: string | null; since: number };
// Dans le cache et non dans le composant : le suivi continue quand elle change de page.
const ACTIVATION_KEY = ["billing-activation"];

async function checkActivation(): Promise<Activation> {
  const current = queryClient.getQueryData<Activation>(ACTIVATION_KEY)!;
  let active = false;
  let sessionId = current.sessionId;
  try {
    if (sessionId) {
      active = (await (await apiRequest("POST", "/api/billing/confirm", { sessionId })).json()).active;
      sessionId = null; // une fois suffit : ensuite, le webhook fait foi
    } else {
      active = (await (await apiRequest("GET", BILLING_KEY[0])).json()).user.plan === "active";
    }
  } catch {
    // Stripe ou réseau en retard : le prochain passage relit l'état du compte.
    sessionId = null;
  }
  const late = Date.now() - current.since > GIVE_UP_MS;
  return { ...current, sessionId, state: active ? "active" : late ? "late" : "waiting" };
}

/** À appeler dans le bandeau, présent sur toutes les pages. Rend l'état de l'activation en cours. */
export function useBillingReturn(): "waiting" | "late" | null {
  const { toast } = useToast();
  const { data, refetch } = useQuery<Activation>({
    queryKey: ACTIVATION_KEY,
    queryFn: checkActivation,
    enabled: (q) => q.state.data?.state === "waiting",
    refetchInterval: (q) => (q.state.data?.state === "waiting" ? POLL_MS : false),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  useEffect(() => {
    const back = readBillingReturn(window.location.search);
    if (!back) return;
    const { pathname, search, hash } = window.location;
    window.history.replaceState(window.history.state, "", pathname + withoutBillingReturn(search) + hash);
    if (back.kind === "cancel") {
      toast({ title: "Paiement abandonné", description: "Rien n'a été débité. Vous pouvez vous abonner quand vous voulez." });
      return;
    }
    queryClient.setQueryData<Activation>(ACTIVATION_KEY, { state: "waiting", sessionId: back.sessionId, since: Date.now() });
    void refetch();
  }, [refetch, toast]);

  const state = data?.state;
  useEffect(() => {
    if (state !== "active") return;
    queryClient.removeQueries({ queryKey: ACTIVATION_KEY });
    void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
    void queryClient.invalidateQueries({ queryKey: BILLING_KEY });
    toast({ title: "Abonnement activé", description: "Toutes les fonctions sont ouvertes. Merci.", variant: "success" });
  }, [state, toast]);

  return state === "waiting" || state === "late" ? state : null;
}
