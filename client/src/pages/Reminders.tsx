/**
 * client/src/pages/Reminders.tsx — suivi des rappels envoyés la veille des rendez-vous.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertCircle, Bell, CheckCircle2 } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, PARAMETRES_TABS } from "@/components/SubNav";
import { EmailFailureNotice } from "@/components/EmailFailureNotice";
import { HelpNote, HelpTip } from "@/components/HelpNote";
import { LoadError } from "@/components/LoadError";
import { StatBand, StatCell, StatCellSkeleton } from "@/components/StatBand";
import { StatusBadge } from "@/components/StatusBadge";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Loading } from "@/components/Loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FeatureGate } from "@/components/FeatureGate";
import { formatDateHeureCabinet, formatHeureCabinet } from "@/lib/format";
import { useAuth } from "@/lib/auth";

interface ReminderLogEntry {
  id: number;
  clientName: string;
  clientEmail: string | null;
  scheduledAt: number;
  status: "sent" | "pending" | "disabled" | "past" | "cancelled" | "failed" | "late";
  reminderSentAt: number | null;
}

interface ReminderStats {
  sentThisMonth: number;
  sentTotal: number;
  pendingCount: number;
  nextSendAt: number | null;
  reminderHour: number;
  active: boolean;
  reason: "disabled" | "no-email-config" | null;
}

const PAGE = 20;
const SETTINGS = "/app/settings?section=rappels";

/** « mer. 30 déc. à 14:30 », à l'heure du cabinet. */
function shortDate(ms: number): string {
  const day = new Date(ms).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Paris" });
  return `${day} à ${formatHeureCabinet(ms)}`;
}

function ReminderTable({ entries, active }: { entries: ReminderLogEntry[]; active: boolean }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="hidden pl-6 sm:table-cell">Rendez-vous</TableHead>
            <TableHead className="pl-6 sm:pl-4">Cliente</TableHead>
            <TableHead className="hidden md:table-cell">E-mail</TableHead>
            <TableHead className="pr-6 text-right sm:text-left">Rappel</TableHead>
            <TableHead className="hidden pr-6 lg:table-cell">Envoyé le</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.slice(0, shown).map((e) => (
            <TableRow key={e.id} data-testid={`row-reminder-${e.id}`}>
              <TableCell className="hidden whitespace-nowrap pl-6 text-sm font-medium sm:table-cell">
                <span data-testid={`text-scheduled-${e.id}`}>{shortDate(e.scheduledAt)}</span>
              </TableCell>
              <TableCell className="pl-6 text-sm sm:pl-4">
                <span className="font-semibold [overflow-wrap:anywhere] sm:font-normal" data-testid={`text-client-${e.id}`}>{e.clientName}</span>
                {/* Au téléphone, une fiche sur deux lignes au lieu d'une colonne de date étroite. */}
                <span className="mt-0.5 block text-muted-foreground sm:hidden">{shortDate(e.scheduledAt)}</span>
              </TableCell>
              <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                <span className="[overflow-wrap:anywhere]" data-testid={`text-email-${e.id}`}>{e.clientEmail ?? "—"}</span>
              </TableCell>
              <TableCell className="pr-6 text-right sm:text-left">
                {(e.status === "pending" || e.status === "late") && !active
                  ? <StatusBadge domain="reminder" status="disabled" label="Ne partira pas" />
                  : <StatusBadge domain="reminder" status={e.status} />}
              </TableCell>
              <TableCell className="hidden whitespace-nowrap pr-6 text-sm text-muted-foreground lg:table-cell">
                <span data-testid={`text-sent-at-${e.id}`}>{e.reminderSentAt ? shortDate(e.reminderSentAt) : "—"}</span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {entries.length > shown && (
        <div className="px-6 pt-4 text-center">
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)} data-testid="button-more-reminders">
            Afficher plus ({entries.length - shown})
          </Button>
        </div>
      )}
    </>
  );
}

