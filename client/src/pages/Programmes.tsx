/**
 * client/src/pages/Programmes.tsx — Programmes d'hygiène de vie
 *
 * Liste filtrable (recherche, statut, cliente, tri) et builder : modèle de départ,
 * sections réordonnables contenant des conseils, étapes datées, lien client
 * optionnel, statut brouillon/envoyé, aperçu et téléchargement PDF.
 * Logique pure (filtres, nettoyage, calendrier, modèles) : `@/lib/programmes`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Plus, Pencil, Trash2, FileText, Download, X, Leaf, Copy as CopyIcon, AlertTriangle, Search,
  ChevronUp, ChevronDown, Share2, MoreHorizontal, CalendarDays, ArrowLeft,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, SUIVI_TABS } from "@/components/SubNav";
import { HelpNote } from "@/components/HelpNote";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { AutoTextarea } from "@/components/AutoTextarea";
import { ClientCombobox } from "@/components/ClientCombobox";
import { LoadError } from "@/components/LoadError";
import { NumberField } from "@/components/NumberField";
import { Loading } from "@/components/Loading";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { consumeIntent } from "@/lib/url-intent";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { filterSolutions } from "@/lib/solutions-filter";
import {
  ageFromBirthDate, detectClientRisks, hasUnrecognizedTreatments, parseSafety, safetyAlerts, solutionsMentioned, unmetAgeLimit,
  SAFETY_LABELS, type SafetyAlert,
} from "@shared/solutions";
import {
  type ProgramSection, type ProgramListItem, type StatusFilter, type SortKey, type ProgramTemplate,
  parseSections, filterPrograms, countByStatus, cleanSections, untitledSectionsWithContent,
  stageSchedule, programEndDate, formatDayFR, PROGRAM_TEMPLATES,
} from "@/lib/programmes";
import { moveItem } from "@/lib/utils";
import type { Client, NaturalSolution } from "@shared/schema";
import { useAuth } from "@/lib/auth";
import { FeatureGate } from "@/components/FeatureGate";

// ── Types ─────────────────────────────────────────────────────────────────────

/** Limites du serveur : dépassées, elles refusaient tout le programme. */
const TITLE_MAX = 255;
const ITEM_MAX = 2000;

interface Program extends ProgramListItem {
  userId: number;
  appointmentId: number | null;
  startDate?: string | null;
}

interface ObservanceData {
  today: string;
  current: number | null;
  stages: Array<{ index: number; section: string; start: string | null; end: string | null }>;
  checkins: Array<{ day: string; adherence: number; energy: number | null; note: string | null }>;
  stats: { rate: number | null; energyAvg: number | null; streak: number; checkinDays: number; windowDays: number };
  stats30: { rate: number | null; checkinDays: number };
}

const ADHERENCE_LABEL = ["Non suivi", "En partie", "Suivi"];
const ADHERENCE_CLASS = [
  "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
];

