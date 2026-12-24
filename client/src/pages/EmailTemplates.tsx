/**
 * client/src/pages/EmailTemplates.tsx — les quatre e-mails que la praticienne peut personnaliser.
 *
 * Éditeur visuel par défaut : les variables y sont des étiquettes françaises (lib/template-vars.ts).
 * Le code HTML reste accessible, et s'impose aux anciens modèles en page complète. L'habillage de
 * l'e-mail est ajouté par le serveur : l'aperçu vient de lui.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Bold, Code2, Italic, Link2, List, ListOrdered, Loader2, MailOpen, Plus, Redo2, RemoveFormatting, RotateCcw,
  Type, Underline, Undo2,
} from "lucide-react";
import { createButton, Editor, EditorProvider, Separator, Toolbar } from "react-simple-wysiwyg";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, PARAMETRES_TABS } from "@/components/SubNav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { EmailFailureNotice } from "@/components/EmailFailureNotice";
import { Field } from "@/components/Field";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Notice } from "@/components/Notice";
import { PageHeader } from "@/components/PageHeader";
import { SaveBar } from "@/components/SaveBar";
import { FeatureGate } from "@/components/FeatureGate";
import { useAuth } from "@/lib/auth";
import {
  addConfirmButton, insertHtml, subjectFromLabels, subjectWithLabels, varName, varsForKind, withChips, withoutChips, type EmailKind, type TemplateVariable,
} from "@/lib/template-vars";
import { findUnknownTemplateVars } from "@/lib/template-vars-check";

interface EmailTemplate {
  id: number | null;
  kind: EmailKind;
  subject: string;
  bodyHtml: string;
  isDefault?: boolean;
}
interface Automation { enabled: boolean; delayDays: number; emailReady: boolean }
/** Texte en cours. `html` porte les étiquettes en mode visuel, le code du modèle en mode avancé. */
interface Draft { subject: string; html: string; advanced: boolean }

const KINDS: EmailKind[] = ["confirmation", "reminder_d1", "cancellation", "relance"];
const KIND_LABELS: Record<EmailKind, string> = {
  confirmation: "Confirmation",
  reminder_d1: "Rappel",
  cancellation: "Annulation",
  relance: "Relance",
};
const KIND_DESCRIPTIONS: Record<EmailKind, string> = {
  confirmation: "Envoyé à la cliente dès que son rendez-vous est confirmé.",
  reminder_d1: "Envoyé la veille du rendez-vous, à l'heure choisie dans Paramètres.",
  cancellation: "Envoyé quand votre cliente annule, ou quand vous annulez en cochant «\u00a0Prévenir la cliente par e-mail\u00a0».",
  relance: "Envoyé une fois à une cliente qui n'a pas repris rendez-vous.",
};

const isFullDoc = (html: string) => /<html[\s>]/i.test(html) || /<!doctype/i.test(html);
const toDraft = (t: Pick<EmailTemplate, "subject" | "bodyHtml">): Draft => {
  const advanced = isFullDoc(t.bodyHtml);
  return { subject: t.subject, html: advanced ? t.bodyHtml : withChips(t.bodyHtml), advanced };
};
/** Le navigateur réécrit le HTML dès qu'on entre dans l'éditeur : seule une vraie modification compte. */
const canonical = (html: string) => {
  const holder = document.createElement("template");
  holder.innerHTML = html;
  return withoutChips(holder.innerHTML);
};
const isDirty = (d: Draft | undefined, saved: EmailTemplate | undefined) => {
  if (!d || !saved) return false;
  const initial = toDraft(saved);
  return d.subject !== initial.subject || canonical(d.html) !== canonical(initial.html);
};

