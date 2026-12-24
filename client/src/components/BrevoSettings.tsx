/**
 * BrevoSettings — compte Brevo de la praticienne : synchronisation des clientes
 * vers une liste de contacts (newsletter) et rappels SMS la veille du rendez-vous,
 * envoyés avec ses propres crédits SMS.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MessageSquareText, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateCabinet, plural } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useConfirm } from "@/hooks/use-confirm";
import { useToast } from "@/hooks/use-toast";

interface BrevoState {
  connected: boolean;
  account: { email: string | null; companyName: string | null; smsCredits: number | null } | null;
  lists: Array<{ id: number; name: string; totalSubscribers: number | null }>;
  listId: number | null;
  smsSender: string | null;
  smsRemindersEnabled: boolean;
  lastSyncAt: number | null;
  lastSyncCount: number | null;
  error: string | null;
}

const KEY = ["/api/integrations/brevo"];

export function BrevoSettings() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data, isError, error, refetch } = useQuery<BrevoState>({ queryKey: KEY });
  const [apiKey, setApiKey] = useState("");
  const [sender, setSender] = useState("");
  const [testPhone, setTestPhone] = useState("");
  useEffect(() => { setSender(data?.smsSender ?? ""); }, [data?.smsSender]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const fail = (e: any) => toast({ title: "Brevo", description: e.message, variant: "destructive" });

  const connect = useMutation({
    mutationFn: () => apiRequest("POST", "/api/integrations/brevo", { apiKey: apiKey.trim() }),
    onSuccess: () => { setApiKey(""); refresh(); toast({ title: "Brevo connecté", variant: "success" }); },
    onError: fail,
  });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiRequest("PATCH", "/api/integrations/brevo", body),
    onSuccess: () => { refresh(); toast({ title: "Réglage enregistré", variant: "success" }); },
    onError: fail,
  });
  const disconnect = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/integrations/brevo"),
    onSuccess: () => { refresh(); toast({ title: "Brevo déconnecté" }); },
    onError: fail,
  });
  async function onDisconnect() {
    if (await confirm({
      title: "Déconnecter Brevo ?",
      description: data?.smsRemindersEnabled
        ? "Les rappels SMS s'arrêtent et vos clientes ne sont plus envoyées vers votre liste. Vos contacts restent chez Brevo."
        : "Vos clientes ne sont plus envoyées vers votre liste. Vos contacts restent chez Brevo.",
      confirmLabel: "Déconnecter",
      destructive: true,
    })) disconnect.mutate();
  }
  const sync = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/integrations/brevo/sync", {})).json(),
    onSuccess: (r: any) => { refresh(); toast({ title: "Clientes envoyées à Brevo", description: `${plural(r.synced, "cliente envoyée", "clientes envoyées")}. Brevo met votre liste à jour dans les minutes qui suivent.`, variant: "success" }); },
    onError: fail,
  });
  const testSms = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/integrations/brevo/test-sms", { phone: testPhone || undefined })).json(),
    onSuccess: (r: any) => toast({ title: "SMS d'essai envoyé", description: `Destinataire : +${r.recipient}`, variant: "success" }),
    onError: fail,
  });

  return (
    <div className="card-naturo space-y-4" data-testid="section-brevo">
      <div className="flex items-center gap-2">
        <MessageSquareText className="h-5 w-5 shrink-0 text-heading" />
        <h3 className="text-lg">Rappels par SMS et newsletter (Brevo)</h3>
      </div>
      {isError && !data ? <LoadError what="votre compte Brevo" error={error} onRetry={refetch} card={false} />
        : !data ? <Loading variant="inline" />
        : !data.connected ? (
        <div className="space-y-3">
          <p className="max-w-[75ch] text-sm text-muted-foreground">
            Connectez votre compte Brevo (gratuit) pour y envoyer vos clientes en liste de contacts et leur adresser
            un SMS de rappel la veille de leur rendez-vous, avec vos propres crédits SMS.
            Clé à créer dans Brevo : Paramètres, puis SMTP &amp; API, puis Clés API.
          </p>
          {data.error && <p className="text-sm text-destructive">{data.error}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Clé API Brevo" className="min-w-0 max-w-md flex-1 basis-56">
              <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="xkeysib-…" autoComplete="off" data-testid="input-brevo-key" />
            </Field>
            <Button onClick={() => connect.mutate()} disabled={apiKey.trim().length < 20 || connect.isPending} className="shrink-0" data-testid="button-brevo-connect">
              Connecter
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              Compte <strong>{data.account?.companyName || data.account?.email || "Brevo"}</strong>
              {data.account?.smsCredits != null ? ` · ${plural(data.account.smsCredits, "crédit")} SMS` : ""}
            </span>
            <Button variant="ghost" size="sm" onClick={onDisconnect} disabled={disconnect.isPending} className="text-destructive" data-testid="button-brevo-disconnect">
              <Unplug /> Déconnecter
            </Button>
          </div>
          {data.error && <p className="text-sm text-destructive">{data.error}</p>}

          <div className="space-y-2">
            <p className="font-semibold text-sm">Liste de contacts</p>
            <div className="flex flex-wrap gap-2 items-center">
              <Select value={data.listId ? String(data.listId) : ""} onValueChange={(v) => patch.mutate({ listId: Number(v) })}>
                <SelectTrigger className="w-64 max-w-full" aria-label="Liste de contacts Brevo" data-testid="select-brevo-list"><SelectValue placeholder="Choisir une liste Brevo" /></SelectTrigger>
                <SelectContent>
                  {data.lists.map((l) => <SelectItem key={l.id} value={String(l.id)}>{l.name}{l.totalSubscribers != null ? ` (${l.totalSubscribers})` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" onClick={() => sync.mutate()} disabled={!data.listId || sync.isPending} data-testid="button-brevo-sync">
                <RefreshCw className={sync.isPending ? "animate-spin" : ""} /> Synchroniser mes clientes
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Fiches avec une adresse e-mail. Les clientes archivées ou désinscrites sont retirées de la liste.
              {data.lastSyncAt ? ` Dernière synchronisation le ${formatDateCabinet(data.lastSyncAt)} (${plural(data.lastSyncCount ?? 0, "contact")}).` : ""}
            </p>
          </div>

          <div className="space-y-2">
            <p className="font-semibold text-sm">Rappels SMS la veille</p>
            <div className="flex flex-wrap gap-2 items-end">
              <Field label="Nom d'expéditeur (3 à 11 lettres ou chiffres)">
                <Input id="brevo-sender" value={sender} maxLength={11} onChange={(e) => setSender(e.target.value.replace(/[^A-Za-z0-9]/g, ""))} className="w-48" data-testid="input-brevo-sender" />
              </Field>
              <Button variant="outline" onClick={() => patch.mutate({ smsSender: sender || null })} disabled={sender === (data.smsSender ?? "") || patch.isPending}>
                Enregistrer
              </Button>
            </div>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={data.smsRemindersEnabled} onCheckedChange={(v) => patch.mutate({ smsRemindersEnabled: v })} disabled={!data.smsSender} data-testid="switch-sms-reminders" />
              Envoyer un SMS de rappel la veille de chaque rendez-vous (à l'heure de vos rappels par e-mail). Seuls les mobiles reçoivent un SMS.
            </label>
            <div className="flex flex-wrap gap-2 items-center">
              <Input aria-label="Mobile pour l'essai" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="Votre mobile (06…)" className="w-48" data-testid="input-sms-test-phone" />
              <Button variant="outline" size="sm" onClick={() => testSms.mutate()} disabled={!data.smsSender || testSms.isPending} data-testid="button-sms-test">
                M'envoyer un SMS d'essai
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