/** Lot 3a — observance saisie par la cliente dans son espace (relevé quotidien). */
function ObservancePanel({ programId }: { programId: number }) {
  const { data } = useQuery<ObservanceData>({ queryKey: ["/api/programmes", programId, "checkins"] });
  if (!data) return null;
  const etape = data.current != null ? data.stages.find((st) => st.index === data.current) : null;
  return (
    <div className="rounded-lg border p-4 space-y-2" data-testid="panel-observance">
      <p className="font-semibold text-sm">Observance (relevés de la cliente)</p>
      {etape && <p className="text-sm">Étape en cours : <strong>{etape.section}</strong></p>}
      {data.checkins.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun relevé pour l'instant. La cliente le remplit chaque jour depuis son espace.</p>
      ) : (
        <>
          <p className="text-sm">
            {data.stats.rate != null ? <>Suivi à <strong>{data.stats.rate} %</strong> sur 14 jours</> : "Aucun relevé ces 14 derniers jours"}
            {data.stats30.rate != null ? ` · ${data.stats30.rate} % sur 30 jours` : ""}
            {data.stats.energyAvg != null ? ` · énergie moyenne ${String(data.stats.energyAvg).replace(".", ",")}/5` : ""}
          </p>
          <ul className="space-y-1 max-h-48 overflow-y-auto">
            {data.checkins.slice(0, 14).map((c) => (
              <li key={c.day} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-24 text-muted-foreground">{new Date(`${c.day}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}</span>
                <span className={`rounded-sm px-1.5 py-0.5 text-xs font-bold ${ADHERENCE_CLASS[c.adherence] ?? ""}`}>{ADHERENCE_LABEL[c.adherence] ?? "?"}</span>
                {c.energy != null && <span className="text-xs text-muted-foreground">énergie {c.energy}/5</span>}
                {c.note && <span className="text-xs italic text-muted-foreground">« {c.note} »</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
}

// ── Choix du modèle de départ (nouveau programme) ─────────────────────────────

function TemplatePicker({ onPick }: { onPick: (t: ProgramTemplate) => void }) {
  return (
    <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
      <p className="text-sm text-muted-foreground">
        Partez d'un modèle : tous les conseils restent modifiables avant l'envoi.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {PROGRAM_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onPick(t)}
            className="text-left border rounded-lg p-4 hover:border-primary hover:bg-primary/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            data-testid={`button-template-${t.id}`}
          >
            <span className="font-semibold block">{t.label}</span>
            <span className="text-xs text-muted-foreground block mt-1">{t.description}</span>
            <span className="text-xs text-primary block mt-2">
              {t.id === "vierge" ? "Commencer vide" : `${t.sections().length} sections`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** « Contre-indiqué : Anticoagulants · Prudence : Thyroïde · Déconseillé avant 18 ans ». */
function AlertLabels({ alerts, minAge }: { alerts: SafetyAlert[]; minAge: number | null }) {
  const ci = alerts.filter(a => a.level === "ci").map(a => SAFETY_LABELS[a.key]);
  const pr = alerts.filter(a => a.level === "prudence").map(a => SAFETY_LABELS[a.key]);
  return (
    <>
      {ci.length > 0 && <span className="text-red-700 dark:text-red-300">Contre-indiqué : {ci.join(", ")}</span>}
      {ci.length > 0 && pr.length > 0 && " · "}
      {pr.length > 0 && <span>Prudence : {pr.join(", ")}</span>}
      {minAge !== null && <span>{alerts.length > 0 && " · "}Déconseillé avant {minAge} ans</span>}
    </>
  );
}

// ── Éditeur de programme ──────────────────────────────────────────────────────

interface ProgramEditorProps {
  initial?: Program | null;
  template?: ProgramTemplate | null;
  /** Cliente présélectionnée (arrivée depuis sa fiche). */
  forClient?: number | null;
  clients: Client[];
  /** Fermeture effective (après éventuelle confirmation). */
  onClose: () => void;
  /** Le programme devient une copie rattachée à une autre cliente. */
  onDuplicated: (copy: Program) => void;
  /** Le parent demande par là s'il peut quitter la saisie (Échap, clic dehors, retour). */
  registerCanLeave: (fn: () => Promise<boolean>) => void;
}

function ProgramEditor({ initial, template, forClient, clients, onClose, onDuplicated, registerCanLeave }: ProgramEditorProps) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const isNew = !initial;

  const [title, setTitle] = useState(initial?.title ?? template?.title ?? "Programme d'hygiène de vie");
  const [clientId, setClientId] = useState<string>(String((initial ? initial.clientId : forClient) ?? ""));
  const [status, setStatus] = useState<"draft" | "sent">(initial?.status ?? "draft");
  const [startDate, setStartDate] = useState<string>(initial?.startDate ?? "");
  const [sections, setSections] = useState<ProgramSection[]>(() =>
    initial ? parseSections(initial.content) : (template ?? PROGRAM_TEMPLATES[0]).sections(),
  );

  // Modifications non enregistrées : comparaison à l'état d'ouverture.
  const currentSnapshot = JSON.stringify([title, clientId, status, startDate, sections]);
  const [initialSnapshot] = useState(currentSnapshot);
  const dirty = currentSnapshot !== initialSnapshot;
  useUnsavedGuard(dirty, { back: false });

  const sortedClients = useMemo(
    () => [...clients].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, "fr")),
    [clients],
  );

  async function canLeave() {
    return !dirty || confirm({
      title: "Quitter sans enregistrer ?",
      description: "Vos modifications sur ce programme seront perdues.",
      confirmLabel: "Quitter sans enregistrer",
      cancelLabel: "Continuer l'édition",
      destructive: true,
    });
  }
  registerCanLeave(canLeave);

  // Picker « base de solutions »
  const { data: solutions = [] } = useQuery<NaturalSolution[]>({ queryKey: ["/api/solutions"] });
  const [pickerSection, setPickerSection] = useState<number | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const pickerResults = useMemo(() => filterSolutions(solutions, { search: pickerSearch }), [solutions, pickerSearch]);

  // Profil de la cliente liée (traitements repérés, âge) croisé avec les précautions
  // des fiches citées dans le programme et de celles du picker.
  const client = clients.find(c => String(c.id) === clientId);
  const clientRisks = useMemo(() => (client ? detectClientRisks(client) : []), [client]);
  const riskKeys = useMemo(() => clientRisks.map(r => r.key), [clientRisks]);
  // Traitements saisis dont aucun mot n'est connu : le silence passerait pour un feu vert.
  const untracked = hasUnrecognizedTreatments(client?.currentTreatments);
  /** Ce que la fiche d'une solution signale pour cette cliente. */
  const alertsFor = useCallback((sol: NaturalSolution) => ({
    alerts: safetyAlerts(parseSafety(sol.safety), riskKeys),
    minAge: unmetAgeLimit(sol.contraindications, client?.dateOfBirth),
  }), [riskKeys, client]);
  const programAlerts = useMemo(() => {
    if (!client) return [];
    return solutionsMentioned(sections.flatMap(s => s.items), solutions)
      .map(sol => ({ sol, ...alertsFor(sol) }))
      .filter(x => x.alerts.length > 0 || x.minAge !== null);
  }, [client, alertsFor, sections, solutions]);

  function insertSolution(sectionIdx: number, sol: NaturalSolution) {
    const full = sol.usageNotes ? `${sol.name} : ${sol.usageNotes}` : sol.name;
    const text = full.slice(0, ITEM_MAX);
    setSections(s => s.map((sec, i) =>
      i === sectionIdx ? { ...sec, items: [...sec.items.filter(it => it.trim()), text] } : sec,
    ));
    setPickerSection(null);
    setPickerSearch("");
    toast(full.length > ITEM_MAX
      ? { title: `« ${sol.name} » ajouté, texte raccourci`, description: `Un conseil compte ${ITEM_MAX} caractères au plus : relisez la fin.` }
      : { title: `« ${sol.name} » ajouté`, variant: "success" });
  }

  // Focus sur le champ qui vient d'être ajouté (section ou conseil).
  const focusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusRef.current) return;
    const el = document.querySelector<HTMLElement>(`[data-testid="${focusRef.current}"]`);
    focusRef.current = null;
    el?.focus();
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [sections]);

  // Gestionnaire de sections
  function addSection() {
    focusRef.current = `input-section-title-${sections.length}`;
    setSections(s => [...s, { section: "", items: [""] }]);
  }
  async function removeSection(idx: number) {
    const sec = sections[idx];
    if (sec.items.some(it => it.trim()) && !(await confirm({
      title: `Supprimer la section « ${sec.section.trim() || "sans nom"} » ?`,
      description: "Ses conseils seront retirés du programme.",
      confirmLabel: "Supprimer",
      cancelLabel: "Annuler",
      destructive: true,
    }))) return;
    setSections(s => s.filter((_, i) => i !== idx));
  }
  function moveSection(idx: number, dir: -1 | 1) {
    setSections(s => moveItem(s, idx, dir));
  }
  function updateSectionTitle(idx: number, value: string) {
    setSections(s => s.map((sec, i) => i === idx ? { ...sec, section: value } : sec));
  }
  function updateSectionDuration(idx: number, n: number | null) {
    setSections(s => s.map((sec, i) => i === idx ? { ...sec, durationDays: n && n > 0 ? Math.min(365, n) : null } : sec));
  }
  function addItem(sectionIdx: number) {
    focusRef.current = `input-item-${sectionIdx}-${sections[sectionIdx].items.length}`;
    setSections(s => s.map((sec, i) =>
      i === sectionIdx ? { ...sec, items: [...sec.items, ""] } : sec,
    ));
  }
  function removeItem(sectionIdx: number, itemIdx: number) {
    setSections(s => s.map((sec, i) =>
      i === sectionIdx ? { ...sec, items: sec.items.filter((_, j) => j !== itemIdx) } : sec,
    ));
  }
  function updateItem(sectionIdx: number, itemIdx: number, value: string) {
    setSections(s => s.map((sec, i) =>
      i === sectionIdx
        ? { ...sec, items: sec.items.map((it, j) => j === itemIdx ? value : it) }
        : sec,
    ));
  }

  const schedule = useMemo(() => stageSchedule(sections, startDate), [sections, startDate]);
  const endDate = useMemo(() => programEndDate(sections, startDate), [sections, startDate]);
  const hasStages = sections.some(s => s.durationDays);
  const untitled = untitledSectionsWithContent(sections);
  const itemCount = sections.reduce((n, s) => n + s.items.filter(it => it.trim()).length, 0);
  const canSave = !!title.trim() && untitled === 0;

  const saveMut = useMutation({
    mutationFn: async () => {
      const body = {
        title: title.trim(),
        clientId: clientId ? Number(clientId) : null,
        status,
        startDate: startDate || null,
        // Conseils vides retirés : le serveur refuse une chaîne vide (400 avant ce correctif).
        content: cleanSections(sections),
      };
      if (isNew) {
        return apiRequest("POST", "/api/programmes", body);
      }
      return apiRequest("PATCH", `/api/programmes/${initial!.id}`, body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      toast({ title: isNew ? "Programme créé" : "Programme mis à jour", variant: "success" });
      onClose();
    },
    onError: async (e: any) => {
      if (e?.code === "PROGRAM_HAS_CHECKINS") {
        if (await confirm({
          title: "Dupliquer pour cette cliente ?",
          description: "Ce programme garde les relevés de la première cliente. Une copie en brouillon, avec vos modifications, sera créée pour la nouvelle.",
          confirmLabel: "Dupliquer",
          cancelLabel: "Annuler",
        })) copyMut.mutate();
        return;
      }
      toast({ title: "Programme non enregistré", description: e?.message || "Vérifiez le contenu du programme.", variant: "destructive" });
    },
  });
  const copyMut = useMutation({
    mutationFn: async (): Promise<Program> => (await apiRequest("POST", "/api/programmes", {
      title: title.trim(), clientId: clientId ? Number(clientId) : null, status: "draft", startDate: startDate || null, content: cleanSections(sections),
    })).json(),
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      toast({ title: "Copie créée en brouillon", description: "Le programme de la première cliente n'a pas changé.", variant: "success" });
      onDuplicated(copy);
    },
    onError: (e: any) => toast({ title: "Copie non créée", description: e?.message, variant: "destructive" }),
  });

  function save() {
    if (canSave && !saveMut.isPending) saveMut.mutate();
  }

  return (
    <div
      className="flex flex-col min-h-0 flex-1"
      onKeyDown={(e) => {
        // Ctrl+S / Cmd+S : enregistrer sans lâcher le clavier.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
      }}
    >
      <div className="flex-1 overflow-y-auto space-y-5 px-4 py-4 sm:px-6">
      {/* Titre */}
      <div className="space-y-1.5">
        <Label htmlFor="prog-title">Titre du programme</Label>
        <Input
          id="prog-title"
          placeholder="ex. Programme personnalisé Alimentation & Phytothérapie"
          value={title}
          onChange={e => setTitle(e.target.value)}
          maxLength={TITLE_MAX}
          data-testid="input-title-programme"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5" data-testid="select-client-programme">
          <Label htmlFor="prog-client">Cliente (facultatif)</Label>
          <ClientCombobox id="prog-client" clients={sortedClients} value={clientId} onChange={setClientId} emptyLabel="Aucune cliente" />
        </div>

        {/* Statut */}
        <div className="space-y-1.5">
          <Label htmlFor="prog-status">Statut</Label>
          <Select value={status} onValueChange={v => setStatus(v as "draft" | "sent")}>
            <SelectTrigger id="prog-status" data-testid="select-status-programme">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="draft">Brouillon (visible par vous seule)</SelectItem>
              <SelectItem value="sent">Partagé (visible dans l'espace de la cliente)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {status === "sent" && !clientId && (
        <p className="text-sm text-amber-800 dark:text-amber-300 flex items-start gap-1.5 -mt-3" data-testid="text-warning-no-client">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          Sans cliente liée, ce programme n'apparaît dans aucun espace cliente : choisissez-en une ou remettez le PDF.
        </p>
      )}

      {client && (clientRisks.length > 0 || programAlerts.length > 0) && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 space-y-1.5 -mt-1 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="panel-client-risks">
          <p className="flex items-start gap-1.5">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>À surveiller pour {client.firstName} :</strong>{" "}
              {clientRisks.map(r => `${SAFETY_LABELS[r.key]} (${r.reasons.join(", ")})`).join(" · ") || `${ageFromBirthDate(client.dateOfBirth)} ans`}
            </span>
          </p>
          {programAlerts.length > 0 ? (
            <ul className="pl-6 space-y-0.5" data-testid="list-program-alerts">
              {programAlerts.map(({ sol, alerts, minAge }) => (
                <li key={sol.id}>
                  <strong>{sol.name}</strong> : <AlertLabels alerts={alerts} minAge={minAge} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="pl-6 text-xs">Aucune solution de la bibliothèque citée dans ce programme n'est signalée pour ce profil.</p>
          )}
          <p className="pl-6 text-xs">Repérage automatique dans les traitements et la fiche cliente, non exhaustif : il ne remplace pas votre vérification.</p>
        </div>
      )}

      {untracked && (
        <p className="flex items-start gap-1.5 text-sm text-amber-800 dark:text-amber-300" data-testid="text-treatments-unknown">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Traitements non reconnus automatiquement : vérifiez les précautions vous-même.
        </p>
      )}
      {client && !untracked && clientRisks.length === 0 && programAlerts.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="text-no-risk">
          Rien de repéré dans la fiche de {client.firstName}. Grossesse ou allaitement en cours ? Notez-le dans ses antécédents pour être alertée.
        </p>
      )}

      {/* Lot 3a — programme par étapes */}
      <div className="space-y-1.5">
        <Label htmlFor="prog-start">Date de début (programme par étapes)</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="prog-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-48" data-testid="input-start-programme" />
          {startDate && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setStartDate("")} data-testid="button-clear-start-programme">
              Effacer
            </Button>
          )}
          {endDate && (
            <span className="text-xs text-muted-foreground flex items-center gap-1" data-testid="text-end-programme">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Fin prévue le {formatDayFR(endDate)}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Donnez une durée en jours aux sections qui forment des étapes (ex. détox 7 jours, puis reminéralisation 21 jours) :
          votre cliente voit l'étape du jour dans son espace et y note son suivi.
          {hasStages && !startDate && <strong className="text-amber-800 dark:text-amber-300"> Ajoutez une date de début pour dater les étapes.</strong>}
        </p>
      </div>

      {!isNew && initial?.clientId && status === "sent" && <ObservancePanel programId={initial.id} />}

      {/* Sections */}
      <div className="space-y-3">
        <Label className="block">
          Sections du programme
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {sections.length} section{sections.length !== 1 ? "s" : ""} · {itemCount} conseil{itemCount !== 1 ? "s" : ""}
          </span>
        </Label>

        {sections.length === 0 && (
          <p className="text-sm text-muted-foreground italic">
            Aucune section. Cliquez sur « Ajouter une section » pour commencer.
          </p>
        )}

        {sections.map((sec, sIdx) => {
          const stage = schedule[sIdx];
          const missingTitle = !sec.section.trim() && sec.items.some(it => it.trim());
          return (
          <div key={sIdx} className="space-y-3 rounded-lg border bg-card p-3 sm:p-4" data-testid={`card-section-${sIdx}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="Nom de la section (ex. Alimentation)"
                value={sec.section}
                onChange={e => updateSectionTitle(sIdx, e.target.value)}
                className={`min-w-0 basis-full font-semibold sm:flex-1 sm:basis-0 ${missingTitle ? "border-destructive" : ""}`}
                maxLength={TITLE_MAX}
                aria-label={`Nom de la section ${sIdx + 1}`}
                aria-invalid={missingTitle}
                data-testid={`input-section-title-${sIdx}`}
              />
              <div className="flex items-center gap-1.5">
                <NumberField
                  value={sec.durationDays ?? null}
                  onValueChange={n => updateSectionDuration(sIdx, n)}
                  aria-label={`Durée de la section ${sIdx + 1}, en jours (vide : tout du long)`}
                  title="Durée de l'étape en jours (vide = tout du long)"
                  className="w-16 shrink-0"
                  data-testid={`input-section-days-${sIdx}`}
                />
                <span className="text-sm text-muted-foreground">jours</span>
              </div>
              <div className="ml-auto flex shrink-0">
                <Button
                  type="button" variant="ghost" size="icon"
                  onClick={() => moveSection(sIdx, -1)}
                  disabled={sIdx === 0}
                  aria-label="Monter la section" title="Monter la section"
                  className="tactile:h-11 tactile:w-11"
                  data-testid={`button-up-section-${sIdx}`}
                >
                  <ChevronUp />
                </Button>
                <Button
                  type="button" variant="ghost" size="icon"
                  onClick={() => moveSection(sIdx, 1)}
                  disabled={sIdx === sections.length - 1}
                  aria-label="Descendre la section" title="Descendre la section"
                  className="tactile:h-11 tactile:w-11"
                  data-testid={`button-down-section-${sIdx}`}
                >
                  <ChevronDown />
                </Button>
                <Button
                  type="button" variant="ghost" size="icon"
                  onClick={() => removeSection(sIdx)}
                  data-testid={`button-remove-section-${sIdx}`}
                  aria-label="Supprimer la section" title="Supprimer la section"
                  className="text-destructive hover:text-destructive tactile:h-11 tactile:w-11"
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
            {missingTitle && (
              <p className="text-xs text-destructive">Donnez un nom à cette section pour pouvoir enregistrer.</p>
            )}
            {stage && (
              <p className="text-xs text-muted-foreground flex items-center gap-1" data-testid={`text-stage-dates-${sIdx}`}>
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                Étape du {formatDayFR(stage.start)} au {formatDayFR(stage.end)}
              </p>
            )}

            <div className="space-y-2">
              {sec.items.map((item, iIdx) => (
                <div key={iIdx} className="flex flex-col gap-1 sm:flex-row-reverse sm:items-start sm:gap-2">
                  {/* Au téléphone, la corbeille passe au-dessus : le texte garde toute la largeur. */}
                  <div className="flex shrink-0 items-center justify-between">
                    <span className="text-xs text-muted-foreground sm:hidden" aria-hidden="true">Conseil {iIdx + 1}</span>
                    <Button
                      type="button" variant="ghost" size="icon"
                      onClick={() => removeItem(sIdx, iIdx)}
                      data-testid={`button-remove-item-${sIdx}-${iIdx}`}
                      aria-label={`Supprimer le conseil ${iIdx + 1}`} title="Supprimer le conseil"
                      className="text-muted-foreground hover:text-destructive tactile:h-11 tactile:w-11"
                    >
                      <X />
                    </Button>
                  </div>
                  <div className="min-w-0 flex-1">
                    <AutoTextarea
                      placeholder="Conseil ou recommandation…"
                      value={item}
                      onChange={e => updateItem(sIdx, iIdx, e.target.value)}
                      rows={2}
                      maxLength={ITEM_MAX}
                      aria-label={`Conseil ${iIdx + 1} de la section ${sec.section.trim() || sIdx + 1}`}
                      data-testid={`input-item-${sIdx}-${iIdx}`}
                    />
                    {/* Lot 5 (QC Programme) — la limite est visible avant l'échec */}
                    {item.length > ITEM_MAX - 200 && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.length}/{ITEM_MAX} caractères</p>
                    )}
                  </div>
                </div>
              ))}
              <div className="flex items-center gap-1 flex-wrap">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => addItem(sIdx)}
                  data-testid={`button-add-item-${sIdx}`}
                  className="text-primary hover:text-primary/80 px-2"
                >
                  <Plus className="h-3.5 w-3.5" /> Ajouter un conseil
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => { setPickerSection(sIdx); setPickerSearch(""); }}
                  data-testid={`button-pick-solution-${sIdx}`}
                  className="text-primary hover:text-primary/80 px-2"
                >
                  <Leaf className="h-3.5 w-3.5" /> Piocher dans la base
                </Button>
              </div>
            </div>
          </div>
          );
        })}

        <Button
          type="button"
          variant="outline"
          onClick={addSection}
          data-testid="button-add-section"
          className="w-full border-dashed"
        >
          <Plus /> Ajouter une section
        </Button>
      </div>

      </div>

      {/* Actions — pied de page collant, toujours visible */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-t px-4 py-3 bg-background sm:px-6">
        <span className="text-xs text-muted-foreground hidden sm:block" data-testid="text-editor-state">
          {untitled > 0
            ? <span className="text-destructive">{untitled} section{untitled > 1 ? "s" : ""} sans nom</span>
            : dirty ? "Modifications non enregistrées · Ctrl+S pour enregistrer" : "Aucune modification"}
        </span>
        <div className="flex gap-2 ml-auto">
          <Button type="button" variant="outline" className="tactile:h-11" onClick={async () => { if (await canLeave()) onClose(); }}>
            Annuler
          </Button>
          <Button
            type="button"
            onClick={save}
            disabled={!canSave || saveMut.isPending || copyMut.isPending}
            className="tactile:h-11"
            data-testid="button-save-programme"
          >
            {saveMut.isPending ? "Enregistrement…" : isNew ? "Créer le programme" : "Enregistrer"}
          </Button>
        </div>
      </div>

      {/* Picker : base de solutions naturelles */}
      <Dialog open={pickerSection !== null} onOpenChange={(o) => { if (!o) setPickerSection(null); }}>
        <DialogContent className="max-w-lg max-h-[80dvh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-6 pb-3 border-b shrink-0">
            <DialogTitle>Piocher dans la base de solutions</DialogTitle>
          </DialogHeader>
          <div className="px-6 py-3 shrink-0 space-y-2">
            {client && clientRisks.length > 0 && (
              <p className="text-xs text-amber-900 dark:text-amber-200 flex items-start gap-1.5" data-testid="text-picker-risks">
                <AlertTriangle className="h-3.5 w-3.5 mt-px shrink-0" aria-hidden="true" />
                Précautions croisées avec le profil de {client.firstName} : {riskKeys.map(k => SAFETY_LABELS[k]).join(", ")}.
              </p>
            )}
            <Input
              placeholder="Rechercher (nom, propriété, catégorie)…"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              autoFocus
              data-testid="input-picker-search"
            />
          </div>
          <div className="flex-1 overflow-y-auto px-6 pb-4 space-y-2">
            {pickerResults.map((s) => {
              const { alerts, minAge } = alertsFor(s);
              return (
              <button
                key={s.id}
                type="button"
                onClick={() => pickerSection !== null && insertSolution(pickerSection, s)}
                className="w-full text-left border rounded-md p-3 hover:border-primary hover:bg-primary/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                data-testid={`picker-solution-${s.id}`}
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{s.name}</span>
                  <span className="text-xs text-muted-foreground border rounded-sm px-1 py-0.5">{s.category}</span>
                </div>
                {(alerts.length > 0 || minAge !== null) && (
                  <p className={`text-xs font-semibold mt-1 ${alerts[0]?.level === "ci" ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-300"}`} data-testid={`picker-alert-${s.id}`}>
                    <AlertLabels alerts={alerts} minAge={minAge} />
                  </p>
                )}
                {s.properties && <p className="text-xs text-muted-foreground mt-1">{s.properties}</p>}
                {s.contraindications && (
                  <p className="flex gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 rounded-sm px-2 py-1 mt-2" data-testid={`picker-precautions-${s.id}`}>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" aria-hidden="true" />
                    <span><span className="font-semibold">Précautions :</span> {s.contraindications}</span>
                  </p>
                )}
              </button>
              );
            })}
            {solutions.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">Aucune solution dans la base pour le moment.</p>
            ) : pickerResults.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-6">Aucune solution ne correspond à « {pickerSearch.trim()} ».</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Partage d'un programme : la cliente n'est prévenue que si la praticienne le demande. */
function ShareDialog({ client, pending, onClose, onShare }: { client?: Client; pending: boolean; onClose: () => void; onShare: (notify: boolean) => void }) {
  const [notify, setNotify] = useState(false);
  const canNotify = !!client?.email;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <DialogContent data-testid="dialog-share-programme">
        <DialogHeader>
          <DialogTitle>Partager avec {client?.firstName ?? "la cliente"} ?</DialogTitle>
          <DialogDescription>
            Elle le retrouve dans son espace. {notify ? "Elle reçoit le lien de son espace par e-mail." : "Elle ne reçoit pas d'e-mail : prévenez-la."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-3 tactile:min-h-11">
            <Checkbox className="mt-0.5" checked={notify} disabled={!canNotify} onCheckedChange={(v) => setNotify(v === true)} data-testid="checkbox-share-notify" />
            <span className="[overflow-wrap:anywhere]">
              La prévenir par e-mail
              <span className="block text-muted-foreground">{canNotify ? client!.email : "Aucune adresse e-mail dans sa fiche."}</span>
            </span>
          </label>
          {client && !client.portalLastSeenAt && <p className="text-muted-foreground">Elle n'a encore jamais ouvert son espace.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" className="tactile:h-11" onClick={onClose} disabled={pending}>Annuler</Button>
          <Button className="tactile:h-11" onClick={() => onShare(notify)} disabled={pending} data-testid="button-confirm-share">{pending ? "Partage en cours…" : "Partager"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Page principale ───────────────────────────────────────────────────────────

const STATUS_CHIPS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "Tous" },
  { value: "draft", label: "Brouillons" },
  { value: "sent", label: "Partagés" },
];

/** "pick" = choix du modèle ; sinon programme édité (null = nouveau, depuis `template`). */
type EditingState = { program: Program | null; template: ProgramTemplate | null } | "pick" | null;

function ProgrammesPage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<EditingState>(null);
  const [sharing, setSharing] = useState<Program | null>(null);
  const canLeaveRef = useRef<(() => Promise<boolean>) | null>(null);
  // Arrivée depuis une fiche : ouvrir ce programme, ou en créer un pour cette cliente.
  const [intent] = useState(consumeIntent);
  const [forClient, setForClient] = useState<number | null>(intent.client);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("recent");

  const { data: loaded, isLoading, error, refetch } = useQuery<Program[]>({
    queryKey: ["/api/programmes"],
  });
  const programmes = useMemo(() => loaded ?? [], [loaded]);

  const { data: clients = [] } = useQuery<Client[]>({
    queryKey: ["/api/clients"],
  });

  useEffect(() => { if (intent.isNew) setEditing("pick"); }, [intent]);
  const opened = useRef(false);
  useEffect(() => {
    if (!intent.id || !loaded || opened.current) return;
    opened.current = true;
    const program = loaded.find(p => p.id === intent.id);
    if (program) setEditing({ program, template: null });
    else toast({ title: "Programme introuvable", description: "Il a peut-être été supprimé.", variant: "destructive" });
  }, [intent, loaded]);

  const clientNames = useMemo(
    () => new Map(clients.map(c => [c.id, `${c.firstName} ${c.lastName}`.trim()])),
    [clients],
  );
  const clientName = (id: number | null) => (id ? clientNames.get(id) ?? "" : "");

  const counts = useMemo(() => countByStatus(programmes), [programmes]);
  // Seules les clientes qui ont au moins un programme alimentent le filtre.
  const clientsWithPrograms = useMemo(() => {
    const ids = new Set(programmes.map(p => p.clientId).filter((id): id is number => id != null));
    return Array.from(ids)
      .map(id => ({ id, name: clientNames.get(id) ?? "" }))
      .filter(c => c.name)
      .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }, [programmes, clientNames]);

  const visible = useMemo(
    () => filterPrograms(programmes, {
      query, status: statusFilter, sort,
      clientId: clientFilter === "all" ? null : Number(clientFilter),
    }, (id) => (id ? clientNames.get(id) ?? "" : "")),
    [programmes, query, statusFilter, clientFilter, sort, clientNames],
  );
  const filtersActive = !!query.trim() || statusFilter !== "all" || clientFilter !== "all";
  function resetFilters() {
    setQuery(""); setStatusFilter("all"); setClientFilter("all");
  }

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/programmes/${id}`),
    onMutate: async (id: number) => {
      await queryClient.cancelQueries({ queryKey: ["/api/programmes"] });
      const prev = queryClient.getQueryData(["/api/programmes"]);
      queryClient.setQueryData(["/api/programmes"], (old: any) =>
        (old ?? []).filter((it: any) => it.id !== id),
      );
      return { prev };
    },
    onSuccess: () => {
      toast({ title: "Programme supprimé", variant: "success" });
    },
    onError: (_e, _id, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(["/api/programmes"], ctx.prev);
      toast({ title: "Erreur lors de la suppression", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/programmes"] }),
  });

  // Lot 5 (action P22) — duplication : copie brouillon sans cliente, ouverte
  // aussitôt dans l'éditeur pour la rattacher et l'adapter.
  const dupMut = useMutation({
    mutationFn: async (prog: Program): Promise<Program> => {
      const res = await apiRequest("POST", "/api/programmes", {
        title: `${prog.title.slice(0, TITLE_MAX - 8)} (copie)`,
        clientId: null,
        content: cleanSections(parseSections(prog.content)),
        status: "draft",
      });
      return res.json();
    },
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      toast({ title: "Programme dupliqué", description: "La copie est en brouillon, sans cliente : rattachez-la et adaptez-la.", variant: "success" });
      if (copy?.id) setEditing({ program: copy, template: null });
    },
    onError: (e: any) => toast({ title: "Programme non dupliqué", description: e?.message, variant: "destructive" }),
  });

  // Brouillon → partagé : le programme apparaît dans l'espace de la cliente.
  const shareMut = useMutation({
    mutationFn: async ({ prog, notify }: { prog: Program; notify: boolean }) => {
      await apiRequest("PATCH", `/api/programmes/${prog.id}`, { status: "sent" });
      if (!notify) return { notified: false, failed: false };
      try {
        const r = await (await apiRequest("POST", `/api/clients/${prog.clientId}/portal-invite`, {})).json();
        return { notified: !!r.emailed, failed: !r.emailed };
      } catch {
        return { notified: false, failed: true };
      }
    },
    onSuccess: ({ notified, failed }, { prog }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      setSharing(null);
      const name = clientName(prog.clientId);
      toast(failed
        ? { title: "Programme partagé, e-mail non parti", description: `${name} le retrouve dans son espace, mais elle n'a pas été prévenue. Prévenez-la vous-même.`, variant: "destructive" }
        : { title: "Programme partagé", description: notified ? `${name} a reçu le lien de son espace par e-mail.` : `${name} le retrouve dans son espace. Pensez à la prévenir.`, variant: "success" });
    },
    onError: (e: any) => toast({ title: "Programme non partagé", description: e?.message, variant: "destructive" }),
  });

  function downloadPdf(prog: Program) {
    const a = document.createElement("a");
    a.href = `/api/programmes/${prog.id}/pdf`;
    a.download = `${prog.title.replace(/[^a-zA-Z0-9_\- ]/g, "_").slice(0, 60)}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function closeEditor() {
    canLeaveRef.current = null;
    setForClient(null);
    setEditing(null);
  }
  async function requestClose() {
    if (canLeaveRef.current && !(await canLeaveRef.current())) return;
    closeEditor();
  }

  const editorTitle = editing === "pick"
    ? "Choisir un modèle"
    : editing?.program ? "Modifier le programme" : "Nouveau programme";

  return (
    <AppLayout>
      <>
        <SubNav group="suivi" tabs={SUIVI_TABS} />
        <PageHeader
          title="Programmes"
          subtitle="Vos programmes d'hygiène de vie personnalisés."
          icon={FileText}
          actions={
            <Button
              onClick={() => setEditing("pick")}
              className="tactile:h-11"
              data-testid="button-new-programme"
            >
              <Plus /> Nouveau programme
            </Button>
          }
        />

        <HelpNote>
          <p>
            Un <strong>programme d'hygiène de vie</strong> est un protocole personnalisé que vous
            construisez pour une cliente à l'issue d'une consultation. Il regroupe vos conseils
            sous forme de <strong>sections thématiques</strong> (ex. Alimentation, Phytothérapie,
            Activité physique, Gestion du stress…), chaque section contenant les recommandations
            précises que vous souhaitez lui transmettre.
          </p>
          <div>
            <p className="font-semibold text-foreground mb-1">Comment ça marche ?</p>
            <ol>
              <li>Cliquez sur <strong>« Nouveau programme »</strong> et choisissez un <strong>modèle</strong> (ou une page blanche).</li>
              <li>Adaptez les <strong>sections</strong> et les <strong>conseils</strong>, réordonnez-les, piochez dans votre base de solutions.</li>
              <li>Pour une cure par étapes, indiquez une <strong>date de début</strong> et la durée de chaque étape.</li>
              <li>Liez le programme à une cliente puis cliquez sur <strong>« Partager avec la cliente »</strong> : il apparaît dans son espace.</li>
              <li><strong>« Ouvrir »</strong> affiche le <strong>PDF</strong>, un document à remettre en main propre.</li>
            </ol>
          </div>
        </HelpNote>

        {isLoading ? (
          <Loading variant="list" label="Chargement des programmes…" />
        ) : !loaded ? (
          <LoadError what="vos programmes" error={error} onRetry={refetch} />
        ) : programmes.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Aucun programme"
            description="Créez votre premier programme d'hygiène de vie à partir d'un modèle prêt à adapter."
            testid="empty-programmes"
            action={
              <Button
                onClick={() => setEditing("pick")}

                data-testid="button-new-programme-empty"
              >
                <Plus /> Créer un programme
              </Button>
            }
          />
        ) : (
          <>
            {/* Barre de filtres */}
            <div className="space-y-3 mb-4" data-testid="toolbar-programmes">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
                  <Input
                    type="search"
                    placeholder="Titre, cliente ou section"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    className="pl-9"
                    aria-label="Rechercher un programme"
                    data-testid="input-search-programmes"
                  />
                </div>
                {clientsWithPrograms.length > 1 && (
                  <Select value={clientFilter} onValueChange={setClientFilter}>
                    <SelectTrigger className="sm:w-48" data-testid="select-filter-client" aria-label="Filtrer par cliente">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Toutes les clientes</SelectItem>
                      {clientsWithPrograms.map(c => (
                        <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Select value={sort} onValueChange={v => setSort(v as SortKey)}>
                  <SelectTrigger className="sm:w-48" data-testid="select-sort-programmes" aria-label="Trier">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="recent">Modifiés récemment</SelectItem>
                    <SelectItem value="title">Titre (A → Z)</SelectItem>
                    <SelectItem value="client">Cliente (A → Z)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrer par statut">
                {STATUS_CHIPS.map(chip => {
                  const active = statusFilter === chip.value;
                  return (
                    <button
                      key={chip.value}
                      type="button"
                      onClick={() => setStatusFilter(chip.value)}
                      aria-pressed={active}
                      className={`rounded-sm border px-3 py-1 text-sm transition-colors tactile:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"}`}
                      data-testid={`button-filter-${chip.value}`}
                    >
                      {chip.label} <span className={active ? undefined : "text-muted-foreground"}>({counts[chip.value]})</span>
                    </button>
                  );
                })}
                {filtersActive && (
                  <Button variant="ghost" size="sm" onClick={resetFilters} data-testid="button-reset-filters">
                    <X className="h-3.5 w-3.5" /> Réinitialiser
                  </Button>
                )}
              </div>
            </div>

            {visible.length === 0 ? (
              <EmptyState
                icon={Search}
                title="Aucun programme ne correspond"
                description="Modifiez la recherche ou les filtres."
                testid="empty-programmes-filtered"
                action={<Button variant="outline" onClick={resetFilters}>Réinitialiser les filtres</Button>}
              />
            ) : (
              <div className="space-y-3">
                {visible.map(prog => {
                  const sections = parseSections(prog.content);
                  const cn = clientName(prog.clientId);
                  const itemCount = sections.reduce((n, s) => n + s.items.length, 0);
                  const end = prog.startDate ? programEndDate(sections, prog.startDate) : null;
                  return (
                    <div key={prog.id} className="card-naturo p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between" data-testid={`card-programme-${prog.id}`}>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={() => setEditing({ program: prog, template: null })}
                            className="line-clamp-2 min-w-0 tactile:-my-2.5 tactile:py-2.5 font-bold text-base text-heading [overflow-wrap:anywhere] text-left hover:underline focus-visible:outline-none focus-visible:underline"
                            title="Ouvrir le programme"
                            data-testid={`text-title-${prog.id}`}
                          >
                            {prog.title}
                          </button>
                          <StatusBadge domain="program" status={prog.status} />
                        </div>
                        {cn && (
                          <p className="text-sm text-muted-foreground mt-0.5">
                            Cliente : <strong className="text-foreground">{cn}</strong>
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground mt-1">
                          {sections.length} section{sections.length !== 1 ? "s" : ""} · {itemCount} conseil{itemCount !== 1 ? "s" : ""}
                          {" · "}Modifié le {formatDate(prog.updatedAt || prog.createdAt)}
                          {prog.startDate && end && <> · Du {formatDayFR(prog.startDate)} au {formatDayFR(end)}</>}
                        </p>
                        {sections.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {sections.map((s, i) => (
                              <span key={i} className="text-xs bg-primary/10 text-primary max-w-full truncate rounded-sm px-2.5 py-0.5 font-medium">
                                {s.section}{s.durationDays ? ` · ${s.durationDays} j` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {prog.status === "draft" && cn && (
                          <Button size="sm" className="tactile:h-11" onClick={() => setSharing(prog)} data-testid={`button-send-${prog.id}`}>
                            <Share2 /> Partager avec la cliente
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="tactile:h-11" asChild>
                          <a href={`/api/programmes/${prog.id}/pdf`} target="_blank" rel="noopener" data-testid={`button-preview-${prog.id}`} aria-label={`Ouvrir le PDF « ${prog.title} »`}>
                            <FileText /> Ouvrir
                          </a>
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="icon" className="h-9 w-9 tactile:h-11 tactile:w-11" aria-label={`Plus d'actions pour « ${prog.title} »`} data-testid={`button-more-${prog.id}`}>
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing({ program: prog, template: null })} data-testid={`button-edit-${prog.id}`}><Pencil className="mr-2 h-4 w-4" /> Modifier</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => downloadPdf(prog)} data-testid={`button-pdf-${prog.id}`}><Download className="mr-2 h-4 w-4" /> Télécharger le PDF</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => dupMut.mutate(prog)} disabled={dupMut.isPending} data-testid={`button-duplicate-${prog.id}`}><CopyIcon className="mr-2 h-4 w-4" /> Dupliquer</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              data-testid={`button-delete-${prog.id}`}
                              onSelect={async () => {
                                if (!(await confirm({
                                  title: "Supprimer ce programme ?",
                                  description: `${prog.status === "sent" && cn ? `Il disparaît de l'espace de ${cn}, avec ses relevés. ` : ""}Cette action est définitive.`,
                                  confirmLabel: "Supprimer",
                                  cancelLabel: "Annuler",
                                  destructive: true,
                                }))) return;
                                deleteMut.mutate(prog.id);
                              }}
                            >
                              <Trash2 className="mr-2 h-4 w-4" /> Supprimer
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  );
                })}
                {filtersActive && (
                  <p className="text-xs text-muted-foreground text-center" data-testid="text-count-programmes">
                    {visible.length} programme{visible.length !== 1 ? "s" : ""} sur {programmes.length}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </>

      {sharing && (
        <ShareDialog
          key={sharing.id}
          client={clients.find(c => c.id === sharing.clientId)}
          pending={shareMut.isPending}
          onClose={() => setSharing(null)}
          onShare={(notify) => shareMut.mutate({ prog: sharing, notify })}
        />
      )}

      {/* Dialog : choix du modèle puis éditeur */}
      <Dialog open={editing !== null} onOpenChange={open => { if (!open) void requestClose(); }}>
        <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-6 pb-3 border-b shrink-0">
            <DialogTitle className="flex items-center gap-2 pr-8">
              {editing !== null && editing !== "pick" && !editing.program && (
                <Button
                  type="button" variant="ghost" size="icon" className="h-8 w-8 -ml-2 shrink-0 tactile:h-11 tactile:w-11"
                  onClick={async () => {
                    if (canLeaveRef.current && !(await canLeaveRef.current())) return;
                    canLeaveRef.current = null;
                    setEditing("pick");
                  }}
                  aria-label="Revenir au choix du modèle" title="Revenir au choix du modèle"
                  data-testid="button-back-templates"
                >
                  <ArrowLeft />
                </Button>
              )}
              {editorTitle}
            </DialogTitle>
          </DialogHeader>
          {editing === "pick" && (
            <TemplatePicker onPick={(t) => setEditing({ program: null, template: t })} />
          )}
          {editing !== null && editing !== "pick" && (
            <ProgramEditor
              key={editing.program?.id ?? `new-${editing.template?.id}`}
              initial={editing.program}
              template={editing.template}
              clients={clients}
              forClient={forClient}
              onClose={closeEditor}
              onDuplicated={(copy) => setEditing({ program: copy, template: null })}
              registerCanLeave={(fn) => { canLeaveRef.current = fn; }}
            />
          )}
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

// Lot 1 (action 7) — gating interface : écran payant remplacé par un état bloqué
// explicite (jamais une erreur technique ni un bouton mort) pour un compte gratuit.
export default function ProgrammesPageGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="Les programmes d'hygiène de vie" description="La création de programmes personnalisés et leur export PDF sont réservés à l'abonnement Naturo Pro." />;
  }
  return <ProgrammesPage />;
}
