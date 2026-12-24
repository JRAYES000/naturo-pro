import { useState, useEffect, useMemo, useRef, useDeferredValue, memo, type ReactNode } from "react";
import { useQuery, useMutation, useIsMutating } from "@tanstack/react-query";
import {
  Sparkles, Copy, Check, Save, Send, Loader2, Trash2, Image as ImageIcon, Download, Instagram, Facebook,
  Layers, Film, Smartphone, Users, Hash, Shuffle, RotateCcw, Pencil, Search, CircleStop, ArrowRight, Repeat,
  Lightbulb, CalendarDays, List, ChevronLeft, ChevronRight, Undo2, MoreHorizontal, Eye, type LucideIcon,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Field } from "@/components/Field";
import { FilterChip } from "@/components/FilterChip";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { Notice } from "@/components/Notice";
import { AiQuota, useAiQuota } from "@/components/assistant/AiQuota";
import { NaturobotTabs } from "@/components/assistant/NaturobotTabs";
import { StudioIntroBanner } from "@/components/assistant/StudioIntroBanner";
import { EMPTY_RESULT, patchDraft, readDraft, resultOf, snapshot, useStudioDraft, type ContentMeta, type TopicType } from "@/components/assistant/studio-draft";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useLocked } from "@/hooks/use-locked";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { renderCarouselSlides, buildCaptionFile, compressBackground, type CarouselDeck, type RenderedSlide } from "@/lib/slide-canvas";
import { triggerDownload } from "@/lib/download";
import { formatDateCourteCabinet, formatJourCabinet, plural } from "@/lib/format";
import { createZip, type ZipEntry } from "@/lib/zip";
import { useAuth } from "@/lib/auth";
import { FeatureGate } from "@/components/FeatureGate";
import { stripMarkdown } from "@shared/markdown";
import { zonedDateKey } from "@shared/zoned-time";
import {
  filterContentPosts, countByStatus, captionLength, countHashtags, slugify, pickRandom, isPlausibleDate, isOverdue, truncatedNotice,
  toDateInputValue, fromDateInputValue, buildMonthGrid, groupPostsByDay, dayKey, type ContentFormat, type StudioChannel as Channel,
} from "@/lib/studio-content";

type StudioTab = "creer" | "bibliotheque";
interface IdeaSources { clientThemes: { theme: string; count: number }[]; predefinedThemes: string[]; }
interface Angle { title: string; hook: string; suggestedFormat: ContentFormat; }
// backgroundImage n'est PAS dans la liste (LONGTEXT de plusieurs Mo) : chargé à la demande.
interface ContentPost { id: number; channel: string; format: string; theme: string | null; title: string; body: string; status: string; createdAt: number; updatedAt: number; publishedAt: number | null; slidesJson?: string | null; }
const STATUS_LABELS: Record<string, string> = { brouillon: "Brouillon", a_publier: "À publier", publie: "Publié" };
const STATUS_ORDER = ["brouillon", "a_publier", "publie"] as const;

const FORMAT_LABELS: Record<ContentFormat, string> = {
  carrousel: "Carrousel",
  reel: "Script de Reel",
  story: "Story",
  post_groupe: "Post de groupe",
  legende: "Légende + hashtags",
};
const FORMATS: { id: ContentFormat; label: string; hint: string; icon: LucideIcon }[] = [
  { id: "carrousel", label: "Carrousel", hint: "Slides éducatives + visuels prêts à poster", icon: Layers },
  { id: "reel", label: "Reel", hint: "Script court à filmer face caméra", icon: Film },
  { id: "story", label: "Story", hint: "Séquence d'écrans à faire défiler", icon: Smartphone },
  { id: "post_groupe", label: "Post groupe", hint: "Message qui fait réagir un groupe Facebook", icon: Users },
  { id: "legende", label: "Légende", hint: "Texte de publication + hashtags", icon: Hash },
];
const CHANNELS: { id: Channel; label: string; icon: LucideIcon }[] = [
  { id: "instagram", label: "Instagram", icon: Instagram },
  { id: "facebook", label: "Facebook", icon: Facebook },
];
type RewriteAction = "court" | "chaleureux" | "cta" | "simple" | "accroche";
const REWRITES: { id: RewriteAction; label: string }[] = [
  { id: "court", label: "Plus court" },
  { id: "chaleureux", label: "Plus chaleureux" },
  { id: "simple", label: "Plus simple" },
  { id: "accroche", label: "Nouvelle accroche" },
  { id: "cta", label: "Appel à l'action renforcé" },
];
const POSTS_KEY = ["/api/content/posts"];
const refreshUsage = () => queryClient.invalidateQueries({ queryKey: ["/api/ai-usage"] });

const CHANNEL_LABELS: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };
const isFormat = (f: string): f is ContentFormat => f in FORMAT_LABELS;
const channelLabel = (p: ContentPost) => CHANNEL_LABELS[p.channel] ?? p.channel;
const formatLabel = (p: ContentPost) => (isFormat(p.format) ? FORMAT_LABELS[p.format] : p.format);
function ChannelIcon({ post, className }: { post: ContentPost; className: string }) {
  const Icon = post.channel === "facebook" ? Facebook : Instagram;
  return <Icon className={`shrink-0 ${className}`} aria-hidden="true" />;
}
const isChannel = (c: string): c is Channel => c === "instagram" || c === "facebook";
const NOT_AUTOMATIC = "Rien n'est publié automatiquement : c'est vous qui publiez.";
const CHIP = "rounded-md px-3 py-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 tactile:min-h-11";
const LINK = "rounded-sm text-xs font-semibold text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11";

async function saveZip(slides: RenderedSlide[], deck: CarouselDeck, filename: string) {
  const entries: ZipEntry[] = [];
  for (const r of slides) entries.push({ name: `slide-${r.index + 1}.png`, data: new Uint8Array(await r.blob.arrayBuffer()) });
  entries.push({ name: "legende.txt", data: new TextEncoder().encode(buildCaptionFile(deck)) });
  triggerDownload(filename, createZip(entries));
}

// Rédaction en cours. Hors du composant : « Arrêter » agit encore après un passage par une autre page.
let writing: AbortController | null = null;

/**
 * Lance une rédaction et l'affiche au fil de l'eau. Arrêtée ou en échec avant le premier mot, elle rend
 * l'écran tel qu'il était ; après, le texte reçu est gardé.
 */
async function write(path: string, body: unknown, begin: () => void, before = readDraft()): Promise<void> {
  const ctrl = new AbortController();
  writing = ctrl;
  begin();
  let text = "";
  try {
    const res = await apiRequest("POST", path, body, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (text.trim()) patchDraft({ text });
    }
    if (!text.trim()) throw new Error("La rédaction a échoué, réessayez dans un instant.");
  } catch (e) {
    if (!text.trim()) patchDraft({ ...resultOf(before), previous: before.previous });
    if (ctrl.signal.aborted) return;
    throw text.trim() ? new Error("La rédaction s'est interrompue avant la fin. Le texte reçu est affiché, il est incomplet.") : e;
  } finally {
    writing = null;
    if (text.trim()) patchDraft({ text: stripMarkdown(text) });
  }
}

function StepTitle({ n, children, action }: { n: number; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm">
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs">{n}</span>
        {children}
      </h2>
      {action}
    </div>
  );
}

