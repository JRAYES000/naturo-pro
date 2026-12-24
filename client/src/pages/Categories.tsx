import { useQuery, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Pencil, Trash2, Tag, Video, AlertTriangle } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, PAGE_PUBLIQUE_TABS } from "@/components/SubNav";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { PageHeader } from "@/components/PageHeader";
import { ExampleNotice } from "@/components/ExampleNotice";
import { EmptyState } from "@/components/EmptyState";
import { useConfirm } from "@/hooks/use-confirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatPrice, durationLabel } from "@/lib/format";
import type { AppointmentCategory } from "@shared/schema";
import { GoogleStatusBanner, useGoogleStatus } from "@/components/GoogleStatusBanner";

export default function CategoriesPage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: cats = [] } = useQuery<AppointmentCategory[]>({ queryKey: ["/api/categories"] });
  const [editing, setEditing] = useState<AppointmentCategory | "new" | null>(null);

  const delMut = useMutation({
    mutationFn: async ({ id, force }: { id: number; force?: boolean }) =>
      apiRequest("DELETE", `/api/categories/${id}${force ? "?force=1" : ""}`),
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/categories"] });
      const prev = queryClient.getQueryData<AppointmentCategory[]>(["/api/categories"]);
      queryClient.setQueryData(["/api/categories"], (old: any) => (old ?? []).filter((it: any) => it.id !== id));
      return { prev };
    },
    onSuccess: () => { toast({ title: "Prestation supprimée", variant: "success" }); },
    onError: async (e: any, vars, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(["/api/categories"], ctx.prev);
      // Lot 5 (QC Prestation) — la prestation est utilisée par des RDV : proposer
      // la désactivation (l'interrupteur existe dans le formulaire) ou forcer.
      if (e?.status === 409) {
        const forcer = await confirm({
          title: "Prestation utilisée par des rendez-vous",
          description: `${e.message}`,
          confirmLabel: "Supprimer quand même",
          cancelLabel: "Garder (je vais la désactiver)",
          destructive: true,
        });
        if (forcer) delMut.mutate({ id: vars.id, force: true });
        return;
      }
      toast({ title: "Erreur", description: e?.message || "Suppression impossible.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/categories"] }),
  });

  return (
    <AppLayout>
      <div className="max-w-4xl">
        <SubNav group="page-publique" tabs={PAGE_PUBLIQUE_TABS} />
        <PageHeader
          title="Prestations"
          icon={Tag}
          subtitle="Les types de séances que vous proposez."
          actions={
            <Button onClick={() => setEditing("new")} data-testid="button-new-category">
              <Plus /> Nouvelle
            </Button>
          }
        />
        <ExampleNotice />

        {/* Lot 4 (action C9) — visible surtout si une prestation Visio existe sans connexion Google */}
        {cats.some(c => c.location === "visio") && <GoogleStatusBanner visioContext />}

        <HelpNote>
          <p>
            Les « prestations » sont les <strong>types de séances que vous proposez</strong> :
            par exemple « Première consultation », « Séance de suivi », « Bilan vitalité »…
            Pour chacune, vous indiquez un <strong>nom, une durée, un tarif et un lieu</strong>.
          </p>
          <p>
            C'est <strong>important</strong> : ce sont ces prestations qui s'affichent sur votre
            page de réservation en ligne. Tant que vous n'en avez pas créé, vos clientes ne peuvent
            pas réserver de rendez-vous.
          </p>
          <div>
            <p className="font-semibold text-foreground mb-2">Comment ça marche ?</p>
            <ol>
              <li>Cliquez sur <strong>« Nouvelle »</strong> pour ajouter une prestation.</li>
              <li>Remplissez le nom, la durée, le tarif et le lieu, puis enregistrez.</li>
              <li>Utilisez le <strong>crayon</strong> pour modifier une prestation, la <strong>corbeille</strong> pour la supprimer.</li>
            </ol>
          </div>
          <div>
            <p className="flex items-center gap-2 font-semibold text-foreground mb-2"><Video className="h-4 w-4 text-primary" aria-hidden="true" />Vous proposez des séances en visio ?</p>
            <p>
              Choisissez le lieu <strong>« Visio »</strong> pour la prestation. Naturo Pro crée alors
              <strong> automatiquement un lien Google Meet</strong> pour chaque rendez-vous et l'envoie
              à votre cliente dans son email de confirmation — vous n'avez aucun lien à copier.
            </p>
            <p className="flex gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-destructive" aria-hidden="true" />
              <span><strong>Indispensable :</strong> pour que cela fonctionne, vous devez d'abord
              <strong> connecter votre Google Agenda</strong> dans la page <strong>Paramètres</strong>.
              Sans cette connexion, aucun lien visio ne pourra être généré.</span>
            </p>
          </div>
          <HelpTip>La petite pastille de couleur vous aide à repérer la prestation d'un coup d'œil dans votre agenda.</HelpTip>
        </HelpNote>

        {cats.length === 0 ? (
          <EmptyState
            icon={Tag}
            title="Aucune prestation"
            description="Créez vos premières prestations pour permettre la réservation en ligne."
          />
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {cats.map(c => (
              <li key={c.id} className="card-naturo" data-testid={`category-${c.id}`}>
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ background: c.color || "#186749" }} />
                    <h3 className="font-bold">{c.name}</h3>
                    {c.isActive
                      ? <Badge className="bg-accent/30 text-primary border-0 text-xs">Actif</Badge>
                      : <Badge variant="secondary" className="text-xs">Inactif</Badge>}
                  </div>
                  <div className="flex gap-1">
                    <button aria-label="Modifier la prestation" className="h-9 w-9 inline-flex items-center justify-center rounded-md hover:bg-secondary text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" onClick={() => setEditing(c)} data-testid={`button-edit-${c.id}`}><Pencil className="h-4 w-4" /></button>
                    <button aria-label="Supprimer la prestation" className="h-9 w-9 inline-flex items-center justify-center rounded-md hover:bg-destructive/10 text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" onClick={async () => { if (!(await confirm({ title: "Supprimer cette prestation ?", description: "Cette action est définitive. Pour la retirer de la réservation en ligne sans perdre l'historique, préférez le réglage « Prestation active » (crayon).", confirmLabel: "Supprimer", cancelLabel: "Annuler", destructive: true }))) return; delMut.mutate({ id: c.id }); }} data-testid={`button-delete-${c.id}`}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                {c.description && <p className="text-sm text-muted-foreground mb-3">{c.description}</p>}
                <div className="flex items-center gap-3 text-sm">
                  <span className="bg-secondary text-primary font-bold px-2 py-1 rounded-md">{durationLabel(c.durationMinutes)}</span>
                  <span className="bg-accent/30 text-primary font-bold px-2 py-1 rounded-md">{formatPrice(c.priceCents)}</span>
                  <span className="text-muted-foreground">{c.location}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <CategoryDialog
        open={!!editing} editing={editing} onClose={() => setEditing(null)}
      />
    </AppLayout>
  );
}

function CategoryDialog({ open, editing, onClose }: any) {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  // Lot 4 (action P8) — avertissement contextuel si prestation Visio sans Google connecté.
  const { data: googleStatus } = useGoogleStatus();

  if (open && data === null) {
    setData(editing === "new"
      ? { name: "", durationMinutes: 60, priceCents: 5000, location: "cabinet", color: "#186749", description: "", isActive: true }
      : { ...editing }
    );
  }

  const mut = useMutation({
    mutationFn: async () => {
      // Le PATCH serveur est strict (rejette toute clé inconnue) : n'envoyer que les
      // champs réellement éditables, pas l'objet `data` complet (qui porte id/userId
      // en mode édition puisqu'il est initialisé depuis la catégorie existante).
      const { name, description, durationMinutes, priceCents, color, isActive, location } = data;
      const payload = { name, description, durationMinutes, priceCents, color, isActive, location };
      if (editing === "new") await apiRequest("POST", "/api/categories", payload);
      else await apiRequest("PATCH", `/api/categories/${editing.id}`, payload);
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/categories"] }); toast({ title: "Enregistré", variant: "success" }); setData(null); onClose(); },
    onError: (e: any) => toast({ title: "Erreur", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setData(null); onClose(); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing === "new" ? "Nouvelle prestation" : "Modifier"}</DialogTitle></DialogHeader>
        {data && (
          <div className="space-y-3 py-2">
            <div><Label>Nom</Label><Input value={data.name} onChange={e => setData({ ...data, name: e.target.value })} data-testid="input-name" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Durée (min)</Label><Input type="number" value={data.durationMinutes} onChange={e => setData({ ...data, durationMinutes: Number(e.target.value) })} data-testid="input-duration" /></div>
              <div><Label>Tarif (€)</Label><Input type="number" value={data.priceCents / 100} onChange={e => setData({ ...data, priceCents: Math.round(Number(e.target.value) * 100) })} data-testid="input-price" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Lieu</Label>
                <Select value={data.location} onValueChange={v => setData({ ...data, location: v })}>
                  <SelectTrigger data-testid="select-location"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cabinet">Cabinet</SelectItem>
                    <SelectItem value="visio">Visio</SelectItem>
                    <SelectItem value="domicile">Domicile</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Couleur</Label><Input type="color" value={data.color} onChange={e => setData({ ...data, color: e.target.value })} className="h-10 p-1" data-testid="input-color" /></div>
            </div>
            {data.location === "visio" && googleStatus?.configured && !googleStatus?.connected && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-3 py-2 text-xs flex gap-2" data-testid="warning-visio-google">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Google Agenda n'est pas connecté :</strong> aucun lien Google Meet ne sera généré pour cette
                prestation Visio. Connectez Google dans{" "}
                <a href="/api/auth/google" className="underline font-semibold">Paramètres → Google Calendar</a>.</span>
              </div>
            )}
            <div><Label>Description</Label><Textarea rows={2} value={data.description || ""} onChange={e => setData({ ...data, description: e.target.value })} data-testid="input-description" /></div>
            <div className="flex items-center justify-between p-3 rounded-xl bg-secondary">
              <div>
                <p className="font-bold text-sm">Prestation active</p>
                <p className="text-xs text-muted-foreground">Désactivez pour la retirer de la page de réservation en ligne, sans effacer son historique.</p>
              </div>
              <Switch checked={!!data.isActive} onCheckedChange={v => setData({ ...data, isActive: v })} data-testid="switch-active" />
            </div>
            <Button onClick={() => mut.mutate()} disabled={mut.isPending || !data.name} size="lg" className="w-full" data-testid="button-save-category">
              {mut.isPending ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
