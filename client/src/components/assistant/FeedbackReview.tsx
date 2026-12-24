/**
 * Réponses Naturobot notées « pouce bas » par les praticiennes (admin) : de quoi
 * repérer ce qui déçoit et ajuster les instructions globales ou les supports.
 */
import { useQuery } from "@tanstack/react-query";
import { ThumbsDown } from "lucide-react";
import { Loading } from "@/components/Loading";
import { LoadError } from "@/components/LoadError";

type Negative = { messageId: number; question: string; answer: string; createdAt: number };

export function FeedbackReview() {
  const { data, isLoading, isError, error, refetch } = useQuery<{ negative: Negative[]; negativeTotal: number; total: number }>({
    queryKey: ["/api/admin/assistant/feedback"],
  });
  const plural = (n: number) => (n > 1 ? "s" : "");
  return (
    <div className="card-naturo mb-6" data-testid="card-naturobot-feedback">
      <h2 className="mb-1 flex items-center gap-2 text-lg">
        <ThumbsDown className="h-4 w-4 text-muted-foreground" /> Réponses jugées décevantes
      </h2>
      <p className="text-sm text-muted-foreground mb-3">
        {data?.total
          ? `${data.negativeTotal} réponse${plural(data.negativeTotal)} notée${plural(data.negativeTotal)} « pouce bas » sur ${data.total} avis.${data.negativeTotal > data.negative.length ? ` Les ${data.negative.length} plus récentes :` : ""}`
          : "Avis des praticiennes sur les réponses de Naturobot."}
      </p>
      {isError ? (
        <LoadError what="les avis" error={error} onRetry={refetch} card={false} />
      ) : isLoading ? (
        <Loading />
      ) : !data?.negative.length ? (
        <p className="text-sm text-muted-foreground">Aucune réponse signalée pour l'instant.</p>
      ) : (
        <ul className="space-y-2">
          {data.negative.map((n) => (
            <li key={n.messageId} className="rounded-md border border-border">
              <details>
                <summary className="cursor-pointer break-words px-3 py-2 text-sm tactile:py-3">
                  <span className="font-semibold">{n.question || "(question introuvable)"}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{new Date(n.createdAt).toLocaleDateString("fr-FR")}</span>
                </summary>
                <p className="px-3 pb-3 text-sm text-muted-foreground whitespace-pre-wrap break-words">{n.answer}</p>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
