/**
 * client/src/pages/Solutions.tsx — Base de solutions naturelles
 *
 * Catalogue de référence (plantes, HE, compléments, fleurs de Bach, bourgeons,
 * hydrolats, oligo-éléments) consultable et cherchable. Entrées globales (lecture
 * seule, duplicables) + entrées perso du praticien (modifiables/supprimables).
 * Sert d'aide à la construction des programmes.
 *
 * Liste compacte (une ligne par fiche) qui se déplie sur place au clic.
 * Précautions structurées par critère (shared/solutions.ts) : le filtre « Cliente
 * concernée » masque les fiches contre-indiquées et signale celles à prudence.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Search, Pencil, Trash2, Leaf, AlertTriangle, Copy, ChevronDown, X, Sparkles, Loader2, SlidersHorizontal } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, RESSOURCES_TABS } from "@/components/SubNav";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";
import { Field } from "@/components/Field";
import { FilterChip } from "@/components/FilterChip";
import { Notice } from "@/components/Notice";
import { HelpNote } from "@/components/HelpNote";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { useConfirm } from "@/hooks/use-confirm";
import { useDialogGuard } from "@/hooks/use-dialog-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { filterSolutions, countByCategory } from "@/lib/solutions-filter";
import { mergeAiDraft, NOTHING_FILLED, type AiProposal } from "@/lib/solution-draft";
import { plural } from "@/lib/format";
import { AMBER, RED } from "@/lib/status";
import {
  SOLUTION_CATEGORIES, SOLUTION_CATEGORY_PLURALS, SAFETY_CRITERIA, SAFETY_KEYS, SAFETY_LABELS, SAFETY_LEVEL_LABELS,
  parseSafety, parseList, safetyAlerts, type Safety, type SafetyKey, type SafetyLevel,
} from "@shared/solutions";
import type { NaturalSolution } from "@shared/schema";
import { useAuth } from "@/lib/auth";
import { FeatureGate } from "@/components/FeatureGate";

const LEVEL_STYLES: Record<SafetyLevel, string> = {
  ci: RED,
  prudence: AMBER,
};

type Draft = {
  name: string;
  category: string;
  properties: string;
  usageNotes: string;
  contraindications: string;
  form: string;
  cureDuration: string;
  synergies: string; // saisie : noms séparés par des virgules
  sources: string;
  safety: Safety;
};
/** id null = création (nouvelle fiche ou copie d'une fiche de base). */
type Editing = { id: number | null; init: Draft; title: string };

const EMPTY_DRAFT: Draft = {
  name: "", category: "Plante", properties: "", usageNotes: "", contraindications: "",
  form: "", cureDuration: "", synergies: "", sources: "", safety: {},
};

function draftOf(s: NaturalSolution): Draft {
  return {
    name: s.name,
    category: s.category,
    properties: s.properties ?? "",
    usageNotes: s.usageNotes ?? "",
    contraindications: s.contraindications ?? "",
    form: s.form ?? "",
    cureDuration: s.cureDuration ?? "",
    synergies: parseList(s.synergies).join(", "),
    sources: s.sources ?? "",
    safety: parseSafety(s.safety),
  };
}

function SafetyList({ safety }: { safety: Safety }) {
  const groups = (["ci", "prudence"] as const)
    .map((level) => ({ level, keys: SAFETY_KEYS.filter((k) => safety[k] === level) }))
    .filter((g) => g.keys.length);
  return (
    <>
      {groups.map(({ level, keys }) => (
        <div key={level} className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold">{SAFETY_LEVEL_LABELS[level]} :</span>
          {keys.map((k) => <span key={k} className={`rounded-sm px-2 py-0.5 text-xs font-semibold ${LEVEL_STYLES[level]}`}>{SAFETY_LABELS[k]}</span>)}
        </div>
      ))}
    </>
  );
}

const NO_SOLUTIONS: NaturalSolution[] = [];
const NO_PROFILE: SafetyKey[] = [];

