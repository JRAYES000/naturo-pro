/**
 * Conversion : de l'inscription à l'abonnement, en totaux et sur 30 jours, puis les derniers
 * événements reçus.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";
import { Link } from "wouter";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import { formatDateCourteCabinet, formatHeureCabinet } from "@/lib/format";
import { EVENT_ORDER, eventDetail, eventLabel } from "@/lib/admin-events";
import { AdminLoadError } from "./accounts";

type EventCount = { event: string; count: number };
type AnalyticsPayload = {
  total: EventCount[];
  last30d: EventCount[];
  recent: { id: number; userId: number; userName: string | null; event: string; metadata: string | null; createdAt: number }[];
};

const SHORT_LIST = 15;

export default function AdminAnalytics() {
  const { data, isLoading, error, refetch } = useQuery<AnalyticsPayload>({ queryKey: ["/api/admin/analytics"] });
  const [all, setAll] = useState(false);
  const countFor = (list: EventCount[], ev: string) => (list.find((e) => e.event === ev)?.count ?? 0).toLocaleString("fr-FR");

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

            <section className="card-naturo overflow-hidden p-0">
              <h2 className="px-4 pb-3 pt-5 text-lg">Derniers événements</h2>
              {data.recent.length === 0 ? (
                <p className="px-4 pb-5 text-sm text-muted-foreground">Aucun événement pour le moment. Le premier apparaîtra à la prochaine inscription.</p>
              ) : (
                <ul className="divide-y divide-border border-t border-border text-sm">
                  {(all ? data.recent : data.recent.slice(0, SHORT_LIST)).map((e) => (
                    <li key={e.id} className="flex items-baseline justify-between gap-4 px-4 py-2.5" data-testid={`analytics-event-${e.id}`}>
                      <div className="min-w-0">
                        <p className="font-semibold">{eventLabel(e.event)}</p>
                        <p className="break-words text-muted-foreground">
                          <Link href={`/admin/users/${e.userId}`} className="hover:text-primary hover:underline tactile:-my-3 tactile:inline-block tactile:max-w-full tactile:py-3">{e.userName || `Compte ${e.userId}`}</Link>
                          {eventDetail(e.metadata) && ` · ${eventDetail(e.metadata)}`}
                        </p>
                      </div>
                      <time className="shrink-0 text-right text-xs tabular-nums text-muted-foreground" dateTime={new Date(e.createdAt).toISOString()}>
                        <span className="block">{formatDateCourteCabinet(e.createdAt)}</span>
                        {formatHeureCabinet(e.createdAt)}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
              {!all && data.recent.length > SHORT_LIST && (
                <div className="border-t border-border p-3">
                  <Button variant="ghost" className="w-full" onClick={() => setAll(true)} data-testid="button-all-events">Afficher les {data.recent.length}</Button>
                </div>
              )}
            </section>
          </div>
        )}
    </AppLayout>
  );
}
