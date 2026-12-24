/**
 * client/src/pages/Chat.tsx — Naturobot (assistant IA naturopathie)
 *
 * Conversation continue avec le « formateur virtuel » (LLM via OpenRouter côté serveur),
 * organisée en discussions (par cliente ou par thématique). Sélection via l'URL
 * (`/app/chat/:discussionId?`), historique persisté par discussion via
 * /api/discussions/:id/messages. Les réponses de l'assistant sont rendues en Markdown.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Send, Trash2, Sparkles, Info, Copy, Check, Pencil, ShieldCheck, Plus, FileText, BookMarked, ChevronDown, X, Square, ArrowDown, CornerDownLeft, ClipboardCopy, ThumbsUp, ThumbsDown, RefreshCw, Mic, MicOff, MoreHorizontal, MessagesSquare } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate, formatDateCabinet } from "@/lib/format";
import { withIntent } from "@/lib/url-intent";
import { AiQuota, useAiQuota } from "@/components/assistant/AiQuota";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { NewDiscussionDialog } from "@/components/assistant/NewDiscussionDialog";
import { DiscussionList } from "@/components/assistant/DiscussionSidebar";
import { NaturobotTabs } from "@/components/assistant/NaturobotTabs";
import { copyRich, escapeHtml } from "@/components/assistant/rich-copy";
import { stripMarkdown } from "@shared/markdown";
import { CHAT_MAX_CHARS, CHAT_TOO_LONG_MESSAGE, clientContextLines, REGENERATION_FAILED } from "@shared/naturobot";
import type { AiChatMessage, AiDiscussion, AiSavedReply, Client } from "@shared/schema";
import { useDictation } from "@/hooks/use-dictation";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/lib/auth";
import { useLocked } from "@/hooks/use-locked";
import { FeatureGate } from "@/components/FeatureGate";

// Portrait de Naturobot — fichier statique servi à la racine (client/public/naturobot.jpg).
// Si absent, l'avatar retombe proprement sur une icône.
const NATUROBOT_AVATAR = "/naturobot.jpg";

// Lot 4 (action P3) + Lot 5 (N6) — questions suggérées PAR CATÉGORIE à
// l'ouverture d'une discussion vide.
const SUGGESTED_CATEGORIES: Array<{ label: string; questions: string[] }> = [
  {
    label: "Phytothérapie",
    questions: [
      "Quelles précautions avec le millepertuis ?",
      "Quelles plantes conseiller pour un sommeil difficile ?",
    ],
  },
  {
    label: "Sommeil & stress",
    questions: [
      "Comment accompagner une cliente stressée en période d'examens ?",
      "Routine du soir pour améliorer l'endormissement ?",
    ],
  },
  {
    label: "Digestion",
    questions: [
      "Quels sont les émonctoires et comment les soutenir ?",
      "Idées de petits-déjeuners pour une cliente en fatigue chronique",
    ],
  },
  {
    label: "Programmes",
    questions: [
      "Propose-moi une trame de première consultation",
      "Construis un programme type gestion du stress sur 4 semaines",
    ],
  },
];

function initials(name?: string | null): string {
  if (!name) return "•";
  return name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
}

// Avatar circulaire : affiche l'image si elle charge, sinon le repli (icône ou initiales).
function Avatar({ src, fallback, title }: { src?: string | null; fallback: ReactNode; title?: string }) {
  const [err, setErr] = useState(false);
  return (
    <div
      title={title}
      className="h-8 w-8 shrink-0 rounded-full overflow-hidden bg-primary/10 text-primary flex items-center justify-center text-xs font-semibold select-none"
    >
      {src && !err ? (
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => setErr(true)} />
      ) : (
        fallback
      )}
    </div>
  );
}

// Mémoïsée : sans ça, chaque frappe dans la zone de saisie re-parsait le Markdown de
// toute la discussion. Les callbacks reçoivent l'id du message pour rester stables.
const Bubble = memo(function Bubble({ id, role, content, createdAt, typing, streaming, userPhoto, userName, onSave, onReuse, saved, feedback, onFeedback, onRegenerate }: {
  id?: number; role: string; content: string; createdAt?: number | string | Date | null; typing?: boolean; streaming?: boolean;
  userPhoto?: string | null; userName?: string | null;
  onSave?: (id: number) => void; onReuse?: (text: string) => void; saved?: boolean;
  feedback?: 1 | -1; onFeedback?: (id: number, value: 1 | -1 | 0) => void; onRegenerate?: () => void;
}) {
  const isUser = role === "user";
  const [copied, setCopied] = useState(false);
  const rendered = useRef<HTMLDivElement>(null);
  const copyText = useCopy();
  async function copy() {
    const text = stripMarkdown(content);
    if (!(await copyRich(rendered.current?.innerHTML ?? "", text)) && !(await copyText(text, "Réponse copiée"))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  const avatar = isUser ? (
    <Avatar src={userPhoto} fallback={initials(userName)} title={userName ?? undefined} />
  ) : (
    <Avatar src={NATUROBOT_AVATAR} fallback={<Sparkles className="h-4 w-4" />} title="Naturobot" />
  );
  const done = !typing && !streaming && !!content;
  const actionCls = "inline-flex items-center gap-1 rounded-md px-1 sm:px-2 h-8 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:h-11 tactile:min-w-11 tactile:justify-center";
  return (
    <div className={`flex items-start gap-2 ${isUser ? "justify-end" : "justify-start"}`} data-testid={`message-${role}`} data-message-id={id}>
      {!isUser && avatar}
      <div className={`flex flex-col min-w-0 ${isUser ? "items-end max-w-[82%]" : "items-start max-w-[92%]"}`}>
        <div
          title={createdAt != null ? formatDate(createdAt) : undefined}
          className={`rounded-xl px-4 py-2.5 text-sm leading-relaxed max-w-full ${
            isUser ? "bg-primary text-primary-foreground whitespace-pre-wrap break-words" : "bg-card text-foreground border border-border"
          } ${typing ? "animate-pulse" : ""}`}
        >
          {isUser ? (
            content
          ) : (
            <AssistantMarkdown ref={rendered} content={content}>
              {streaming && <span className="inline-block h-4 w-1.5 -mb-0.5 ml-0.5 rounded-sm bg-primary motion-safe:animate-pulse" aria-hidden="true" />}
            </AssistantMarkdown>
          )}
        </div>
        {/* Actions toujours visibles : le survol n'existe pas sur mobile. */}
        {done && !isUser && (
          <div className="mt-1 flex flex-wrap sm:gap-1">
            <button onClick={copy} className={actionCls} aria-label="Copier la réponse" data-testid="button-copy-message">
              {copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copié" : "Copier"}
            </button>
            {/* Lot 5 (N4) — archiver la réponse dans la bibliothèque */}
            {onSave && id != null && (
              <button onClick={() => onSave(id)} disabled={saved} className={actionCls} aria-label="Enregistrer dans la bibliothèque" data-testid="button-save-reply">
                <BookMarked className={`h-3.5 w-3.5 ${saved ? "text-primary" : ""}`} />
                {saved ? "Enregistrée" : "Bibliothèque"}
              </button>
            )}
            {onRegenerate && (
              <button onClick={onRegenerate} className={actionCls} aria-label="Régénérer la réponse" data-testid="button-regenerate">
                <RefreshCw className="h-3.5 w-3.5" /> <span className="max-sm:sr-only">Régénérer</span>
              </button>
            )}
            {onFeedback && id != null && (
              <span className="inline-flex sm:gap-1">
                <button onClick={() => onFeedback(id, feedback === 1 ? 0 : 1)} aria-pressed={feedback === 1} className={`${actionCls} ${feedback === 1 ? "text-primary" : ""}`} aria-label="Réponse utile" title="Réponse utile" data-testid="button-feedback-up">
                  <ThumbsUp className={`h-3.5 w-3.5 ${feedback === 1 ? "fill-current" : ""}`} />
                </button>
                <button onClick={() => onFeedback(id, feedback === -1 ? 0 : -1)} aria-pressed={feedback === -1} className={`${actionCls} ${feedback === -1 ? "text-destructive" : ""}`} aria-label="Réponse décevante" title="Réponse décevante : la question et la réponse seront relues pour améliorer Naturobot" data-testid="button-feedback-down">
                  <ThumbsDown className={`h-3.5 w-3.5 ${feedback === -1 ? "fill-current" : ""}`} />
                </button>
              </span>
            )}
          </div>
        )}
        {done && isUser && onReuse && (
          <button onClick={() => onReuse(content)} className={`${actionCls} mt-1`} aria-label="Reprendre cette question" data-testid="button-reuse-question">
            <CornerDownLeft className="h-3.5 w-3.5" /> Reprendre
          </button>
        )}
      </div>
      {isUser && avatar}
    </div>
  );
});

