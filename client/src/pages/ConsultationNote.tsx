import { Link, useParams } from "wouter";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Cloud, Download, FileText, Loader2, Send } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { AutoTextarea } from "@/components/AutoTextarea";
import { ClientAlerts } from "@/components/ClientAlerts";
import { FeatureGate } from "@/components/FeatureGate";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { Autosave } from "@/lib/autosave";
import { OFFLINE_MESSAGE, type ApiError } from "@/lib/api-error";
import { useAuth } from "@/lib/auth";
import { formatDateCabinet, formatDateHeureCabinet, formatHeureCabinet } from "@/lib/format";
import { mergePending } from "@/lib/note-conflict";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { NOTE_FIELDS, type NoteField } from "@shared/consultation-note";
import type { Appointment, Client, ConsultationNote } from "@shared/schema";

type Draft = Record<NoteField, string>;

const LABELS: Record<NoteField, [label: string, help: string]> = {
  motif: ["Motif de consultation", "Pourquoi votre cliente vient aujourd'hui."],
  anamnese: ["Anamnèse", "Antécédents, contexte de vie, terrain."],
  bilan: ["Bilan et observations", "Vos hypothèses, terrain, déséquilibres."],
  conseilsAlimentaires: ["Conseils alimentaires", "Recommandations personnalisées."],
  hygieneDeVie: ["Hygiène de vie", "Sommeil, sport, gestion du stress, respiration."],
  suivi: ["Suivi proposé", "Prochain rendez-vous, ressources, objectifs."],
  notesLibres: ["Notes libres", "Pour vous seule : jamais transmises à votre cliente."],
};

/** Grand écran : la note à gauche, « À savoir » et l'état de l'enregistrement à droite, toujours en vue. */
const LAYOUT = "max-w-3xl xl:grid xl:max-w-none xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start xl:gap-x-6";

const toDraft = (note: ConsultationNote | null): Draft =>
  Object.fromEntries(NOTE_FIELDS.map((key) => [key, note?.[key] || ""])) as Draft;

/** Une note s'ouvre par son rendez-vous, ou seule quand celui-ci a été supprimé. */
type NoteRef = { appointmentId: number } | { noteId: number };

const noteUrl = (ref: NoteRef) => ("noteId" in ref ? `/api/notes/${ref.noteId}` : `/api/appointments/${ref.appointmentId}/note`);
const noteKey = (ref: NoteRef) => ("noteId" in ref ? ["/api/notes", ref.noteId] : ["/api/appointments", ref.appointmentId, "note"]);

interface Editing {
  saver: Autosave<Draft>;
  /** Texte du serveur que cet appareil a lu : il lui dit si la rubrique a changé ailleurs entre-temps. */
  base: Draft;
}

/**
 * Un enregistreur par note, gardé quand la page se ferme : l'envoi du dernier texte se termine en
 * arrière-plan, et une saisie refusée se retrouve à la réouverture au lieu de disparaître.
 */
const open = new Map<string, Editing>();
function editingOf(ref: NoteRef): Editing {
  const url = noteUrl(ref);
  const known = open.get(url);
  if (known) return known;
  const only = (from: Draft, keys: object) => Object.fromEntries(Object.keys(keys).map((k) => [k, from[k as keyof Draft]]));
  const editing: Editing = {
    base: toDraft(null),
    saver: new Autosave<Draft>(async (changes) => {
      const saved = await (await apiRequest("noteId" in ref ? "PATCH" : "POST", url, { ...changes, base: only(editing.base, changes) })).json();
      editing.base = { ...editing.base, ...only(toDraft(saved), changes) };
      queryClient.setQueryData(noteKey(ref), saved);
      if (saved?.clientId) void queryClient.invalidateQueries({ queryKey: ["/api/clients", saved.clientId, "notes"] });
    }),
  };
  open.set(url, editing);
  return editing;
}