function StudioContenu() {
  const { toast } = useToast();
  const { user } = useAuth();
  const confirm = useConfirm();
  const copyText = useCopy();
  const [tab, setTab] = useState<StudioTab>("creer");
  const draft = useStudioDraft();
  const { channel, format, topic, topicType, text, deck, background, previous } = draft;
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [rendered, setRendered] = useState<RenderedSlide[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);

  // Slides dessinées dans le navigateur à partir du carrousel gardé, puis libérées.
  useEffect(() => {
    if (!deck) return setRendered([]);
    let gone = false;
    let slides: RenderedSlide[] = [];
    renderCarouselSlides(deck, { background, practitionerName: user?.name || "" }).then((r) => {
      slides = r;
      if (gone) r.forEach((s) => URL.revokeObjectURL(s.url)); else setRendered(r);
    }, () => { if (!gone) toast({ title: "Les visuels n'ont pas pu être dessinés", variant: "destructive" }); });
    return () => { gone = true; slides.forEach((s) => URL.revokeObjectURL(s.url)); };
  }, [deck, background, user?.name, toast]);

  // Changer de page garde le contenu ; fermer ou recharger l'onglet le perd.
  const unsaved = !!text && !draft.saved;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const { data: sources, isError: sourcesFailed, refetch: refetchSources } = useQuery<IdeaSources>({ queryKey: ["/api/content/idea-sources"], staleTime: 5 * 60_000 });
  const quota = useAiQuota();
  const postsQuery = useQuery<ContentPost[]>({ queryKey: POSTS_KEY });
  const posts = postsQuery.data ?? [];

  const { data: voice } = useQuery<{ marketingTone: string | null; marketingAudience: string | null }>({ queryKey: ["/api/content/profile"] });
  const [tone, setTone] = useState("");
  const [audience, setAudience] = useState("");
  useEffect(() => {
    if (voice) { setTone(voice.marketingTone ?? ""); setAudience(voice.marketingAudience ?? ""); }
  }, [voice?.marketingTone, voice?.marketingAudience]);
  const voiceDirty = !!voice && (tone !== (voice.marketingTone ?? "") || audience !== (voice.marketingAudience ?? ""));
  useUnsavedGuard(voiceDirty);
  const voiceMut = useMutation({
    mutationFn: async () => apiRequest("PUT", "/api/content/profile", { marketingTone: tone || null, marketingAudience: audience || null }),
    onSuccess: async () => { toast({ title: "Voix enregistrée", description: "Elle sera utilisée pour vos prochaines générations.", variant: "success" }); await queryClient.invalidateQueries({ queryKey: ["/api/content/profile"] }); },
    onError: (e: Error) => toast({ title: "Votre voix n'a pas été enregistrée", description: e.message, variant: "destructive" }),
  });

  const genMut = useMutation({
    mutationKey: ["studio", "text"],
    mutationFn: async () => {
      setEditing(false);
      await write("/api/content/generate", { channel, format, topicType, topic }, () =>
        patchDraft({ ...EMPTY_RESULT, meta: { channel, format, topic: topic.trim() }, previous: snapshot(false) ?? previous }));
    },
    onSettled: refreshUsage,
    onError: (e: Error) => toast({ title: "Génération interrompue", description: e.message, variant: "destructive" }),
  });

  // Retouche rapide : réécrit le contenu affiché ; la version précédente reste récupérable.
  const rewriteMut = useMutation({
    mutationKey: ["studio", "text"],
    mutationFn: async (action: RewriteAction) => {
      setEditing(false);
      // Le texte actuel reste affiché jusqu'au premier mot de la nouvelle version.
      await write("/api/content/rewrite", { channel: meta.channel, format: meta.format, action, text }, () =>
        patchDraft({ previous: snapshot(true), saved: false }));
    },
    onSettled: refreshUsage,
    onError: (e: Error) => toast({ title: "Retouche interrompue", description: e.message, variant: "destructive" }),
  });
  function restorePrevious() {
    if (!previous) return;
    const { rewrite, ...before } = previous;
    // Après une retouche, c'est toujours la même fiche ; sinon celle d'avant, avec ses réglages.
    patchDraft({ ...before, ...(rewrite ? { postId: draft.postId, saved: false } : before.meta && settingsOf(before.meta)), previous: null });
    setEditing(false);
  }

  const suggestMut = useMutation({
    mutationFn: async (themes: string[]) => {
      const res = await apiRequest("POST", "/api/content/suggest", { themes });
      return (await res.json()).angles as Angle[];
    },
    onSettled: refreshUsage,
    onError: (e: Error) => toast({ title: "Aucune idée proposée", description: e.message, variant: "destructive" }),
  });

  const meta = draft.meta ?? { channel, format, topic: topic.trim() };
  // Texte retouché après la création des images : elles ne vont plus ensemble.
  const visualsStale = !!deck && draft.deckSource !== text;
  const saveMut = useMutation({
    mutationFn: async () => {
      const title = meta.topic ? `${FORMAT_LABELS[meta.format]} · ${meta.topic}` : FORMAT_LABELS[meta.format];
      const visuals = deck && !visualsStale
        ? { slidesJson: JSON.stringify(deck), backgroundImage: background }
        : { slidesJson: null, backgroundImage: null };
      if (draft.postId != null) {
        try {
          await apiRequest("PATCH", `/api/content/posts/${draft.postId}`, { body: text, ...visuals });
          return { id: draft.postId, text };
        } catch (e) {
          if ((e as { status?: number }).status !== 404) throw e; // supprimé entre-temps : on le recrée
        }
      }
      const res = await apiRequest("POST", "/api/content/posts", {
        channel: meta.channel, format: meta.format, theme: meta.topic || null, title: title.slice(0, 255), body: text, ...visuals,
      });
      return { id: ((await res.json()) as ContentPost).id, text };
    },
    onSuccess: async ({ id, text: savedText }) => {
      patchDraft({ postId: id, saved: readDraft().text === savedText });
      setEditing(false);
      toast({
        title: "Contenu enregistré",
        description: visualsStale ? "Sans les visuels, qui ne correspondent plus au texte." : "Retrouvez-le dans « Mes contenus ».",
        variant: "success",
      });
      await queryClient.invalidateQueries({ queryKey: POSTS_KEY });
    },
    onError: (e: Error) => toast({ title: "Le contenu n'a pas été enregistré", description: e.message, variant: "destructive" }),
  });

  const slidesMut = useMutation({
    mutationKey: ["studio", "slides"],
    mutationFn: async (source: string) => {
      const res = await apiRequest("POST", "/api/content/slides", { channel: meta.channel, format: "carrousel", topic: (meta.topic || "carrousel").slice(0, 200), text: source });
      const data = (await res.json()) as CarouselDeck & { background: string | null };
      return { ...data, background: data.background && await compressBackground(data.background) };
    },
    onSuccess: ({ slides, caption, hashtags, background: image }, source) => {
      patchDraft({ deck: { slides, caption, hashtags }, deckSource: source, background: image, saved: false });
      if (!image) toast({ title: "Fond illustré indisponible", description: "Le fond aux couleurs de Naturo Pro a été utilisé." });
    },
    onSettled: refreshUsage,
    onError: (e: Error) => toast({ title: "Les visuels n'ont pas été créés", description: e.message, variant: "destructive" }),
  });

  const streaming = useIsMutating({ mutationKey: ["studio", "text"] }) > 0;
  // Une rédaction lancée pendant la création des images les attacherait au mauvais texte.
  const drawing = useIsMutating({ mutationKey: ["studio", "slides"] }) > 0;
  const canGenerate = !!topic.trim() && !streaming && !drawing && !quota.reached;

  // Au téléphone, le résultat est sous le formulaire : on y va quand il se rédige ou qu'on rouvre un contenu.
  const generating = genMut.isPending && streaming;
  const [reopened, setReopened] = useState(false);
  useEffect(() => {
    if (!generating && !reopened) return;
    // À l'image suivante : l'onglet « Créer » n'est monté qu'un rendu après le changement d'onglet.
    const frame = requestAnimationFrame(() => {
      resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setReopened(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [generating, reopened]);

  const confirmReplace = async () => !unsaved || confirm({
    title: "Remplacer le contenu affiché ?",
    description: "Il n'est pas enregistré. « Version précédente » permet d'y revenir, tant que vous n'en lancez pas une autre.",
    confirmLabel: "Remplacer",
  });
  async function generate() {
    if (canGenerate && await confirmReplace()) genMut.mutate();
  }
  // Ctrl/Cmd + Entrée lance la génération depuis l'onglet Créer, sauf pendant une correction du texte.
  const generateRef = useRef(generate);
  generateRef.current = generate;
  useEffect(() => {
    if (tab !== "creer" || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || document.querySelector('[role="alertdialog"]')) return;
      e.preventDefault();
      void generateRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, editing]);

  const setChannel = (c: Channel) => patchDraft({ channel: c });
  const setFormat = (f: ContentFormat) => patchDraft({ format: f });
  const setTopic = (t: string, type: TopicType) => patchDraft({ topic: t.slice(0, 200), topicType: type });
  /** Champ du formulaire où ce sujet se montre. */
  const topicTypeOf = (t: string): TopicType =>
    sources?.clientThemes.some((c) => c.theme === t) ? "client_theme" : sources?.predefinedThemes.includes(t) ? "theme" : "libre";
  const settingsOf = ({ channel, format, topic }: ContentMeta) => ({ channel, format, topic, topicType: topicTypeOf(topic) });
  function pickAngle(a: Angle) { setTopic(a.title, "client_theme"); if (isFormat(a.suggestedFormat)) setFormat(a.suggestedFormat); }
  function surprise() {
    const pool = [...(sources?.clientThemes.map((t) => t.theme) ?? []), ...(sources?.predefinedThemes ?? [])];
    const t = pickRandom(pool, topic);
    if (t) setTopic(t, topicTypeOf(t));
  }
  async function copyOut() {
    if (!(await copyText(plain, "Contenu copié", "Collez-le dans votre publication."))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  function reuse(p: ContentPost) {
    const t = (p.theme || p.title).slice(0, 200);
    setTopic(t, topicTypeOf(t));
    if (isChannel(p.channel)) setChannel(p.channel);
    if (isFormat(p.format)) setFormat(p.format);
    setTab("creer");
    toast({ title: "Sujet repris", description: "Changez le format ou le canal pour une déclinaison, puis cliquez sur « Générer »." });
  }
  /** Rouvre une fiche de « Mes contenus » ici, pour lui créer des visuels. */
  async function reopen(p: ContentPost) {
    if (streaming || drawing || !isChannel(p.channel) || !isFormat(p.format) || !(await confirmReplace())) return;
    const opened: ContentMeta = { channel: p.channel, format: p.format, topic: (p.theme || p.title).slice(0, 200) };
    // Les réglages suivent le contenu ouvert, sinon ils en décrivent un autre. Un sujet tapé et pas encore généré se dit.
    const typed = topic.trim();
    if (typed && typed !== draft.meta?.topic && typed !== opened.topic)
      toast({ title: "Réglages repris du contenu ouvert", description: `Ils remplacent votre sujet « ${typed} ».` });
    patchDraft({ ...EMPTY_RESULT, ...settingsOf(opened), text: p.body, postId: p.id, saved: true, previous: snapshot(false) ?? previous, meta: opened });
    setEditing(false);
    setTab("creer");
    setReopened(true);
  }

  // Ce que la praticienne colle : le texte sans marqueurs de mise en forme.
  const plain = stripMarkdown(text);
  const length = text ? captionLength(plain, meta.channel) : null;
  const hashtags = countHashtags(plain);
  const cutNotice = visualsStale ? null : truncatedNotice(rendered);
  const empty = !text && !streaming;

  return (
    <AppLayout>
      <NaturobotTabs />
      <PageHeader title="Studio contenu" subtitle="Créez des contenus prêts à publier pour attirer des clientes." icon={Sparkles} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as StudioTab)}>
        <TabsList>
          <TabsTrigger value="creer" data-testid="tab-studio-creer">Créer</TabsTrigger>
          <TabsTrigger value="bibliotheque" data-testid="tab-studio-bibliotheque">
            Mes contenus{posts.length ? <span className="ml-1.5 text-xs font-normal" data-testid="text-posts-count">({posts.length})</span> : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="creer" className="mt-4">
          <StudioIntroBanner />
          <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
            {/* Réglages */}
            <div className="card-naturo min-w-0 space-y-5 p-4 sm:p-6">
              <div>
                <StepTitle n={1} action={
                  <Button variant="ghost" size="sm" className="-mr-2 px-2" onClick={surprise} disabled={!sources} data-testid="button-surprise-topic">
                    <Shuffle /> Au hasard
                  </Button>
                }>Choisissez un sujet</StepTitle>

                <p className="mb-1.5 text-sm font-semibold" id="studio-client-themes">Inspiré de vos clientes</p>
                {sourcesFailed ? (
                  <p className="text-xs text-destructive" role="alert">
                    Les thèmes n'ont pas pu être chargés.{" "}
                    <button type="button" className={LINK} onClick={() => void refetchSources()}>Réessayer</button>
                  </p>
                ) : sources?.clientThemes?.length ? (
                  <>
                    <div className="mb-2 flex flex-wrap gap-2" role="group" aria-labelledby="studio-client-themes">
                      {sources.clientThemes.map((t) => (
                        <FilterChip key={t.theme} active={topicType === "client_theme" && topic === t.theme} count={t.count}
                          onClick={() => setTopic(t.theme, "client_theme")} className="max-w-full whitespace-normal text-left" testid={`chip-client-theme-${t.theme}`}>
                          {t.theme}
                        </FilterChip>
                      ))}
                    </div>
                    <Button variant="outline" size="sm" disabled={suggestMut.isPending || quota.reached}
                      onClick={() => suggestMut.mutate(sources.clientThemes.map((t) => t.theme).slice(0, 10))}
                      data-testid="button-suggest-angles">
                      {suggestMut.isPending ? <Loader2 className="animate-spin" /> : <Lightbulb />}
                      {suggestMut.data?.length ? "Autres idées" : "Proposez-moi 5 idées"}
                    </Button>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Vos sujets les plus fréquents s'afficheront ici après quelques discussions avec Naturobot. En attendant, choisissez un thème ci-dessous.
                  </p>
                )}
                {suggestMut.data?.length ? (
                  <div className="mt-3 space-y-2">
                    {suggestMut.data.map((a, i) => {
                      const active = topic === a.title;
                      return (
                        <button key={i} type="button" onClick={() => pickAngle(a)} aria-pressed={active}
                          className={`block w-full rounded-md border p-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "border-primary bg-secondary/40" : "border-border hover:border-primary"}`}
                          data-testid={`angle-${i}`}>
                          <span className="text-sm font-semibold">{a.title}</span>
                          <span className="block text-xs text-muted-foreground">{a.hook}</span>
                          {isFormat(a.suggestedFormat) ? (
                            <span className="mt-1 inline-block rounded-sm bg-secondary px-1.5 py-0.5 text-xs text-primary">{FORMAT_LABELS[a.suggestedFormat]}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div className="mt-4 space-y-1.5">
                  <Label htmlFor="studio-theme">Thème</Label>
                  <Select value={topicType === "theme" ? topic : ""} onValueChange={(v) => setTopic(v, "theme")}>
                    <SelectTrigger id="studio-theme" disabled={!sources} data-testid="select-theme"><SelectValue placeholder="Choisir un thème" /></SelectTrigger>
                    <SelectContent>
                      {sources?.predefinedThemes?.map((t) => (<SelectItem key={t} value={t}>{t}</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>

                <Field label="Ou un sujet libre" className="mt-4">
                  <Input id="studio-topic" value={topicType === "libre" ? topic : ""} maxLength={200}
                    onChange={(e) => setTopic(e.target.value, "libre")}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); void generate(); } }}
                    placeholder="Ex. magnésium, jeûne intermittent…" data-testid="input-topic" />
                </Field>
              </div>

              <div>
                <StepTitle n={2}>Choisissez le canal et le format</StepTitle>
                <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label="Canal">
                  {CHANNELS.map((c) => (
                    <button key={c.id} type="button" aria-pressed={channel === c.id} onClick={() => setChannel(c.id)}
                      className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11 ${
                        channel === c.id ? "border-primary bg-secondary text-primary" : "border-border hover:border-primary"
                      }`}
                      data-testid={`button-channel-${c.id}`}>
                      <c.icon className="h-4 w-4" aria-hidden="true" /> {c.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Format">
                  {FORMATS.map((f) => (
                    <button key={f.id} type="button" aria-pressed={format === f.id} onClick={() => setFormat(f.id)}
                      className={`rounded-md border p-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        format === f.id ? "border-primary bg-secondary" : "border-border hover:border-primary"
                      } ${f.id === "legende" ? "col-span-2" : ""}`}
                      data-testid={`button-format-${f.id}`}>
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        <f.icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> {f.label}
                      </span>
                      <span className="mt-0.5 block text-xs leading-tight text-muted-foreground">{f.hint}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <StepTitle n={3}>Générez</StepTitle>
                {topic.trim() ? (
                  <p className="mb-2 break-words text-xs text-muted-foreground" data-testid="text-selected-topic">
                    Sujet : <span className="font-semibold text-foreground">{topic}</span> · {FORMAT_LABELS[format]} · {CHANNEL_LABELS[channel]}
                  </p>
                ) : (
                  <p className="mb-2 text-xs text-muted-foreground">Choisissez d'abord un sujet à l'étape 1.</p>
                )}
                <Button size="lg" variant={unsaved && !streaming ? "outline" : "default"} className="w-full" disabled={!canGenerate}
                  onClick={() => void generate()} data-testid="button-generate-content">
                  {streaming ? <Loader2 className="animate-spin" /> : <Send />}
                  {streaming ? "Rédaction en cours…" : "Générer"}
                </Button>
                <p className="mt-1 text-center text-xs text-muted-foreground" data-testid="text-ai-quota">
                  <AiQuota quota={quota} />
                  {quota.reached ? null : <span className="hidden lg:block">Raccourci : Ctrl + Entrée</span>}
                </p>
              </div>

              <details className="border-t border-border pt-3">
                <summary className="cursor-pointer rounded-sm text-sm font-bold tactile:py-3">
                  Ma voix <span className="text-xs font-normal text-muted-foreground">{voice?.marketingTone || voice?.marketingAudience ? "(réglée)" : "(facultatif)"}</span>
                </summary>
                <div className="mt-2 space-y-3">
                  <p className="text-xs text-muted-foreground">Votre style et votre public, pris en compte à chaque génération.</p>
                  <Field label="Ton">
                    <Input value={tone} onChange={(e) => setTone(e.target.value)} maxLength={64} placeholder="Ex. chaleureux et complice" data-testid="input-tone" />
                  </Field>
                  <Field label="Public">
                    <Input value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={255} placeholder="Ex. femmes de 30 à 50 ans, fatigue et stress" data-testid="input-audience" />
                  </Field>
                  <Button variant="outline" size="sm" disabled={voiceMut.isPending || !voiceDirty} onClick={() => voiceMut.mutate()} data-testid="button-save-voice">
                    {voiceMut.isPending ? <Loader2 className="animate-spin" /> : null}
                    {voiceDirty ? "Enregistrer ma voix" : "Voix à jour"}
                  </Button>
                </div>
              </details>
            </div>

            {/* Résultat */}
            {/* Collante tant qu'elle tient dans l'écran : on la garde sous les yeux en descendant vers « Générer ». */}
            <div ref={resultRef} aria-busy={streaming}
              className={`card-naturo min-h-[300px] min-w-0 scroll-mt-20 p-4 sm:p-6 md:scroll-mt-4 ${empty ? "hidden lg:block" : streaming ? "max-lg:min-h-[75vh]" : ""} ${deck || plain.length > 1200 ? "" : "lg:sticky lg:top-6"}`}>
              <p className="sr-only" role="status">{streaming ? "Rédaction en cours" : text ? "Contenu affiché" : ""}</p>
              {!empty ? (
                <>
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 text-xs">
                      <Badge variant="secondary">{FORMAT_LABELS[meta.format]}</Badge>
                      <Badge variant="secondary">{CHANNEL_LABELS[meta.channel]}</Badge>
                      {meta.topic ? <span className="max-w-full truncate text-muted-foreground sm:max-w-[240px]" title={meta.topic}>{meta.topic}</span> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {streaming ? (
                        <Button variant="outline" size="sm" onClick={() => writing?.abort()} data-testid="button-stop-generation">
                          <CircleStop /> Arrêter
                        </Button>
                      ) : (
                        <>
                          <Button variant="outline" size="sm" onClick={() => void copyOut()} data-testid="button-copy-content">
                            {copied ? <Check /> : <Copy />} {copied ? "Copié" : "Copier"}
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)} aria-pressed={editing} data-testid="button-edit-result">
                            {editing ? <Eye /> : <Pencil />} {editing ? "Aperçu" : "Modifier"}
                          </Button>
                          <Button variant="outline" size="sm" disabled={!canGenerate} onClick={() => void generate()} data-testid="button-regenerate">
                            <RotateCcw /> Autre version
                          </Button>
                          {draft.saved ? (
                            <Button size="sm" variant="outline" onClick={() => setTab("bibliotheque")} data-testid="button-goto-library">
                              <Check /> Enregistré, voir <ArrowRight />
                            </Button>
                          ) : (
                            <Button size="sm" disabled={saveMut.isPending || !text.trim()} onClick={() => saveMut.mutate()} data-testid="button-save-content">
                              {saveMut.isPending ? <Loader2 className="animate-spin" /> : <Save />} Enregistrer
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {streaming && !text ? (
                    <div className="space-y-2" data-testid="skeleton-generation">
                      <Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-1/2" />
                    </div>
                  ) : editing ? (
                    <Textarea value={text} onChange={(e) => patchDraft({ text: e.target.value, saved: false })}
                      rows={18} aria-label="Texte du contenu" data-testid="textarea-edit-result" />
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="text-result">{plain}</p>
                  )}

                  {length && !streaming ? (
                    <p className={`mt-3 text-xs ${length.over ? "font-semibold text-destructive" : "text-muted-foreground"}`} data-testid="text-caption-length">
                      {length.count.toLocaleString("fr-FR")} caractères
                      {meta.channel === "instagram" ? `, ${length.limit.toLocaleString("fr-FR")} au maximum sur Instagram` : ""}
                      {hashtags ? ` · ${hashtags} hashtag${hashtags > 1 ? "s" : ""}` : ""}
                      {length.over ? ". Raccourcissez avant de publier." : ""}
                    </p>
                  ) : null}

                  {!streaming && (text || previous) ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3" data-testid="rewrite-bar">
                      <span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Retoucher :</span>
                      {REWRITES.map((r) => (
                        <button key={r.id} type="button" disabled={quota.reached || drawing || !text.trim()} onClick={() => rewriteMut.mutate(r.id)}
                          className={`${CHIP} bg-secondary text-primary hover:bg-secondary/70`}
                          data-testid={`button-rewrite-${r.id}`}>
                          {r.label}
                        </button>
                      ))}
                      {previous ? (
                        <button type="button" onClick={restorePrevious} disabled={drawing} className={`${CHIP} inline-flex items-center gap-1 border border-border hover:border-primary`} data-testid="button-undo-rewrite">
                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Version précédente
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {meta.format === "carrousel" && text && !streaming ? (
                    <div className="mt-4 border-t border-border pt-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm">Visuels du carrousel</h2>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" disabled={drawing || quota.reached}
                            onClick={() => slidesMut.mutate(text)} data-testid="button-generate-visuals">
                            {drawing ? <Loader2 className="animate-spin" /> : <ImageIcon />}
                            {drawing ? "Création des images…" : deck ? "Régénérer les visuels" : "Générer les visuels"}
                          </Button>
                          {deck && rendered.length ? (
                            <Button size="sm" variant="outline" disabled={visualsStale} onClick={() => void saveZip(rendered, deck, `carrousel-${slugify(meta.topic, "carrousel")}.zip`)} data-testid="button-download-zip">
                              <Download /> Tout télécharger (.zip)
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {visualsStale || cutNotice ? (
                        <Notice tone="warning" role="status" className="mb-3" testid="text-visuals-notice">
                          {visualsStale ? "Le texte a changé depuis la création des visuels. Régénérez-les pour les télécharger ou les enregistrer." : cutNotice}
                        </Notice>
                      ) : null}
                      {drawing && !deck ? (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {[0, 1, 2].map((i) => <Skeleton key={i} className="aspect-[4/5] w-full rounded-lg" />)}
                        </div>
                      ) : rendered.length ? (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {rendered.map((r) => (
                            <div key={r.index} className="space-y-1">
                              <img src={r.url} alt={`Slide ${r.index + 1}`} loading="lazy" className="w-full rounded-lg border border-border" data-testid={`img-slide-${r.index}`} />
                              <Button variant="outline" size="sm" className="w-full" aria-label={`Télécharger la slide ${r.index + 1}`} disabled={visualsStale}
                                onClick={() => triggerDownload(`slide-${r.index + 1}.png`, r.blob)} data-testid={`button-download-slide-${r.index}`}>
                                <Download /> Slide {r.index + 1}
                              </Button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Transformez votre carrousel en images prêtes à poster : texte net et fond généré, à télécharger une par une ou en .zip.
                          {draft.saved ? " Enregistrez de nouveau ensuite pour garder les visuels." : ""}
                        </p>
                      )}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-4 py-10 text-center" data-testid="empty-result">
                  <Sparkles className="mb-3 h-8 w-8 text-primary" aria-hidden="true" />
                  <p className="mb-1 font-bold text-heading">Votre contenu apparaîtra ici</p>
                  <p className="mb-4 max-w-sm text-sm text-muted-foreground">Choisissez un sujet et un format, puis cliquez sur « Générer ». Vous pourrez l'ajuster avant de l'enregistrer.</p>
                  {posts.length ? (
                    <Button variant="outline" size="sm" onClick={() => setTab("bibliotheque")} data-testid="button-open-library">
                      {posts.length > 1 ? `Voir mes ${posts.length} contenus` : "Voir mon contenu"} <ArrowRight />
                    </Button>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="bibliotheque" className="mt-4">
          {postsQuery.isError && !postsQuery.data ? <LoadError what="vos contenus" error={postsQuery.error} onRetry={postsQuery.refetch} /> : (
            <ContentLibrary posts={posts} loading={postsQuery.isLoading} onReuse={reuse} onReopen={(p) => void reopen(p)} onCreate={() => setTab("creer")} />
          )}
        </TabsContent>
      </Tabs>
    </AppLayout>
  );
}

type PostPatch = { body?: string; title?: string; status?: string; publishedAt?: number | null; slidesJson?: null; backgroundImage?: null };
const WEEKDAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const STATUS_DOT: Record<string, string> = { brouillon: "bg-muted-foreground/60", a_publier: "bg-amber-500 dark:bg-amber-400", publie: "bg-primary" };
const StatusDot = ({ status, className = "" }: { status: string; className?: string }) => <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[status] || STATUS_DOT.brouillon} ${className}`} aria-hidden="true" />;

/**
 * Date de publication. La saisie reste locale jusqu'à ce qu'elle soit finie (sortie du champ, Entrée,
 * ou une seconde et demie sans frappe) : au clavier, « 15 » passe d'abord par le 1er du mois.
 */
function PlanDate({ value, onCommit, max, ...input }: { value: number | null; onCommit: (ms: number | null) => void; max?: string; id?: string; "aria-label"?: string; "data-testid": string }) {
  const { toast } = useToast();
  const saved = toDateInputValue(value);
  const [draft, setDraft] = useState(saved);
  const ref = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const sent = useRef(saved);
  useEffect(() => {
    sent.current = saved;
    if (document.activeElement !== ref.current) setDraft(saved);
  }, [saved]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function commit(v: string, leaving: boolean) {
    clearTimeout(timer.current);
    if (v === sent.current) return;
    // Champ vide : effacé pour de bon, ou date à moitié tapée ?
    if (!v && leaving && !ref.current?.validity.badInput) { sent.current = v; onCommit(null); return; }
    if (isPlausibleDate(v) && (!max || v <= max)) { sent.current = v; onCommit(fromDateInputValue(v)); return; }
    if (!leaving) return;
    if (max && v > max) toast({ title: "Date à venir", description: "Un contenu publié ne peut pas porter une date à venir.", variant: "destructive" });
    // Remise en place par l'élément lui-même : une date à moitié tapée ne change pas l'état React.
    if (ref.current) ref.current.value = saved;
    setDraft(saved);
  }
  return (
    <Input
      ref={ref} type="date" min="2000-01-01" max={max ?? "2100-12-31"} value={draft} {...input}
      className="h-8 w-[150px] text-xs"
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(v, false), 1500);
      }}
      onBlur={(e) => commit(e.target.value, true)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(e.currentTarget.value, true); } }}
    />
  );
}

function ContentLibrary({ posts, loading, onReuse, onReopen, onCreate }: { posts: ContentPost[]; loading: boolean; onReuse: (p: ContentPost) => void; onReopen: (p: ContentPost) => void; onCreate: () => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const confirm = useConfirm();
  const [view, setView] = useState<"liste" | "calendrier">("liste");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<number | null>(null);
  // Date refusée par le serveur : le champ repart de la valeur enregistrée.
  const [dateReset, setDateReset] = useState(0);

  const counts = useMemo(() => countByStatus(posts), [posts]);
  const filtered = useMemo(
    () => filterContentPosts(posts, { status: statusFilter, channel: channelFilter, query: deferredQuery }),
    [posts, statusFilter, channelFilter, deferredQuery],
  );

  const patchMut = useMutation({
    mutationFn: async (v: PostPatch & { id: number }) => {
      const { id, ...patch } = v;
      return (await apiRequest("PATCH", `/api/content/posts/${id}`, patch)).json() as Promise<ContentPost>;
    },
    onSuccess: async (post, v) => {
      // Le même contenu est peut-être ouvert dans « Créer » : il suit la correction. Une version pas encore
      // enregistrée n'est pas perdue, « Version précédente » la rend.
      const draft = readDraft();
      const reopened = v.body !== undefined && draft.postId === v.id;
      const unsaved = reopened && !draft.saved ? snapshot(false) : null;
      if (reopened) patchDraft({ ...EMPTY_RESULT, meta: draft.meta, text: v.body, postId: v.id, saved: true, previous: unsaved });
      if (v.body !== undefined || v.title !== undefined) {
        setEditingId(null);
        toast({ title: "Modifications enregistrées", description: unsaved ? "La version non enregistrée ouverte dans «\u00a0Créer\u00a0» se retrouve avec «\u00a0Version précédente\u00a0»." : undefined, variant: "success" });
      }
      else if (v.status) toast({ title: `Statut : ${STATUS_LABELS[v.status]}`, description: v.status === "a_publier" ? NOT_AUTOMATIC : undefined, variant: "success" });
      else if (v.publishedAt !== undefined) toast(v.publishedAt
        ? { title: `${post.status === "publie" ? "Publié" : "À publier vous-même"} le ${formatDateCourteCabinet(v.publishedAt)}`, description: post.status === "publie" ? undefined : NOT_AUTOMATIC, variant: "success" }
        : { title: "Date retirée", variant: "success" });
      await queryClient.invalidateQueries({ queryKey: POSTS_KEY });
    },
    onError: (e: Error) => {
      toast({ title: "La modification n'a pas été enregistrée", description: e.message, variant: "destructive" });
      setDateReset((n) => n + 1);
      queryClient.invalidateQueries({ queryKey: POSTS_KEY });
    },
  });
  const delMut = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/content/posts/${id}`),
    onSuccess: async (_r, id) => {
      setEditingId(null);
      if (readDraft().postId === id) patchDraft({ postId: null, saved: false });
      toast({ title: "Contenu supprimé", variant: "success" });
      await queryClient.invalidateQueries({ queryKey: POSTS_KEY });
    },
    onError: (e: Error) => toast({ title: "Le contenu n'a pas été supprimé", description: e.message, variant: "destructive" }),
  });

  async function remove(id: number) {
    if (await confirm({ title: "Supprimer ce contenu ?", description: "Cette action est définitive.", confirmLabel: "Supprimer", destructive: true })) delMut.mutate(id);
  }
  // Les slides sont tirées de l'ancien texte : les garder ferait publier la faute corrigée.
  async function saveEdit(p: ContentPost, patch: PostPatch) {
    const dropVisuals = patch.body !== undefined && !!p.slidesJson;
    if (dropVisuals && !(await confirm({
      title: "Enregistrer sans les visuels ?",
      description: "Ils reprennent l'ancien texte et seront retirés. Vous pourrez en créer de nouveaux ensuite.",
      confirmLabel: "Enregistrer et retirer les visuels",
    }))) return;
    patchMut.mutate({ id: p.id, ...patch, ...(dropVisuals ? { slidesJson: null, backgroundImage: null } : {}) });
  }

  // Depuis le calendrier : ouvre le contenu dans la liste et le met en évidence.
  function openPost(id: number) {
    setQuery(""); setStatusFilter("all"); setChannelFilter("all");
    setView("liste");
    setFocusId(id);
  }
  useEffect(() => {
    if (view !== "liste" || focusId === null) return;
    const el = document.querySelector(`[data-testid="content-post-${focusId}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = setTimeout(() => setFocusId(null), 2500);
    return () => clearTimeout(t);
  }, [view, focusId]);

  if (loading) return <Loading variant="list" />;

  if (!posts.length) {
    return (
      <EmptyState
        icon={Sparkles}
        title="Aucun contenu enregistré pour l'instant"
        description="Générez un premier post, puis enregistrez-le : il arrivera ici, avec une date si vous voulez planifier."
        action={<Button onClick={onCreate} data-testid="button-create-first"><Send /> Créer mon premier contenu</Button>}
        testid="empty-library"
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Affichage">
          {([["liste", "Liste", List], ["calendrier", "Calendrier", CalendarDays]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
              className={`inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11 ${view === id ? "bg-secondary text-primary" : "text-muted-foreground hover:bg-secondary/60"}`}
              data-testid={`button-view-${id}`}>
              <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <div className="relative min-w-[200px] max-w-sm flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un contenu…" className="pl-8" aria-label="Rechercher un contenu" data-testid="input-search-content" />
        </div>
        <Select value={channelFilter} onValueChange={setChannelFilter}>
          <SelectTrigger className="w-full sm:w-[160px]" aria-label="Canal" data-testid="select-filter-channel"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les canaux</SelectItem>
            <SelectItem value="instagram">Instagram</SelectItem>
            <SelectItem value="facebook">Facebook</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par statut">
        {(["all", ...STATUS_ORDER] as const).map((s) => (
          <FilterChip key={s} active={statusFilter === s} onClick={() => setStatusFilter(s)} count={counts[s]} testid={`filter-${s}`}>
            {s === "all" ? "Tous" : STATUS_LABELS[s]}
          </FilterChip>
        ))}
      </div>

      {view === "calendrier" ? (
        <EditorialCalendar key={dateReset} posts={filtered} onOpen={openPost} onPlan={(id, ms) => patchMut.mutate({ id, publishedAt: ms })} />
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aucun contenu ne correspond.{" "}
          <button type="button" className={LINK} onClick={() => { setQuery(""); setStatusFilter("all"); setChannelFilter("all"); }} data-testid="button-reset-filters">
            Réinitialiser les filtres
          </button>
        </p>
      ) : filtered.map((p) => (
        <PostCard key={p.id} post={p} dateReset={dateReset} practitionerName={user?.name || ""} highlighted={focusId === p.id}
          editing={editingId === p.id} saving={patchMut.isPending && patchMut.variables?.id === p.id}
          onEdit={() => setEditingId(p.id)} onCancelEdit={() => setEditingId(null)}
          onSaveEdit={(patch) => void saveEdit(p, patch)}
          onStatus={(status) => patchMut.mutate({ id: p.id, status })}
          onDate={(ms) => patchMut.mutate({ id: p.id, publishedAt: ms })}
          onDelete={() => void remove(p.id)} onReuse={() => onReuse(p)} onReopen={() => onReopen(p)} />
      ))}
    </div>
  );
}

// Calendrier éditorial : chaque contenu est placé à sa date de publication (prévue ou réelle).
function EditorialCalendar({ posts, onOpen, onPlan }: { posts: ContentPost[]; onOpen: (id: number) => void; onPlan: (id: number, ms: number | null) => void }) {
  const todayKey = zonedDateKey(Date.now());
  const thisMonth = { y: Number(todayKey.slice(0, 4)), m: Number(todayKey.slice(5, 7)) - 1 };
  const phone = useIsMobile();
  const [cursor, setCursor] = useState(thisMonth);
  const [day, setDay] = useState(todayKey);
  const weeks = useMemo(() => buildMonthGrid(cursor.y, cursor.m), [cursor]);
  const { byDay, undated } = useMemo(() => groupPostsByDay(posts), [posts]);
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const move = (delta: number) => setCursor((c) => { const d = new Date(c.y, c.m + delta, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const dayPosts = byDay.get(day) ?? [];
  const dateLabel = (k: string) => formatJourCabinet(fromDateInputValue(k)!);

  /** `row` : une ligne entière (liste du jour) ; sinon une étiquette dans une case du mois. */
  const postButton = (p: ContentPost, row: boolean) => (
    <button key={p.id} type="button" onClick={() => onOpen(p.id)} title={`${p.title} · ${channelLabel(p)} · ${STATUS_LABELS[p.status] || p.status}`}
      className={`flex w-full gap-1.5 rounded-sm bg-secondary/60 text-left leading-tight hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${row ? "min-h-9 items-center px-3 text-sm tactile:min-h-11" : "items-start px-1.5 py-0.5 text-xs"}`}
      data-testid={row && !phone ? `day-post-${p.id}` : `calendar-post-${p.id}`}>
      <StatusDot status={p.status} className={row ? "" : "mt-1"} />
      <ChannelIcon post={p} className={row ? "h-4 w-4" : "mt-px h-3 w-3"} /><span className="sr-only">{channelLabel(p)}</span>
      <span className={row ? "min-w-0 flex-1 break-words py-1" : "line-clamp-2 min-w-0 break-words"}>{p.title || p.theme}</span>
      {row ? <span className="shrink-0 text-xs text-muted-foreground">{STATUS_LABELS[p.status]}</span> : null}
    </button>
  );

  return (
    <div className="space-y-4" data-testid="editorial-calendar">
      <div className="card-naturo p-3 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <Button variant="outline" size="icon" aria-label="Mois précédent" onClick={() => move(-1)} data-testid="button-month-prev"><ChevronLeft /></Button>
          <div className="text-center">
            <h2 className="text-base first-letter:uppercase" data-testid="text-calendar-month">{monthLabel}</h2>
            {cursor.y !== thisMonth.y || cursor.m !== thisMonth.m ? (
              <button type="button" className={LINK} onClick={() => { setCursor(thisMonth); setDay(todayKey); }}>Aujourd'hui</button>
            ) : null}
          </div>
          <Button variant="outline" size="icon" aria-label="Mois suivant" onClick={() => move(1)} data-testid="button-month-next"><ChevronRight /></Button>
        </div>
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-border bg-border text-xs">
          {WEEKDAYS.map((d) => <div key={d} className="bg-secondary px-1 py-1 text-center font-semibold text-muted-foreground">{d}</div>)}
          {weeks.flat().map((d) => {
            const k = dayKey(d);
            const items = byDay.get(k) ?? [];
            const outside = d.getMonth() !== cursor.m;
            const number = (
              <span className={`text-xs ${k === todayKey ? "inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground" : outside ? "text-muted-foreground" : "text-foreground"}`}>{d.getDate()}</span>
            );
            // Au téléphone, une case ne tient pas un titre : des pastilles, et la liste du jour dessous.
            return phone ? (
              <button key={k} type="button" onClick={() => setDay(k)} aria-pressed={k === day}
                aria-label={`${dateLabel(k)}, ${items.length ? `${plural(items.length, "contenu")} : ${items.map((p) => `${p.title || p.theme} (${STATUS_LABELS[p.status]})`).join(", ")}` : "aucun contenu"}`}
                className={`flex min-h-12 flex-col items-center gap-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${k === day ? "bg-secondary" : outside ? "bg-muted" : "bg-card"}`}
                data-testid={`calendar-day-${k}`}>
                {number}
                <span className="flex gap-0.5">{items.slice(0, 3).map((p) => <StatusDot key={p.id} status={p.status} />)}</span>
              </button>
            ) : (
              <div key={k} className={`min-h-[92px] min-w-0 p-1 ${outside ? "bg-muted" : "bg-card"}`} data-testid={`calendar-day-${k}`}>
                <div className="mb-0.5">{number}</div>
                <div className="space-y-0.5">
                  {items.slice(0, 3).map((p) => postButton(p, false))}
                  {items.length > 3 ? (
                    <Popover>
                      <PopoverTrigger className={`${LINK} px-1`} aria-label={`Voir les ${items.length} contenus du ${dateLabel(k)}`} data-testid={`button-day-more-${k}`}>
                        +{plural(items.length - 3, "autre")}
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-80 space-y-2">
                        <h3 className="text-sm first-letter:uppercase">{dateLabel(k)}</h3>
                        <div className="max-h-72 space-y-1.5 overflow-y-auto">{items.map((p) => postButton(p, true))}</div>
                      </PopoverContent>
                    </Popover>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
          {STATUS_ORDER.map((s) => <span key={s} className="inline-flex items-center gap-1"><StatusDot status={s} />{STATUS_LABELS[s]}</span>)}
        </div>
        {phone ? (
          <div className="mt-3 space-y-2 border-t border-border pt-3" aria-live="polite" data-testid="calendar-day-list">
            <h3 className="text-sm first-letter:uppercase">{dateLabel(day)}</h3>
            {dayPosts.length ? dayPosts.map((p) => postButton(p, true)) : <p className="text-sm text-muted-foreground">Aucun contenu ce jour-là.</p>}
          </div>
        ) : null}
      </div>

      <div className="card-naturo p-4 sm:p-6" data-testid="calendar-undated">
        <h2 className="mb-1 text-sm">Sans date ({undated.length})</h2>
        {undated.length ? (
          <>
            <p className="mb-2 text-xs text-muted-foreground">Choisissez une date pour placer chaque contenu dans votre calendrier. {NOT_AUTOMATIC}</p>
            <ul className="max-w-3xl divide-y divide-border">
              {undated.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <button type="button" className="min-w-[140px] flex-1 rounded-sm text-left text-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11" onClick={() => onOpen(p.id)}>
                    <span className="line-clamp-2 break-words">{p.title}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><ChannelIcon post={p} className="h-3.5 w-3.5" /> {channelLabel(p)} · {formatLabel(p)}</span>
                  </button>
                  <PlanDate value={null} onCommit={(ms) => { if (ms) onPlan(p.id, ms); }} max={p.status === "publie" ? todayKey : undefined}
                    aria-label={`Date de publication de ${p.title}`} data-testid={`input-plan-${p.id}`} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">Tous vos contenus ont une date.</p>
        )}
      </div>
    </div>
  );
}

interface PostCardProps {
  post: ContentPost; dateReset: number; practitionerName: string; editing: boolean; saving: boolean; highlighted: boolean;
  onEdit: () => void; onCancelEdit: () => void; onSaveEdit: (patch: { title?: string; body?: string }) => void;
  onStatus: (s: string) => void; onDate: (ms: number | null) => void; onDelete: () => void; onReuse: () => void; onReopen: () => void;
}
const PostCard = memo(function PostCard({ post: p, dateReset, practitionerName, editing, saving, highlighted, onEdit, onCancelEdit, onSaveEdit, onStatus, onDate, onDelete, onReuse, onReopen }: PostCardProps) {
  const copyText = useCopy();
  const [expanded, setExpanded] = useState(false);
  const [editBody, setEditBody] = useState(p.body);
  const [editTitle, setEditTitle] = useState(p.title);
  useEffect(() => { if (editing) { setEditBody(p.body); setEditTitle(p.title); } }, [editing, p.body, p.title]);
  const plain = stripMarkdown(p.body);
  // Repliée : les trois premières lignes utiles, sans les lignes vides. « Copier » prend toujours le texte entier.
  const preview = plain.replace(/\n\s*\n/g, "\n");
  const long = plain.length > 200 || preview.split("\n").length > 3;
  const changed = editBody !== p.body || editTitle.trim() !== p.title;
  useUnsavedGuard(editing && changed);
  const published = p.status === "publie";
  const overdue = isOverdue(p);
  const canDraw = p.format === "carrousel" && !p.slidesJson;

  return (
    <div className={`card-naturo p-4 transition-colors sm:p-6 ${highlighted ? "border-primary bg-secondary/30" : ""}`} data-testid={`content-post-${p.id}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-full lg:flex-1">
          <h2 className="break-words text-base">{p.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="secondary" className="gap-1"><ChannelIcon post={p} className="h-3 w-3" /> {channelLabel(p)}</Badge>
            <Badge variant="secondary">{formatLabel(p)}</Badge>
            {p.slidesJson ? <Badge variant="secondary" className="gap-1" data-testid={`badge-visuals-${p.id}`}><ImageIcon className="h-3 w-3" aria-hidden="true" /> Visuels</Badge> : null}
            <span data-testid={`text-post-date-${p.id}`}>Créé le {formatDateCourteCabinet(p.createdAt)}</span>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
          {/* Sous le statut au téléphone, sur la même ligne à l'ordinateur. */}
          <div className="order-last flex w-full flex-wrap items-center gap-2 text-xs lg:order-none lg:w-auto">
            <label htmlFor={`date-${p.id}`} className={`flex items-center gap-1.5 ${overdue ? "font-semibold text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`} data-testid={`text-plan-${p.id}`}>
              <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {published ? "Publié le" : overdue ? "Pas encore publié, prévu le" : "À publier vous-même le"}
            </label>
            <PlanDate key={dateReset} id={`date-${p.id}`} value={p.publishedAt} onCommit={onDate} max={published ? zonedDateKey(Date.now()) : undefined} data-testid={`input-date-${p.id}`} />
          </div>
          <Select value={p.status} onValueChange={onStatus}>
            <SelectTrigger className="h-8 min-w-0 flex-1 text-xs sm:w-[130px] sm:flex-none tactile:h-11" aria-label="Statut" data-testid={`select-status-${p.id}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {STATUS_ORDER.map((s) => <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => void copyText(plain, "Contenu copié", "Collez-le dans votre publication.")} data-testid={`button-copy-${p.id}`}>
            <Copy /> Copier
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Plus d'actions" data-testid={`button-more-${p.id}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={onEdit} data-testid={`button-edit-${p.id}`}><Pencil /> Modifier</DropdownMenuItem>
              <DropdownMenuItem onSelect={onReuse} data-testid={`button-reuse-${p.id}`}><Repeat /> Décliner dans un autre format</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onDelete} className="text-destructive focus:text-destructive" data-testid={`button-delete-${p.id}`}><Trash2 /> Supprimer</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {editing ? (
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          onSaveEdit({ ...(editBody !== p.body ? { body: editBody } : {}), ...(editTitle.trim() !== p.title ? { title: editTitle.trim() } : {}) });
        }}>
          <Field label="Titre">
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} maxLength={255} data-testid={`input-edit-title-${p.id}`} />
          </Field>
          <Field label="Texte">
            <Textarea value={editBody} onChange={(e) => setEditBody(e.target.value)} rows={10} data-testid={`textarea-edit-${p.id}`} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={saving || !editBody.trim() || !editTitle.trim() || !changed} data-testid={`button-save-edit-${p.id}`}>
              {saving ? <Loader2 className="animate-spin" /> : null} Enregistrer
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onCancelEdit}>Annuler</Button>
          </div>
        </form>
      ) : (
        <>
          <p className={`max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed ${long && !expanded ? "line-clamp-3" : ""}`} data-testid={`text-post-body-${p.id}`}>{long && !expanded ? preview : plain}</p>
          {long || canDraw ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {long ? (
                <button type="button" className={LINK} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} data-testid={`button-expand-${p.id}`}>
                  {expanded ? "Réduire" : "Lire tout"}
                </button>
              ) : null}
              {canDraw ? (
                <Button variant="outline" size="sm" onClick={onReopen} data-testid={`button-visuals-create-${p.id}`}><ImageIcon /> Créer les visuels</Button>
              ) : null}
            </div>
          ) : null}
          {p.slidesJson ? <PostVisuals key={p.slidesJson} post={p} practitionerName={practitionerName} /> : null}
        </>
      )}
    </div>
  );
});

// Aperçu + téléchargement (.zip) des visuels d'un carrousel sauvegardé (rendu à la demande).
function PostVisuals({ post, practitionerName }: { post: ContentPost; practitionerName: string }) {
  const { toast } = useToast();
  const [slides, setSlides] = useState<RenderedSlide[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [fond, setFond] = useState<string | null | undefined>(undefined);
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  useEffect(() => () => slidesRef.current?.forEach((s) => URL.revokeObjectURL(s.url)), []);

  let deck: CarouselDeck | null = null;
  try { deck = post.slidesJson ? (JSON.parse(post.slidesJson) as CarouselDeck) : null; } catch { deck = null; }
  if (!deck || !Array.isArray(deck.slides) || !deck.slides.length) return null;
  const safeDeck = deck;

  // Le fond (data-URL de plusieurs Mo) n'est plus renvoyé par /api/content/posts :
  // on le récupère au premier rendu de visuels, puis on le garde en mémoire.
  async function chargerFond(): Promise<string | null> {
    if (fond !== undefined) return fond;
    const { backgroundImage } = await (await apiRequest("GET", `/api/content/posts/${post.id}/background`)).json();
    setFond(backgroundImage ?? null);
    return backgroundImage ?? null;
  }
  const render = async () => renderCarouselSlides(safeDeck, { background: await chargerFond(), practitionerName });

  async function run(action: () => Promise<void>, failed: string) {
    setBusy(true);
    try { await action(); } catch (e) {
      toast({ title: failed, description: (e as Error).message, variant: "destructive" });
    } finally { setBusy(false); }
  }
  function toggle() {
    if (slides) { slides.forEach((s) => URL.revokeObjectURL(s.url)); setSlides(null); return; }
    void run(async () => setSlides(await render()), "Les visuels n'ont pas pu être affichés");
  }
  const zip = () => run(async () => {
    const r = slides ?? await render();
    await saveZip(r, safeDeck, `carrousel-${post.id}.zip`);
    if (!slides) r.forEach((s) => URL.revokeObjectURL(s.url));
  }, "Les visuels n'ont pas pu être téléchargés");
  const cutNotice = slides && truncatedNotice(slides);

  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={toggle} data-testid={`button-visuals-toggle-${post.id}`}>
          <ImageIcon /> {slides ? "Masquer les visuels" : "Aperçu des visuels"}
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void zip()} data-testid={`button-visuals-zip-${post.id}`}>
          {busy ? <Loader2 className="animate-spin" /> : <Download />} Télécharger (.zip)
        </Button>
      </div>
      {cutNotice ? <Notice tone="warning" className="mt-2">{cutNotice}</Notice> : null}
      {slides ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {slides.map((s) => (
            <img key={s.index} src={s.url} alt={`Slide ${s.index + 1}`} className="w-full rounded-md border border-border" />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Lot 1 (action 7) — gating interface : écran payant remplacé par un état bloqué
// explicite (jamais une erreur technique ni un bouton mort) pour un compte gratuit.
export default function StudioContenuGated() {
  if (useLocked()) {
    return <FeatureGate feature="Le Studio contenu" description="La génération de contenus pour vos réseaux sociaux est réservée à l'abonnement Naturo Pro." />;
  }
  return <StudioContenu />;
}