type Source = { title: string; excerpt?: string };
// Les anciennes réponses du serveur envoyaient de simples titres.
const toSources = (raw: unknown): Source[] =>
  Array.isArray(raw) ? raw.map((x: any) => (typeof x === "string" ? { title: x } : { title: String(x?.title ?? ""), excerpt: x?.excerpt })) : [];

function SourcesList({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="mt-1 ml-10 text-xs" data-testid="text-sources">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-muted-foreground">Sources :</span>
        {sources.map((src, i) => (
          <button
            key={i}
            onClick={() => setOpen(open === i ? null : i)}
            disabled={!src.excerpt}
            aria-expanded={open === i}
            className={`rounded-sm px-1.5 py-0.5 text-left border border-border tactile:min-h-11 tactile:px-3 ${open === i ? "bg-primary/10 text-primary" : "bg-card text-muted-foreground hover:text-primary"} disabled:cursor-default`}
            data-testid="button-source"
          >
            {src.title}
          </button>
        ))}
      </div>
      {open != null && sources[open]?.excerpt && (
        <blockquote className="mt-1.5 max-w-[92%] rounded-md border border-border bg-card px-3 py-2 text-muted-foreground" data-testid="text-source-excerpt">
          {sources[open].excerpt}
        </blockquote>
      )}
    </div>
  );
}

const DISCUSSIONS_KEY = ["/api/discussions"];
const messagesKey = (id: number) => ["/api/discussions", id, "messages"];

/** Sous cette hauteur visible, le clavier du téléphone est ouvert (ou l'écran est couché). */
const SHORT_SCREEN = 500;

/**
 * Cadre de la conversation : de son bord haut jusqu'au bas de l'écran, mesuré plutôt que calculé (le bandeau
 * d'essai et l'introduction changent ce qu'il y a au-dessus). `top` est posé pendant la saisie au téléphone,
 * clavier ouvert : la conversation prend alors tout l'écran visible, sinon il en restait deux lignes.
 */
function useFrame(ref: RefObject<HTMLElement>, answering: boolean): { height?: number; top?: number } {
  const [frame, setFrame] = useState<{ height?: number; top?: number }>({});
  const typing = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const view = window.visualViewport;
    const measure = () => {
      const phone = window.innerWidth < 768;
      const visible = Math.round(view ? view.height * view.scale : window.innerHeight);
      // Une fois en saisie, on y reste tant que le focus est dans le cadre : « Envoyer » ne bouge pas sous le doigt.
      typing.current = phone && visible < SHORT_SCREEN
        && (!!el.querySelector("textarea:focus, input:focus") || (typing.current && el.contains(document.activeElement)));
      const top = typing.current ? Math.round(view?.offsetTop ?? 0) : undefined;
      // Au téléphone la conversation va jusqu'au bord ; ailleurs, la marge basse de la page reste.
      const height = typing.current ? visible
        : Math.max(phone ? 280 : 480, Math.round(visible - el.getBoundingClientRect().top - window.scrollY - (phone ? 0 : 32)));
      setFrame((cur) => (cur.height === height && cur.top === top ? cur : { height, top }));
    };
    measure();
    // Le focus passe d'un élément à l'autre en deux temps : on mesure une fois arrivé.
    const later = () => requestAnimationFrame(measure);
    const page = new ResizeObserver(measure);
    // Tous les parents : `body` occupe au moins l'écran et ne bouge pas quand l'introduction se ferme.
    for (let p = el.parentElement; p; p = p.parentElement) page.observe(p);
    window.addEventListener("resize", measure);
    view?.addEventListener("resize", measure);
    view?.addEventListener("scroll", measure);
    el.addEventListener("focusin", later);
    el.addEventListener("focusout", later);
    return () => {
      page.disconnect();
      window.removeEventListener("resize", measure);
      view?.removeEventListener("resize", measure);
      view?.removeEventListener("scroll", measure);
      el.removeEventListener("focusin", later);
      el.removeEventListener("focusout", later);
    };
  }, [ref, answering]);
  return frame;
}