const ICON = "mx-auto h-4 w-4";
const BtnUndo = createButton("Annuler la frappe", <Undo2 className={ICON} />, "undo");
const BtnRedo = createButton("Rétablir", <Redo2 className={ICON} />, "redo");
const BtnBold = createButton("Gras", <Bold className={ICON} />, "bold");
const BtnItalic = createButton("Italique", <Italic className={ICON} />, "italic");
const BtnUnderline = createButton("Souligné", <Underline className={ICON} />, "underline");
const BtnBullets = createButton("Liste à puces", <List className={ICON} />, "insertUnorderedList");
const BtnNumbers = createButton("Liste numérotée", <ListOrdered className={ICON} />, "insertOrderedList");
const BtnClear = createButton("Retirer la mise en forme", <RemoveFormatting className={ICON} />, "removeFormat");
const BtnLink = createButton("Lien", <Link2 className={ICON} />, ({ $selection }) => {
  if ($selection?.nodeName === "A") { document.execCommand("unlink"); return; }
  const url = window.prompt("Adresse du lien, par exemple https://moncabinet.fr");
  if (url) document.execCommand("createLink", false, url);
});

const EDITOR_CLASS = "overflow-hidden rounded-md border border-input bg-card [overflow-wrap:anywhere] "
  + "[&_.rsw-editor]:rounded-none [&_.rsw-editor]:border-0 [&_.rsw-ce]:min-h-[300px] [&_.rsw-ce]:p-4 [&_.rsw-ce:focus]:outline-none focus-within:ring-2 focus-within:ring-ring "
  + "[&_.rsw-toolbar]:flex-wrap [&_.rsw-toolbar]:border-border [&_.rsw-toolbar]:bg-muted [&_.rsw-separator]:border-border [&_.rsw-btn]:h-9 [&_.rsw-btn]:w-9 [&_.rsw-btn]:text-foreground tactile:[&_.rsw-btn]:h-11 tactile:[&_.rsw-btn]:w-11 [&_.rsw-btn:hover]:bg-secondary "
  + "[&_.rsw-ce_p]:mb-3 [&_.rsw-ce_h1]:mb-3 [&_.rsw-ce_h1]:text-xl [&_.rsw-ce_ul]:list-disc [&_.rsw-ce_ul]:pl-5 [&_.rsw-ce_ol]:list-decimal [&_.rsw-ce_ol]:pl-5 "
  + "[&_.info]:mb-3 [&_.info]:rounded-md [&_.info]:border [&_.info]:border-border [&_.info]:px-3 [&_.info]:pt-3 [&_a]:text-primary [&_a]:underline "
  + "[&_.btn-row]:mb-3 [&_.btn]:my-1 [&_.btn]:inline-block [&_.btn]:rounded-md [&_.btn]:border [&_.btn]:border-primary [&_.btn]:px-3 [&_.btn]:py-2.5 [&_.btn]:font-bold [&_.btn]:no-underline "
  + "[&_[data-var]]:rounded-sm [&_[data-var]]:bg-secondary [&_[data-var]]:px-1.5 [&_[data-var]]:py-0.5 [&_[data-var]]:text-sm [&_[data-var]]:font-semibold [&_[data-var]]:text-secondary-foreground";

/** Insère au curseur d'un champ de texte ; rend la nouvelle valeur. */
function insertInField(el: HTMLInputElement | HTMLTextAreaElement, text: string): string {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + text.length, start + text.length);
  });
  return el.value.slice(0, start) + text + el.value.slice(end);
}

