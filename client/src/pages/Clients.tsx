import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Plus, Search, ArrowRight, Users, Upload, Send, Archive, X, Download,
  FileSpreadsheet, MoreHorizontal, LayoutGrid, List, CalendarClock, Building2,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { ClientsImportDialog } from "@/components/ClientsImportDialog";
import { ContactLinks } from "@/components/ContactLinks";
import { EmptyState } from "@/components/EmptyState";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CompanyLookup } from "@/components/CompanyLookup";
import { BroadcastDialog } from "@/components/BroadcastDialog";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { triggerDownload } from "@/lib/download";
import { CABINET_TZ, formatDateHeureCabinet, formatDateNum } from "@/lib/format";
import { zonedDateKey } from "@shared/zoned-time";
import { consumeIntent } from "@/lib/url-intent";
import {
  clientStatus, clientsToCsv, countByFilter, filterAndSort, IMPORT_TEMPLATE_CSV, normalize, relativeDay,
  type ApptInfo, type ClientFilter, type ClientSort, type ClientStatus,
} from "@/lib/clients-list";
import type { Client } from "@shared/schema";

type ApptRow = { clientId: number } & ApptInfo;

const FILTERS: Array<{ value: ClientFilter; label: string; hint: string }> = [
  { value: "all", label: "Toutes", hint: "Toutes les fiches actives (hors archivées)" },
  { value: "upcoming", label: "Rendez-vous à venir", hint: "Un rendez-vous est déjà planifié" },
  { value: "active", label: "Vues récemment", hint: "Dernier rendez-vous il y a moins de 90 jours, rien de planifié" },
  { value: "dormant", label: "À relancer", hint: "Pas de rendez-vous depuis plus de 90 jours, rien de planifié" },
  { value: "never", label: "Jamais vues", hint: "Aucun rendez-vous enregistré" },
];

const STATUS_STYLE: Record<ClientStatus, { label: string; dot: string }> = {
  upcoming: { label: "Rendez-vous à venir", dot: "bg-accent" },
  active: { label: "Vue récemment", dot: "bg-primary" },
  dormant: { label: "À relancer", dot: "bg-amber-500" },
  never: { label: "Jamais vue", dot: "bg-muted-foreground/40" },
};

const initials = (c: Client) => `${c.firstName?.[0] || ""}${c.lastName?.[0] || ""}`.toUpperCase() || "?";