function Reminders() {
  const [noEmailOnly, setNoEmailOnly] = useState(false);
  const { data: stats, ...statsQuery } = useQuery<ReminderStats>({ queryKey: ["/api/reminders/stats"] });
  const { data: log, ...logQuery } = useQuery<ReminderLogEntry[]>({ queryKey: ["/api/reminders/log"] });

  const now = Date.now();
  const active = stats?.active ?? true;
  const noEmailCount = (log ?? []).filter((e) => e.status === "disabled").length;
  const visible = noEmailOnly && noEmailCount ? log!.filter((e) => e.status === "disabled") : log ?? [];
  const upcoming = visible.filter((e) => e.scheduledAt >= now);
  const past = visible.filter((e) => e.scheduledAt < now);
  const failed = (log ?? []).filter((e) => e.status === "failed" && e.scheduledAt >= now).length;

  return (
    <AppLayout>
      <SubNav group="parametres" tabs={PARAMETRES_TABS} />
      <PageHeader
        title="Rappels"
        subtitle="Les e-mails envoyés à vos clientes la veille de leur rendez-vous."
        icon={Bell}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={SETTINGS} data-testid="button-configure-settings">Configurer les rappels</Link>
          </Button>
        }
      />
      <EmailFailureNotice />

      {stats && (stats.active ? (
        <div className="mb-4 flex items-start gap-3 rounded-lg bg-emerald-100 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200" data-testid="banner-reminders-active">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p><strong>Rappels actifs.</strong> Chaque cliente est prévenue la veille, à partir de {stats.reminderHour} h.</p>
        </div>
      ) : (
        <div className="mb-4 flex items-start gap-3 rounded-lg bg-red-100 px-4 py-3 text-sm text-red-900 dark:bg-red-500/15 dark:text-red-200" data-testid="banner-reminders-inactive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <strong>Rappels inactifs.</strong>{" "}
            {stats.reason === "disabled" ? "Les rappels automatiques sont coupés." : "Votre clé d'envoi Resend n'est pas enregistrée."}{" "}
            Aucun rappel ne part. <Link href={SETTINGS} className="font-semibold underline" data-testid="link-banner-settings">Ouvrir les paramètres</Link>
          </p>
        </div>
      ))}
      {failed > 0 && (
        <p role="status" className="mb-4 text-sm text-destructive" data-testid="text-failed-reminders">
          {failed > 1 ? `${failed} rappels ne sont pas partis.` : "Un rappel n'est pas parti."} Prévenez {failed > 1 ? "ces clientes" : "cette cliente"} depuis votre <Link href="/app/agenda" className="font-semibold underline">agenda</Link>.
        </p>
      )}

      <HelpNote>
        <p>
          La veille de chaque rendez-vous, Naturo Pro envoie un e-mail de rappel à votre cliente. <strong>Vous n'avez rien à remplir ici</strong> : cette page montre ce qui est parti et ce qui va partir.
        </p>
        <div>
          <p className="mb-2 font-semibold text-foreground">Lire le tableau</p>
          <ul>
            <li><strong>À envoyer</strong> : le rappel partira la veille du rendez-vous.</li>
            <li><strong>Envoyé</strong> : le rappel est parti.</li>
            <li><strong>Échec</strong> : l'heure d'envoi est passée et le rappel n'est pas parti.</li>
            <li><strong>Sans e-mail</strong> : la fiche de la cliente n'a pas d'adresse.</li>
            <li><strong>Pris trop tard</strong> : rendez-vous réservé la veille, après l'heure des rappels.</li>
            <li><strong>Ne partira pas</strong> : les rappels sont inactifs.</li>
          </ul>
        </div>
        <HelpTip>L'heure d'envoi et l'arrêt des rappels se règlent dans Paramètres.</HelpTip>
      </HelpNote>

      {statsQuery.isError && !stats ? (
        <div className="mb-8"><LoadError what="les chiffres de vos rappels" error={statsQuery.error} onRetry={statsQuery.refetch} /></div>
      ) : (
        <StatBand className="mb-8">
          {!stats ? Array.from({ length: 4 }, (_, i) => <StatCellSkeleton key={i} />) : (
            <>
              <StatCell label="Envoyés ce mois" value={stats.sentThisMonth} testid="text-stat-sent-month" />
              <StatCell label="Total envoyés" value={stats.sentTotal} testid="text-stat-sent-total" />
              <StatCell label={active ? "À envoyer" : "Rendez-vous sans rappel"} value={stats.pendingCount} testid="text-stat-pending" />
              <StatCell
                label="Prochain envoi"
                value={!active ? "Aucun" : stats.nextSendAt ? <span className="text-lg" title={formatDateHeureCabinet(stats.nextSendAt)}>{shortDate(stats.nextSendAt)}</span> : "—"}
                testid="text-stat-next-send"
              />
            </>
          )}
        </StatBand>
      )}

      {logQuery.isError && !log ? (
        <LoadError what="la liste des rappels" error={logQuery.error} onRetry={logQuery.refetch} />
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <CardTitle>Rappels des 30 prochains jours</CardTitle>
              {noEmailCount > 0 && (
                <Button type="button" size="sm" variant={noEmailOnly ? "secondary" : "outline"} aria-pressed={noEmailOnly} onClick={() => setNoEmailOnly((v) => !v)} data-testid="button-filter-no-email">
                  {noEmailOnly ? "Tout afficher" : `${noEmailCount} sans e-mail`}
                </Button>
              )}
            </CardHeader>
            <CardContent className="px-0" aria-busy={!log}>
              {!log ? (
                <div className="px-6"><Loading variant="list" count={5} label="Chargement des rappels…" /></div>
              ) : upcoming.length ? (
                <ReminderTable entries={upcoming} active={active} />
              ) : (
                <EmptyState
                  icon={Bell}
                  title={noEmailOnly ? "Toutes vos prochaines clientes ont une adresse" : "Aucun rendez-vous dans les 30 prochains jours"}
                  description={noEmailOnly ? undefined : "Les rappels apparaissent ici dès qu'un rendez-vous est pris."}
                  card={false}
                  testid="empty-reminders"
                  action={noEmailOnly ? undefined : <Button asChild variant="outline" size="sm"><Link href="/app/agenda" data-testid="button-open-agenda">Ouvrir l'agenda</Link></Button>}
                />
              )}
            </CardContent>
          </Card>

          {past.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Rendez-vous des 7 derniers jours</CardTitle></CardHeader>
              <CardContent className="px-0"><ReminderTable entries={past} active /></CardContent>
            </Card>
          )}
        </div>
      )}
    </AppLayout>
  );
}

// Compte gratuit : écran d'abonnement à la place d'une page dont chaque appel serait refusé.
export default function RemindersGated() {
  const { user } = useAuth();
  if (user && !user.hasFullAccess) {
    return <FeatureGate feature="Les rappels automatiques" description="L'e-mail envoyé la veille à vos clientes, qui limite les rendez-vous oubliés, fait partie de l'abonnement Naturo Pro." />;
  }
  return <Reminders />;
}
