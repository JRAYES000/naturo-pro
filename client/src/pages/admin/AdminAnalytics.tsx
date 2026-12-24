/**
 * Conversion : de l'inscription à l'abonnement, en totaux et sur 30 jours, puis les derniers
 * événements reçus.
 */
import { useQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";
import { Link } from "wouter";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { Loading } from "@/components/Loading";
import { EVENT_ORDER, eventDetail, eventLabel } from "@/lib/admin-events";
import { AdminLoadError } from "./accounts";

type EventCount = { event: string; count: number };
type AnalyticsPayload = {
  total: EventCount[];
  last30d: EventCount[];
  recent: { id: number; userId: number; userName: string | null; event: string; metadata: string | null; createdAt: number }[];
};

export default function AdminAnalytics() {
  const { data, isLoading, error, refetch } = useQuery<AnalyticsPayload>({ queryKey: ["/api/admin/analytics"] });
  const countFor = (list: EventCount[], ev: string) => list.find((e) => e.event === ev)?.count ?? 0;

  return (
    <AppLayout>
      <PageHeader icon={TrendingUp} title="Conversion" subtitle="De l'inscription à l'abonnement." />
      {error ? <AdminLoadError what="les chiffres de conversion" error={error} onRetry={refetch} />
        : isLoading || !data ? <Loading variant="list" count={5} label="Chargement des événements…" />
        : (
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <section className="card-naturo overflow-hidden p-0">
              <h2 className="px-4 pb-3 pt-5 text-lg">Les étapes</h2>
              <table className="table-naturo">
                <thead>
                  <tr><th>Étape</th><th className="text-right">30 jours</th><th className="text-right">Total</th></tr>
                </thead>
                <tbody>
                  {EVENT_ORDER.map((ev) => (
                    <tr key={ev} data-testid={`analytics-card-${ev}`}>
                      <td>{eventLabel(ev)}</td>
                      <td className="text-right">{countFor(data.last30d, ev)}</td>
                      <td className="text-right font-bold">{countFor(data.total, ev)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-4 py-3 text-sm text-muted-foreground">Les fonctions payantes refusées sont gardées 12 mois.</p>
            </section>

            <section className="card-naturo">
              <h2 className="mb-2 text-lg">Derniers événements</h2>
              {data.recent.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun événement pour le moment. Le premier apparaîtra à la prochaine inscription.</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {data.recent.map((e) => (
                    <li key={e.id} className="flex items-baseline justify-between gap-4 py-2.5" data-testid={`analytics-event-${e.id}`}>
                      <div className="min-w-0">
                        <p className="font-semibold">{eventLabel(e.event)}</p>
                        <p className="break-words text-muted-foreground">
                          <Link href={`/admin/users/${e.userId}`} className="hover:text-primary hover:underline">{e.userName || `Compte ${e.userId}`}</Link>
                          {eventDetail(e.metadata) && ` · ${eventDetail(e.metadata)}`}
                        </p>
                      </div>
                      <time className="shrink-0 text-xs text-muted-foreground" dateTime={new Date(e.createdAt).toISOString()}>
                        {new Date(e.createdAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
    </AppLayout>
  );
}