export default function Clients() {
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<ClientFilter>("all");
  const [sortBy, setSortBy] = useState<ClientSort>("name");
  const [view, setView] = useState<"cards" | "list">("cards");
  const [broadcasting, setBroadcasting] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Liste chargée une fois : recherche et filtres se font sur place, sans aller-retour serveur à chaque frappe.
  const { data: list, isLoading, error, refetch } = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const { data: apptRows = [] } = useQuery<ApptRow[]>({ queryKey: ["/api/clients-last-appointment"] });
  const appts = useMemo(() => new Map(apptRows.map((r) => [r.clientId, r])), [apptRows]);

  const all = useMemo(() => (list || []) as any[], [list]);
  const counts = useMemo(() => countByFilter(all, appts), [all, appts]);
  const shown = useMemo(
    () => filterAndSort(all, appts, { query: search, filter, sort: sortBy }) as unknown as Client[],
    [all, appts, search, filter, sortBy],
  );

  // Raccourci « Nouvelle cliente » du tableau de bord.
  useEffect(() => { if (consumeIntent().isNew) setCreating(true); }, []);

  // « / » place le curseur dans la recherche, comme sur la plupart des outils de liste.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || /input|textarea|select/i.test(t.tagName) || t.isContentEditable) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Le même fichier peut être choisi deux fois de suite.
  function onImportFile(file: File | undefined) {
    if (file) setImportFile(file);
    if (fileRef.current) fileRef.current.value = "";
  }

  function exportCsv() {
    triggerDownload(`clients-${zonedDateKey(Date.now())}.csv`, clientsToCsv(shown as any, appts));
    toast({ title: "Export prêt", description: `${shown.length} fiche${shown.length > 1 ? "s" : ""} : coordonnées et rendez-vous, sans donnée de santé.` });
  }

  const archivedView = filter === "archived";
  const total = counts.all + counts.archived;

  return (
    <AppLayout>
        <PageHeader
          icon={Users}
          title="Clients"
          subtitle="Vos fiches clientes : coordonnées, antécédents et historique de consultations."
          actions={
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.txt,text/csv"
                className="hidden"
                onChange={(e) => onImportFile(e.target.files?.[0])}
                data-testid="input-import-csv"
              />
              {user?.hasFullAccess && (
                <Button variant="outline" onClick={() => setBroadcasting(true)} className="hidden sm:inline-flex" data-testid="button-broadcast">
                  <Send /> Écrire à toutes
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="order-last tactile:h-11 tactile:w-11 tactile:px-0" aria-label="Importer, exporter" data-testid="button-clients-more">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel>Importer</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => fileRef.current?.click()} data-testid="button-import-clients">
                    <Upload className="h-4 w-4 mr-2" /> Importer un fichier CSV
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => triggerDownload("modele-import-clients.csv", IMPORT_TEMPLATE_CSV)} data-testid="button-import-template">
                    <FileSpreadsheet className="h-4 w-4 mr-2" /> Télécharger le modèle
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Exporter</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={exportCsv} disabled={!shown.length} data-testid="button-export-clients">
                    <Download className="h-4 w-4 mr-2" /> Exporter la liste affichée ({shown.length})
                  </DropdownMenuItem>
                  {user?.hasFullAccess && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => setBroadcasting(true)} className="sm:hidden">
                        <Send className="h-4 w-4 mr-2" /> Écrire à toutes
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button className="flex-1 sm:flex-none tactile:h-11" onClick={() => setCreating(true)} data-testid="button-new-client">
                <Plus /> Nouvelle cliente
              </Button>
            </div>
          }
        />

        {total > 0 && (
          <div className="card-naturo mb-6 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  type="search"
                  placeholder="Nom, e-mail, téléphone, ville"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setSearch("");
                    if (e.key === "Enter" && shown.length === 1) navigate(`/app/clients/${shown[0].id}`);
                  }}
                  className="pl-10 pr-9 rounded-md"
                  aria-label="Rechercher une cliente"
                  title="Raccourci : touche /"
                  data-testid="input-search-clients"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => { setSearch(""); searchRef.current?.focus(); }}
                    className="absolute right-0 top-0 flex h-full w-11 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                    aria-label="Effacer la recherche"
                    data-testid="button-clear-search"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as ClientSort)}>
                <SelectTrigger className="w-full sm:w-56" aria-label="Trier" data-testid="select-sort-clients">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="name">Tri : nom (A → Z)</SelectItem>
                  <SelectItem value="nextAppt">Tri : prochain rendez-vous</SelectItem>
                  <SelectItem value="lastAppt">Tri : dernier rendez-vous</SelectItem>
                  <SelectItem value="recent">Tri : fiche la plus récente</SelectItem>
                </SelectContent>
              </Select>
              <div className="hidden sm:flex rounded-md border border-border p-0.5" role="group" aria-label="Affichage">
                {([["cards", LayoutGrid, "Cartes"], ["list", List, "Liste"]] as const).map(([v, Icon, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setView(v)}
                    aria-pressed={view === v}
                    title={label}
                    className={`px-2.5 rounded-sm transition-colors ${view === v ? "bg-secondary text-primary" : "text-muted-foreground hover:text-foreground"}`}
                    data-testid={`button-view-${v}`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="sr-only">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrer les clientes">
              {FILTERS.map((f) => (
                <FilterChip key={f.value} active={filter === f.value} count={counts[f.value]} title={f.hint} onClick={() => setFilter(f.value)} testid={`filter-${f.value}`}>
                  {f.value !== "all" && <span className={`h-2 w-2 rounded-full ${STATUS_STYLE[f.value as ClientStatus].dot}`} />}
                  {f.label}
                </FilterChip>
              ))}
              {counts.archived > 0 && (
                <FilterChip active={archivedView} count={counts.archived} title="Fiches archivées : hors liste et hors messages groupés, historique intact" onClick={() => setFilter(archivedView ? "all" : "archived")} testid="filter-archived">
                  <Archive className="h-3.5 w-3.5" /> Archivées
                </FilterChip>
              )}
              <span className="ml-auto text-xs text-muted-foreground" aria-live="polite" data-testid="text-clients-count">
                {shown.length} fiche{shown.length > 1 ? "s" : ""}{search ? ` pour « ${search} »` : ""}
              </span>
            </div>
          </div>
        )}

        {isLoading ? (
          <Loading variant="cards" count={6} label="Chargement des clientes…" />
        ) : !list ? (
          <LoadError what="vos clientes" error={error} onRetry={refetch} />
        ) : total === 0 ? (
          <EmptyState
            icon={Users}
            title="Aucune cliente pour le moment"
            description="Créez votre première fiche, ou importez votre carnet depuis Excel ou Google Sheets (colonnes Prénom, Nom, E-mail, Téléphone)."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setCreating(true)} data-testid="button-empty-create">
                  <Plus /> Nouvelle cliente
                </Button>
                <Button variant="outline" onClick={() => fileRef.current?.click()} data-testid="button-empty-import">
                  <Upload /> Importer un CSV
                </Button>
                <Button variant="ghost" onClick={() => triggerDownload("modele-import-clients.csv", IMPORT_TEMPLATE_CSV)}>
                  <FileSpreadsheet /> Modèle CSV
                </Button>
              </div>
            }
            testid="empty-clients"
          />
        ) : shown.length === 0 ? (
          <EmptyState
            icon={archivedView ? Archive : Search}
            title={search ? "Aucune cliente trouvée" : "Aucune fiche dans ce filtre"}
            description={search ? "Vérifiez l'orthographe ou cherchez par e-mail, téléphone ou ville." : "Changez de filtre pour voir les autres fiches."}
            action={
              <Button variant="outline" onClick={() => { setSearch(""); setFilter("all"); }} data-testid="button-reset-filters">
                Tout afficher
              </Button>
            }
            testid="empty-clients"
          />
        ) : view === "list" ? (
          <div className="card-naturo p-0 overflow-x-auto">
            <table className="table-naturo">
              <thead>
                <tr><th>Cliente</th><th>Contact</th><th>Dernier rendez-vous</th><th>Prochain rendez-vous</th><th className="w-10"><span className="sr-only">Ouvrir</span></th></tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const a = appts.get(c.id);
                  return (
                    <tr key={c.id} className="cursor-pointer" onClick={() => navigate(`/app/clients/${c.id}`)} data-testid={`row-client-${c.id}`}>
                      <td>
                        <Link href={`/app/clients/${c.id}`} className="flex items-center gap-3 font-bold hover:text-primary" onClick={(e) => e.stopPropagation()}>
                          <span className="h-8 w-8 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center text-xs font-bold">{initials(c)}</span>
                          <span className="truncate">{c.lastName} {c.firstName}</span>
                        </Link>
                      </td>
                      <td className="text-muted-foreground">
                        <ContactLinks client={c} className="gap-0.5" />
                      </td>
                      <td className="text-muted-foreground whitespace-nowrap">{a?.lastApptAt ? <DateCell ms={a.lastApptAt} /> : "—"}</td>
                      <td className="whitespace-nowrap">{a?.nextApptAt ? <DateCell ms={a.nextApptAt} strong /> : <span className="text-muted-foreground">—</span>}</td>
                      <td><ArrowRight className="h-4 w-4 text-muted-foreground" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-4">
            {shown.map((c) => {
              const a = appts.get(c.id);
              const status = clientStatus(a);
              const archivedAt = (c as any).archivedAt as number | null;
              return (
                <li key={c.id} className="card-naturo relative flex min-w-0 items-center gap-3 p-3 transition-colors hover:border-primary sm:flex-col sm:items-stretch sm:p-5" data-testid={`card-client-${c.id}`}>
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:flex-none">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary font-bold text-primary" aria-hidden="true">{initials(c)}</div>
                    <div className="min-w-0 flex-1">
                      {/* Le lien couvre toute la carte (after:inset-0) sans englober les boutons d'action. */}
                      <Link href={`/app/clients/${c.id}`} className="line-clamp-2 font-bold [overflow-wrap:anywhere] hover:text-primary sm:line-clamp-1 after:absolute after:inset-0 after:content-['']">
                        {c.firstName} {c.lastName}
                      </Link>
                      {c.companyName && (
                        <p className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex"><Building2 className="h-3 w-3 shrink-0" aria-hidden="true" /> <span className="truncate">{c.companyName}</span></p>
                      )}
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        {archivedAt ? (
                          <><Archive className="h-3 w-3 shrink-0" aria-hidden="true" /> Archivée le {formatDateNum(archivedAt)}</>
                        ) : a?.nextApptAt ? (
                          <><span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_STYLE.upcoming.dot}`} /> <span>Rendez-vous {relativeDay(a.nextApptAt)}</span></>
                        ) : (
                          <><span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_STYLE[status].dot}`} /> {STATUS_STYLE[status].label}</>
                        )}
                      </p>
                    </div>
                    <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
                  </div>
                  <ContactLinks client={c} icons className="relative z-10 shrink-0 sm:hidden" />

                  <div className="hidden space-y-1 text-sm sm:block" data-testid={`text-last-appt-${c.id}`}>
                    {a?.nextApptAt && (
                      <p className="flex items-center gap-2 font-semibold text-primary">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Prochain : {new Date(a.nextApptAt).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, weekday: "short", day: "numeric", month: "short" })}
                      </p>
                    )}
                    <p className="text-muted-foreground">
                      {a?.lastApptAt ? `Dernier rendez-vous ${relativeDay(a.lastApptAt)} (${formatDateNum(a.lastApptAt)})` : "Aucun rendez-vous passé"}
                    </p>
                  </div>
                  <ContactLinks client={c} className="relative z-10 mt-auto hidden sm:flex" />
                </li>
              );
            })}
          </ul>
        )}

      <ClientsImportDialog file={importFile} onClose={() => setImportFile(null)} onPickAnother={() => fileRef.current?.click()} />
      <NewClientDialog
        open={creating}
        onClose={() => setCreating(false)}
        existing={list || []}
        onCreated={(id) => navigate(`/app/clients/${id}`)}
      />
      <BroadcastDialog open={broadcasting} onClose={() => setBroadcasting(false)} />
    </AppLayout>
  );
}