function Solutions() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: rawSolutions = NO_SOLUTIONS, isPending, isError, error, refetch } = useQuery<NaturalSolution[]>({ queryKey: ["/api/solutions"] });
  // Ordre des onglets (Plantes d'abord), puis alphabétique.
  const solutions = useMemo(() => {
    const rank = (c: string) => { const i = (SOLUTION_CATEGORIES as readonly string[]).indexOf(c); return i < 0 ? 99 : i; };
    return [...rawSolutions].sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name, "fr"));
  }, [rawSolutions]);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [profile, setProfile] = useState<SafetyKey[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  // « Afficher quand même » : la fiche contre-indiquée se montre, profil toujours coché, donc avec son alerte.
  const [showHidden, setShowHidden] = useState(false);
  const hidingProfile = showHidden ? NO_PROFILE : profile;
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [editing, setEditing] = useState<Editing | null>(null);

  // La recherche couvre aussi précautions, usage et forme, sans accents ; catégorie
  // et profil se cumulent avec le texte tapé sans l'écraser.
  const filtered = useMemo(
    () => filterSolutions(solutions, { search, category: catFilter, profile: hidingProfile }),
    [solutions, search, catFilter, hidingProfile],
  );
  // Compteurs des onglets : recherche et profil appliqués, catégorie non.
  const counts = useMemo(
    () => countByCategory(filterSolutions(solutions, { search, profile: hidingProfile })),
    [solutions, search, hidingProfile],
  );
  const hiddenByProfile = useMemo(
    () => (profile.length ? filterSolutions(solutions, { search, category: catFilter }).length - filtered.length : 0),
    [solutions, search, catFilter, profile, filtered],
  );
  const totalInTabs = Object.values(counts).reduce((a, b) => a + b, 0);
  const categories = SOLUTION_CATEGORIES.filter((c) => solutions.some((s) => s.category === c));
  const hasFilters = !!search.trim() || catFilter !== "all" || profile.length > 0;
  const byName = useMemo(() => new Map(solutions.map((s) => [s.name, s])), [solutions]);

  // Filtre changé au milieu de la liste : le début des résultats revient sous la barre de recherche.
  const bar = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const above = results.current!.getBoundingClientRect().top - bar.current!.getBoundingClientRect().bottom;
    if (above < 0) window.scrollBy({ top: above, behavior: "instant" });
  }, [search, catFilter]);

  const delMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/solutions/${id}`),
    onMutate: async (id: number) => {
      await queryClient.cancelQueries({ queryKey: ["/api/solutions"] });
      const prev = queryClient.getQueryData(["/api/solutions"]);
      queryClient.setQueryData(["/api/solutions"], (old: any) => (old ?? []).filter((it: any) => it.id !== id));
      return { prev };
    },
    onSuccess: () => { toast({ title: "Fiche supprimée", variant: "success" }); },
    onError: (e: Error, _id, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(["/api/solutions"], ctx.prev);
      toast({ title: "Suppression impossible", description: e.message, variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/solutions"] }),
  });

  async function remove(s: NaturalSolution) {
    if (!(await confirm({ title: `Supprimer « ${s.name} » ?`, description: "Votre fiche sera définitivement supprimée.", confirmLabel: "Supprimer", cancelLabel: "Annuler", destructive: true }))) return;
    delMut.mutate(s.id);
  }

  function toggle(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleProfile(k: SafetyKey) {
    setShowHidden(false);
    setProfile((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  }

  // Synergie cliquée : on affiche cette fiche, dépliée.
  function showSolution(name: string) {
    const target = byName.get(name);
    setSearch(name);
    setCatFilter("all");
    if (target) setExpanded((prev) => new Set(prev).add(target.id));
  }

  function resetFilters() {
    setSearch("");
    setCatFilter("all");
    setProfile([]);
    setShowHidden(false);
  }

  // Rien à montrer parce que le profil masque tout : le dire, avec la raison, plutôt que « aucune solution ».
  const hiddenOnly = !filtered.length && hiddenByProfile > 0;
  const hiddenLabels = hiddenOnly
    ? profile.filter((k) => filterSolutions(solutions, { search, category: catFilter }).some((s) => parseSafety(s.safety)[k] === "ci")).map((k) => SAFETY_LABELS[k])
    : [];

  return (
    <AppLayout>
      <SubNav group="ressources" tabs={RESSOURCES_TABS} />
      <PageHeader
        title="Bibliothèque de référence"
        subtitle={solutions.length > 0
          ? `${solutions.length} fiches de solutions naturelles, prêtes à glisser dans vos programmes.`
          : "Votre catalogue de solutions naturelles."}
        icon={Leaf}
        actions={
          <Button
            onClick={() => setEditing({ id: null, title: "Nouvelle fiche", init: EMPTY_DRAFT })}
            data-testid="button-new-solution"
          >
            <Plus /> Nouvelle fiche
          </Button>
        }
      />

      <HelpNote>
        <p>
          Cette page est une <strong>bibliothèque de référence</strong> : plantes, huiles essentielles,
          compléments, fleurs de Bach, bourgeons, hydrolats et oligo-éléments, avec leurs propriétés, leurs
          précautions et des conseils d'usage. Elle vous évite de partir de zéro quand vous construisez un{" "}
          <strong>programme d'hygiène de vie</strong>.
        </p>
        <div>
          <p className="font-semibold text-foreground mb-2">Comment ça marche ?</p>
          <ul>
            <li><strong>Cherchez</strong> une solution par nom, propriété ou précaution, avec ou sans accents, ou choisissez une catégorie.</li>
            <li><strong>Cliquez sur une ligne</strong> pour déplier la fiche complète.</li>
            <li><strong>Cliente concernée</strong> : cochez grossesse, anticoagulants… pour masquer les fiches contre-indiquées.</li>
            <li><strong>Dupliquez une fiche de base</strong> pour l'adapter, ou ajoutez la vôtre (l'IA peut la pré-remplir).</li>
            <li>Depuis un <strong>programme</strong>, bouton « Piocher dans la base » : les traitements de la cliente sont croisés avec les précautions.</li>
          </ul>
        </div>
      </HelpNote>

      <p className="mb-6 max-w-[75ch] text-sm text-muted-foreground">
        Information d'hygiène de vie à visée naturopathique : ne remplace pas un avis médical.
        Une fiche sans précaution signalée n'est pas pour autant sans risque : vérifiez toujours le terrain
        et les traitements avant tout conseil.
      </p>

      {/* Recherche et catégories restent sous la main : la liste fait plus de dix écrans. Au téléphone, sous l'en-tête. */}
      <div ref={bar} className="sticky top-[3.75rem] z-10 -mx-4 mb-1 bg-background px-4 py-2 md:top-0 lg:mx-0 lg:px-0">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Rechercher une solution"
            placeholder="Nom, propriété, précaution…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            data-testid="input-search-solution"
          />
        </div>

        {/* Écran étroit : les catégories tiennent sur une ligne qui défile. */}
        <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0" role="group" aria-label="Catégories">
          {[["all", "Toutes", totalInTabs] as const, ...categories.map((c) => [c, SOLUTION_CATEGORY_PLURALS[c] || c, counts[c] || 0] as const)].map(([value, label, n]) => (
            <FilterChip key={value} active={catFilter === value} onClick={() => setCatFilter(value)} count={n} testid={`tab-category-${value === "all" ? "all" : value.toLowerCase().replace(/\s+/g, "-")}`}>
              {label}
            </FilterChip>
          ))}
        </div>
      </div>

      {/* Profil : replié au téléphone, mais un critère coché reste toujours visible. */}
      <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-labelledby="solutions-profil">
        <span id="solutions-profil" className="hidden text-sm font-semibold sm:inline">Cliente concernée</span>
        <Button type="button" variant="outline" size="sm" className="sm:hidden" aria-expanded={profileOpen} onClick={() => setProfileOpen((o) => !o)} data-testid="button-toggle-profile">
          <SlidersHorizontal /> Cliente concernée{profile.length > 0 ? ` (${profile.length})` : ""}
        </Button>
        {SAFETY_CRITERIA.map(({ key, label }) => {
          const active = profile.includes(key);
          return (
            <FilterChip key={key} active={active} onClick={() => toggleProfile(key)} className={active || profileOpen ? undefined : "hidden sm:inline-flex"} testid={`chip-profile-${key}`}>
              {label}
            </FilterChip>
          );
        })}
        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={resetFilters} data-testid="button-reset-filters">
            <X /> Tout effacer
          </Button>
        )}
      </div>
      {profile.length > 0 && !hiddenOnly && (
        <p className="mb-3 text-sm text-muted-foreground" role="status" data-testid="text-profile-note">
          {showHidden
            ? "Fiches contre-indiquées affichées, avec leur alerte. "
            : hiddenByProfile > 0
            ? `${plural(hiddenByProfile, "fiche contre-indiquée masquée", "fiches contre-indiquées masquées")}. `
            : "Aucune fiche contre-indiquée dans cette sélection. "}
          Les fiches à prudence restent visibles et sont signalées.
        </p>
      )}

      <div ref={results}>
        {isPending ? (
          <Loading variant="list" count={6} label="Chargement des solutions…" />
        ) : isError ? (
          <LoadError what="la bibliothèque" error={error} onRetry={refetch} />
        ) : hiddenOnly ? (
          <EmptyState
            icon={AlertTriangle}
            title={hiddenByProfile > 1 ? `${hiddenByProfile} fiches masquées` : "Fiche masquée"}
            description={`Contre-indiquée${hiddenByProfile > 1 ? "s" : ""} pour : ${hiddenLabels.join(", ")}.`}
            action={<Button variant="outline" onClick={() => setShowHidden(true)} data-testid="button-show-hidden">Afficher quand même</Button>}
            testid="empty-solutions"
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Leaf}
            title={hasFilters ? "Aucune solution trouvée" : "Bibliothèque vide"}
            description={hasFilters ? "Essayez un autre mot, ou ajoutez votre propre fiche." : "Ajoutez votre première fiche."}
            action={(
              <div className="flex flex-wrap justify-center gap-2">
                {hasFilters && <Button variant="outline" onClick={resetFilters} data-testid="button-empty-reset">Effacer les filtres</Button>}
                <Button onClick={() => setEditing({ id: null, title: "Nouvelle fiche", init: { ...EMPTY_DRAFT, name: search.trim() } })} data-testid="button-empty-new-solution"><Plus /> Nouvelle fiche</Button>
              </div>
            )}
            testid="empty-solutions"
          />
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground" data-testid="text-solutions-count">
              {plural(filtered.length, "fiche")}
            </p>
            <ul className="card-naturo p-0 divide-y divide-border overflow-hidden">
              {filtered.map((s) => {
                const open = expanded.has(s.id);
                const safety = parseSafety(s.safety);
                const alerts = safetyAlerts(safety, profile);
                const synergies = parseList(s.synergies);
                const hasPrecautions = !!s.contraindications || Object.keys(safety).length > 0;
                return (
                  <li key={s.id} data-testid={`solution-${s.id}`}>
                    <button
                      type="button"
                      onClick={() => toggle(s.id)}
                      aria-expanded={open}
                      className={`w-full text-left flex items-center gap-3 px-4 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${open ? "bg-secondary/60" : "hover:bg-secondary/60"}`}
                      data-testid={`button-open-solution-${s.id}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                          <span className="font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {[s.category, s.userId !== null && "ma fiche", hasPrecautions && !alerts.length && "précautions"].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        {alerts.length > 0 && (
                          <p className={`mt-1 flex items-start gap-1.5 text-sm font-semibold ${alerts[0].level === "ci" ? "text-destructive" : "text-amber-800 dark:text-amber-300"}`} data-testid={`badge-prudence-${s.id}`}>
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{alertText(alerts)}</span>
                          </p>
                        )}
                        {!open && s.properties && <p className="text-sm text-muted-foreground mt-0.5 line-clamp-1">{s.properties}</p>}
                      </div>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>

                    {open && (
                      <div className="space-y-4 bg-secondary/30 px-4 pb-4 pt-2 text-sm [&_p]:max-w-[75ch]" data-testid={`detail-solution-${s.id}`}>
                        {s.properties && <div><h4 className="mb-0.5">Propriétés</h4><p>{s.properties}</p></div>}
                        {s.usageNotes && <div><h4 className="mb-0.5">Conseils d'usage</h4><p>{s.usageNotes}</p></div>}
                        {(s.form || s.cureDuration) && (
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                            {s.form && <div><dt className="font-semibold text-heading">Forme</dt><dd>{s.form}</dd></div>}
                            {s.cureDuration && <div><dt className="font-semibold text-heading">Durée de cure</dt><dd>{s.cureDuration}</dd></div>}
                          </dl>
                        )}
                        {synergies.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-heading">Synergies :</span>
                            {synergies.map((n) => byName.has(n) ? (
                              <Button key={n} type="button" variant="outline" size="sm" onClick={() => showSolution(n)}>{n}</Button>
                            ) : (
                              <span key={n}>{n}</span>
                            ))}
                          </div>
                        )}
                        {hasPrecautions && (
                          <div className="space-y-1.5">
                            <h4>Précautions</h4>
                            <SafetyList safety={safety} />
                            {s.contraindications && <p>{s.contraindications}</p>}
                          </div>
                        )}
                        {s.sources && <p className="text-xs text-muted-foreground"><span className="font-semibold">Sources :</span> {s.sources}</p>}
                        <div className="flex flex-wrap justify-end gap-2 pt-1">
                          {s.userId !== null ? (
                            <>
                              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => remove(s)} data-testid={`button-delete-solution-${s.id}`}>
                                <Trash2 /> Supprimer
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setEditing({ id: s.id, title: "Modifier la fiche", init: draftOf(s) })} data-testid={`button-edit-solution-${s.id}`}>
                                <Pencil /> Modifier
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setEditing({ id: null, title: "Dupliquer la fiche", init: { ...draftOf(s), name: `${s.name} (ma version)` } })}
                              data-testid={`button-duplicate-solution-${s.id}`}
                            >
                              <Copy /> Dupliquer pour l'adapter
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {editing !== null && (
        <SolutionEditor editing={editing} onClose={() => setEditing(null)} />
      )}
    </AppLayout>
  );
}

function SolutionEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { toast } = useToast();
  const isNew = editing.id === null;
  const [d, setD] = useState<Draft>(editing.init);
  const nameField = useRef<HTMLInputElement>(null);
  const [nameError, setNameError] = useState<string>();
  const [aiFilled, setAiFilled] = useState(NOTHING_FILLED);
  const [aiDone, setAiDone] = useState(false);
  const { requestClose, dialogProps } = useDialogGuard(JSON.stringify(d) !== JSON.stringify(editing.init), "cette fiche", onClose);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  const setLevel = (k: SafetyKey, v: string) =>
    setD((p) => {
      const safety = { ...p.safety };
      if (v === "ci" || v === "prudence") safety[k] = v; else delete safety[k];
      return { ...p, safety };
    });

  const aiMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/solutions/ai-draft", { name: d.name, category: d.category })).json(),
    onSuccess: (proposal: AiProposal) => {
      const { draft, filled } = mergeAiDraft(d, proposal, aiFilled);
      setD(draft);
      setAiFilled(filled);
      setAiDone(true);
    },
    onError: (e: any) => toast({ title: "Pré-remplissage impossible", description: e.message, variant: "destructive" }),
  });

  const mut = useMutation({
    mutationFn: async () => {
      const body = {
        name: d.name.trim(),
        category: d.category,
        properties: d.properties || null,
        contraindications: d.contraindications || null,
        usageNotes: d.usageNotes || null,
        form: d.form || null,
        cureDuration: d.cureDuration || null,
        sources: d.sources || null,
        synergies: d.synergies.split(",").map((x) => x.trim()).filter(Boolean),
        safety: d.safety,
      };
      if (isNew) await apiRequest("POST", "/api/solutions", body);
      else await apiRequest("PATCH", `/api/solutions/${editing.id}`, body);
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/solutions"] }); toast({ title: isNew ? "Fiche créée" : "Fiche enregistrée", variant: "success" }); onClose(); },
    onError: (e: any) => toast({ title: "Enregistrement impossible", description: e.message, variant: "destructive" }),
  });

  function save() {
    if (d.name.trim()) return mut.mutate();
    setNameError("Donnez un nom à la fiche.");
    nameField.current?.focus();
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) void requestClose(); }}>
      <DialogContent className="flex max-w-3xl flex-col gap-0 p-0 sm:p-0" aria-describedby={undefined} {...dialogProps}>
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 sm:px-6"><DialogTitle>{editing.title}</DialogTitle></DialogHeader>
        {/* Le défilement est sur le div : un fieldset ne se laisse pas rétrécir dans une colonne flex. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
        <fieldset disabled={aiMut.isPending} className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_14rem]">
            <Field label="Nom" error={nameError}>
              <Input ref={nameField} value={d.name} maxLength={255} onChange={(e) => { set("name", e.target.value); setNameError(undefined); }} data-testid="input-solution-name" />
            </Field>
            <div className="space-y-1.5">
              <Label htmlFor="solution-categorie">Catégorie</Label>
              <Select value={d.category} onValueChange={(v) => set("category", v)}>
                <SelectTrigger id="solution-categorie" data-testid="select-solution-category"><SelectValue /></SelectTrigger>
                <SelectContent>{SOLUTION_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Button type="button" variant="outline" onClick={() => aiMut.mutate()} disabled={d.name.trim().length < 2 || aiMut.isPending} data-testid="button-ai-draft-solution">
              {aiMut.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {aiMut.isPending ? "Proposition en cours…" : "Pré-remplir avec l'IA"}
            </Button>
            <p className="text-xs text-muted-foreground">À partir du nom et de la catégorie. Ce que vous avez écrit est conservé.</p>
          </div>
          {aiDone && (
            <Notice tone="warning" role="status" testid="text-ai-warning">
              Champs vides complétés, vos textes sont conservés. Relisez et corrigez chaque champ, précautions comprises, avant d'enregistrer.
            </Notice>
          )}

          <Field label="Propriétés / indications"><Textarea maxLength={2000} value={d.properties} onChange={(e) => set("properties", e.target.value)} data-testid="input-solution-properties" /></Field>
          <Field label="Conseils d'usage et posologie"><Textarea maxLength={2000} value={d.usageNotes} onChange={(e) => set("usageNotes", e.target.value)} data-testid="input-solution-usage" /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Forme"><Input maxLength={255} value={d.form} onChange={(e) => set("form", e.target.value)} placeholder="Infusion, gélule…" /></Field>
            <Field label="Durée de cure"><Input maxLength={255} value={d.cureDuration} onChange={(e) => set("cureDuration", e.target.value)} placeholder="Cure de 3 semaines" /></Field>
          </div>
          <Field label="Précautions / contre-indications"><Textarea maxLength={2000} value={d.contraindications} onChange={(e) => set("contraindications", e.target.value)} data-testid="input-solution-contraindications" /></Field>

          <section aria-labelledby="solution-profils">
            <h3 id="solution-profils" className="text-base">Précautions par profil</h3>
            <p className="mb-3 text-sm text-muted-foreground">Servent au filtre « Cliente concernée » et aux alertes des programmes.</p>
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {SAFETY_CRITERIA.map(({ key, label }) => (
                <div key={key} className="flex flex-col gap-1 min-[360px]:flex-row min-[360px]:items-center min-[360px]:justify-between min-[360px]:gap-3">
                  <Label htmlFor={`solution-profil-${key}`} className="font-normal">{label}</Label>
                  <Select value={d.safety[key] ?? "none"} onValueChange={(v) => setLevel(key, v)}>
                    <SelectTrigger id={`solution-profil-${key}`} className="min-[360px]:w-40 min-[360px]:shrink-0" data-testid={`select-safety-${key}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Rien de signalé</SelectItem>
                      <SelectItem value="prudence">Prudence</SelectItem>
                      <SelectItem value="ci">Contre-indiqué</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          </section>

          <Field label="Synergies" help="Noms de fiches, séparés par des virgules."><Input value={d.synergies} onChange={(e) => set("synergies", e.target.value)} /></Field>
          <Field label="Sources"><Textarea maxLength={2000} value={d.sources} onChange={(e) => set("sources", e.target.value)} placeholder="Ouvrage, monographie, formation…" /></Field>
        </fieldset>
        </div>
        <DialogFooter className="shrink-0 flex-row justify-end border-t border-border px-5 py-3 sm:px-6">
          <Button variant="outline" onClick={() => void requestClose()} data-testid="button-cancel-solution">Annuler</Button>
          <Button onClick={save} disabled={mut.isPending || aiMut.isPending} data-testid="button-save-solution">
            {mut.isPending ? "Enregistrement…" : isNew ? "Créer" : "Enregistrer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** « Contre-indiquée : grossesse. Prudence : diabète » */
function alertText(alerts: ReturnType<typeof safetyAlerts>): string {
  const part = (level: "ci" | "prudence", title: string) => {
    const labels = alerts.filter((a) => a.level === level).map((a) => SAFETY_LABELS[a.key].toLowerCase());
    return labels.length ? `${title} : ${labels.join(", ")}` : "";
  };
  return [part("ci", "Contre-indiquée"), part("prudence", "Prudence")].filter(Boolean).join(". ");
}

// Écran payant remplacé par un état bloqué explicite pour un compte gratuit, jamais un bouton mort.
export default function SolutionsGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="La bibliothèque de référence" description="La bibliothèque complète de solutions naturelles est réservée à l'abonnement Naturo Pro." />;
  }
  return <Solutions />;
}
