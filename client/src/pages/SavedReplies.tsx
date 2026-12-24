/**
 * SavedReplies.tsx — Lot 5 (NaturoBot N4)
 * Route : /#/app/naturobot-bibliotheque
 *
 * Bibliothèque personnelle des réponses IA archivées depuis une discussion
 * (bouton « Bibliothèque » sous chaque réponse de Naturobot).
 */
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { BookMarked, Copy, Trash2, ChevronDown } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { NaturobotTabs } from "@/components/assistant/NaturobotTabs";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { FeatureGate } from "@/components/FeatureGate";
import { cn } from "@/lib/utils";
import { formatDateCabinet } from "@shared/format";
import type { AiSavedReply } from "@shared/schema";

function SavedReplyCard({ reply, onDelete }: { reply: AiSavedReply; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const copy = useCopy();
  return (
    <li className="py-3" data-testid={`saved-reply-${reply.id}`}>
      <div className="flex items-start gap-1">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-md py-1 text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          data-testid={`button-toggle-reply-${reply.id}`}
        >
          <ChevronDown className={cn("mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
          <span className="min-w-0">
            <span className={cn("block font-semibold [overflow-wrap:anywhere]", !open && "line-clamp-2")}>{reply.title}</span>
            <span className="block text-sm text-muted-foreground">Enregistrée le {formatDateCabinet(reply.createdAt)}</span>
          </span>
        </button>
        <Button variant="ghost" size="icon" onClick={() => void copy(reply.content, "Réponse copiée")} aria-label={`Copier « ${reply.title} »`} title="Copier" data-testid={`button-copy-reply-${reply.id}`}>
          <Copy />
        </Button>
        <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" onClick={onDelete} aria-label={`Supprimer « ${reply.title} »`} title="Supprimer" data-testid={`button-delete-reply-${reply.id}`}>
          <Trash2 />
        </Button>
      </div>
      {open && (
        <div className="prose prose-sm mt-3 max-w-[75ch] overflow-x-auto pb-2 dark:prose-invert [overflow-wrap:anywhere] sm:pl-7">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{reply.content}</ReactMarkdown>
        </div>
      )}
    </li>
  );
}

function SavedRepliesPage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: replies = [], isPending, isError, error, refetch } = useQuery<AiSavedReply[]>({ queryKey: ["/api/saved-replies"] });

  const delMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/saved-replies/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/saved-replies"] });
      toast({ title: "Réponse supprimée", variant: "success" });
    },
    onError: (e: Error) => toast({ title: "Suppression impossible", description: e.message, variant: "destructive" }),
  });

  return (
    <AppLayout>
      <NaturobotTabs />
      <PageHeader
        title="Bibliothèque Naturobot"
        subtitle="Les réponses de Naturobot que vous avez gardées."
        icon={BookMarked}
      />
      {isPending ? (
        <Loading variant="list" label="Chargement de la bibliothèque…" />
      ) : isError ? (
        <LoadError what="votre bibliothèque" error={error} onRetry={refetch} />
      ) : replies.length === 0 ? (
        <EmptyState
          icon={BookMarked}
          title="Aucune réponse enregistrée"
          description="Sous une réponse de Naturobot, le bouton « Bibliothèque » la garde ici."
          action={<Button asChild><Link href="/app/chat" data-testid="link-open-chat">Ouvrir une discussion</Link></Button>}
          testid="empty-saved-replies"
        />
      ) : (
        <ul className="card-naturo divide-y divide-border py-1">
          {replies.map((r) => (
            <SavedReplyCard
              key={r.id}
              reply={r}
              onDelete={async () => {
                if (!(await confirm({ title: "Supprimer cette réponse ?", description: "Elle sera retirée définitivement de votre bibliothèque.", confirmLabel: "Supprimer", destructive: true }))) return;
                delMut.mutate(r.id);
              }}
            />
          ))}
        </ul>
      )}
    </AppLayout>
  );
}

export default function SavedRepliesGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="La bibliothèque Naturobot" description="L'archivage des réponses IA est réservé à l'abonnement Naturo Pro." />;
  }
  return <SavedRepliesPage />;
}
