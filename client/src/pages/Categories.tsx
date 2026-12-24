import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Pencil, Plus, Tag, Trash2, Video } from "lucide-react";
import { appointmentPlace } from "@shared/appointment-place";
import { FREE_CATEGORY_LIMIT } from "@shared/plan-access";
import type { AppointmentCategory, AvailabilitySlot } from "@shared/schema";
import { AppLayout } from "@/components/AppLayout";
import { EmptyState } from "@/components/EmptyState";
import { ExampleNotice } from "@/components/ExampleNotice";
import { FeatureGateInline } from "@/components/FeatureGate";
import { Field } from "@/components/Field";
import { GoogleStatusBanner, useGoogleStatus } from "@/components/GoogleStatusBanner";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Notice } from "@/components/Notice";
import { NumberField, PriceField } from "@/components/NumberField";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { SubNav, PAGE_PUBLIQUE_TABS } from "@/components/SubNav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/hooks/use-confirm";
import { useDialogGuard } from "@/hooks/use-dialog-guard";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { durationLabel, publicPrice } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { longestSlotMinutes } from "@/lib/week-hours";

const LIST = ["/api/categories"];
const MIN_DURATION = 5;

export default function CategoriesPage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const { data: cats, error, refetch } = useQuery<AppointmentCategory[]>({ queryKey: LIST });
  const { data: google } = useGoogleStatus();
  const [editing, setEditing] = useState<AppointmentCategory | "new" | null>(null);
  // Prestation que la suppression a refusée parce que des rendez-vous l'utilisent.
  const [inUse, setInUse] = useState<{ cat: AppointmentCategory; message: string } | null>(null);

  const delMut = useMutation({
    mutationFn: ({ cat, force }: { cat: AppointmentCategory; force?: boolean }) =>
      apiRequest("DELETE", `/api/categories/${cat.id}${force ? "?force=1" : ""}`),
    onSuccess: () => { setInUse(null); toast({ title: "Prestation supprimée", variant: "success" }); },
    onError: (e: Error & { status?: number }, { cat }) => {
      if (e.status === 409) setInUse({ cat, message: e.message });
      else toast({ title: "Suppression impossible", description: e.message, variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIST }),
  });
  const deactivate = useMutation({
    mutationFn: (cat: AppointmentCategory) => apiRequest("PATCH", `/api/categories/${cat.id}`, { isActive: false }),
    onSuccess: () => {
      setInUse(null);
      void queryClient.invalidateQueries({ queryKey: LIST });
      toast({ title: "Prestation désactivée", description: "Elle n'est plus proposée à la réservation en ligne.", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Désactivation impossible", description: e.message, variant: "destructive" }),
  });

  async function askDelete(cat: AppointmentCategory) {
    if (await confirm({
      title: `Supprimer « ${cat.name} » ?`,
      description: "Cette action est définitive. Pour la retirer de la réservation en ligne sans la perdre, désactivez-la plutôt (crayon).",
      confirmLabel: "Supprimer",
      destructive: true,
    })) delMut.mutate({ cat });
  }

  const googleMissing = !!google?.configured && !google.connected;
  // Compte gratuit au plafond : le dire avant le formulaire, pas après l'avoir rempli.
  const limitReached = !!cats && user?.hasFullAccess === false && cats.length >= FREE_CATEGORY_LIMIT;
  const newButton = (testid: string) => (
    <Button onClick={() => setEditing("new")} data-testid={testid}><Plus aria-hidden="true" /> Nouvelle prestation</Button>
  );

  return (
    <AppLayout>
      <SubNav group="page-publique" tabs={PAGE_PUBLIQUE_TABS} />
      <PageHeader
        title="Prestations" icon={Tag} subtitle="Les séances que vos clientes peuvent réserver."
        actions={!!cats?.length && !limitReached && newButton("button-new-category")}
      />
      <ExampleNotice />

      {cats?.some((c) => c.location === "visio") && <GoogleStatusBanner />}

      <HelpNote>
        <p>
          Une prestation est un <strong>type de séance</strong> : « Première consultation », « Séance de suivi »…
          Elle a un nom, une durée, un tarif et un lieu, et s'affiche sur votre page de réservation.
          <strong> Sans prestation, personne ne peut réserver.</strong>
        </p>
        <p>
          Une prestation <strong>désactivée</strong> quitte la réservation en ligne, sans effacer son historique.
        </p>
        <p className="flex items-start gap-2">
          <Video className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span>
            Pour une séance en visio, choisissez le lieu « Visio ». Un <strong>lien Google Meet</strong> est créé pour chaque
            rendez-vous et envoyé à la cliente, à condition d'avoir connecté Google Agenda dans les Paramètres.
          </span>
        </p>
        <HelpTip>La pastille de couleur aide à repérer la prestation dans votre agenda.</HelpTip>
      </HelpNote>

      {!cats ? (
        error ? <LoadError what="vos prestations" error={error} onRetry={refetch} /> : <Loading variant="cards" />
      ) : cats.length === 0 ? (
        <EmptyState
          icon={Tag} title="Aucune prestation" description="Créez la première pour ouvrir la réservation en ligne."
          action={newButton("button-new-category")}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cats.map((c) => (
            <li key={c.id} className="card-naturo flex flex-col" data-testid={`category-${c.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="flex items-start gap-2 text-base [overflow-wrap:anywhere]">
                    <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full ring-1 ring-foreground/25" style={{ background: c.color || "#186749" }} aria-hidden="true" />
                    {c.name}
                  </h2>
                  {!c.isActive && <StatusBadge domain="availability" status="inactive" label="Inactive" className="mt-2" />}
                </div>
                <div className="-mr-2 -mt-1.5 flex shrink-0">
                  <Button variant="ghost" size="icon" aria-label={`Modifier ${c.name}`} onClick={() => setEditing(c)} data-testid={`button-edit-${c.id}`}>
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon" className="text-destructive" aria-label={`Supprimer ${c.name}`} disabled={delMut.isPending} onClick={() => void askDelete(c)} data-testid={`button-delete-${c.id}`}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 text-sm font-semibold">{durationLabel(c.durationMinutes)} · {publicPrice(c.priceCents)}</p>
              <p className="text-sm text-muted-foreground">{appointmentPlace(c.location, {}, "praticienne").label}</p>
              {c.description && <p className="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.description}</p>}
              {c.location === "visio" && googleMissing && (
                <Link href="/app/settings?section=connexions" className="mt-2 inline-flex items-center text-sm font-semibold text-primary underline underline-offset-2 tactile:min-h-11" data-testid={`link-connect-google-${c.id}`}>
                  Connecter Google Agenda
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {limitReached && (
        <div className="mt-4 max-w-3xl">
          <FeatureGateInline
            source="categories"
            title={`${FREE_CATEGORY_LIMIT === 1 ? "Une prestation incluse" : `${FREE_CATEGORY_LIMIT} prestations incluses`} dans le compte gratuit`}
            description="Vous pouvez modifier la vôtre à tout moment. Passez à Naturo Pro pour en proposer d'autres."
          />
        </div>
      )}

      {editing && <CategoryDialog editing={editing} googleMissing={googleMissing} onClose={() => setEditing(null)} />}

      <Dialog open={!!inUse} onOpenChange={(open) => { if (!open) setInUse(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Des rendez-vous utilisent cette prestation</DialogTitle>
            <DialogDescription>{inUse?.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap">
            <Button
              variant="ghost" className="text-destructive" disabled={delMut.isPending} data-testid="button-force-delete"
              onClick={() => inUse && delMut.mutate({ cat: inUse.cat, force: true })}
            >
              Supprimer quand même
            </Button>
            {inUse?.cat.isActive
              ? <Button disabled={deactivate.isPending} onClick={() => deactivate.mutate(inUse.cat)} data-testid="button-deactivate">Désactiver</Button>
              : <Button onClick={() => setInUse(null)}>Garder désactivée</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

type Draft = Pick<AppointmentCategory, "name" | "description" | "color" | "isActive" | "location"> & { durationMinutes: number | null; priceCents: number | null };

function CategoryDialog({ editing, googleMissing, onClose }: { editing: AppointmentCategory | "new"; googleMissing: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [initial] = useState<Draft>(() => {
    if (editing === "new") return { name: "", durationMinutes: 60, priceCents: 5000, location: "cabinet", color: "#186749", description: "", isActive: true };
    const { name, description, durationMinutes, priceCents, color, isActive, location } = editing;
    return { name, description, durationMinutes, priceCents, color, isActive, location };
  });
  const [draft, setDraft] = useState(initial);
  const { requestClose, dialogProps } = useDialogGuard(JSON.stringify(draft) !== JSON.stringify(initial), "cette prestation", onClose);
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<{ field?: string; message: string } | null>(null);
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setRefused(null); };

  // Une séance plus longue que la plus longue plage de la semaine n'a jamais de créneau.
  const { data: slots } = useQuery<AvailabilitySlot[]>({ queryKey: ["/api/availability"] });
  const longest = slots?.length ? longestSlotMinutes(slots) : null;
  const tooLong = longest !== null && (draft.durationMinutes ?? 0) > longest;

  const errors = {
    name: !draft.name.trim() && "Donnez un nom à la prestation.",
    durationMinutes: (draft.durationMinutes ?? 0) < MIN_DURATION && `Indiquez une durée d'au moins ${MIN_DURATION} minutes.`,
    priceCents: draft.priceCents === null && "Indiquez un tarif, ou 0 si la séance est gratuite.",
  };
  const errorOf = (field: keyof typeof errors) => (submitted && errors[field]) || (refused?.field === field && refused.message);

  const mut = useMutation({
    mutationFn: () => editing === "new"
      ? apiRequest("POST", "/api/categories", { ...draft, name: draft.name.trim() })
      : apiRequest("PATCH", `/api/categories/${editing.id}`, { ...draft, name: draft.name.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: LIST });
      toast({ title: editing === "new" ? "Prestation créée" : "Prestation enregistrée", variant: "success" });
      onClose();
    },
    onError: (e: Error & { body?: { field?: string } }) => {
      setRefused({ field: e.body?.field, message: e.message });
      toast({ title: "Prestation non enregistrée", description: e.message, variant: "destructive" });
    },
  });

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitted(true);
    const first = (Object.keys(errors) as Array<keyof typeof errors>).find((k) => errors[k]);
    if (first) document.getElementById(`cat-${first}`)?.focus();
    else mut.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent {...dialogProps}>
        <DialogHeader>
          <DialogTitle>{editing === "new" ? "Nouvelle prestation" : "Modifier la prestation"}</DialogTitle>
          <DialogDescription>Ces informations s'affichent sur votre page de réservation.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field label="Nom" error={errorOf("name")}>
            <Input id="cat-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex. : Première consultation" data-testid="input-name" />
          </Field>
          <div className="grid grid-cols-2 items-start gap-3">
            <Field label="Durée (minutes)" error={errorOf("durationMinutes")}>
              <NumberField id="cat-durationMinutes" value={draft.durationMinutes} onValueChange={(durationMinutes) => set({ durationMinutes })} data-testid="input-duration" />
            </Field>
            <Field label="Tarif (€)" error={errorOf("priceCents")}>
              <PriceField id="cat-priceCents" cents={draft.priceCents} onCentsChange={(priceCents) => set({ priceCents })} data-testid="input-price" />
            </Field>
          </div>
          {tooLong && (
            <Notice tone="warning" testid="warning-duration">
              Votre plus longue plage d'ouverture fait {durationLabel(longest!)} : aucun créneau ne sera proposé pour cette durée.
            </Notice>
          )}
          <div className="grid grid-cols-2 items-start gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cat-location">Lieu</Label>
              <Select value={draft.location ?? "cabinet"} onValueChange={(location) => set({ location })}>
                <SelectTrigger id="cat-location" data-testid="select-location"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cabinet">Au cabinet</SelectItem>
                  <SelectItem value="visio">En visio</SelectItem>
                  <SelectItem value="domicile">Au domicile de la cliente</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Field label="Couleur" help="Dans votre agenda.">
              <Input type="color" value={draft.color ?? "#186749"} onChange={(e) => set({ color: e.target.value })} className="p-1" data-testid="input-color" />
            </Field>
          </div>
          {draft.location === "visio" && googleMissing && (
            <Notice tone="warning" testid="warning-visio-google">
              Google Agenda n'est pas connecté : aucun lien de visio ne sera créé. Enregistrez la prestation, puis connectez-le dans Paramètres.
            </Notice>
          )}
          <Field label="Description" optional>
            <Textarea rows={2} value={draft.description ?? ""} onChange={(e) => set({ description: e.target.value })} data-testid="input-description" />
          </Field>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary p-3">
            <div>
              <Label htmlFor="cat-active">Prestation active</Label>
              <p id="cat-active-help" className="text-xs text-muted-foreground">Désactivée, elle quitte la réservation en ligne et garde son historique.</p>
            </div>
            <Switch id="cat-active" aria-describedby="cat-active-help" checked={!!draft.isActive} onCheckedChange={(isActive) => set({ isActive })} data-testid="switch-active" />
          </div>
          {/* Collé au bas de la fenêtre : le décalage compense sa marge intérieure. */}
          <DialogFooter className="sticky -bottom-5 -mx-5 !-mb-5 flex-row border-t border-border bg-popover px-5 py-4 sm:-bottom-6 sm:-mx-6 sm:!-mb-6 sm:px-6">
            <Button type="button" variant="outline" onClick={() => void requestClose()}>Annuler</Button>
            <Button type="submit" disabled={mut.isPending} className="flex-1 sm:flex-none" data-testid="button-save-category">
              {mut.isPending ? "Enregistrement…" : editing === "new" ? "Créer la prestation" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
