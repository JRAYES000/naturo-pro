/**
 * BroadcastDialog — message groupé à toutes les clientes (fermeture du cabinet,
 * atelier, changement d'adresse). Chaque cliente reçoit son e-mail personnalisé
 * ({prenom}) avec un lien de désinscription ; les fiches archivées ou désinscrites
 * sont exclues. Essai possible vers sa propre adresse avant l'envoi.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Send, FlaskConical, Loader2, RotateCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";

interface BroadcastRow {
  id: number;
  subject: string;
  status: "sending" | "sent" | "failed";
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  createdAt: number;
  /** Coupé par un redémarrage du serveur : il peut être repris. */
  interrupted: boolean;
}
interface BroadcastInfo {
  history: BroadcastRow[];
  recipients: number;
  totalEligible: number;
  sentLast24h: number;
  maxPerDay: number;
  maxRecipients: number;
  emailReady: boolean;
  usesOwnKey: boolean;
  /** Motif qui empêche l'envoi, déjà rédigé. */
  blocked: string | null;
}

/** Au-delà, un compte Resend gratuit risque d'atteindre sa limite du jour. */
const RESEND_WARNING = 90;

function statusText(b: BroadcastRow): string {
  if (b.status === "sending") {
    return b.interrupted ? "interrompu" : `en cours… ${b.sentCount}/${b.recipientCount}`;
  }
  if (b.status === "failed") return "échec de l'envoi";
  return `${b.sentCount}/${b.recipientCount} envoyé${b.sentCount > 1 ? "s" : ""}${b.failedCount ? `, ${b.failedCount} en échec` : ""}`;
}