function ConsultationNotePage(ref: NoteRef) {
  const url = noteUrl(ref);
  const editing = editingOf(ref);
  const { saver } = editing;
  const { status, savedAt, error: saveError } = useSyncExternalStore(saver.subscribe, saver.getState);
  const confirm = useConfirm();

  const note = useQuery<ConsultationNote | null>({
    queryKey: noteKey(ref),
    // Un envoi encore en route passe avant la lecture, sinon elle rapporterait l'ancien texte.
    queryFn: async () => {
      await saver.flush();
      return (await apiRequest("GET", url)).json();
    },
    staleTime: 0,
    refetchOnMount: "always",
  });

  // La saisie ne s'ouvre qu'une fois la note du serveur reçue : un formulaire vide affiché à la
  // place d'une note non chargée écraserait cette note à la première frappe.
  const [draft, setDraft] = useState<Draft | null>(null);
  const loaded = note.isSuccess && note.isFetchedAfterMount && !note.isFetching;
  useEffect(() => {
    if (!loaded || draft) return;
    const server = toDraft(note.data);
    // Une rubrique pas encore partie garde sa base : c'est elle qui révèle un changement fait ailleurs.
    editing.base = { ...server, ...Object.fromEntries(Object.keys(saver.pending).map((k) => [k, editing.base[k as keyof Draft]])) };
    setDraft({ ...server, ...saver.pending });
  }, [loaded, draft, note.data, saver, editing]);

  const appointmentId = "appointmentId" in ref ? ref.appointmentId : null;
  const { data: appt } = useQuery<Appointment>({ queryKey: ["/api/appointments", appointmentId], enabled: appointmentId !== null });
  const clientId = note.data?.clientId ?? appt?.clientId ?? null;
  const { data: client } = useQuery<Client>({ queryKey: ["/api/clients", clientId], enabled: clientId !== null });

  // Page quittée ou mise en arrière-plan : ce qui attend part tout de suite.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void saver.flush(); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (Object.keys(saver.pending).length === 0) return;
      void saver.flush();
      e.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      void saver.flush().then((ok) => {
        if (!ok) toast({ title: "Note non enregistrée", description: "Rouvrez-la : votre texte y est encore. Ne fermez pas l'application avant.", variant: "destructive" });
      });
    };
  }, [saver]);
  useUnsavedGuard(status === "error");

  const noteId = note.data?.id;
  const recipient = client ? `${client.firstName} ${client.lastName}`.trim() : null;
  const sendCompteRendu = useMutation({
    mutationFn: async () => {
      if (!(await saver.flush())) throw new Error("La note n'est pas enregistrée. Réessayez l'enregistrement d'abord.");
      return (await apiRequest("POST", `/api/notes/${noteId}/compte-rendu/envoyer`, {})).json();
    },
    onSuccess: () => toast({ title: "Compte-rendu envoyé", description: `À ${client?.email}, en pièce jointe.`, variant: "success" }),
    onError: (e: ApiError) => toast({ title: "Envoi impossible", description: e.message, variant: "destructive" }),
  });

  async function onSendCompteRendu() {
    if (await confirm({
      title: "Envoyer le compte-rendu ?",
      description: `${recipient} le recevra en PDF à cette adresse : ${client?.email}. Vérifiez d'abord l'aperçu PDF.`,
      confirmLabel: "Envoyer",
    })) sendCompteRendu.mutate();
  }

  async function onOpenPdf() {
    // L'onglet s'ouvre dans le clic, sinon le navigateur le bloque ; son adresse attend l'enregistrement.
    const tab = window.open("", "_blank");
    if (!(await saver.flush())) {
      tab?.close();
      toast({ title: "Aperçu impossible", description: "La note n'est pas enregistrée. Réessayez l'enregistrement d'abord.", variant: "destructive" });
      return;
    }
    const pdf = `/api/notes/${noteId}/compte-rendu.pdf`;
    if (tab) tab.location.href = pdf; else window.location.href = pdf;
  }

  function onChange(key: keyof Draft, value: string) {
    setDraft((prev) => prev && { ...prev, [key]: value });
    saver.edit({ [key]: value });
  }

  /** Note modifiée ailleurs : les deux textes se suivent, rien n'est perdu, et l'enregistrement repart. */
  const conflict = (saveError as ApiError | null)?.code === "NOTE_CONFLICT";
  function onMerge() {
    const server = toDraft((saveError as ApiError).body.note);
    const merged = mergePending(server, saver.pending, editing.base);
    editing.base = server;
    setDraft({ ...server, ...merged });
    saver.edit(merged);
    void saver.flush();
  }

  const back = clientId ? { href: `/app/clients/${clientId}`, label: "Fiche cliente" } : { href: "/app/agenda", label: "Agenda" };
  const name = recipient || [appt?.clientFirstName, appt?.clientLastName].filter(Boolean).join(" ");
  const when = appt ? formatDateHeureCabinet(appt.startAt) : note.data && `Écrite le ${formatDateCabinet(note.data.createdAt)}`;
  const header = (
    <PageHeader
      title="Note de consultation"
      subtitle={(name || when) && (
        <>
          {name && (clientId
            ? <Link href={`/app/clients/${clientId}`} className="font-semibold text-primary hover:underline" data-testid="link-note-client">{name}</Link>
            : name)}
          {name && when && " · "}
          {when}
        </>
      )}
      icon={FileText}
      backTo={back}
    />
  );

  const offline = note.fetchStatus === "paused";
  if (!draft) {
    return (
      <AppLayout>
        {header}
        {note.isError || offline
          ? <LoadError what="cette note" error={offline ? new Error(OFFLINE_MESSAGE) : note.error} onRetry={note.refetch} />
          : <div className={LAYOUT}><Skeleton className="h-96" aria-busy="true" /></div>}
      </AppLayout>
    );
  }

  const blocked = status === "error" || sendCompteRendu.isPending;
  return (
    <AppLayout>
      {header}
      <div className={LAYOUT}>
        <ClientAlerts client={client} narrow className="mb-4 xl:sticky xl:top-8 xl:col-start-2 xl:row-start-1 xl:mb-0 xl:max-h-[calc(100vh-8rem)] xl:overflow-y-auto" />

        <div className="card-naturo space-y-5 xl:col-start-1 xl:row-start-1">
          {NOTE_FIELDS.map((key) => (
            <Field key={key} label={LABELS[key][0]} help={LABELS[key][1]}>
              <AutoTextarea rows={3} value={draft[key]} onChange={(e) => onChange(key, e.target.value)} className="min-h-24" data-testid={`input-${key}`} />
            </Field>
          ))}

          {noteId && (
            <section className="space-y-3 border-t pt-4" aria-label="Compte-rendu">
              <p className="text-sm text-muted-foreground">
                Le compte-rendu reprend les rubriques ci-dessus, sans les notes libres ni l'encadré « À savoir ».
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={onOpenPdf} disabled={blocked} data-testid="button-compte-rendu-pdf">
                  <Download aria-hidden="true" /> Compte-rendu PDF
                </Button>
                <Button onClick={onSendCompteRendu} disabled={blocked || !client?.email} data-testid="button-envoyer-compte-rendu">
                  {sendCompteRendu.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                  Envoyer à ma cliente
                </Button>
              </div>
              {client && !client.email && (
                <p className="text-sm text-muted-foreground" data-testid="text-compte-rendu-no-email">
                  Pour l'envoyer, <Link href={`/app/clients/${client.id}`} className="font-semibold text-primary underline">ajoutez l'e-mail de votre cliente à sa fiche</Link>.
                </p>
              )}
              {clientId === null && (
                <p className="text-sm text-muted-foreground">Ce rendez-vous n'est relié à aucune fiche : reliez-le depuis l'agenda pour envoyer le compte-rendu.</p>
              )}
            </section>
          )}
        </div>

        <SaveStatus
          status={status} savedAt={savedAt} error={saveError}
          action={conflict ? { label: "Réunir les deux textes", run: onMerge } : { label: "Réessayer", run: () => void saver.flush() }}
        />
      </div>
    </AppLayout>
  );
}

