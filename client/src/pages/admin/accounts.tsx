/** Ce que la liste des comptes et la fiche d'un compte partagent. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Shield, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { LoadError } from "@/components/LoadError";
import { StatusBadge } from "@/components/StatusBadge";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { formatDateCabinet, plural } from "@/lib/format";
import { planStatus } from "@/lib/status";
import type { ApiError } from "@/lib/api-error";

export type AdminUser = {
  id: number;
  email: string;
  name: string;
  slug: string;
  plan?: string;
  trialEndsAt?: number | null;
  stripeSubscriptionId?: string | null;
  isDemo?: boolean;
  emailVerifiedAt?: number | null;
  onboardingCompletedAt?: number | null;
  createdAt: number;
  _stats: { appointments: number; clients: number; invoices: number };
};

const DAY_MS = 86_400_000;

/** « 2 rendez-vous », « 1 cliente », « 6 factures ». */
export const activity = ({ _stats: s }: AdminUser) => [
  plural(s.appointments, "rendez-vous", "rendez-vous"), plural(s.clients, "cliente"), plural(s.invoices, "facture"),
];

export function PlanBadge({ user }: { user: AdminUser }) {
  return <StatusBadge domain="plan" status={planStatus(user.plan, user.trialEndsAt)} />;
}

/** « 12 jours restants », « Sans date de fin » ; rien hors essai en cours. */
export function trialNote(u: AdminUser): string | null {
  if (planStatus(u.plan, u.trialEndsAt) !== "trial") return null;
  if (!u.trialEndsAt) return "Sans date de fin";
  const days = Math.ceil((u.trialEndsAt - Date.now()) / DAY_MS);
  return days > 1 ? `${days} jours restants` : "Dernier jour";
}

/** Même règle que le serveur : pas d'essai à prolonger pour une abonnée, une suspendue ou un essai sans fin. */
export const canExtendTrial = (u: AdminUser) => u.plan === "free" || (u.plan === "trial" && !!u.trialEndsAt);

export function AdminLoadError({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => unknown }) {
  const { status } = error as ApiError;
  if (status === 404) return (
    <EmptyState
      icon={UserX}
      title="Ce compte n'existe pas ou a été supprimé"
      action={<Button asChild variant="outline"><Link href="/admin/users">Revenir aux comptes</Link></Button>}
    />
  );
  if (status !== 403) return <LoadError what={what} error={error} onRetry={onRetry} />;
  return (
    <EmptyState
      icon={Shield}
      title="Page réservée à l'administration"
      description="Votre compte n'y a pas accès."
      action={<Button asChild variant="outline"><Link href="/app">Revenir au tableau de bord</Link></Button>}
    />
  );
}

/** Actions sur un compte, chacune confirmée avec ce qu'elle change vraiment. */
export function useAccountActions() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const onError = (e: Error) => toast({ title: "Action impossible", description: e.message, variant: "destructive" });

  const update = useMutation({
    mutationFn: async ({ method, path, body }: { method: string; path: string; body: unknown; done: string }) => {
      await apiRequest(method, `/api/admin/users/${path}`, body);
    },
    onSuccess: (_data, { done }) => {
      void qc.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: done, variant: "success" });
    },
    onError,
  });

  const enter = useMutation({
    mutationFn: async (id: number) => { await apiRequest("POST", `/api/admin/users/${id}/impersonate`, {}); },
    onSuccess: () => {
      window.location.hash = "#/app";
      window.location.reload();
    },
    onError,
  });

  return {
    pending: update.isPending || enter.isPending,

    save: (u: AdminUser, body: Record<string, unknown>) =>
      update.mutate({ method: "PATCH", path: String(u.id), body, done: "Compte mis à jour" }),

    extendTrial: async (u: AdminUser, days: number) => {
      const running = planStatus(u.plan, u.trialEndsAt) === "trial";
      const end = (running ? u.trialEndsAt! : Date.now()) + days * DAY_MS;
      if (await confirm({
        title: running ? `Prolonger l'essai de ${days} jours ?` : `Offrir un essai de ${days} jours ?`,
        description: `${u.name} aura toutes les fonctions jusqu'au ${formatDateCabinet(end)}.`,
        confirmLabel: running ? "Prolonger l'essai" : "Offrir l'essai",
      })) update.mutate({ method: "POST", path: `${u.id}/extend-trial`, body: { days }, done: `Essai ouvert jusqu'au ${formatDateCabinet(end)}` });
    },

    activate: async (u: AdminUser) => {
      if (await confirm({
        title: "Passer ce compte en abonnée ?",
        description: `${u.name} aura toutes les fonctions, sans date de fin et sans rien payer : aucun abonnement n'est créé dans Stripe.`,
        confirmLabel: "Passer en abonnée",
      })) update.mutate({ method: "PATCH", path: String(u.id), body: { plan: "active" }, done: "Compte passé en abonnée" });
    },

    suspend: async (u: AdminUser) => {
      if (await confirm({
        title: "Suspendre ce compte ?",
        description: `${u.name} n'aura plus que les fonctions du compte gratuit : agenda, page de réservation, coordonnées des clientes. Ses données sont gardées.`
          + (u.stripeSubscriptionId ? " Son abonnement continue d'être prélevé : résiliez-le aussi dans Stripe." : ""),
        confirmLabel: "Suspendre",
        destructive: true,
      })) update.mutate({ method: "PATCH", path: String(u.id), body: { plan: "suspended" }, done: "Compte suspendu" });
    },

    enterAccount: async (u: AdminUser) => {
      if (await confirm({
        title: `Se connecter à la place de ${u.name} ?`,
        description: "Cette connexion remplace la vôtre, dure une heure et reste notée dans le journal. Reconnectez-vous ensuite avec votre compte.",
        confirmLabel: "Se connecter à sa place",
      })) enter.mutate(u.id);
    },
  };
}
