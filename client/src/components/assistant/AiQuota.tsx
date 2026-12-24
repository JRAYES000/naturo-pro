import { useQuery } from "@tanstack/react-query";
import { plural } from "@/lib/format";

/** Demandes à l'IA restantes aujourd'hui, communes à la discussion et au Studio. */
export function useAiQuota() {
  // `refetchOnWindowFocus` : une page laissée ouverte la veille se débloque quand on y revient.
  const { data } = useQuery<{ today: number; dailyLimit: number }>({ queryKey: ["/api/ai-usage"], refetchOnWindowFocus: true });
  const remaining = data ? Math.max(0, data.dailyLimit - data.today) : null;
  return { remaining, limit: data?.dailyLimit ?? 0, reached: remaining === 0 };
}

export function AiQuota({ quota: { remaining, limit, reached } }: { quota: ReturnType<typeof useAiQuota> }) {
  if (remaining === null) return null;
  return reached
    ? <span className="font-semibold text-destructive">Limite du jour atteinte ({plural(limit, "demande")} à l'IA). Elle se remet à zéro demain.</span>
    : <>Il vous reste <strong className="text-foreground">{remaining}</strong> demande{remaining > 1 ? "s" : ""} à l'IA aujourd'hui</>;
}
