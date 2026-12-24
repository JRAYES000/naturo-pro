/**
 * Fiche cliente : résumé, chronologie, informations, notes, rendez-vous et suivi. Chaque onglet
 * payant dit que les données sont conservées quand l'abonnement manque, jamais « 0 ».
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import {
  Archive, ArchiveRestore, ArrowRight, Calendar, CalendarPlus, ClipboardList, Copy, DoorClosed, DoorOpen, FileText, MoreHorizontal,
  Plus, Sparkles, Ticket, Trash2, UserX, Users,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { ClientDocuments, type ClientDocumentMeta } from "@/components/client-file/ClientDocuments";
import { ClientInfoForm } from "@/components/client-file/ClientInfoForm";
import { ClientSummary } from "@/components/client-file/ClientSummary";
import { ClientAppointments, ClientTimeline, noteHref } from "@/components/client-file/ClientTimeline";
import { LockedSection } from "@/components/client-file/LockedSection";
import { EmptyState } from "@/components/EmptyState";
import { FollowupForm } from "@/components/FollowupForm";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { NotesImportDialog } from "@/components/NotesImportDialog";
import { PageHeader } from "@/components/PageHeader";
import { SaveBar } from "@/components/SaveBar";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useToast } from "@/hooks/use-toast";
import { useBackGuard } from "@/hooks/use-back-guard";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { useAuth } from "@/lib/auth";
import { clientChanges, clientForm, noteDate, type ClientEdits } from "@/lib/client-file";
import { formatDay } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { withIntent } from "@/lib/url-intent";
import type {
  AiDiscussion, AnamnesisResponse, Appointment, AppointmentCategory, Client, ClientFollowup, ConsultationNote, Package, Program,
} from "@shared/schema";

const longDate = (ms: number) => new Date(ms).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
/** Date civile : lue en UTC, sinon elle recule d'un jour aux Antilles ou au Québec. */
const birthDate = (day: string) => new Date(day).toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

export default function ClientDetail() {
  const { id } = useParams();
  // Une fiche par page : passer d'une cliente à l'autre repart d'une saisie vide.
  return <ClientFile key={id} cid={Number(id)} />;
}