/**
 * Attend que le serveur ait enregistré l'échange (réponse arrêtée ou connexion coupée) : le fil finit
 * alors par une autre réponse que `lastId`. `cancelled` : l'attente n'a plus d'objet.
 */
async function waitForSaved(
  id: number, lastId: number | undefined, { tries = 12, everyMs = 250, cancelled = (): boolean => false } = {},
): Promise<AiChatMessage[] | null> {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, everyMs));
    if (cancelled()) return null;
    try {
      const fresh = await queryClient.fetchQuery<AiChatMessage[]>({ queryKey: messagesKey(id), staleTime: 0 });
      const last = fresh[fresh.length - 1];
      if (last?.role === "assistant" && last.id !== lastId) return fresh;
    } catch { /* on réessaie */ }
  }
  return null;
}

type Send = { message: string; discussionId: number | null; lastId?: number; regenerate?: boolean };
/** Question dont la réponse s'est perdue en route, la connexion ayant coupé. */
type Lost = { id: number; lastId?: number; message: string; regenerate?: boolean };
const CHECKING = "La connexion a coupé. On vérifie si la réponse est arrivée…";

function Chat() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const copyText = useCopy();
  const { user, refetch } = useAuth();
  const [, navigate] = useLocation();
  const params = useParams();
  const selectedId = /^\d+$/.test(params.discussionId ?? "") ? Number(params.discussionId) : null;

  // Une saisie par discussion : une question sur une cliente ne passe pas dans le fil d'une autre.
  // 0 : aucune discussion ouverte.
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const input = drafts[selectedId ?? 0] ?? "";
  const setInput = (next: string | ((cur: string) => string), id: number | null = selectedIdRef.current) =>
    setDrafts((all) => ({ ...all, [id ?? 0]: typeof next === "function" ? next(all[id ?? 0] ?? "") : next }));

  // Discussion de la réponse en cours, ou de la dernière reçue : elle seule affiche ce qui suit.
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [regenerating, setRegenerating] = useState(false);
  const [liveMsg, setLiveMsg] = useState("");
  const [lost, setLost] = useState<Lost | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const [filter, setFilter] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const editing = editingId != null && editingId === selectedId;
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);

  const discussionsQuery = useQuery<AiDiscussion[]>({ queryKey: DISCUSSIONS_KEY });
  const discussions = discussionsQuery.data ?? [];
  const { data: clients = [] } = useQuery<Client[]>({ queryKey: ["/api/clients"] });
  const quota = useAiQuota();
  const phone = useIsMobile();

  // Lot 5 (N7) — transparence : résumé dépliable de ce qui est transmis à l'IA.
  const [clientSummaryOpen, setClientSummaryOpen] = useState(false);

  // Lot 5 (N4) — archiver une réponse dans la bibliothèque. L'état « enregistrée »
  // se déduit de la bibliothèque elle-même (même contenu) : il survit au rechargement.
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set());
  const { data: savedReplies = [] } = useQuery<AiSavedReply[]>({ queryKey: ["/api/saved-replies"] });
  const savedContents = new Set(savedReplies.map((r) => r.content));

  const { data: feedback = {} } = useQuery<Record<number, 1 | -1>>({ queryKey: ["/api/naturobot/feedback"] });
  const feedbackMut = useMutation({
    mutationFn: async ({ id, value }: { id: number; value: 1 | -1 | 0 }) =>
      apiRequest("POST", `/api/discussions/${selectedIdRef.current}/messages/${id}/feedback`, { value }),
    onMutate: ({ id, value }) => {
      queryClient.setQueryData<Record<number, 1 | -1>>(["/api/naturobot/feedback"], (old = {}) => {
        const next = { ...old };
        if (value === 0) delete next[id]; else next[id] = value;
        return next;
      });
    },
    onSuccess: (_r, { value }) => {
      if (value === -1) toast({ title: "Merci pour votre retour", description: "Cette réponse sera relue pour améliorer Naturobot. Vous pouvez aussi la régénérer." });
    },
    onError: (e: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/naturobot/feedback"] });
      toast({ title: "Votre avis n'a pas été enregistré", description: e?.message, variant: "destructive" });
    },
  });
  const saveReplyMut = useMutation({
    mutationFn: async (m: AiChatMessage) =>
      apiRequest("POST", "/api/saved-replies", {
        title: `${(selected?.title || "Réponse Naturobot").slice(0, 230)}, le ${formatDateCabinet(m.createdAt)}`,
        content: m.content,
      }),
    onSuccess: (_r, m) => {
      setSavedIds((s) => new Set(s).add(m.id));
      queryClient.invalidateQueries({ queryKey: ["/api/saved-replies"] });
      toast({ title: "Réponse enregistrée", description: "Retrouvez-la dans l'onglet Bibliothèque.", variant: "success" });
    },
    onError: (e: any) => toast({ title: "La réponse n'a pas été enregistrée", description: e?.message, variant: "destructive" }),
  });

  // Lot 5 (N10) — bannière d'intro Discussion vs Studio (première visite).
  const introSeen = !!(user as any)?.naturobotIntroSeenAt;
  const dismissIntroMut = useMutation({
    mutationFn: async () => apiRequest("PATCH", "/api/profile", { naturobotIntroSeenAt: Date.now() }),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast({ title: "L'introduction n'a pas pu être fermée", description: e.message, variant: "destructive" }),
  });
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const selected = discussions.find((d) => d.id === selectedId) || null;
  const selectedClient = selected?.clientId != null ? clients.find((c) => c.id === selected.clientId) : undefined;
  const messagesQuery = useQuery<AiChatMessage[]>({
    queryKey: ["/api/discussions", selectedId, "messages"],
    enabled: selectedId != null,
  });
  const messages = messagesQuery.data ?? [];
  const isLoading = messagesQuery.isLoading;
  // Refs lues par les callbacks stables passés aux bulles mémoïsées.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const savedIdsRef = useRef(savedIds);
  savedIdsRef.current = savedIds;
  const savedContentsRef = useRef(savedContents);
  savedContentsRef.current = savedContents;
  const feedbackMutRef = useRef(feedbackMut);
  feedbackMutRef.current = feedbackMut;
  const saveReplyMutRef = useRef(saveReplyMut);
  saveReplyMutRef.current = saveReplyMut;
  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;

  // Remonte la dernière question en haut de la zone : la réponse se lit depuis son début.
  function scrollToQuestion(behavior: ScrollBehavior = "auto") {
    const c = scrollRef.current;
    const questions = c?.querySelectorAll<HTMLElement>('[data-testid="message-user"]');
    const q = questions?.[questions.length - 1];
    if (c && q) c.scrollTo({ top: Math.max(0, q.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - 12), behavior });
  }

  const sendMut = useMutation({
    mutationFn: async ({ message, discussionId, lastId, regenerate }: Send): Promise<{ id: number; saved: boolean }> => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLiveMsg("Naturobot rédige sa réponse…");
      let id = discussionId;
      if (id == null) {
        // Première question sans discussion ouverte : elle la crée.
        const d: AiDiscussion = await (await apiRequest("POST", "/api/discussions", { theme: null })).json();
        id = d.id;
        queryClient.setQueryData<AiDiscussion[]>(DISCUSSIONS_KEY, (old = []) => [d, ...old]);
        queryClient.setQueryData<AiChatMessage[]>(messagesKey(id), []);
        setSendingId(id);
        if (selectedIdRef.current == null) navigate(`/app/chat/${id}`, { replace: true });
      }
      let acc = "";
      let frame = 0;
      let reading = false;
      // Un rendu par image (rAF) au lieu d'un par paquet réseau : le Markdown n'est
      // re-parsé qu'au rythme de l'écran, même quand le modèle débite très vite.
      const flush = () => {
        frame = 0;
        const sep = acc.indexOf("@@SOURCES@@:");
        if (sep >= 0) {
          try { setSources(toSources(JSON.parse(acc.slice(sep + "@@SOURCES@@:".length)))); } catch { /* partiel */ }
          setStreamText(acc.slice(0, sep).replace(/\n$/, ""));
        } else setStreamText(acc);
      };
      try {
        const res = regenerate
          ? await apiRequest("POST", `/api/discussions/${id}/regenerate`, undefined, { signal: ctrl.signal })
          : await apiRequest("POST", `/api/discussions/${id}/messages`, { message }, { signal: ctrl.signal });
        reading = true;
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += dec.decode(value, { stream: true });
          if (!frame) frame = requestAnimationFrame(flush);
        }
        if (acc.endsWith(REGENERATION_FAILED)) {
          acc = "";
          throw new Error("Régénération interrompue, la réponse précédente est conservée.");
        }
        if (!acc.trim()) throw new Error("Naturobot n'a pas pu répondre. Réessayez dans un instant.");
        return { id, saved: true };
      } catch (e) {
        if (ctrl.signal.aborted) {
          // Régénération arrêtée : le serveur garde l'ancienne réponse, rien de nouveau n'arrivera.
          if (regenerate) return { id, saved: false };
          // Arrêt volontaire : le serveur enregistre la réponse partielle après coup.
          return { id, saved: !!(await waitForSaved(id, lastId)) };
        }
        // Coupée avant le premier mot (aucun statut) ou pendant la lecture (message du navigateur, en anglais).
        const cut = reading ? e instanceof TypeError : (e as { status?: number }).status === undefined;
        if (!cut) throw e;
        throw Object.assign(new Error(CHECKING), { cut });
      } finally {
        if (frame) cancelAnimationFrame(frame);
        flush();
        abortRef.current = null;
      }
    },
    onSuccess: async ({ id, saved }, { message, regenerate }) => {
      await queryClient.invalidateQueries({ queryKey: messagesKey(id) });
      setPending(null); setStreamText(""); setRegenerating(false);
      if (saved) setLiveMsg("Réponse de Naturobot reçue.");
      else if (regenerate) setLiveMsg("Régénération arrêtée, la réponse précédente est conservée.");
      else {
        // Arrêtée avant le premier mot : rien n'est enregistré, la question revient à la saisie.
        setLiveMsg("Réponse arrêtée.");
        setInput((cur) => cur || message, id);
      }
      queryClient.invalidateQueries({ queryKey: DISCUSSIONS_KEY, exact: true }); // titre auto + updatedAt
      queryClient.invalidateQueries({ queryKey: ["/api/ai-usage"] });
      if (selectedIdRef.current === id) requestAnimationFrame(() => requestAnimationFrame(() => scrollToQuestion("smooth")));
    },
    onError: (e: Error & { cut?: boolean }, { message, discussionId, lastId, regenerate }) => {
      const id = discussionId ?? sendingIdRef.current;
      const check = !!e.cut && id != null;
      setPending(null); setStreamText(""); setSources([]); setRegenerating(false);
      setLiveMsg(check ? CHECKING : "");
      queryClient.invalidateQueries({ queryKey: ["/api/ai-usage"] });
      if (!check) toast({ title: "Pas de réponse de Naturobot", description: e.message, variant: "destructive" });
      // La question n'est pas perdue : elle revient dans la saisie de sa discussion. Régénérée, elle est encore dans le fil.
      if (!regenerate) setInput((cur) => cur || message, id);
      else if (id != null) queryClient.invalidateQueries({ queryKey: messagesKey(id) });
      if (check) setLost({ id, lastId, message, regenerate });
    },
    onSettled: () => { busyRef.current = false; },
  });
  const sendingIdRef = useRef(sendingId);
  sendingIdRef.current = sendingId;
  const here = sendingId === selectedId;
  const answering = sendMut.isPending && here;
  const elsewhere = sendMut.isPending && !here;
  const { height, top } = useFrame(frameRef, answering);
  const typing = top !== undefined;
  // Pendant une régénération, l'ancien dernier échange est masqué (il sera remplacé).
  const visibleMessages = regenerating && here ? messages.slice(0, -2) : messages;
  const canRegenerate = messages.length >= 2 && messages[messages.length - 1].role === "assistant" && messages[messages.length - 2].role === "user";

  // Connexion coupée : le serveur finit souvent la réponse seul, 20 à 60 s plus tard. Le fil est relu
  // jusqu'à 3 minutes, tant que cette discussion est ouverte et que rien d'autre n'y est envoyé.
  const checking = lost != null && lost.id === selectedId;
  useEffect(() => {
    if (!lost || !checking) return;
    let left = false;
    void waitForSaved(lost.id, lost.lastId, { tries: 60, everyMs: 3000, cancelled: () => left }).then((fresh) => {
      if (left) return;
      setLost(null);
      setLiveMsg(fresh ? "Réponse de Naturobot reçue." : "");
      if (!fresh) {
        return void toast({
          title: "La réponse n'est pas arrivée", variant: "destructive",
          description: lost.regenerate ? "La réponse précédente est conservée." : "Vous pouvez renvoyer votre question.",
        });
      }
      // La question quitte la saisie, sauf si elle a été modifiée entre-temps.
      if (fresh.slice(-2).some((m) => m.role === "user" && m.content === lost.message)) setInput((cur) => (cur === lost.message ? "" : cur), lost.id);
      queryClient.invalidateQueries({ queryKey: DISCUSSIONS_KEY, exact: true });
      queryClient.invalidateQueries({ queryKey: ["/api/ai-usage"] });
      requestAnimationFrame(() => requestAnimationFrame(() => scrollToQuestion("smooth")));
    });
    return () => { left = true; };
  }, [lost, checking]);

  // Aucune discussion dans l'adresse : la plus récente. Discussion supprimée ou adresse fausse : on le dit.
  // Lu dans le cache, à jour avant le rendu suivant après une création ou une suppression.
  useEffect(() => {
    if (!discussionsQuery.isSuccess) return;
    const list = queryClient.getQueryData<AiDiscussion[]>(DISCUSSIONS_KEY) ?? [];
    if (params.discussionId && !list.some((d) => d.id === selectedId)) {
      toast({ title: "Discussion introuvable", description: "Elle a peut-être été supprimée." });
      navigate("/app/chat", { replace: true });
    } else if (!params.discussionId && list.length) navigate(`/app/chat/${list[0].id}`, { replace: true });
  }, [params.discussionId, selectedId, discussionsQuery.isSuccess, discussionsQuery.data, navigate, toast]);

  // Lot 1 (action 10) — pont Naturobot → Programme.
  const createProgrammeMut = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/discussions/${selectedId}/create-programme`)).json(),
    onSuccess: async (prog: { id: number; title: string }) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/programmes"] });
      toast({ title: "Programme créé", description: `« ${prog.title} » est prêt dans vos Programmes (brouillon, modifiable, exportable en PDF).`, variant: "success" });
      navigate(withIntent("/app/programmes", { id: prog.id }));
    },
    onError: (e: any) => toast({ title: "Impossible de créer le programme", description: e?.message, variant: "destructive" }),
  });
  async function createProgramme() {
    // Lot 5 (N7) — consentement explicite avant toute sauvegarde d'une
    // réponse IA dans le dossier (même formule que le benchmark).
    const ok = await confirm({
      title: "Créer un programme depuis cette discussion ?",
      description: "L'IA propose un contenu à titre indicatif. Rien n'est enregistré dans le dossier sans votre accord : le programme sera créé en brouillon, à relire et valider par vos soins avant tout envoi à la cliente.",
      confirmLabel: "Créer le brouillon",
      cancelLabel: "Annuler",
    });
    if (ok) createProgrammeMut.mutate();
  }
  const canCreateProgramme = !createProgrammeMut.isPending && messages.some((m) => m.role === "assistant");

  const renameMut = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => apiRequest("PATCH", `/api/discussions/${id}`, { title }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DISCUSSIONS_KEY, exact: true }),
    onError: (e: Error) => toast({ title: "Le titre n'a pas été modifié", description: e.message, variant: "destructive" }),
    onSettled: () => setEditingId(null),
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/discussions/${id}`),
    onSuccess: (_r, id) => {
      if (sendingIdRef.current === id) abortRef.current?.abort();
      queryClient.setQueryData<AiDiscussion[]>(DISCUSSIONS_KEY, (old = []) => old.filter((d) => d.id !== id));
      if (selectedIdRef.current === id) navigate("/app/chat", { replace: true });
      queryClient.removeQueries({ queryKey: messagesKey(id) });
      toast({ title: "Discussion supprimée", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "La discussion n'a pas été supprimée", description: e.message, variant: "destructive" }),
  });
  async function del() {
    if (selectedId == null) return;
    const ok = await confirm({ title: "Supprimer cette discussion ?", description: "Les échanges seront effacés. Action irréversible.", confirmLabel: "Supprimer", destructive: true });
    if (ok) deleteMut.mutate(selectedId);
  }

  // Ouverture d'une discussion (messages chargés) : afficher le dernier échange (bas).
  useEffect(() => {
    if (isLoading || discussionsQuery.isLoading || selectedId == null || !messagesRef.current.length) return;
    const c = scrollRef.current;
    if (c) requestAnimationFrame(() => { c.scrollTop = c.scrollHeight; });
  }, [isLoading, discussionsQuery.isLoading, selectedId]);

  // Clavier ou fiche transmise qui s'ouvre : la fin du fil reste en vue si on y était.
  useLayoutEffect(() => {
    const c = scrollRef.current;
    if (c && atBottom && !answering && messagesRef.current.length) c.scrollTop = c.scrollHeight;
  }, [height, clientSummaryOpen]);

  // Pendant que Naturobot écrit : on garde la dernière question tout en haut (au
  // lieu de suivre le bas) — la réponse se construit en dessous et se lit depuis
  // son début, sans avoir à remonter à la souris. Clampé : à mesure que la réponse
  // grandit, la question remonte jusqu'en haut.
  useEffect(() => {
    if (answering) scrollToQuestion();
  }, [streamText, pending, answering]);

  function onScroll() {
    const c = scrollRef.current;
    if (c) setAtBottom(c.scrollHeight - c.scrollTop - c.clientHeight < 80);
  }
  function scrollToBottom() {
    const c = scrollRef.current;
    if (c) c.scrollTo({ top: c.scrollHeight, behavior: "smooth" });
  }

  const onSaveReply = useCallback((id: number) => {
    const m = messagesRef.current.find((x) => x.id === id);
    if (m && !savedIdsRef.current.has(id) && !savedContentsRef.current.has(m.content)) saveReplyMutRef.current.mutate(m);
  }, []);
  const onFeedback = useCallback((id: number, value: 1 | -1 | 0) => {
    feedbackMutRef.current.mutate({ id, value });
  }, []);

  // Dictée : le texte reconnu s'ajoute à la saisie en cours.
  const dictation = useDictation(
    (text) => setInput((cur) => (cur.trim() ? `${cur.trimEnd()} ${text}` : text)),
    (message) => toast({ title: "Dictée impossible", description: message, variant: "destructive" }),
  );
  // « Reprendre » s'ajoute à la saisie en cours, sans l'effacer.
  const onReuse = useCallback((text: string) => {
    setInput((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${text}` : text));
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);

  async function copyDiscussion() {
    const title = selected?.title ?? "Discussion Naturobot";
    const text = [title, ...messages.map((m) => `${m.role === "user" ? "Question" : "Naturobot"} :\n${m.role === "user" ? m.content : stripMarkdown(m.content)}`)].join("\n\n");
    const html = `<h1>${escapeHtml(title)}</h1>` + messages.map((m) => (m.role === "user"
      ? `<p><strong>Question :</strong> ${escapeHtml(m.content).replace(/\n/g, "<br>")}</p>`
      : `<p><strong>Naturobot :</strong></p>${scrollRef.current?.querySelector(`[data-message-id="${m.id}"] .prose`)?.innerHTML ?? ""}`)).join("");
    const done = "Collez-la dans un document ou un e-mail.";
    if (await copyRich(html, text)) toast({ title: "Discussion copiée", description: done, variant: "success" });
    else await copyText(text, "Discussion copiée", done);
  }

  // Auto-grow : la zone de saisie s'agrandit avec le contenu (jusqu'à 200px, 96px clavier ouvert, puis scroll interne).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    // Vide : hauteur naturelle (une ligne) — une mesure prise avant la mise en page
    // gonflait sinon la zone au maximum dès l'ouverture.
    if (!input) { el.style.height = ""; return; }
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, typing ? 96 : 200) + "px";
  }, [input, typing]);

  const tooLong = input.trim().length > CHAT_MAX_CHARS;

  function start(vars: Send) {
    busyRef.current = true;
    setLost((cur) => (cur?.id === vars.discussionId ? null : cur));
    setSendingId(vars.discussionId); setPending(vars.message); setStreamText(""); setSources([]); setRegenerating(!!vars.regenerate);
    sendMut.mutate(vars);
  }
  async function submit(text?: string) {
    const t = (text ?? input).trim();
    // `busyRef` : deux appuis dans le même instant ne créent pas deux discussions.
    if (!t || t.length > CHAT_MAX_CHARS || quota.reached || busyRef.current || !discussionsQuery.isSuccess || isLoading) return;
    if (checking && t === lost?.message) {
      const again = await confirm({
        title: "Renvoyer la même question ?",
        description: "La connexion a coupé et la réponse est peut-être en route. Renvoyée maintenant, la question peut figurer deux fois dans la discussion.",
        confirmLabel: "Renvoyer",
        cancelLabel: "Attendre la réponse",
      });
      // La réponse a pu arriver pendant qu'elle choisissait.
      if (!again || busyRef.current || messagesRef.current[messagesRef.current.length - 1]?.id !== lost.lastId) return;
    }
    if (dictation.listening) dictation.stop();
    if (text == null) setInput("");
    start({ message: t, discussionId: selectedId, lastId: messages[messages.length - 1]?.id });
  }
  function regenerate() {
    if (busyRef.current || !canRegenerate) return;
    start({ message: messages[messages.length - 2].content, discussionId: selectedId, lastId: messages[messages.length - 1].id, regenerate: true });
  }
  // Référence fixe : sinon la dernière réponse se redessine à chaque lettre tapée.
  const regenerateRef = useRef(regenerate);
  regenerateRef.current = regenerate;
  const onRegenerate = useCallback(() => regenerateRef.current(), []);
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing : ne pas intercepter Entrée pendant une composition IME (accents, etc.).
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  function openNew() {
    setListOpen(false);
    setDialogOpen(true);
  }
  const list = (onNavigate?: () => void) => (
    <DiscussionList discussions={discussions} clients={clients} selectedId={selectedId} loading={discussionsQuery.isLoading} failed={discussionsQuery.isError}
      onNew={openNew} onNavigate={onNavigate} filter={filter} setFilter={setFilter} />
  );
  const welcome = !(pending && here) && !answering && visibleMessages.length === 0;
  const loadFailed = discussionsQuery.isError || messagesQuery.isError;

  // Lot 5 (N10) — ce que fait chaque onglet, jusqu'à fermeture. Au téléphone, sous les exemples : la question d'abord.
  const intro = !introSeen && (
    <div className="mb-4 flex items-start gap-3 rounded-lg border border-primary/20 bg-secondary/40 px-4 py-3 text-sm" data-testid="banner-naturobot-intro">
      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <p className="flex-1">
        <strong>Discussion</strong> : votre formateur virtuel, pour des conseils d'hygiène de vie, des plantes et des cas pratiques.{" "}
        <strong>Studio contenu</strong> : vos posts pour les réseaux sociaux.{" "}
        <strong>Bibliothèque</strong> : vos meilleures réponses, à retrouver.
      </p>
      <Button variant="ghost" size="icon" className="-my-1 -mr-2" onClick={() => dismissIntroMut.mutate()} disabled={dismissIntroMut.isPending} aria-label="Fermer l'introduction" data-testid="button-dismiss-naturobot-intro">
        <X />
      </Button>
    </div>
  );

  return (
    <AppLayout wide>
      <NaturobotTabs />
      {/* Au téléphone, l'onglet actif dit déjà où l'on est : le titre reste pour les lecteurs d'écran. */}
      <div className="max-md:sr-only">
        <PageHeader title="Naturobot" subtitle="Votre formateur en naturopathie, disponible à tout moment." icon={Sparkles} />
      </div>

      {!phone && intro}

      {/* La conversation occupe l'écran : bord à bord au téléphone, en carte au-delà. */}
      <div
        ref={frameRef}
        style={{ height, top }}
        className={`card-naturo flex overflow-hidden !p-0 max-md:rounded-none max-md:border-x-0 max-md:border-b-0 ${typing ? "fixed inset-x-0 z-30" : "max-md:-mx-4 max-md:-mb-6"}`}
      >
        <aside className="hidden w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r border-border p-3 lg:flex" aria-label="Discussions">
          {list()}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className={`flex items-center gap-2 border-b border-border px-2 py-1.5 md:px-4 ${selected ? "" : "lg:hidden"}`}>
            <div className="min-w-0 flex-1">
              {editing && selected ? (
                <Input ref={renameRef} defaultValue={selected.title} maxLength={255} aria-label="Titre de la discussion"
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (next && next !== selected.title) renameMut.mutate({ id: selected.id, title: next });
                    else setEditingId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
                    if (e.key === "Escape") { e.currentTarget.value = selected.title; e.currentTarget.blur(); }
                  }}
                  data-testid="input-rename-discussion" />
              ) : (
                <>
                  <Button variant="ghost" onClick={() => setListOpen(true)} className="w-full justify-start px-2 text-left text-heading lg:hidden" aria-label={`Changer de discussion${selected ? `, ouverte : ${selected.title}` : ""}`} data-testid="select-discussion-mobile">
                    <MessagesSquare />
                    <span className="min-w-0 truncate">{selected?.title ?? "Mes discussions"}</span>
                    <ChevronDown className="text-muted-foreground" />
                  </Button>
                  {selected && <p className="hidden truncate font-semibold text-heading lg:block" title={selected.title}>{selected.title}</p>}
                </>
              )}
              {selected?.clientId != null && !typing && (
                <button
                  className="flex min-h-6 max-w-full items-center gap-1 rounded-sm text-left text-xs text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:px-2 max-md:-mt-2 tactile:min-h-11"
                  onClick={() => setClientSummaryOpen((o) => !o)}
                  aria-expanded={clientSummaryOpen}
                  aria-label="Fiche cliente prise en compte : voir ce qui est transmis à l'IA"
                  data-testid="text-rgpd-banner"
                  title="Voir ce qui est transmis à l'IA"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Fiche <span className="max-md:hidden">cliente </span>prise en compte</span>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${clientSummaryOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
              )}
            </div>
            <Button variant="outline" size="icon" onClick={openNew} className="lg:hidden" aria-label="Nouvelle discussion" data-testid="button-new-discussion-mobile">
              <Plus />
            </Button>
            {selected && (
              <>
                {/* Lot 1 (action 10) — pont Naturobot → Programme : la dernière réponse
                    de l'assistant devient un Programme brouillon, exportable en PDF. */}
                <Button size="sm" variant="outline" className="hidden shrink-0 sm:inline-flex" onClick={createProgramme} disabled={!canCreateProgramme} data-testid="button-create-programme">
                  <FileText /> {createProgrammeMut.isPending ? "Création…" : "Créer un programme"}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="Plus d'actions sur la discussion" data-testid="button-discussion-more"><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  {/* Le menu garde le focus tant qu'il se ferme : c'est ici que le champ du titre peut le prendre. */}
                  <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={(e) => { if (!renameRef.current) return; e.preventDefault(); renameRef.current.select(); }}>
                    <DropdownMenuItem className="sm:hidden" onSelect={createProgramme} disabled={!canCreateProgramme} data-testid="button-create-programme-menu">
                      <FileText /> Créer un programme
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setEditingId(selected.id)} data-testid="button-rename"><Pencil /> Renommer</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void copyDiscussion()} disabled={messages.length === 0} data-testid="button-copy-discussion"><ClipboardCopy /> Copier toute la discussion</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => void del()} disabled={deleteMut.isPending} className="text-destructive focus:text-destructive" data-testid="button-delete-discussion"><Trash2 /> Supprimer la discussion</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>

          {/* Lot 5 (N7) — résumé de ce qui est réellement transmis à l'IA */}
          {selectedClient && clientSummaryOpen && !typing && (
            <div className="max-h-[25%] md:max-h-[40%] shrink-0 overflow-y-auto border-b border-border bg-secondary/40 px-4 py-2.5 text-xs" data-testid="panel-client-summary">
              <p className="mb-1 font-bold">Informations transmises à l'IA pour cette discussion&nbsp;:</p>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {clientContextLines(selectedClient).map((l) => <li key={l} className="break-words">{l}</li>)}
              </ul>
              <p className="mt-1.5 text-muted-foreground">
                L'IA propose des pistes à titre indicatif. Seule la praticienne valide : rien n'est enregistré dans le
                dossier client sans votre accord explicite.
              </p>
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 flex-col">
            <div ref={scrollRef} onScroll={onScroll} role="log" aria-label="Conversation avec Naturobot" className="flex-1 space-y-4 overflow-y-auto bg-secondary/30 p-4">
              {loadFailed ? (
                <LoadError
                  what={discussionsQuery.isError ? "vos discussions" : "cette discussion"}
                  error={discussionsQuery.error ?? messagesQuery.error}
                  onRetry={() => (discussionsQuery.isError ? discussionsQuery.refetch() : messagesQuery.refetch())}
                  card={false}
                />
              ) : discussionsQuery.isLoading || isLoading ? <Loading /> : welcome ? (
                <div className="flex min-h-full flex-col items-center justify-center gap-4 md:gap-8">
                  <div className="text-center" data-testid={selectedId == null ? "empty-state-no-discussion" : "empty-state-discussion-vide"}>
                    <span className="mx-auto mb-3 hidden h-12 w-12 items-center justify-center rounded-full bg-secondary text-primary md:flex">
                      <Sparkles className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <p className="mb-1 font-bold text-heading">Prêt à discuter avec Naturobot</p>
                    <p className="mx-auto max-w-sm text-sm text-muted-foreground">
                      <span className="max-md:hidden">Votre formateur virtuel en naturopathie. </span>Écrivez ci-dessous, ou partez d'un exemple.
                    </p>
                  </div>
                  {/* Lot 4 (P3) + Lot 5 (N6) — chips de questions suggérées par catégorie */}
                  <div className="max-w-lg space-y-3" data-testid="suggested-questions">
                    {SUGGESTED_CATEGORIES.map((cat) => (
                      <div key={cat.label}>
                        <p className="mb-1 text-xs font-semibold text-muted-foreground">{cat.label}</p>
                        <div className="flex flex-wrap gap-2">
                          {cat.questions.map((q) => (
                            <button
                              key={q}
                              onClick={() => void submit(q)}
                              disabled={elsewhere || quota.reached}
                              className="rounded-md border border-primary/30 bg-card px-3 py-1.5 text-left text-xs font-semibold text-primary transition hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 tactile:min-h-11"
                              data-testid="chip-suggested-question"
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  {phone && intro}
                </div>
              ) : (
                <>
                  {visibleMessages.map((m) => (
                    <div key={m.id}>
                      <Bubble
                        id={m.id}
                        role={m.role}
                        content={m.content}
                        createdAt={m.createdAt}
                        userPhoto={user?.photoUrl}
                        userName={user?.name}
                        onSave={m.role === "assistant" ? onSaveReply : undefined}
                        onReuse={m.role === "user" ? onReuse : undefined}
                        saved={savedIds.has(m.id) || savedContents.has(m.content)}
                        feedback={feedback[m.id]}
                        onFeedback={m.role === "assistant" ? onFeedback : undefined}
                        onRegenerate={m.id === lastAssistantId && canRegenerate && !sendMut.isPending && !quota.reached ? onRegenerate : undefined}
                      />
                      {/* Sources du dernier échange : restent visibles une fois la réponse finie. */}
                      {m.id === lastAssistantId && here && !answering && sources.length > 0 && <SourcesList sources={sources} />}
                    </div>
                  ))}
                  {pending && here && <Bubble role="user" content={pending} userPhoto={user?.photoUrl} userName={user?.name} />}
                  {answering && (
                    <div>
                      {streamText === "" ? (
                        <div className="flex items-end gap-2 justify-start" data-testid="message-assistant-thinking">
                          <Avatar src={NATUROBOT_AVATAR} fallback={<Sparkles className="h-4 w-4" />} title="Naturobot" />
                          <div className="bg-card border border-border rounded-xl px-4 py-3">
                            <div className="flex gap-1 items-center" aria-label="Naturobot réfléchit" role="status">
                              {/* Pulsation douce plutôt qu'un rebond élastique : l'attente
                                  se signale, elle ne s'agite pas. */}
                              <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" style={{ animationDelay: "0ms" }} />
                              <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" style={{ animationDelay: "200ms" }} />
                              <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" style={{ animationDelay: "400ms" }} />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <Bubble role="assistant" content={streamText} streaming />
                      )}
                      {sources.length > 0 && <SourcesList sources={sources} />}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="sr-only" role="status" aria-live="polite">{liveMsg}</div>
            {!atBottom && !typing && messages.length > 0 && (
              <button
                onClick={scrollToBottom}
                className="absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1 rounded-full bg-card px-3 text-xs text-muted-foreground shadow-md hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:h-11"
                aria-label="Aller au dernier message"
                data-testid="button-scroll-bottom"
              >
                <ArrowDown className="h-3.5 w-3.5" /> Dernier message
              </button>
            )}
          </div>

          <div className={`border-t border-border bg-card ${typing ? "p-2" : "p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"}`}>
            <div className="flex items-end gap-2">
              <Textarea ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKeyDown} aria-label="Votre question" aria-invalid={tooLong || undefined} aria-describedby={tooLong ? "chat-length" : undefined} placeholder={dictation.listening ? "Parlez, je vous écoute…" : "Votre question…"} className="resize-none overflow-y-auto min-h-[44px] max-h-[200px]" rows={1} data-testid="input-chat-message" />
              {dictation.supported && (
                <Button
                  onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
                  variant="outline"
                  size="icon"
                  className={`h-11 w-11 ${dictation.listening ? "text-destructive border-destructive/40" : ""}`}
                  aria-label={dictation.listening ? "Arrêter la dictée" : "Dicter la question"}
                  aria-pressed={dictation.listening}
                  title={dictation.listening ? "Arrêter la dictée" : "Dicter la question"}
                  data-testid="button-dictation"
                >
                  {dictation.listening ? <MicOff /> : <Mic />}
                </Button>
              )}
              {answering ? (
                <Button onClick={() => abortRef.current?.abort()} variant="outline" size="icon" className="h-11 w-11" aria-label="Arrêter la réponse" title="Arrêter la réponse" data-testid="button-stop-message"><Square className="fill-current" /></Button>
              ) : (
                <Button onClick={() => void submit()} disabled={!input.trim() || tooLong || elsewhere || quota.reached || !discussionsQuery.isSuccess || isLoading} size="icon" className="h-11 w-11" aria-label="Envoyer" title="Envoyer" data-testid="button-send-message"><Send /></Button>
              )}
            </div>
            {checking && <p className="mt-1.5 text-xs text-muted-foreground" data-testid="text-checking-answer">{CHECKING}</p>}
            {elsewhere && (
              <p className="mt-1.5 text-xs text-muted-foreground" data-testid="text-answering-elsewhere">
                Naturobot répond dans une autre discussion. Vous pourrez envoyer votre question ici dès qu'il aura fini.
              </p>
            )}
            {input.length >= CHAT_MAX_CHARS - 500 && (
              <p id="chat-length" className={`mt-1.5 text-xs ${tooLong ? "text-destructive" : "text-muted-foreground"}`} data-testid="text-chat-length">
                {tooLong ? CHAT_TOO_LONG_MESSAGE : `${input.trim().length.toLocaleString("fr-FR")} caractères sur ${CHAT_MAX_CHARS.toLocaleString("fr-FR")}`}
              </p>
            )}
            {/* Lot 5 (N9) — coût affiché sur l'action, au moment de décider */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-start gap-1 text-amber-700 dark:text-amber-300" data-testid="text-disclaimer-sante">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Usage éducatif : ne remplace pas un avis médical.{typing ? "" : " Pour tout problème de santé, orientez vers un professionnel de santé."}</span>
              </span>
              <span className="hidden lg:inline">Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne</span>
              {(!typing || quota.reached) && (
                <span className="lg:ml-auto" data-testid="text-ai-usage" title="Chaque envoi compte pour une demande à l'IA, comme les générations du Studio"><AiQuota quota={quota} /></span>
              )}
            </div>
          </div>
        </div>
      </div>

      <Sheet open={listOpen} onOpenChange={setListOpen}>
        <SheetContent side="left" className="flex w-80 max-w-[85vw] flex-col gap-4 overflow-y-auto p-4" aria-describedby={undefined}>
          <SheetTitle className="flex min-h-8 items-center pr-10">Mes discussions</SheetTitle>
          {list(() => setListOpen(false))}
        </SheetContent>
      </Sheet>
      <NewDiscussionDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreated={(d) => navigate(`/app/chat/${d.id}`)} />
    </AppLayout>
  );
}

// Lot 1 (action 7) — gating interface : écran payant remplacé par un état bloqué
// explicite (jamais une erreur technique ni un bouton mort) pour un compte gratuit.
export default function ChatGated() {
  if (useLocked()) {
    return <FeatureGate feature="Naturobot" description="L'assistant IA Naturobot est réservé à l'abonnement Naturo Pro." />;
  }
  return <Chat />;
}
