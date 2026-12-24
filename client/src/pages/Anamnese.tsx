/**
 * Anamnese.tsx — Questionnaires de santé : modèles, envoi à une cliente, réponses.
 * Route : /#/app/anamnese (ProtectedRoute)
 */

import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Archive, ArchiveRestore, ChevronDown, ClipboardList, Copy, Eye, Loader2, MoreHorizontal, Pencil, Plus, Send, Sparkles, Trash2, UserPlus,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, SUIVI_TABS } from "@/components/SubNav";
import { HelpNote } from "@/components/HelpNote";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { LoadError } from "@/components/LoadError";
import { Notice } from "@/components/Notice";
import { Loading } from "@/components/Loading";
import { FeatureGate } from "@/components/FeatureGate";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ShareDialog, fullName, useSendQuestionnaire } from "@/components/anamnese/ShareDialog";
import { TemplateDialog } from "@/components/anamnese/TemplateDialog";
import { AttachDialog, ResponseViewDialog, type ResponseRow } from "@/components/anamnese/ResponseDialogs";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { STATUS_PILL } from "@/lib/status";
import { consumeIntent, withIntent } from "@/lib/url-intent";
import { cn } from "@/lib/utils";
import { formatDateCabinet } from "@shared/format";
import { parseQuestions, parseScoring } from "@shared/questionnaire";
import type { AnamnesisTemplate, Client } from "@shared/schema";

const TEMPLATES_KEY = ["/api/anamnesis-templates"];
const RESPONSES_KEY = ["/api/anamnesis-responses"];
const FIELD_LABELS: Record<string, string> = {
  allergies: "Allergies", antecedents: "Antécédents", currentTreatments: "Traitements en cours", lifestyleNotes: "Hygiène de vie",
};

type OpenDialog =
  | { kind: "edit"; template: AnamnesisTemplate | "new" }
  | { kind: "share"; template: AnamnesisTemplate; clientId?: number | null }
  | { kind: "view"; response: ResponseRow; skippedIds?: string[] }
  | { kind: "attach"; response: ResponseRow };

