/**
 * Forfaits : carnets de séances prépayées, décomptés au fil des consultations.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MoreHorizontal, Pencil, Plus, PlusCircle, Ticket, Trash2, Undo2 } from "lucide-react";
import type { Client, Package } from "@shared/schema";
import { AppLayout } from "@/components/AppLayout";
import { ClientCombobox } from "@/components/ClientCombobox";
import { EmptyState } from "@/components/EmptyState";
import { FeatureGate } from "@/components/FeatureGate";
import { Field } from "@/components/Field";
import { HelpNote } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { NumberField, PriceField } from "@/components/NumberField";
import { PageHeader } from "@/components/PageHeader";
import { SubNav, SUIVI_TABS } from "@/components/SubNav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/StatusBadge";
import { ToastAction } from "@/components/ui/toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useDialogGuard } from "@/hooks/use-dialog-guard";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { formatTarif } from "@/lib/format";
import { isUsedUp, packageFormSchema, packageUpdateBody, remainingLabel, type PackageForm } from "@/lib/package-form";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { consumeIntent } from "@/lib/url-intent";

const KEY = ["/api/packages"];
const nameOf = (c: Client | undefined) => (c ? `${c.firstName} ${c.lastName}`.trim() : "Cliente supprimée");

function Packages() {
  const { toast } = useToast();
  const confirm = useConfirm();
  // Arrivée depuis une fiche cliente : « Créer un forfait », ou un forfait à retrouver.
  const [intent] = useState(consumeIntent);
  const [editing, setEditing] = useState<Package | "new" | null>(intent.isNew ? "new" : null);
  const [clientFilter, setClientFilter] = useState(String(intent.client ?? ""));

  const { data: packages = [], isLoading, error, refetch } = useQuery<Package[]>({ queryKey: KEY });
  const { data: clients = [] } = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const wanted = useRef(intent.id);
  useEffect(() => {
    const found = packages.find((p) => p.id === wanted.current);
    if (!found) return;
    wanted.current = null;
    setClientFilter(String(found.clientId));
  }, [packages]);
  const clientOf = (p: Package) => clients.find((c) => c.id === p.clientId);
  // Les forfaits en cours d'abord : ce sont eux qu'on vient décompter.
  const displayed = packages
    .filter((p) => !clientFilter || p.clientId === Number(clientFilter))
    .sort((a, b) => Number(isUsedUp(a)) - Number(isUsedUp(b)));

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const failed = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });

  const save = useMutation({
    mutationFn: async (values: PackageForm) => (editing === "new"
      ? apiRequest("POST", "/api/packages", { ...packageUpdateBody(values), usedSessions: values.usedSessions, clientId: Number(values.clientId) })
      : apiRequest("PATCH", `/api/packages/${(editing as Package).id}`, packageUpdateBody(values))),
    onSuccess: () => {
      toast({ title: editing === "new" ? "Forfait créé" : "Forfait enregistré", variant: "success" });
      setEditing(null);
    },
    onError: failed("Forfait non enregistré"),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/packages/${id}`),
    onSuccess: () => toast({ title: "Forfait supprimé", variant: "success" }),
    onError: failed("Suppression impossible"),
    onSettled: refresh,
  });
  // Les deux décomptes se font au serveur : un calcul ici perdait des séances sur deux appareils.
  const restore = useMutation({
    mutationFn: async (id: number): Promise<Package> => (await apiRequest("POST", `/api/packages/${id}/restore-session`, {})).json(),
    onSuccess: (p) => toast({ title: "Séance rendue", description: `${remainingLabel(p)}.`, variant: "success" }),
    onError: failed("Séance non rendue"),
    onSettled: refresh,
  });
  const use = useMutation({
    mutationFn: async (id: number): Promise<Package> => (await apiRequest("POST", `/api/packages/${id}/use-session`, {})).json(),
    onSuccess: (p) => {
      const left = p.totalSessions - p.usedSessions;
      toast({
        title: left > 0 ? `Séance enregistrée : il en reste ${left}` : "Dernière séance enregistrée",
        description: `${nameOf(clientOf(p))}, ${p.name}`,
        variant: "success",
        action: <ToastAction altText="Annuler le décompte de la séance" onClick={() => restore.mutate(p.id)} data-testid="button-undo-session">Annuler</ToastAction>,
      });
    },
    onError: failed("Séance non enregistrée"),
    onSettled: refresh,
  });

  async function askRemove(p: Package) {
    if (await confirm({
      title: "Supprimer ce forfait ?",
      description: `« ${p.name} » de ${nameOf(clientOf(p))} et le suivi de ses séances seront supprimés. C'est définitif.`,
      confirmLabel: "Supprimer",
      destructive: true,
    })) remove.mutate(p.id);
  }

  const newButton = (
    <Button onClick={() => setEditing("new")} data-testid="button-new-package"><Plus /> Nouveau forfait</Button>
  );

  return (
    <AppLayout>
      <SubNav group="suivi" tabs={SUIVI_TABS} />
      <PageHeader title="Forfaits" subtitle="Les séances prépayées de vos clientes." icon={Ticket} actions={(isLoading || error || packages.length > 0) && newButton} />

      <HelpNote title="Comment fonctionnent les forfaits ?">
        <p>
          Un <strong>forfait</strong> vous permet de vendre plusieurs séances d'avance à une cliente (par exemple
          « Pack 5 séances », 250 €) et de décompter chaque consultation.
        </p>
        <ul>
          <li><strong>Créez</strong> un forfait : la cliente, le nombre de séances, le prix total.</li>
          <li>Après chaque consultation, cliquez sur <strong>« Utiliser une séance »</strong>.</li>
          <li>Une séance décomptée par erreur ? <strong>« Annuler »</strong> dans le message, ou <strong>« Rendre une séance »</strong> dans le menu du forfait.</li>
          <li>Vous pouvez <strong>modifier</strong> un forfait à tout moment (nom, séances, prix, notes).</li>
        </ul>
      </HelpNote>

      {packages.length > 0 && (
        <div className="mb-4 sm:max-w-xs">
          <Label htmlFor="package-filter" className="sr-only">Afficher les forfaits d'une cliente</Label>
          <ClientCombobox id="package-filter" clients={clients} value={clientFilter} onChange={setClientFilter} emptyLabel="Toutes les clientes" testid="select-filter-client" />
        </div>
      )}

      {isLoading ? (
        <Loading variant="cards" label="Chargement des forfaits…" />
      ) : error ? (
        <LoadError what="vos forfaits" error={error} onRetry={refetch} />
      ) : displayed.length === 0 ? (
        clientFilter ? (
          <EmptyState icon={Ticket} title="Aucun forfait pour cette cliente" action={<Button variant="outline" onClick={() => setClientFilter("")}>Voir tous les forfaits</Button>} testid="empty-packages" />
        ) : (
          <EmptyState icon={Ticket} title="Aucun forfait pour le moment" description="Vendez plusieurs séances d'avance et suivez celles qui restent." action={newButton} testid="empty-packages" />
        )
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayed.map((p) => {
            const done = isUsedUp(p);
            return (
              <li key={p.id} className="card-naturo flex flex-col gap-3 p-5" data-testid={`card-package-${p.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-lg leading-tight [overflow-wrap:anywhere]" data-testid={`text-package-name-${p.id}`}>{p.name}</h2>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                      <span className="[overflow-wrap:anywhere]">{nameOf(clientOf(p))}</span>
                      {done && <StatusBadge domain="package" status="done" />}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="-mr-2 -mt-1 shrink-0" aria-label={`Autres actions, ${p.name}`} data-testid={`button-menu-package-${p.id}`}><MoreHorizontal /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(p)} data-testid={`button-edit-package-${p.id}`}><Pencil /> Modifier</DropdownMenuItem>
                      {p.usedSessions > 0 && (
                        <DropdownMenuItem onSelect={() => restore.mutate(p.id)} data-testid={`button-restore-package-${p.id}`}><Undo2 /> Rendre une séance</DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => askRemove(p)} className="text-destructive focus:text-destructive" data-testid={`button-delete-package-${p.id}`}><Trash2 /> Supprimer</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                    <span className="font-semibold" data-testid={`text-package-used-${p.id}`}>{remainingLabel(p)}</span>
                    {!!p.priceCents && <span className="text-muted-foreground tabular-nums">{formatTarif(p.priceCents)}</span>}
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, 1 - p.usedSessions / p.totalSessions) * 100}%` }} />
                  </div>
                </div>

                {p.notes && <p className="line-clamp-2 text-sm text-muted-foreground">{p.notes}</p>}

                {!done && (
                  <Button variant="outline" className="mt-auto w-full" disabled={use.isPending} onClick={() => use.mutate(p.id)} data-testid={`button-use-package-${p.id}`}>
                    <PlusCircle /> Utiliser une séance
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editing !== null && (
        <PackageDialog
          pkg={editing === "new" ? null : editing}
          initialClientId={clientFilter}
          clients={clients}
          saving={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(values) => save.mutate(values)}
        />
      )}
    </AppLayout>
  );
}

function PackageDialog({ pkg, initialClientId, clients, saving, onClose, onSave }: {
  pkg: Package | null; initialClientId: string; clients: Client[]; saving: boolean; onClose: () => void; onSave: (values: PackageForm) => void;
}) {
  const { register, handleSubmit, setValue, watch, formState: { errors, isSubmitted, isDirty, submitCount } } = useForm<PackageForm>({
    // Le curseur se place plus bas : cliente et nombres ne sont pas des champs que la bibliothèque sait atteindre.
    shouldFocusError: false,
    resolver: zodResolver(packageFormSchema),
    defaultValues: pkg
      ? { clientId: String(pkg.clientId), name: pkg.name, totalSessions: pkg.totalSessions, usedSessions: pkg.usedSessions, priceCents: pkg.priceCents, notes: pkg.notes ?? "" }
      : { clientId: initialClientId, name: "", totalSessions: 5, usedSessions: 0, priceCents: null, notes: "" },
  });
  // Champ vidé : `null` le temps de la frappe, refusé par le contrôle à l'enregistrement.
  const setNumber = (name: "totalSessions" | "usedSessions") => (v: number | null) =>
    setValue(name, v as number, { shouldValidate: isSubmitted, shouldDirty: true });
  const { requestClose, dialogProps } = useDialogGuard(isDirty, "ce forfait", onClose);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (submitCount) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [submitCount]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent className="max-w-md" {...dialogProps}>
        <DialogHeader>
          <DialogTitle>{pkg ? "Modifier le forfait" : "Nouveau forfait"}</DialogTitle>
          <DialogDescription>{pkg ? `Forfait de ${nameOf(clients.find((c) => c.id === pkg.clientId))}.` : "Plusieurs séances vendues d'avance à une cliente."}</DialogDescription>
        </DialogHeader>
        <form ref={form} onSubmit={handleSubmit(onSave)} className="space-y-4">
          {!pkg && (
            <div className="space-y-1.5">
              <Label htmlFor="pkg-client">Cliente</Label>
              <ClientCombobox id="pkg-client" clients={clients} value={watch("clientId")} onChange={(v) => setValue("clientId", v, { shouldValidate: true, shouldDirty: true })} emptyLabel="Choisir une cliente" aria-invalid={!!errors.clientId} aria-describedby={errors.clientId && "pkg-client-error"} testid="select-pkg-client" />
              {errors.clientId && <p id="pkg-client-error" role="alert" className="text-sm text-destructive">{errors.clientId.message}</p>}
            </div>
          )}
          <Field label="Nom du forfait" error={errors.name?.message}>
            <Input placeholder="Pack 5 séances" data-testid="input-pkg-name" {...register("name")} />
          </Field>
          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <Field label="Nombre de séances" error={errors.totalSessions?.message}>
              <NumberField value={watch("totalSessions") ?? null} onValueChange={setNumber("totalSessions")} data-testid="input-pkg-total" />
            </Field>
            <Field label="Séances déjà utilisées" error={errors.usedSessions?.message}>
              <NumberField value={watch("usedSessions") ?? null} onValueChange={setNumber("usedSessions")} data-testid="input-pkg-used" />
            </Field>
            <Field label="Prix total (€)" optional>
              <PriceField cents={watch("priceCents")} onCentsChange={(v) => setValue("priceCents", v, { shouldDirty: true })} data-testid="input-pkg-price" />
            </Field>
          </div>
          <Field label="Notes" optional>
            <Textarea rows={2} placeholder="Tarif préférentiel, valable 12 mois…" data-testid="input-pkg-notes" {...register("notes")} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void requestClose()}>Annuler</Button>
            <Button type="submit" disabled={saving} data-testid="button-save-package">{saving ? "Enregistrement…" : pkg ? "Enregistrer" : "Créer le forfait"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Écran payant remplacé par un état bloqué explicite pour un compte gratuit, jamais un bouton mort.
export default function PackagesGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="Les forfaits" description="La vente de forfaits de séances est réservée à l'abonnement Naturo Pro." />;
  }
  return <Packages />;
}