function FollowupSwitch() {
  const { toast } = useToast();
  const key = ["/api/email-templates", "relance", "automation"];
  const { data, isError, error, refetch } = useQuery<Automation>({ queryKey: key });
  const toggle = useMutation({
    mutationFn: async (enabled: boolean): Promise<Automation> => (await apiRequest("PUT", "/api/email-templates/relance/automation", { enabled })).json(),
    onSuccess: (r) => {
      queryClient.setQueryData(key, r);
      toast({ title: r.enabled ? "Relance activée" : "Relance arrêtée", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Réglage non enregistré", description: e.message, variant: "destructive" }),
  });
  if (isError) return <div className="mb-6"><LoadError what="l'état de la relance" error={error} onRetry={refetch} /></div>;
  const days = data?.delayDays ?? 30;
  return (
    <div className="card-naturo mb-6 flex items-start justify-between gap-4" data-testid="section-followup">
      <div className="max-w-[75ch]">
        <h2 id="followup-title" className="text-lg">Envoyer cette relance automatiquement</h2>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="text-followup-state">
          {!data ? "Chargement…"
            : !data.enabled ? "Arrêtée : aucune relance ne part."
              : data.emailReady ? `Active : une cliente sans nouveau rendez-vous reçoit cet e-mail une seule fois, ${days} jours après sa dernière consultation.`
                : <>Activée, mais aucune relance ne part tant que votre clé d'envoi n'est pas enregistrée dans <Link href="/app/settings?section=rappels" className="font-semibold text-primary underline">Paramètres</Link>.</>}
          {" "}Les fiches archivées et les clientes désinscrites ne sont jamais relancées.
        </p>
      </div>
      <Switch checked={!!data?.enabled} disabled={!data || toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} aria-labelledby="followup-title" data-testid="switch-followup" />
    </div>
  );
}

/** Aperçu du serveur : à l'ouverture de l'onglet, puis 600 ms après la dernière frappe. */
function usePreview(kind: EmailKind, subject: string | undefined, bodyHtml: string | undefined) {
  const [result, setResult] = useState<{ kind: EmailKind; subject: string; html: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const shown = useRef("");
  useEffect(() => {
    if (subject === undefined || bodyHtml === undefined) return;
    const ctrl = new AbortController();
    const visit = `${kind}-${refresh}`;
    setPending(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest("POST", `/api/email-templates/${kind}/preview`, { subject, bodyHtml }, { signal: ctrl.signal });
        const data = await res.json();
        if (ctrl.signal.aborted) return;
        shown.current = visit;
        setResult({ kind, ...data });
        setError(null);
        setPending(false);
      } catch (e: any) {
        if (ctrl.signal.aborted) return;
        setError(e?.message || "Réessayez dans un instant.");
        setPending(false);
      }
    }, shown.current === visit ? 600 : 0);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [kind, subject, bodyHtml, refresh]);
  return { result: result?.kind === kind ? result : null, pending, error, reload: () => setRefresh((n) => n + 1) };
}

/** L'e-mail en entier, sans second défilement au téléphone ; sur ordinateur, il reste à côté du texte qu'on écrit. */
function PreviewFrame({ html }: { html: string }) {
  const [height, setHeight] = useState(320);
  return (
    <iframe
      data-testid="preview-iframe"
      title="Aperçu de l'e-mail"
      sandbox="allow-same-origin"
      srcDoc={html}
      className="block w-full border-0"
      style={{ height }}
      onLoad={(e) => {
        const doc = e.currentTarget.contentDocument;
        if (!doc) return;
        // Les liens sont des exemples : les suivre remplacerait l'aperçu.
        doc.addEventListener("click", (ev) => ev.preventDefault());
        new ResizeObserver(([entry]) => setHeight(Math.max(320, Math.ceil(entry.contentRect.height)))).observe(doc.documentElement);
      }}
    />
  );
}

function EmailTemplates() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [kind, setKind] = useState<EmailKind>("confirmation");
  const [drafts, setDrafts] = useState<Partial<Record<EmailKind, Draft>>>({});
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  // Dernier champ utilisé et dernier curseur de l'éditeur : au clavier, le bouton prend le focus.
  const lastField = useRef<"subject" | "body">("body");
  const caret = useRef<Range | null>(null);

  const { data: templates, isError, error, refetch } = useQuery<EmailTemplate[]>({ queryKey: ["/api/email-templates"] });
  const saved = (k: EmailKind) => templates?.find((t) => t.kind === k);
  const template = saved(kind);
  const draft = drafts[kind] ?? (template && toDraft(template));
  const body = draft && withoutChips(draft.html);
  const dirtyKinds = KINDS.filter((k) => isDirty(drafts[k], saved(k)));
  useUnsavedGuard(dirtyKinds.length > 0);
  const preview = usePreview(kind, draft?.subject, body);

  const edit = (patch: Partial<Draft>) => {
    if (draft) setDrafts((all) => ({ ...all, [kind]: { ...draft, ...all[kind], ...patch } }));
  };
  const store = (t: EmailTemplate) => queryClient.setQueryData<EmailTemplate[]>(["/api/email-templates"], (list) => list?.map((x) => (x.kind === t.kind ? t : x)));

  const save = useMutation({
    mutationFn: async (kinds: EmailKind[]) => {
      for (const k of kinds) {
        const d = drafts[k];
        if (!d) continue;
        const res = await apiRequest("PUT", `/api/email-templates/${k}`, { subject: d.subject, bodyHtml: withoutChips(d.html) });
        store(await res.json());
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-templates", "relance", "automation"] });
      toast({ title: "Modèle enregistré", description: "Vos prochains e-mails utiliseront ce texte.", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Modèle non enregistré", description: e.message, variant: "destructive" }),
  });
  const reset = useMutation({
    mutationFn: async (k: EmailKind): Promise<EmailTemplate> => (await apiRequest("DELETE", `/api/email-templates/${k}`)).json(),
    onSuccess: (t) => {
      store(t);
      setDrafts((all) => ({ ...all, [t.kind]: undefined }));
      toast({ title: "Modèle d'origine rétabli", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Modèle non rétabli", description: e.message, variant: "destructive" }),
  });

  async function onSave() {
    const unknown = Array.from(new Set(dirtyKinds.flatMap((k) => findUnknownTemplateVars(`${drafts[k]!.subject}\n${withoutChips(drafts[k]!.html)}`))));
    if (unknown.length && !(await confirm({
      title: unknown.length > 1 ? "Informations inconnues" : "Information inconnue",
      description: `${unknown.join(", ")} : la cliente verrait ce texte tel quel, accolades comprises. Enregistrer quand même ?`,
      confirmLabel: "Enregistrer quand même",
      cancelLabel: "Corriger",
      destructive: true,
    }))) return;
    save.mutate(dirtyKinds);
  }

  async function onReset() {
    if (await confirm({
      title: "Revenir au modèle d'origine ?",
      description: `Votre texte de l'e-mail « ${KIND_LABELS[kind]} » sera effacé.`,
      confirmLabel: "Revenir au modèle d'origine",
      destructive: true,
    })) reset.mutate(kind);
  }

  async function onDiscard() {
    if (await confirm({
      title: "Abandonner vos modifications ?",
      description: `Le dernier texte enregistré revient pour : ${dirtyKinds.map((k) => KIND_LABELS[k]).join(", ")}.`,
      confirmLabel: "Abandonner",
      cancelLabel: "Continuer à écrire",
      destructive: true,
    })) setDrafts({});
  }

  function insert(v: TemplateVariable) {
    if (!draft) return;
    if (lastField.current === "subject" && !v.button && subjectRef.current) {
      edit({ subject: subjectFromLabels(insertInField(subjectRef.current, `[${v.label}]`)) });
      return;
    }
    if (draft.advanced) {
      if (bodyRef.current) edit({ html: insertInField(bodyRef.current, insertHtml(v, false)) });
      return;
    }
    const editor = visualRef.current?.querySelector<HTMLElement>("[contenteditable='true']");
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    const range = caret.current && editor.contains(caret.current.startContainer) ? caret.current : document.createRange();
    if (range !== caret.current) { range.selectNodeContents(editor); range.collapse(false); }
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (!document.execCommand("insertHTML", false, insertHtml(v, true))) edit({ html: draft.html + insertHtml(v, true) });
  }

  const rememberCaret = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount) caret.current = selection.getRangeAt(0).cloneRange();
  };
  const oldFormat = !!body && isFullDoc(body);
  const missesConfirm = kind === "reminder_d1" && !!template && !template.isDefault && !!body && !body.includes("confirmLink");

  return (
    <AppLayout>
      <SubNav group="parametres" tabs={PARAMETRES_TABS} />
      <PageHeader title="Modèles d'e-mails" subtitle="Le texte des e-mails envoyés à vos clientes." icon={MailOpen} />
      <EmailFailureNotice />

      <HelpNote>
        <p>
          Naturo Pro envoie ces e-mails à votre place. Des textes sont déjà prêts :{" "}
          <strong>vous n'êtes pas obligée d'y toucher</strong>.
        </p>
        <div>
          <p className="mb-2 font-semibold text-foreground">Les 4 e-mails que vous pouvez personnaliser</p>
          <ul>
            <li><strong>Confirmation</strong> : juste après la réservation, avec la date, le lieu et le lien pour déplacer ou annuler.</li>
            <li><strong>Rappel</strong> : la veille, avec un bouton pour confirmer sa venue.</li>
            <li><strong>Annulation</strong> : quand votre cliente annule, ou quand vous annulez en cochant «&nbsp;Prévenir la cliente par e-mail&nbsp;».</li>
            <li><strong>Relance</strong> : 30 jours après la dernière consultation, si la cliente n'a pas repris rendez-vous. L'interrupteur de l'onglet Relance l'active ou l'arrête.</li>
          </ul>
        </div>
        <div>
          <p className="mb-2 font-semibold text-foreground">Modifier un texte</p>
          <ol>
            <li>Choisissez l'e-mail dans les onglets.</li>
            <li>Écrivez votre texte. Les étiquettes vertes, comme « Prénom de la cliente », sont remplies à l'envoi. Un clic sur les boutons « + » en ajoute.</li>
            <li>Vérifiez l'aperçu, puis enregistrez.</li>
          </ol>
        </div>
        <HelpTip>Une ligne sans information disparaît toute seule : « Lien de la visio » ne s'affiche que pour un rendez-vous en visio.</HelpTip>
      </HelpNote>

      <Tabs value={kind} onValueChange={(k) => { setKind(k as EmailKind); caret.current = null; lastField.current = "body"; }} className="mb-6">
        <TabsList className="grid w-full grid-cols-2 sm:inline-flex sm:w-auto">
          {KINDS.map((k) => (
            <TabsTrigger key={k} value={k} data-testid={`tab-${k}`}>
              {KIND_LABELS[k]}
              {dirtyKinds.includes(k) && <>
                <span className="ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                <span className="sr-only">, modifié, non enregistré</span>
              </>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {isError && !templates ? (
        <LoadError what="vos modèles d'e-mails" error={error} onRetry={refetch} />
      ) : !template || !draft ? (
        <Loading variant="inline" />
      ) : (
        <>
          {kind === "relance" && <FollowupSwitch />}
          <div className="grid grid-cols-1 gap-6 pb-24 lg:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {KIND_LABELS[kind]}
                    {template.isDefault && <Badge variant="secondary">Modèle d'origine</Badge>}
                  </CardTitle>
                  <Button
                    type="button" variant="ghost" size="sm" className="-ml-3 text-muted-foreground sm:ml-0"
                    onClick={() => edit({ advanced: !draft.advanced, html: draft.advanced ? withChips(draft.html) : withoutChips(draft.html) })}
                    data-testid="button-toggle-advanced"
                  >
                    {draft.advanced ? <Type /> : <Code2 />}
                    {draft.advanced ? "Éditeur simple" : "Code HTML"}
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">{KIND_DESCRIPTIONS[kind]}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field label="Objet de l'e-mail" help="Les mots entre crochets sont remplis à l'envoi.">
                  <Input ref={subjectRef} value={subjectWithLabels(draft.subject)} maxLength={400} onFocus={() => { lastField.current = "subject"; }} onChange={(e) => edit({ subject: subjectFromLabels(e.target.value) })} data-testid="input-subject" />
                </Field>

                {oldFormat && (
                  <p className="text-sm text-muted-foreground">Ce modèle est écrit en code HTML complet. « Revenir au modèle d'origine » rend l'éditeur simple.</p>
                )}
                {missesConfirm && (
                  <Notice
                    tone="warning"
                    testid="notice-confirm-button"
                    action={
                      <Button type="button" size="sm" variant="outline" onClick={() => edit({ html: draft.advanced ? addConfirmButton(body) : withChips(addConfirmButton(body)) })} data-testid="button-add-confirm">
                        Ajouter le bouton de confirmation
                      </Button>
                    }
                  >
                    Votre rappel n'a pas de bouton pour confirmer la venue.
                  </Notice>
                )}

                {draft.advanced ? (
                  <Field label="Message">
                    <Textarea ref={bodyRef} value={draft.html} onFocus={() => { lastField.current = "body"; }} onChange={(e) => edit({ html: e.target.value })} className="h-96 resize-y font-mono text-xs" data-testid="textarea-body" />
                  </Field>
                ) : (
                  <div className="space-y-1.5">
                    <p id="message-label" className="text-sm font-medium">Message</p>
                    <div ref={visualRef} className={EDITOR_CLASS} data-testid="wysiwyg-body">
                      <EditorProvider key={kind}>
                        <Editor
                          value={draft.html}
                          onChange={(e) => edit({ html: e.target.value })}
                          onFocus={() => { lastField.current = "body"; }}
                          onSelect={rememberCaret}
                          role="textbox" aria-multiline="true" aria-labelledby="message-label"
                        >
                          <Toolbar>
                            <BtnUndo /><BtnRedo /><Separator />
                            <BtnBold /><BtnItalic /><BtnUnderline /><Separator />
                            <BtnBullets /><BtnNumbers /><Separator />
                            <BtnLink /><BtnClear />
                          </Toolbar>
                        </Editor>
                      </EditorProvider>
                    </div>
                  </div>
                )}

                <div>
                  <p className="mb-2 text-sm text-muted-foreground">Ajouter une information à l'endroit du curseur, remplie à l'envoi :</p>
                  <div className="flex flex-wrap gap-1.5">
                    {varsForKind(kind).map((v) => (
                      <button
                        key={v.placeholder}
                        type="button"
                        className="inline-flex items-center gap-1 rounded-full border border-input px-2.5 py-1 text-xs font-semibold transition-colors hover:border-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 tactile:min-h-11 tactile:px-3"
                        // La souris ne doit pas retirer le curseur du texte.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insert(v)}
                        title={`Exemple : ${v.example}`}
                        data-testid={`var-${varName(v.placeholder).replace(/\./g, "")}`}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" /> {v.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <Button type="button" variant="ghost" size="sm" className="w-full text-muted-foreground sm:w-auto" onClick={onReset} disabled={reset.isPending || (template.isDefault && !isDirty(draft, template))} data-testid="button-reset">
                    {reset.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                    Revenir au modèle d'origine
                  </Button>
                  <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onSave} disabled={!dirtyKinds.length || save.isPending} data-testid="button-save">
                    {save.isPending ? "Enregistrement…" : "Enregistrer"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 self-start lg:sticky lg:top-6">
              <CardHeader className="pb-3">
                <CardTitle>Aperçu</CardTitle>
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {preview.pending ? "Mise à jour…" : "Avec un rendez-vous d'exemple, tel que la cliente le reçoit."}
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                {preview.error && (
                  <Notice
                    tone="danger"
                    role="alert"
                    title="Aperçu indisponible"
                    action={<Button type="button" variant="outline" size="sm" onClick={preview.reload} disabled={preview.pending} data-testid="button-preview">Réessayer</Button>}
                  >
                    {preview.error}
                  </Notice>
                )}
                {preview.result ? (
                  <>
                    <p className="text-sm"><span className="text-muted-foreground">Objet : </span><span className="font-semibold [overflow-wrap:anywhere]" data-testid="preview-subject">{preview.result.subject}</span></p>
                    <div className="overflow-hidden rounded-md border border-border lg:max-h-[calc(100vh-12rem)] lg:overflow-y-auto">
                      <PreviewFrame html={preview.result.html} />
                    </div>
                  </>
                ) : !preview.error && <div className="flex h-80 items-center justify-center"><Loading variant="inline" /></div>}
              </CardContent>
            </Card>
          </div>
        </>
      )}
      <SaveBar dirty={dirtyKinds.length > 0} saving={save.isPending} onSave={onSave} onDiscard={onDiscard} />
    </AppLayout>
  );
}

// Compte gratuit : écran d'abonnement à la place d'une page dont chaque appel serait refusé.
export default function EmailTemplatesGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="Les modèles d'e-mails" description="Personnaliser les e-mails envoyés à vos clientes fait partie de l'abonnement Naturo Pro." />;
  }
  return <EmailTemplates />;
}