function AnamnesePage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const copy = useCopy();
  const [, navigate] = useLocation();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [intent, setIntent] = useState(() => consumeIntent());

  const templatesQuery = useQuery<AnamnesisTemplate[]>({ queryKey: TEMPLATES_KEY });
  const responsesQuery = useQuery<ResponseRow[]>({ queryKey: RESPONSES_KEY });
  const { data: clients = [] } = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const templates = templatesQuery.data ?? [];
  const responses = responsesQuery.data ?? [];

  const active = templates.filter((t) => t.isActive);
  const inactive = templates.filter((t) => !t.isActive);
  const received = responses.filter((r) => r.submittedAt);
  const waiting = responses.filter((r) => !r.submittedAt);

  const templateOf = (r: ResponseRow) => templates.find((t) => t.id === r.templateId);
  const templateName = (r: ResponseRow) => templateOf(r)?.name ?? "Questionnaire";
  const clientOf = (r: ResponseRow) => clients.find((c) => c.id === r.clientId);
  const whoOf = (r: ResponseRow) => {
    const client = clientOf(r);
    return client ? fullName(client) : r.respondentName || (r.clientId ? "Fiche cliente" : "Personne sans fiche");
  };

  // Arrivée depuis un autre écran : une réponse à lire, ou une cliente à qui écrire.
  const intentResponse = intent.id && responses.find((r) => r.id === intent.id && r.submittedAt);
  useEffect(() => {
    if (!intentResponse) return;
    setDialog({ kind: "view", response: intentResponse });
    setIntent((i) => ({ ...i, id: null }));
  }, [intentResponse]);
  const intentClient = clients.find((c) => c.id === intent.client);

  const failed = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });
  const refresh = (queryKey: string[]) => queryClient.invalidateQueries({ queryKey });

  // ── Modèles ───────────────────────────────────────────────────────────────

  const toggleActiveMut = useMutation({
    mutationFn: (tpl: AnamnesisTemplate) => apiRequest("PATCH", `/api/anamnesis-templates/${tpl.id}`, { isActive: !tpl.isActive }),
    onSuccess: (_r, tpl) => {
      refresh(TEMPLATES_KEY);
      toast({ title: tpl.isActive ? "Modèle désactivé" : "Modèle réactivé", description: tpl.isActive ? "Les liens déjà envoyés restent valables." : undefined, variant: "success" });
    },
    onError: failed("Modification impossible"),
  });

  const duplicateMut = useMutation({
    mutationFn: (tpl: AnamnesisTemplate) => apiRequest("POST", "/api/anamnesis-templates", {
      name: `${tpl.name} (copie)`.slice(0, 255),
      description: tpl.description ?? null,
      questions: parseQuestions(tpl.questions),
      scoring: parseScoring(tpl.scoring),
    }),
    onSuccess: () => { refresh(TEMPLATES_KEY); toast({ title: "Modèle dupliqué", variant: "success" }); },
    onError: failed("Duplication impossible"),
  });

  const deleteTemplateMut = useMutation({
    mutationFn: ({ id, force }: { id: number; force: boolean }) => apiRequest("DELETE", `/api/anamnesis-templates/${id}${force ? "?force=1" : ""}`),
    onSuccess: () => { refresh(TEMPLATES_KEY); refresh(RESPONSES_KEY); toast({ title: "Modèle supprimé", variant: "success" }); },
    onError: failed("Suppression impossible"),
  });

  async function deleteTemplate(tpl: AnamnesisTemplate) {
    const count = received.filter((r) => r.templateId === tpl.id).length;
    if (count > 0) {
      if (tpl.isActive && await confirm({
        title: "Désactiver ce modèle ?",
        description: `${count} réponse${count > 1 ? "s" : ""} reçue${count > 1 ? "s" : ""} en dépend${count > 1 ? "ent" : ""} : il ne peut pas être supprimé. Désactivé, il ne sera plus proposé à l'envoi.`,
        confirmLabel: "Désactiver",
      })) toggleActiveMut.mutate(tpl);
      else if (!tpl.isActive) toast({ title: "Ce modèle ne peut pas être supprimé", description: "Des réponses reçues en dépendent." });
      return;
    }
    const pending = waiting.filter((r) => r.templateId === tpl.id).length;
    if (await confirm({
      title: "Supprimer ce modèle ?",
      description: pending > 0
        ? `${pending > 1 ? `${pending} liens déjà créés ne fonctionneront plus` : "Un lien déjà créé ne fonctionnera plus"}. Cette suppression est définitive.`
        : "Ses questions seront définitivement supprimées.",
      confirmLabel: "Supprimer",
      destructive: true,
    })) deleteTemplateMut.mutate({ id: tpl.id, force: pending > 0 });
  }

  // ── Réponses ──────────────────────────────────────────────────────────────

  const applyMut = useMutation({
    mutationFn: async (r: ResponseRow): Promise<{ applied: Record<string, boolean>; skipped: { id: string }[] }> =>
      (await apiRequest("POST", `/api/anamnesis-responses/${r.id}/apply-to-client`, {})).json(),
    onSuccess: ({ applied, skipped }, response) => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({
        title: "Fiche mise à jour",
        description: `Réponses ajoutées dans : ${Object.keys(applied).map((f) => FIELD_LABELS[f] ?? f).join(", ")}.`,
        variant: "success",
      });
      const skippedIds = skipped.map((s) => s.id);
      setDialog((d) => (skippedIds.length || (d?.kind === "view" && d.response.id === response.id) ? { kind: "view", response, skippedIds } : d));
    },
    onError: failed("Report impossible"),
  });

  async function applyToClient(r: ResponseRow) {
    if (await confirm({
      title: `Reporter dans la fiche de ${whoOf(r)} ?`,
      description: "Les réponses s'ajoutent aux champs Allergies, Antécédents, Traitements en cours et Hygiène de vie, sans rien effacer. Vous pourrez les corriger ensuite.",
      confirmLabel: "Reporter",
    })) applyMut.mutate(r);
  }

  const programmeMut = useMutation({
    mutationFn: async (r: ResponseRow): Promise<{ id: number }> => (await apiRequest("POST", `/api/anamnesis-responses/${r.id}/generate-programme`, {})).json(),
    onSuccess: ({ id }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      toast({ title: "Brouillon de programme prêt", description: "Relisez-le et corrigez-le avant de l'envoyer.", variant: "success" });
      navigate(withIntent("/app/programmes", { id }));
    },
    onError: failed("Programme impossible à préparer"),
  });

  async function generateProgramme(r: ResponseRow) {
    if (await confirm({
      title: "Préparer un programme avec Naturobot ?",
      description: `Naturobot prépare un brouillon à partir de ces réponses${r.clientId ? " et des informations de santé de la fiche" : ""}. Vous le relisez avant tout envoi.`,
      confirmLabel: "Préparer le brouillon",
    })) programmeMut.mutate(r);
  }

  const deleteResponseMut = useMutation({
    mutationFn: (r: ResponseRow) => apiRequest("DELETE", `/api/anamnesis-responses/${r.id}${r.submittedAt ? "" : "?pending=1"}`),
    onSuccess: (_res, r) => { refresh(RESPONSES_KEY); toast({ title: r.submittedAt ? "Réponses supprimées" : "Envoi annulé", variant: "success" }); },
    onError: (e: Error) => { refresh(RESPONSES_KEY); failed("Suppression impossible")(e); },
  });

  async function deleteResponse(r: ResponseRow) {
    if (await confirm(r.submittedAt ? {
      title: `Supprimer les réponses de ${whoOf(r)} ?`,
      description: "Ce questionnaire de santé sera définitivement effacé. Ce qui a déjà été reporté dans la fiche y reste.",
      confirmLabel: "Supprimer les réponses",
      destructive: true,
    } : {
      title: "Annuler cet envoi ?",
      description: `Le lien de ${whoOf(r)} ne fonctionnera plus.`,
      confirmLabel: "Annuler l'envoi",
      cancelLabel: "Garder",
      destructive: true,
    })) deleteResponseMut.mutate(r);
  }

  const sendMut = useSendQuestionnaire();

  // ── Rendu ─────────────────────────────────────────────────────────────────

  const share = (template: AnamnesisTemplate) => {
    setDialog({ kind: "share", template, clientId: intentClient?.id });
    setIntent((i) => ({ ...i, client: null }));
  };
  const close = () => setDialog(null);

  const newTemplate = (testid: string, variant?: "outline") => (
    <Button variant={variant} onClick={() => setDialog({ kind: "edit", template: "new" })} data-testid={testid}><Plus /> Nouveau modèle</Button>
  );
  const noTemplates = templatesQuery.isSuccess && templates.length === 0;

  const templateCard = (tpl: AnamnesisTemplate) => {
    const count = parseQuestions(tpl.questions).length;
    return (
      <li key={tpl.id} className="card-naturo flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`template-${tpl.id}`}>
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-base [overflow-wrap:anywhere]">{tpl.name}</h3>
          {tpl.description && <p className="mt-1 max-w-[75ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{tpl.description}</p>}
          <p className="mt-1 text-sm text-muted-foreground">
            {count} question{count > 1 ? "s" : ""}{parseScoring(tpl.scoring) ? ", bilan noté" : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {tpl.isActive ? (
            <Button onClick={() => share(tpl)} className="flex-1 sm:flex-none" data-testid={`button-share-${tpl.id}`}>
              <Send /> Envoyer à une cliente
            </Button>
          ) : (
            <Button variant="outline" onClick={() => toggleActiveMut.mutate(tpl)} disabled={toggleActiveMut.isPending} className="flex-1 sm:flex-none" data-testid={`button-toggle-active-${tpl.id}`}>
              <ArchiveRestore /> Réactiver
            </Button>
          )}
          <MoreMenu label={`Plus d'actions pour ${tpl.name}`} testid={`button-more-template-${tpl.id}`}>
            <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", template: tpl })} data-testid={`button-edit-${tpl.id}`}><Pencil /> Modifier</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => duplicateMut.mutate(tpl)} disabled={duplicateMut.isPending} data-testid={`button-duplicate-${tpl.id}`}><Copy /> Dupliquer</DropdownMenuItem>
            {tpl.isActive && (
              <DropdownMenuItem onSelect={() => toggleActiveMut.mutate(tpl)} data-testid={`button-toggle-active-${tpl.id}`}><Archive /> Désactiver</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void deleteTemplate(tpl)} className="text-destructive focus:text-destructive" data-testid={`button-delete-${tpl.id}`}><Trash2 /> Supprimer</DropdownMenuItem>
          </MoreMenu>
        </div>
      </li>
    );
  };

  return (
    <AppLayout>
      <SubNav group="suivi" tabs={SUIVI_TABS} />
      <PageHeader
        title="Anamnèses"
        subtitle="Vos questionnaires de santé, à envoyer avant la consultation."
        icon={ClipboardList}
        actions={noTemplates ? undefined : newTemplate("button-new-template", "outline")}
      />

      <HelpNote>
        <p>
          L'anamnèse est le <strong>questionnaire de santé initial</strong> que votre cliente remplit <strong>avant la première consultation</strong>,
          depuis son téléphone ou son ordinateur.
        </p>
        <ol>
          <li>Créez un <strong>modèle</strong> avec vos questions habituelles, ou partez d'un modèle fourni.</li>
          <li>Cliquez sur <strong>« Envoyer à une cliente »</strong> et choisissez sa fiche.</li>
          <li>Envoyez-lui le lien par e-mail, ou copiez-le dans un SMS.</li>
          <li>Lisez ses réponses dans <strong>« Réponses reçues »</strong>, puis reportez-les dans sa fiche.</li>
        </ol>
      </HelpNote>

      {intentClient && (
        <Notice className="mb-6" role="status" testid="notice-intent-client"
          action={<Button variant="outline" size="sm" onClick={() => setIntent((i) => ({ ...i, client: null }))}>Annuler</Button>}>
          Choisissez le questionnaire à envoyer à {fullName(intentClient)}.
        </Notice>
      )}

      <section aria-labelledby="titre-modeles">
        <h2 id="titre-modeles" className="mb-3 text-xl">Vos modèles</h2>
        {templatesQuery.isPending ? (
          <Loading variant="list" label="Chargement des modèles…" />
        ) : templatesQuery.isError ? (
          <LoadError what="vos modèles" error={templatesQuery.error} onRetry={templatesQuery.refetch} />
        ) : noTemplates ? (
          <EmptyState
            icon={ClipboardList}
            title="Aucun modèle de questionnaire"
            description="Partez d'un modèle fourni et adaptez ses questions, puis envoyez-le à vos clientes."
            action={newTemplate("button-empty-new-template")}
            testid="empty-anamnese-templates"
          />
        ) : (
          <>
            {active.length > 0
              ? <ul className="space-y-3">{active.map(templateCard)}</ul>
              : <p className="text-sm text-muted-foreground">Tous vos modèles sont désactivés. Réactivez-en un pour l'envoyer.</p>}
            {inactive.length > 0 && (
              <Fold title={`Modèles désactivés (${inactive.length})`} open={!active.length} testid="inactive-templates">
                <ul className="space-y-3">{inactive.map(templateCard)}</ul>
              </Fold>
            )}
          </>
        )}
      </section>

      {/* Sans modèle ni réponse, la première étape suffit : un second cadre vide n'aiderait pas. */}
      {!(noTemplates && responsesQuery.isSuccess && !responses.length) && (
        <section className="mt-10" aria-labelledby="titre-reponses">
          <h2 id="titre-reponses" className="mb-3 text-xl">Réponses reçues</h2>
          {responsesQuery.isPending ? (
            <Loading variant="list" label="Chargement des réponses…" />
          ) : responsesQuery.isError ? (
            <LoadError what="les réponses" error={responsesQuery.error} onRetry={responsesQuery.refetch} />
          ) : received.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="Aucune réponse pour l'instant"
              description="Les réponses de vos clientes s'afficheront ici dès qu'elles auront rempli un questionnaire."
              testid="empty-anamnese-responses"
            />
          ) : (
            <ul className="card-naturo divide-y divide-border py-0">
              {received.map((r) => (
                <ResponseLine key={r.id} id={r.id} who={whoOf(r)} detail={`${templateName(r)}, reçu le ${formatDateCabinet(r.submittedAt!)}`}
                  score={r.score != null ? `${r.score}/100${r.scoreLabel ? ` · ${r.scoreLabel}` : ""}` : null}
                  busy={programmeMut.isPending && programmeMut.variables?.id === r.id ? "Naturobot prépare le programme…"
                    : applyMut.isPending && applyMut.variables?.id === r.id ? "Report dans la fiche…" : null}>
                  {!r.clientId && (
                    <Button variant="outline" onClick={() => setDialog({ kind: "attach", response: r })} data-testid={`button-attach-${r.id}`}>
                      <UserPlus /> Rattacher à une cliente
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setDialog({ kind: "view", response: r })} data-testid={`button-view-${r.id}`}>
                    <Eye /> Voir les réponses
                  </Button>
                  <MoreMenu label={`Plus d'actions pour ${whoOf(r)}`} testid={`button-more-response-${r.id}`}>
                    {r.clientId && (
                      <DropdownMenuItem onSelect={() => void applyToClient(r)} disabled={applyMut.isPending} data-testid={`button-apply-client-${r.id}`}>
                        <ClipboardList /> Reporter dans la fiche
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onSelect={() => void generateProgramme(r)} disabled={programmeMut.isPending} data-testid={`button-generate-programme-${r.id}`}>
                      <Sparkles /> Préparer un programme (IA)
                    </DropdownMenuItem>
                    {r.clientId && (
                      <DropdownMenuItem onSelect={() => setDialog({ kind: "attach", response: r })} data-testid={`button-attach-${r.id}`}>
                        <UserPlus /> Changer de fiche
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => void deleteResponse(r)} className="text-destructive focus:text-destructive" data-testid={`button-delete-response-${r.id}`}>
                      <Trash2 /> Supprimer
                    </DropdownMenuItem>
                  </MoreMenu>
                </ResponseLine>
              ))}
            </ul>
          )}
        </section>
      )}

      {waiting.length > 0 && (
        <section className="mt-10" aria-labelledby="titre-attente">
          <h2 id="titre-attente" className="mb-3 text-xl">En attente de réponse</h2>
          <ul className="card-naturo divide-y divide-border py-0">
            {waiting.map((r) => (
              <ResponseLine key={r.id} id={r.id} who={whoOf(r)} detail={`${templateName(r)}, lien créé le ${formatDateCabinet(r.createdAt)}`}
                busy={sendMut.isPending && sendMut.variables === r.id ? "Envoi de l'e-mail…" : null}>
                <Button variant="outline" onClick={() => void copy(r.link ?? "", "Lien copié", "Collez-le dans un SMS ou un message.")} data-testid={`button-copy-link-${r.id}`}>
                  <Copy /> Copier le lien
                </Button>
                <MoreMenu label={`Plus d'actions pour ${whoOf(r)}`} testid={`button-more-response-${r.id}`}>
                  {clientOf(r)?.email && (
                    <DropdownMenuItem onSelect={() => sendMut.mutate(r.id)} disabled={sendMut.isPending} data-testid={`button-resend-${r.id}`}>
                      <Send /> Envoyer par e-mail
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void deleteResponse(r)} className="text-destructive focus:text-destructive" data-testid={`button-cancel-response-${r.id}`}>
                    <Trash2 /> Annuler l'envoi
                  </DropdownMenuItem>
                </MoreMenu>
              </ResponseLine>
            ))}
          </ul>
        </section>
      )}

      {dialog?.kind === "edit" && (
        <TemplateDialog
          editing={dialog.template}
          received={dialog.template === "new" ? 0 : received.filter((r) => r.templateId === (dialog.template as AnamnesisTemplate).id).length}
          receivedWithoutCopy={dialog.template === "new" ? 0 : received.filter((r) => r.templateId === (dialog.template as AnamnesisTemplate).id && !r.questionsSnapshot).length}
          onClose={close}
        />
      )}
      {dialog?.kind === "share" && <ShareDialog template={dialog.template} clients={clients} initialClientId={dialog.clientId} onClose={close} />}
      {dialog?.kind === "view" && (
        <ResponseViewDialog response={dialog.response} template={templateOf(dialog.response)} who={whoOf(dialog.response)} skippedIds={dialog.skippedIds}
          onApply={() => void applyToClient(dialog.response)} applying={applyMut.isPending}
          onAttach={() => setDialog({ kind: "attach", response: dialog.response })} onClose={close} />
      )}
      {dialog?.kind === "attach" && <AttachDialog response={dialog.response} who={whoOf(dialog.response)} clients={clients} onClose={close} />}
    </AppLayout>
  );
}

function MoreMenu({ label, testid, children }: { label: string; testid: string; children: ReactNode }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} data-testid={testid}><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Section repliée. */
function Fold({ title, open, testid, children }: { title: string; open: boolean; testid: string; children: ReactNode }) {
  return (
    <details className="group mt-4" open={open} data-testid={testid}>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" /> {title}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function ResponseLine({ id, who, detail, score, busy, children }: {
  id: number;
  who: string;
  detail: string;
  score?: string | null;
  /** Action en cours sur cette ligne. */
  busy: string | null;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`response-${id}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="line-clamp-2 text-base [overflow-wrap:anywhere]">{who}</h3>
          {score && <span className={cn(STATUS_PILL, "whitespace-normal bg-secondary text-secondary-foreground")} data-testid={`badge-score-${id}`}>{score}</span>}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{detail}</p>
        {busy && (
          <p className="mt-1 inline-flex items-center gap-2 text-sm text-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> {busy}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

// Lot 1 (action 7) — gating interface : écran payant remplacé par un état bloqué
// explicite (jamais une erreur technique ni un bouton mort) pour un compte gratuit.
export default function AnamnesePageGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="Les anamnèses" description="Les questionnaires d'anamnèse et leurs réponses sont des données de santé : elles font partie de l'abonnement Naturo Pro." />;
  }
  return <AnamnesePage />;
}
