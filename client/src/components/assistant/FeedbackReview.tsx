/**
 * Réponses Naturobot notées « pouce bas » par les praticiennes (admin) : de quoi
 * repérer ce qui déçoit et ajuster les instructions globales ou les supports.
 */
import { useQuery } from "@tanstack/react-query";
import { ThumbsDown } from "lucide-react";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { formatDateCourteCabinet, plural } from "@/lib/format";

type Negative = { messageId: number; question: string; answer: string; createdAt: number };

export function FeedbackReview() {
  const { data, isLoading, isError, error, refetch } = useQuery<{ negative: Negative[]; negativeTotal: number; total: number }>({
    queryKey: ["/api/admin/assistant/feedback"],
  });
  return (
    <div className="card-naturo mb-6" data-testid="card-naturobot-feedback">
      <h2 className="mb-1 flex items-center gap-2 text-lg">
        <ThumbsDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> Réponses jugées décevantes
      </h2>
      <p className="text-sm text-muted-foreground mb-3">
        {data?.total
          ? `${plural(data.negativeTotal, "réponse notée", "réponses notées")} « pouce bas » sur ${data.total} avis.${data.negativeTotal > data.negative.length ? ` Les ${data.negative.length} plus récentes :` : ""}`
          : "Avis des praticiennes sur les réponses de Naturobot."}
      </p>
      {isError ? (
        <LoadError what="les avis" error={error} onRetry={refetch} card={false} />
      ) : isLoading ? (
        <Loading />
      ) : !data?.negative.length ? (
        <p className="text-sm text-muted-foreground">Aucune réponse signalée pour l'instant.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.negative.map((n) => (
            <li key={n.messageId}>
              <details>
                <summary className="cursor-pointer break-words rounded-sm py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="font-semibold">{n.question || "(question introuvable)"}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{formatDateCourteCabinet(n.createdAt)}</span>
                </summary>
                <AssistantMarkdown content={n.answer} className="max-w-[75ch] pb-4 sm:pl-4" />
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
