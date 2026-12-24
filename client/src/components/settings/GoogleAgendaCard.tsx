/** Google Agenda : connexion, synchronisation et déconnexion. */
import { useMutation } from "@tanstack/react-query";
import { Calendar, CheckCircle2, LogOut, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { FeatureGateInline } from "@/components/FeatureGate";
import { useGoogleStatus } from "@/components/GoogleStatusBanner";
import { LoadError } from "@/components/LoadError";
import { refreshAppointments } from "@/components/PendingBookings";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";
import { plural } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";

/** Page entière : le serveur lit la session, signe la demande et renvoie vers Google. */
const connect = () => { window.location.href = "/api/auth/google"; };

export function GoogleAgendaCard({ fullAccess }: { fullAccess: boolean }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: status, error, refetch } = useGoogleStatus();

  const disconnect = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/google/disconnect", {})).json(),
    onSuccess: ({ removedBlocks = 0 }: { removedBlocks?: number }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/google/status"] });
      refreshAppointments();
      toast({ title: "Google Agenda déconnecté", description: removedBlocks ? `${plural(removedBlocks, "créneau", "créneaux")} de nouveau libre${removedBlocks > 1 ? "s" : ""} à la réservation.` : undefined });
    },
    onError: (e: any) => toast({ title: "Déconnexion impossible", description: e.message, variant: "destructive" }),
  });
  const importNow = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/google/sync-import", {})).json(),
    onSuccess: ({ created = 0, updated = 0, deleted = 0 }: { created?: number; updated?: number; deleted?: number }) => {
      refreshAppointments();
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      queryClient.invalidateQueries({ queryKey: ["/api/google/status"] });
      toast({
        title: "Agenda synchronisé",
        description: created + updated + deleted === 0
          ? "Tout était déjà à jour."
          : `${plural(created, "ajouté")}, ${plural(updated, "modifié")}, ${plural(deleted, "supprimé")}.`,
        variant: "success",
      });
    },
    onError: (e: any) => {
      // Un accès retiré côté Google se découvre ici : l'état affiché doit suivre.
      queryClient.invalidateQueries({ queryKey: ["/api/google/status"] });
      toast({ title: "Synchronisation impossible", description: e.message, variant: "destructive" });
    },
  });
  const askDisconnect = async () => {
    if (await confirm({
      title: "Déconnecter Google Agenda ?",
      description: "Vos rendez-vous ne seront plus copiés dans Google. Les créneaux à venir bloqués par vos événements Google s'ouvriront de nouveau à la réservation.",
      confirmLabel: "Déconnecter",
      destructive: true,
    })) disconnect.mutate();
  };
  const disconnectButton = (
    <Button variant="outline" onClick={askDisconnect} disabled={disconnect.isPending} data-testid="button-disconnect-google">
      <LogOut /> Déconnecter
    </Button>
  );

  if (error) return <LoadError what="l'état de Google Agenda" error={error} onRetry={refetch} />;
  if (!status) return <SettingsCard icon={Calendar} title="Google Agenda" testid="card-google"><Skeleton className="h-10 w-full" /></SettingsCard>;
  if (!fullAccess && !status.connected) {
    return (
      <FeatureGateInline
        title="Synchroniser avec Google Agenda"
        description="Vos rendez-vous s'ajoutent à votre agenda Google, et vos événements personnels bloquent les créneaux."
        source="google-agenda"
      />
    );
  }
  const account = status.email ? <strong className="[overflow-wrap:anywhere]">{status.email}</strong> : null;
  return (
    <SettingsCard
      icon={Calendar}
      title="Google Agenda"
      testid="card-google"
      description={status.connected
        ? undefined
        : "Vos rendez-vous s'ajoutent à votre agenda Google, et vos événements personnels bloquent les créneaux."}
    >
      {!fullAccess ? (
        <>
          <p className="text-sm">La synchronisation est en pause avec le compte gratuit. {account && <>Le compte {account} reste relié.</>}</p>
          {disconnectButton}
        </>
      ) : !status.configured ? (
        <p className="text-sm text-muted-foreground" data-testid="text-google-soon">Connexion Google bientôt disponible.</p>
      ) : !status.connected ? (
        <Button variant="outline" onClick={connect} data-testid="button-connect-google"><Calendar /> Connecter Google Agenda</Button>
      ) : (
        <>
          <div className="space-y-1 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>Connecté{account && <> avec {account}</>}</span>
            </p>
            <p className="max-w-[75ch] text-muted-foreground">
              Synchronisation toutes les 15 minutes, dans les deux sens : vos rendez-vous partent vers Google, et vos
              événements Google bloquent les créneaux. Un événement à heure fixe marqué « Disponible » dans Google
              ne bloque rien ; une journée entière bloque toujours, sauf un anniversaire. Un rendez-vous créé dans
              Naturo Pro se déplace dans Naturo Pro, pas dans Google.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => importNow.mutate()} disabled={importNow.isPending} data-testid="button-import-google">
              <RefreshCw className={importNow.isPending ? "animate-spin motion-reduce:animate-none" : ""} />
              {importNow.isPending ? "Synchronisation…" : "Synchroniser maintenant"}
            </Button>
            <Button variant="ghost" onClick={connect} data-testid="button-reconnect-google">Reconnecter</Button>
            {disconnectButton}
          </div>
        </>
      )}
    </SettingsCard>
  );
}