export function BroadcastDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("Bonjour {prenom},\n\n");
  const { data: info, isError, error, refetch } = useQuery<BroadcastInfo>({
    queryKey: ["/api/broadcasts"],
    enabled: open,
    // Rafraîchit le compteur tant qu'un envoi tourne.
    refetchInterval: (q) => ((q.state.data as BroadcastInfo | undefined)?.history.some((b) => b.status === "sending" && !b.interrupted) ? 3000 : false),
  });

  const testMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/broadcasts/test", { subject, body })).json(),
    onSuccess: (r: any) => toast({ title: "Essai envoyé", description: `Vérifiez la boîte ${r.to}.`, variant: "success" }),
    onError: (e: any) => toast({ title: "Essai impossible", description: e.message, variant: "destructive" }),
  });
  const sendMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/broadcasts", { subject, body })).json(),
    onSuccess: (r: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/broadcasts"] });
      toast({ title: "Envoi lancé", description: r.recipientCount > 1 ? `${r.recipientCount} clientes vont recevoir votre message.` : "Une cliente va recevoir votre message.", variant: "success" });
      setSubject("");
      setBody("Bonjour {prenom},\n\n");
    },
    onError: (e: any) => toast({ title: "Envoi impossible", description: e.message, variant: "destructive" }),
  });

  const resumeMut = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/broadcasts/${id}/resume`)).json(),
    onSuccess: (r: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/broadcasts"] });
      toast({
        title: r.recipientCount ? "Envoi repris" : "Envoi déjà complet",
        description: r.recipientCount ? `${r.recipientCount} cliente${r.recipientCount > 1 ? "s" : ""} qui ne l'avai${r.recipientCount > 1 ? "en" : ""}t pas reçu.` : "Toutes vos clientes l'ont reçu.",
        variant: "success",
      });
    },
    onError: (e: any) => toast({ title: "Reprise impossible", description: e.message, variant: "destructive" }),
  });

  const quotaAtteint = !!info && info.sentLast24h >= info.maxPerDay;
  const pret = subject.trim().length > 0 && body.replace("Bonjour {prenom},", "").trim().length > 0;

  async function envoyer() {
    if (!info) return;
    const ok = await confirm({
      title: `Envoyer ce message à ${info.recipients} cliente${info.recipients > 1 ? "s" : ""} ?`,
      description: "L'envoi ne peut pas être annulé. Chaque e-mail comporte un lien de désinscription.",
      confirmLabel: "Envoyer",
      cancelLabel: "Annuler",
    });
    if (ok) sendMut.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Message à toutes les clientes</DialogTitle>
          <DialogDescription>
            {info
              ? `${info.recipients} cliente${info.recipients > 1 ? "s" : ""} avec une adresse e-mail (fiches archivées et désinscrites exclues${info.totalEligible > info.maxRecipients ? `, limité à ${info.maxRecipients}` : ""}).`
              : isError ? "La liste de vos clientes n'a pas pu être lue." : "Chargement…"}
          </DialogDescription>
        </DialogHeader>

        {isError && !info && <LoadError what="vos messages groupés" error={error} onRetry={refetch} card={false} />}
        {info && !info.emailReady && (
          <p className="text-sm text-destructive" data-testid="text-broadcast-no-email">
            L'envoi d'e-mails n'est pas configuré. <Link href="/app/settings?section=rappels" className="font-semibold underline">Configurer l'envoi d'e-mails</Link>
          </p>
        )}
        {info?.emailReady && info.blocked && <p className="text-sm text-destructive" data-testid="text-broadcast-blocked">{info.blocked}</p>}
        {info?.usesOwnKey && info.recipients > RESEND_WARNING && (
          <p className="text-sm text-amber-800 dark:text-amber-300" data-testid="text-broadcast-limit">
            Un compte Resend gratuit limite le nombre d'e-mails par jour. Vérifiez votre limite sur resend.com : une fois atteinte, vos rappels du jour ne partent plus non plus.
          </p>
        )}

        <div className="space-y-3">
          <Field label="Objet">
            <Input id="broadcast-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150}
              placeholder="Ex. : fermeture du cabinet du 20 au 27 décembre" data-testid="input-broadcast-subject" />
          </Field>
          <Field
            label="Message"
            help={`{prenom} est remplacé par le prénom de chaque cliente. Les liens (https://…) deviennent cliquables.${info ? ` ${info.maxPerDay} messages groupés par 24 h au plus.` : ""}`}
          >
            <Textarea id="broadcast-body" value={body} onChange={(e) => setBody(e.target.value)} rows={9} maxLength={10000} data-testid="input-broadcast-body" />
          </Field>
          <div className="flex flex-wrap gap-2 justify-end">
            <Button variant="outline" onClick={() => testMut.mutate()} disabled={!pret || testMut.isPending || !info?.emailReady} data-testid="button-broadcast-test">
              {testMut.isPending ? <Loader2 className="animate-spin" /> : <FlaskConical />} M'envoyer un essai
            </Button>
            <Button onClick={envoyer} disabled={!pret || sendMut.isPending || quotaAtteint || !info?.recipients || !info?.emailReady || !!info?.blocked} data-testid="button-broadcast-send">
              {sendMut.isPending ? <Loader2 className="animate-spin" /> : <Send />}
              {info ? `Envoyer à ${info.recipients} cliente${info.recipients > 1 ? "s" : ""}` : "Envoyer"}
            </Button>
          </div>
          {quotaAtteint && <p className="text-right text-sm text-amber-800 dark:text-amber-300">Limite de {info!.maxPerDay} messages groupés par 24 h atteinte.</p>}
        </div>

        {!!info?.history.length && (
          <div className="mt-2 border-t pt-3">
            <p className="text-sm font-semibold text-foreground mb-2">Derniers messages</p>
            <ul className="space-y-1 text-sm" data-testid="list-broadcast-history">
              {info.history.slice(0, 6).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 max-w-full truncate">{new Date(b.createdAt).toLocaleDateString("fr-FR")} : {b.subject}</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {statusText(b)}
                    {b.interrupted && (
                      <Button size="sm" variant="outline" onClick={() => resumeMut.mutate(b.id)} disabled={resumeMut.isPending || !info.emailReady} data-testid={`button-broadcast-resume-${b.id}`}>
                        <RotateCw /> Reprendre
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