function FilterChip({ active, count, title, onClick, testid, children }: {
  active: boolean; count: number; title: string; onClick: () => void; testid: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-sm transition-colors tactile:min-h-11 ${
        active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary hover:text-primary"
      }`}
      data-testid={testid}
    >
      {children}
      <span className={`text-xs tabular-nums ${active ? "opacity-90" : "text-muted-foreground"}`}>{count}</span>
    </button>
  );
}

function DateCell({ ms, strong }: { ms: number; strong?: boolean }) {
  return (
    <span title={formatDateHeureCabinet(ms)}>
      <span className={strong ? "text-primary font-semibold" : undefined}>{formatDateNum(ms)}</span>
      <span className="block text-xs text-muted-foreground">{relativeDay(ms)}</span>
    </span>
  );
}

function NewClientDialog({ open, onClose, existing, onCreated }: { open: boolean; onClose: () => void; existing: Client[]; onCreated: (id: number) => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const confirm = useConfirm();
  // Lot 1 (décision 5) — la fiche client gratuite se limite aux coordonnées :
  // le champ « Date de naissance » (donnée étendue, ignorée par le serveur en
  // gratuit) est masqué au lieu d'être silencieusement perdu à l'enregistrement.
  const fullAccess = !!user?.hasFullAccess;
  const emptyForm = { firstName: "", lastName: "", email: "", phone: "", dateOfBirth: "", clientType: "particulier", companyName: "", companySiret: "", companyVatNumber: "", address: "", postalCode: "", city: "" };
  const [data, setData] = useState(emptyForm);
  const isPro = data.clientType !== "particulier";
  const createMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/clients", {
      ...data,
      companyName: isPro ? data.companyName || null : null,
      companySiret: isPro ? data.companySiret || null : null,
      companyVatNumber: isPro ? data.companyVatNumber || null : null,
      // Naissance et adresse : réservées à l'abonnement, le serveur refuserait toute la fiche.
      dateOfBirth: (fullAccess && data.dateOfBirth) || null,
      address: (fullAccess && data.address) || null,
      postalCode: (fullAccess && data.postalCode) || null,
      city: (fullAccess && data.city) || null,
    })).json(),
    onSuccess: (created: Client) => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: "Fiche créée", description: "Complétez-la quand vous voulez.", variant: "success" });
      setData(emptyForm);
      onClose();
      if (created?.id) onCreated(created.id);
    },
    onError: (e: any) => toast({ title: "Fiche non créée", description: e.message, variant: "destructive" }),
  });

  async function submit() {
    if (createMut.isPending || !data.firstName.trim() || !data.lastName.trim()) return;
    // Lot 5 (QC Client) — détection de doublon à la création : même nom
    // complet (accents ignorés) ou même email → confirmation avant de créer une 2e fiche.
    const nom = normalize(`${data.firstName} ${data.lastName}`);
    const email = normalize(data.email);
    const doublon = existing.find((c) =>
      normalize(`${c.firstName} ${c.lastName}`) === nom ||
      (email && normalize(c.email) === email));
    if (doublon) {
      const ok = await confirm({
        title: "Cette cliente existe peut-être déjà",
        description: `Une fiche « ${doublon.firstName} ${doublon.lastName}${doublon.email ? `, ${doublon.email}` : ""} » existe déjà. Créer une seconde fiche éclaterait son historique. Créer quand même ?`,
        confirmLabel: "Créer quand même",
        cancelLabel: "Annuler",
      });
      if (!ok) return;
    }
    createMut.mutate();
  }

  // Fermer avec une saisie en cours demande d'abord : un doigt à côté de la fenêtre l'effaçait.
  const typed = JSON.stringify(data) !== JSON.stringify(emptyForm);
  async function close() {
    if (typed && !(await confirm({ title: "Abandonner cette fiche ?", description: "Ce que vous avez saisi sera perdu.", confirmLabel: "Abandonner", cancelLabel: "Continuer la saisie", destructive: true }))) return;
    setData(emptyForm);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) void close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" onInteractOutside={(e) => { if (typed) e.preventDefault(); }}>
        <DialogHeader><DialogTitle>Nouvelle cliente</DialogTitle></DialogHeader>
        <form className="space-y-3 py-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Prénom *"><Input id="new-firstName" autoFocus autoComplete="off" maxLength={255} value={data.firstName} onChange={e => setData({ ...data, firstName: e.target.value })} data-testid="input-firstName" /></Field>
            <Field label="Nom *"><Input id="new-lastName" autoComplete="off" maxLength={255} value={data.lastName} onChange={e => setData({ ...data, lastName: e.target.value })} data-testid="input-lastName" /></Field>
          </div>
          <Field label="E-mail" help="Sans adresse, elle ne reçoit ni confirmation ni rappel."><Input id="new-email" type="email" autoComplete="off" maxLength={255} value={data.email} onChange={e => setData({ ...data, email: e.target.value })} data-testid="input-email" /></Field>
          <Field label="Téléphone"><Input id="new-phone" type="tel" autoComplete="off" maxLength={50} value={data.phone} onChange={e => setData({ ...data, phone: e.target.value })} data-testid="input-phone" /></Field>
          {fullAccess && (
            <Field label="Date de naissance"><Input id="new-dob" type="date" value={data.dateOfBirth} onChange={e => setData({ ...data, dateOfBirth: e.target.value })} data-testid="input-dob" /></Field>
          )}
          {/* Lot 4 (action C5) — facturation B2B : client particulier ou entreprise */}
          <div>
            <Label htmlFor="new-client-type">Type de client</Label>
            <Select value={data.clientType} onValueChange={v => setData({ ...data, clientType: v })}>
              <SelectTrigger id="new-client-type" className="mt-1.5" data-testid="select-new-client-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="particulier">Particulier</SelectItem>
                <SelectItem value="entreprise">Entreprise ou professionnel</SelectItem>
                <SelectItem value="association">Association</SelectItem>
                <SelectItem value="public">Organisme public</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {isPro && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Raison sociale" className="col-span-2"><Input maxLength={255} value={data.companyName} onChange={e => setData({ ...data, companyName: e.target.value })} data-testid="input-new-company-name" /></Field>
              <div className="col-span-2">
                <div className="flex items-end gap-2">
                  <Field label="SIREN ou SIRET" className="flex-1"><Input maxLength={32} inputMode="numeric" value={data.companySiret} onChange={e => setData({ ...data, companySiret: e.target.value })} data-testid="input-new-company-siret" /></Field>
                  <CompanyLookup
                    initialQuery={data.companySiret || data.companyName}
                    testid="button-new-client-lookup"
                    onPick={(r) => setData({
                      ...data,
                      clientType: data.clientType === "entreprise" ? r.clientKind : data.clientType,
                      companyName: r.name,
                      companySiret: r.siret || r.siren,
                      companyVatNumber: r.vatNumber || data.companyVatNumber,
                      address: r.address || data.address,
                      postalCode: r.postalCode || data.postalCode,
                      city: r.city || data.city,
                    })}
                  />
                </div>
              </div>
              <Field label="N° de TVA intracommunautaire" className="col-span-2"><Input maxLength={32} value={data.companyVatNumber} onChange={e => setData({ ...data, companyVatNumber: e.target.value })} data-testid="input-new-company-vat" /></Field>
              {fullAccess && (
                <>
                  <Field label="Adresse" className="col-span-2"><Input value={data.address} onChange={e => setData({ ...data, address: e.target.value })} data-testid="input-new-company-address" /></Field>
                  <Field label="Code postal"><Input maxLength={20} value={data.postalCode} onChange={e => setData({ ...data, postalCode: e.target.value })} data-testid="input-new-company-postal" /></Field>
                  <Field label="Ville"><Input maxLength={255} value={data.city} onChange={e => setData({ ...data, city: e.target.value })} data-testid="input-new-company-city" /></Field>
                </>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Seuls le prénom et le nom sont obligatoires : le reste se complète depuis la fiche.</p>
          <Button
            type="submit"
            disabled={createMut.isPending || !data.firstName.trim() || !data.lastName.trim()}
            size="lg" className="w-full" data-testid="button-submit-client"
          >{createMut.isPending ? "Création…" : "Créer et ouvrir la fiche"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