/** État de l'enregistrement, visible où qu'on écrive dans la page. Au repos, il reste sous la note. */
function SaveStatus({ status, savedAt, error, action }: Autosave<Draft>["state"] & { action: { label: string; run: () => void } }) {
  // La ligne qu'on tape s'arrête au-dessus de la pastille, pas dessous.
  const floating = status !== "idle";
  useEffect(() => {
    if (!floating) return;
    const { style } = document.documentElement;
    style.scrollPaddingBottom = "7rem";
    return () => { style.scrollPaddingBottom = ""; };
  }, [floating]);

  return (
    <div data-testid="status-save"
      className={`mt-4 flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-2 text-sm xl:sticky xl:bottom-8 xl:col-start-2 xl:row-start-1 xl:mt-0 xl:self-end ${
        floating ? "surface-overlay sticky bottom-3 z-30 ml-auto rounded-lg px-4 py-2 xl:ml-0" : "text-muted-foreground"}`}>
      <span className="flex min-w-0 items-center gap-2" role="status" aria-live="polite">
        {status === "error" ? (
          <>
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <span><strong className="text-destructive">Non enregistré.</strong> {error?.message}</span>
          </>
        ) : status === "saving" ? (
          <><Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> Enregistrement…</>
        ) : status === "saved" && savedAt ? (
          <><Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Enregistré à {formatHeureCabinet(savedAt)}</>
        ) : (
          <><Cloud className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> Enregistrement automatique</>
        )}
      </span>
      {status === "error" && <Button size="sm" variant="outline" onClick={action.run} data-testid="button-retry-save">{action.label}</Button>}
    </div>
  );
}

export default function ConsultationNotePageGated() {
  const { appointmentId, noteId } = useParams<{ appointmentId?: string; noteId?: string }>();
  const { user } = useAuth();
  // Accès perdu en pleine consultation : la note ouverte reste à l'écran, avec son texte.
  const opened = useRef(false);
  if (user?.hasFullAccess) opened.current = true;
  if (user && !opened.current) {
    return <FeatureGate feature="Les notes de consultation" description="Vos notes sont conservées. Abonnez-vous pour les rouvrir, ou exportez-les dans Paramètres." />;
  }
  return noteId
    ? <ConsultationNotePage key={`note-${noteId}`} noteId={Number(noteId)} />
    : <ConsultationNotePage key={appointmentId} appointmentId={Number(appointmentId)} />;
}