/** Liste d'un onglet : panne, puis vide, puis contenu. */
function TabList({ query, what, empty, children }: {
  query: { data?: unknown[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  what: string; empty: ReactNode; children: ReactNode;
}) {
  if (query.isLoading) return <Loading variant="list" count={3} label="Chargement…" />;
  if (query.isError && !query.data) return <LoadError what={what} error={query.error} onRetry={query.refetch} />;
  return <>{query.data?.length ? children : empty}</>;
}

const ROW = "flex min-h-11 items-center justify-between gap-3 py-3 hover:text-primary";

/** Barre d'onglets : l'onglet choisi reste à l'écran, un fondu montre qu'il en reste à droite au téléphone. */
function ClientTabsList({ tab, children }: { tab: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const measure = () => {
    const el = ref.current;
    if (el) setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  };
  useEffect(() => {
    ref.current?.querySelector('[data-state="active"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    measure();
  }, [tab]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return (
    <div className="relative mb-4">
      <TabsList ref={ref} onScroll={measure} className="h-auto sm:flex-wrap sm:overflow-visible" aria-label="Rubriques de la fiche">{children}</TabsList>
      {more && <span className="pointer-events-none absolute inset-y-0 right-0 w-12 rounded-r-md bg-gradient-to-l from-background to-transparent sm:hidden" aria-hidden="true" />}
    </div>
  );
}

function ClientFile({ cid }: { cid: number }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const fullAccess = !!user?.hasFullAccess;
  const confirm = useConfirm();
  const copy = useCopy();
  const [, navigate] = useLocation();
  const [tab, setTab] = useState("timeline");
  const [edits, setEdits] = useState<ClientEdits>({});
  const [importing, setImporting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState("");

  const key = ["/api/clients", cid];
  const clientQuery = useQuery<Client>({ queryKey: key });
  const client = clientQuery.data;
  const appts = useQuery<Appointment[]>({ queryKey: [...key, "appointments"] });
  const followups = useQuery<ClientFollowup[]>({ queryKey: [...key, "followups"] });
  const { data: categories = [] } = useQuery<AppointmentCategory[]>({ queryKey: ["/api/categories"] });
  // Réservées à l'abonnement : sans accès le serveur les refuse, et un refus n'est pas une liste vide.
  const notes = useQuery<ConsultationNote[]>({ queryKey: [...key, "notes"], enabled: fullAccess });
  const documents = useQuery<ClientDocumentMeta[]>({ queryKey: [...key, "documents"], enabled: fullAccess });
  const allDiscussions = useQuery<AiDiscussion[]>({ queryKey: ["/api/discussions"], enabled: fullAccess });
  const ofClient = (path: string) => ({ queryKey: [path, { clientId: cid }], queryFn: async () => (await apiRequest("GET", `${path}?clientId=${cid}`)).json(), enabled: fullAccess });
  const anamneses = useQuery<AnamnesisResponse[]>(ofClient("/api/anamnesis-responses"));
  const programmes = useQuery<Program[]>(ofClient("/api/programmes"));
  const forfaits = useQuery<Package[]>(ofClient("/api/packages"));

  // L'abonnement change ce que le serveur rend de la fiche : elle se relit, la saisie en cours reste.
  const accessAtLoad = useRef(fullAccess);
  useEffect(() => {
    if (accessAtLoad.current === fullAccess) return;
    accessAtLoad.current = fullAccess;
    void queryClient.invalidateQueries({ queryKey: ["/api/clients", cid] });
  }, [fullAccess, cid]);

  const changes = client ? clientChanges(client, edits, fullAccess) : {};
  const dirty = Object.keys(changes).length > 0;
  useUnsavedGuard(dirty);
  useBackGuard(dirty, async () => {
    const leave = await confirm({ title: "Quitter sans enregistrer ?", description: "Les modifications de cette fiche seront perdues.", confirmLabel: "Quitter sans enregistrer", cancelLabel: "Rester sur la fiche", destructive: true });
    if (leave) window.history.back();
    return leave;
  });

  const failed = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });
  const refresh = (part: string) => queryClient.invalidateQueries({ queryKey: ["/api/clients", cid, part] });

  const save = useMutation({
    mutationFn: async (sent: ClientEdits) => ({ sent, saved: await (await apiRequest("PATCH", `/api/clients/${cid}`, clientChanges(client!, sent, fullAccess))).json() }),
    onSuccess: ({ sent, saved: { portalClosed, ...saved } }) => {
      queryClient.setQueryData(["/api/clients", cid], saved);
      void queryClient.invalidateQueries({ queryKey: ["/api/clients"], exact: true });
      // Ce qui a été tapé pendant l'envoi reste à enregistrer.
      setEdits((now) => Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== sent[k as keyof ClientEdits])));
      toast({
        title: "Fiche enregistrée",
        description: portalClosed ? "L'adresse e-mail a changé : l'ancien accès à son espace est fermé. Renvoyez-lui une invitation." : undefined,
        variant: "success",
      });
    },
    onError: failed("Fiche non enregistrée"),
  });

  const remove = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `/api/clients/${cid}`)).json(),
    onSuccess: ({ googleRestants }: { googleRestants: number }) => {
      navigate("/app/clients");
      queryClient.removeQueries({ queryKey: ["/api/clients", cid] });
      for (const path of ["/api/clients", "/api/clients-last-appointment", "/api/appointments"]) void queryClient.invalidateQueries({ queryKey: [path] });
      toast({
        title: "Fiche supprimée",
        description: googleRestants ? `${googleRestants} rendez-vous à son nom ${googleRestants > 1 ? "restent" : "reste"} dans Google Agenda : supprimez-${googleRestants > 1 ? "les" : "le"} là-bas.` : undefined,
        variant: googleRestants ? "default" : "success",
      });
    },
    onError: failed("Suppression impossible"),
  });

  const archive = useMutation({
    mutationFn: async (archived: boolean) => apiRequest("POST", `/api/clients/${cid}/archive`, { archived }),
    onSuccess: (_r, archived) => {
      void queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: archived ? "Fiche archivée" : "Fiche désarchivée", description: archived ? "Elle quitte la liste et les messages groupés, son espace se ferme. Son historique reste intact." : undefined, variant: "success" });
    },
    onError: failed("Action impossible"),
  });

  const invite = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/clients/${cid}/portal-invite`, {})).json(),
    onSuccess: (r: { emailed: boolean; url: string }) => {
      void refresh("followups");
      setInviteUrl(r.emailed ? "" : r.url);
      if (r.emailed) toast({ title: "Invitation envoyée", description: `${client?.email} reçoit un lien vers son espace, valable 7 jours.`, variant: "success" });
    },
    onError: failed("Invitation impossible"),
  });
  const closePortal = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `/api/clients/${cid}/portal-access`)).json(),
    onSuccess: ({ closed }: { closed: number }) => {
      setInviteUrl("");
      toast({ title: "Accès fermé", description: closed ? "Ses liens et sessions ne fonctionnent plus. Une nouvelle invitation rouvrira son espace." : "Aucun accès n'était ouvert.", variant: "success" });
    },
    onError: failed("Accès non fermé"),
  });

  const removeFollowup = useMutation({
    mutationFn: (fid: number) => apiRequest("DELETE", `/api/clients/${cid}/followups/${fid}`),
    onSuccess: () => void refresh("followups"),
    onError: failed("Suppression impossible"),
  });
  const ask = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/discussions", { clientId: cid })).json(),
    onSuccess: async (d: AiDiscussion) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/discussions"] });
      navigate(`/app/chat/${d.id}`);
    },
    onError: failed("Discussion non créée"),
  });

  if (!client) {
    if (clientQuery.isLoading) return <AppLayout><Loading variant="cards" count={3} label="Chargement de la fiche…" /></AppLayout>;
    const missing = (clientQuery.error as any)?.status === 404 || !Number.isInteger(cid);
    return (
      <AppLayout>
        <PageHeader icon={Users} title={missing ? "Fiche introuvable" : "Fiche cliente"} backTo={{ href: "/app/clients", label: "Clients" }} />
        {missing ? (
          <EmptyState icon={UserX} title="Cette fiche n'existe plus" description="Elle a peut-être été supprimée, ou l'adresse est incomplète."
            action={<Button asChild><Link href="/app/clients">Voir mes clientes</Link></Button>} testid="client-not-found" />
        ) : <LoadError what="cette fiche" error={clientQuery.error} onRetry={clientQuery.refetch} />}
      </AppLayout>
    );
  }

  const apptList = appts.data ?? [], noteList = notes.data ?? [], docs = documents.data ?? [];
  const discussions = (allDiscussions.data ?? []).filter((d) => d.clientId === cid);
  const count = (q: { data?: unknown[] }) => (q.data ? ` (${q.data.length})` : "");
  const archivedAt = client.archivedAt;
  const lastVisit = client.portalLastSeenAt;

  return (
    <AppLayout>
      <div className={dirty ? "pb-24" : undefined}>
        <PageHeader
          icon={Users}
          title={`${client.firstName} ${client.lastName}`}
          subtitle={client.dateOfBirth ? `Date de naissance : ${birthDate(client.dateOfBirth)}` : undefined}
          backTo={{ href: "/app/clients", label: "Clients" }}
          actions={
            <>
              {fullAccess && client.email && !archivedAt && (
                <Button variant="outline" className="tactile:h-11" onClick={() => invite.mutate()} disabled={invite.isPending}
                  title={lastVisit ? `Dernière visite de son espace : ${longDate(lastVisit)}` : "Lui envoie un lien vers son espace personnel"} data-testid="button-portal-invite">
                  <DoorOpen /> {invite.isPending ? "Envoi…" : "Inviter dans son espace"}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" className="h-9 w-9 tactile:h-11 tactile:w-11" aria-label="Plus d'actions" data-testid="button-client-more"><MoreHorizontal /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => archive.mutate(!archivedAt)} disabled={archive.isPending} data-testid="button-archive-client">
                    {archivedAt ? <><ArchiveRestore className="mr-2 h-4 w-4" /> Désarchiver</> : <><Archive className="mr-2 h-4 w-4" /> Archiver</>}
                  </DropdownMenuItem>
                  <DropdownMenuItem data-testid="button-portal-close" onSelect={async () => {
                    if (await confirm({ title: "Fermer l'accès à son espace ?", description: "Ses liens et ses sessions ouvertes cessent de fonctionner tout de suite. Une nouvelle invitation rouvrira son espace.", confirmLabel: "Fermer l'accès", cancelLabel: "Annuler", destructive: true })) closePortal.mutate();
                  }}>
                    <DoorClosed className="mr-2 h-4 w-4" /> Fermer l'accès à l'espace
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" data-testid="button-delete-client" onSelect={async () => {
                    if (await confirm({ title: "Supprimer cette fiche ?", description: "Notes, documents, anamnèses, programmes et forfaits de cette cliente seront définitivement supprimés. Ses rendez-vous passés restent dans l'agenda sans son nom ; ses rendez-vous à venir sont annulés.", confirmLabel: "Supprimer", cancelLabel: "Annuler", destructive: true })) remove.mutate();
                  }}>
                    <Trash2 className="mr-2 h-4 w-4" /> Supprimer la fiche
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />

        {archivedAt && (
          <p className="mb-4 rounded-lg border bg-muted px-4 py-3 text-sm" data-testid="banner-archived">
            Fiche archivée le {longDate(archivedAt)} : elle n'apparaît plus dans la liste ni dans les messages groupés. Son historique reste consultable ici.
          </p>
        )}
        {inviteUrl && (
          <div className="mb-4 rounded-lg border bg-secondary/40 px-4 py-3 text-sm" role="status" data-testid="banner-invite-link">
            <p className="font-bold">L'e-mail n'est pas parti. Transmettez-lui ce lien, valable 7 jours et une seule fois :</p>
            <p className="my-2 [overflow-wrap:anywhere]">{inviteUrl}</p>
            <Button size="sm" variant="outline" className="bg-card tactile:h-11" onClick={() => copy(inviteUrl, "Lien copié")}><Copy /> Copier le lien</Button>
          </div>
        )}

        <ClientSummary client={client} appts={apptList} notesCount={notes.data ? noteList.length : null}
          anamneseReceived={anamneses.data ? anamneses.data.some((a) => a.submittedAt) : null} onShowAppointments={() => setTab("appts")} />

        <Tabs value={tab} onValueChange={setTab}>
          <ClientTabsList tab={tab}>
            <TabsTrigger value="timeline" data-testid="tab-timeline">Chronologie</TabsTrigger>
            <TabsTrigger value="info" data-testid="tab-info">Informations</TabsTrigger>
            <TabsTrigger value="history" data-testid="tab-history">Notes{count(notes)}</TabsTrigger>
            <TabsTrigger value="appts" data-testid="tab-appts">Rendez-vous{count(appts)}</TabsTrigger>
            <TabsTrigger value="anamneses" data-testid="tab-anamneses">Anamnèses{count(anamneses)}</TabsTrigger>
            <TabsTrigger value="programmes" data-testid="tab-programmes">Programmes{count(programmes)}</TabsTrigger>
            <TabsTrigger value="forfaits" data-testid="tab-forfaits">Forfaits{count(forfaits)}</TabsTrigger>
            <TabsTrigger value="documents" data-testid="tab-documents">Documents{count(documents)}</TabsTrigger>
          </ClientTabsList>

          <TabsContent value="timeline">
            <FollowupForm clientId={cid} />
            {(appts.isError || notes.isError || followups.isError) && (
              <div className="mb-4"><LoadError what="toute la chronologie" error={appts.error ?? notes.error ?? followups.error}
                onRetry={() => [appts, notes, followups].filter((q) => q.isError).forEach((q) => void q.refetch())} /></div>
            )}
            {!fullAccess && <p className="mb-4 text-sm text-muted-foreground">Vos notes de consultation sont conservées et réservées à l'abonnement : elles n'apparaissent pas ici.</p>}
            {apptList.length + noteList.length + discussions.length + (followups.data?.length ?? 0) > 0 ? (
              <ClientTimeline appts={apptList} notes={noteList} discussions={discussions} followups={followups.data ?? []} categories={categories}
                onDeleteFollowup={async (fid) => {
                  if (await confirm({ title: "Supprimer cette entrée du journal ?", confirmLabel: "Supprimer", cancelLabel: "Annuler", destructive: true })) removeFollowup.mutate(fid);
                }} />
            ) : appts.isLoading ? <Loading variant="list" count={3} label="Chargement…" /> : !appts.isError && (
              <EmptyState icon={Sparkles} title="Rien encore dans son suivi" description="Créez un premier rendez-vous pour commencer."
                action={<Button asChild><Link href={withIntent("/app/agenda", { isNew: true, client: cid })} data-testid="button-timeline-new-appt"><CalendarPlus /> Nouveau rendez-vous</Link></Button>} />
            )}
          </TabsContent>

          <TabsContent value="info" className="space-y-4">
            <ClientInfoForm form={clientForm(client, edits)} optedOutAt={client.emailOptOutAt ?? null} fullAccess={fullAccess} onChange={(e) => setEdits((now) => ({ ...now, ...e }))} />
            <section className="card-naturo">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                <h2>Discussions avec Naturobot</h2>
                {fullAccess && <Button size="sm" variant="outline" className="tactile:h-11" onClick={() => ask.mutate()} disabled={ask.isPending} data-testid="button-ask-assistant"><Sparkles /> Demander à Naturobot</Button>}
              </div>
              {!fullAccess ? <p className="text-sm text-muted-foreground">Vos échanges sont conservés et réservés à l'abonnement.</p>
                : allDiscussions.isError ? <LoadError card={false} what="ces discussions" error={allDiscussions.error} onRetry={allDiscussions.refetch} />
                : discussions.length === 0 ? <p className="text-sm text-muted-foreground">Aucune discussion pour cette cliente.</p>
                : (
                  <ul className="divide-y">
                    {discussions.map((d) => (
                      <li key={d.id}>
                        <Link href={`/app/chat/${d.id}`} className={ROW} data-testid={`client-discussion-${d.id}`}>
                          <span className="min-w-0 truncate font-semibold">{d.title}</span>
                          <span className="shrink-0 text-sm text-muted-foreground">{new Date(d.updatedAt).toLocaleDateString("fr-FR")}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          </TabsContent>

          <TabsContent value="history">
            {!fullAccess ? <LockedSection what="Vos notes de consultation sont conservées" source="fiche-notes" /> : (
              <>
                <div className="mb-3 flex sm:justify-end">
                  <Button variant="outline" className="w-full sm:w-auto tactile:h-11" onClick={() => setImporting(true)} data-testid="button-import-notes"><Sparkles /> Importer d'anciennes notes</Button>
                </div>
                <NotesImportDialog clientId={cid} open={importing} onClose={() => setImporting(false)} />
                <TabList query={notes} what="ses notes" empty={<EmptyState icon={FileText} title="Aucune note pour cette cliente" description="Une note s'écrit depuis un rendez-vous. Vous pouvez aussi reprendre vos anciennes notes." />}>
                  <ul className="card-naturo divide-y py-1">
                    {[...noteList].sort((a, b) => noteDate(b, apptList) - noteDate(a, apptList)).map((n) => (
                      <li key={n.id}>
                        <Link href={noteHref(n, apptList)} className={ROW} data-testid={`note-${n.id}`}>
                          <span className="min-w-0">
                            <span className="block font-bold">{formatDay(noteDate(n, apptList))}</span>
                            <span className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{n.motif || "Motif non renseigné"}</span>
                          </span>
                          <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </TabList>
              </>
            )}
          </TabsContent>

          <TabsContent value="appts">
            <TabList query={appts} what="ses rendez-vous" empty={
              <EmptyState icon={Calendar} title="Aucun rendez-vous"
                action={<Button asChild><Link href={withIntent("/app/agenda", { isNew: true, client: cid })}><CalendarPlus /> Nouveau rendez-vous</Link></Button>} />
            }>
              <ClientAppointments appts={apptList} categories={categories} withNotes={fullAccess} />
            </TabList>
          </TabsContent>

          <TabsContent value="anamneses">
            {!fullAccess ? <LockedSection what="Les anamnèses reçues sont conservées" source="fiche-anamneses" /> : (
              <TabWithAction action={<Button asChild variant="outline" className="w-full sm:w-auto tactile:h-11"><Link href={withIntent("/app/anamnese", { isNew: true, client: cid })} data-testid="button-go-anamnese"><ClipboardList /> Envoyer une anamnèse</Link></Button>}>
                <TabList query={anamneses} what="ses anamnèses" empty={<EmptyState icon={ClipboardList} title="Aucune anamnèse pour cette cliente" description="Envoyez-lui un questionnaire : ses réponses arriveront ici." />}>
                  <ul className="card-naturo divide-y py-1">
                    {anamneses.data?.map((a) => (
                      <li key={a.id} data-testid={`client-anamnese-${a.id}`}>
                        <Link href={withIntent("/app/anamnese", { id: a.id })} className={ROW}>
                          <span className="min-w-0">
                            <span className="block font-bold">{a.submittedAt ? `Reçue le ${formatDay(a.submittedAt)}` : "En attente de réponse"}</span>
                            <span className="block text-sm text-muted-foreground">Lien créé le {formatDay(a.createdAt)}</span>
                            {a.score != null && <span className="block text-sm font-semibold text-heading" data-testid={`text-bilan-score-${a.id}`}>Score {a.score}/100{a.scoreLabel ? `, ${a.scoreLabel}` : ""}</span>}
                          </span>
                          <StatusBadge domain="questionnaire" status={a.submittedAt ? "received" : "pending"} label={a.submittedAt ? "Reçue" : undefined} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </TabList>
              </TabWithAction>
            )}
          </TabsContent>

          <TabsContent value="programmes">
            {!fullAccess ? <LockedSection what="Ses programmes sont conservés" source="fiche-programmes" /> : (
              <TabWithAction action={<Button asChild variant="outline" className="w-full sm:w-auto tactile:h-11"><Link href={withIntent("/app/programmes", { isNew: true, client: cid })} data-testid="button-go-programmes"><Plus /> Créer un programme</Link></Button>}>
                <TabList query={programmes} what="ses programmes" empty={<EmptyState icon={FileText} title="Aucun programme pour cette cliente" description="Créez-le ici, ou générez-le depuis une anamnèse reçue." />}>
                  <ul className="card-naturo divide-y py-1">
                    {programmes.data?.map((p) => (
                      <li key={p.id} data-testid={`client-programme-${p.id}`}>
                        <Link href={withIntent("/app/programmes", { id: p.id })} className={ROW}>
                          <span className="min-w-0">
                            <span className="line-clamp-2 font-bold [overflow-wrap:anywhere]">{p.title}</span>
                            <span className="block text-sm text-muted-foreground">Mis à jour le {formatDay(p.updatedAt)}</span>
                          </span>
                          <StatusBadge domain="program" status={p.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </TabList>
              </TabWithAction>
            )}
          </TabsContent>

          <TabsContent value="forfaits">
            {!fullAccess ? <LockedSection what="Ses forfaits sont conservés" source="fiche-forfaits" /> : (
              <TabWithAction action={<Button asChild variant="outline" className="w-full sm:w-auto tactile:h-11"><Link href={withIntent("/app/forfaits", { isNew: true, client: cid })} data-testid="button-go-forfaits"><Ticket /> Créer un forfait</Link></Button>}>
                <TabList query={forfaits} what="ses forfaits" empty={<EmptyState icon={Ticket} title="Aucun forfait pour cette cliente" description="Un forfait compte les séances payées d'avance." />}>
                  <ul className="card-naturo divide-y py-1">
                    {forfaits.data?.map((p) => (
                      <li key={p.id} data-testid={`client-forfait-${p.id}`}>
                        <Link href={withIntent("/app/forfaits", { id: p.id })} className={ROW}>
                          <span className="min-w-0">
                            <span className="line-clamp-2 font-bold [overflow-wrap:anywhere]">{p.name}</span>
                            <span className="block text-sm text-muted-foreground">{p.usedSessions} / {p.totalSessions} séances utilisées</span>
                          </span>
                          <StatusBadge domain="availability" status={p.usedSessions >= p.totalSessions ? "inactive" : "active"} label={p.usedSessions >= p.totalSessions ? "Épuisé" : "En cours"} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </TabList>
              </TabWithAction>
            )}
          </TabsContent>

          <TabsContent value="documents">
            {!fullAccess ? <LockedSection what="Ses documents sont conservés" source="fiche-documents" />
              : documents.isError && !documents.data ? <LoadError what="ses documents" error={documents.error} onRetry={documents.refetch} />
              : documents.isLoading ? <Loading variant="list" count={3} label="Chargement…" />
              : <ClientDocuments clientId={cid} documents={docs} />}
          </TabsContent>
        </Tabs>
      </div>
      <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(edits)} onDiscard={() => setEdits({})} />
    </AppLayout>
  );
}

const TabWithAction = ({ action, children }: { action: ReactNode; children: ReactNode }) => (
  <>
    <div className="mb-3 flex sm:justify-end">{action}</div>
    {children}
  </>
);
