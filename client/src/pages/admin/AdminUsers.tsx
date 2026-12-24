import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Shield, Search, CalendarPlus, Check, LogIn, Minus, MoreHorizontal, BadgeCheck, Ban } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Loading } from "@/components/Loading";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { formatDateCourteCabinet } from "@/lib/format";
import { AdminLoadError, PlanBadge, activity, canExtendTrial, trialNote, useAccountActions, type AdminUser } from "./accounts";

function YesNo({ yes }: { yes: boolean }) {
  return yes
    ? <><Check className="h-4 w-4 text-primary" aria-hidden="true" /><span className="sr-only">Oui</span></>
    : <><Minus className="h-4 w-4 text-muted-foreground" aria-hidden="true" /><span className="sr-only">Non</span></>;
}

export default function AdminUsers() {
  const { user: me } = useAuth();
  const actions = useAccountActions();
  const [search, setSearch] = useState("");

  const { data, isLoading, error, refetch } = useQuery<{ users: AdminUser[]; total: number }>({
    queryKey: ["/api/admin/users"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/users?limit=500")).json(),
  });

  const filtered = useMemo(() => {
    const list = data?.users ?? [];
    const q = search.trim().toLowerCase();
    return q ? list.filter((u) => [u.email, u.name, u.slug].some((v) => v.toLowerCase().includes(q))) : list;
  }, [data, search]);

  return (
    <AppLayout>
      <PageHeader title="Comptes" subtitle="Formule, essai et accès de chaque praticienne." icon={Shield} />

      {error ? (
        <AdminLoadError what="les comptes" error={error} onRetry={refetch} />
      ) : isLoading ? (
        <Loading variant="list" count={6} label="Chargement des comptes…" />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="relative w-full sm:w-96">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                placeholder="Nom, e-mail ou adresse"
                aria-label="Rechercher un compte"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
                data-testid="input-search-users"
              />
            </div>
            <p className="text-sm text-muted-foreground" role="status">
              {search.trim() ? `${filtered.length} sur ${data?.total ?? 0}` : `${data?.total ?? 0} compte${(data?.total ?? 0) > 1 ? "s" : ""}`}
            </p>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Search}
              title="Aucun compte trouvé"
              description="Vérifiez l'orthographe, ou cherchez par adresse e-mail."
              action={search ? <Button variant="outline" onClick={() => setSearch("")}>Effacer la recherche</Button> : undefined}
            />
          ) : (
            <div className="card-naturo overflow-hidden p-0">
              <table className="table-naturo">
                <thead>
                  <tr>
                    <th>Compte</th>
                    <th className="hidden sm:table-cell">Formule</th>
                    <th className="hidden lg:table-cell">E-mail vérifié</th>
                    <th className="hidden xl:table-cell">Configuration terminée</th>
                    <th className="hidden lg:table-cell">Inscription</th>
                    <th className="hidden xl:table-cell">Activité</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => (
                    <tr key={u.id} data-testid={`row-user-${u.id}`}>
                      {/* max-w-0 : la colonne prend la place restante, un nom ou un e-mail long passe à la ligne. */}
                      <td className="w-full max-w-0 lg:w-[38%]">
                        <Link href={`/admin/users/${u.id}`} className="group block tactile:min-h-11">
                          <span className="block break-words font-semibold group-hover:text-primary">{u.name}</span>
                          <span className="block text-muted-foreground [overflow-wrap:anywhere]">{u.email}</span>
                        </Link>
                        <p className="hidden truncate text-xs text-muted-foreground md:block">/p/{u.slug}</p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground sm:hidden"><PlanBadge user={u} />{trialNote(u)}</p>
                      </td>
                      <td className="hidden whitespace-nowrap sm:table-cell">
                        <PlanBadge user={u} />
                        {trialNote(u) && <p className="mt-1 text-xs text-muted-foreground">{trialNote(u)}</p>}
                      </td>
                      <td className="hidden lg:table-cell"><YesNo yes={!!u.emailVerifiedAt} /></td>
                      <td className="hidden xl:table-cell"><YesNo yes={!!u.onboardingCompletedAt} /></td>
                      <td className="hidden whitespace-nowrap lg:table-cell">{formatDateCourteCabinet(u.createdAt)}</td>
                      <td className="hidden whitespace-nowrap text-muted-foreground xl:table-cell">
                        {activity(u).join(" · ").replace("rendez-vous", "RDV")}
                      </td>
                      <td className="pl-0">
                        <div className="flex items-center justify-end gap-1">
                          <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex" data-testid={`button-view-${u.id}`}>
                            <Link href={`/admin/users/${u.id}`} aria-label={`Voir ${u.name}`}>Voir</Link>
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="icon" variant="ghost" aria-label={`Plus d'actions pour ${u.name}`} disabled={actions.pending} data-testid={`button-more-${u.id}`}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-64">
                              {canExtendTrial(u) && (
                                <DropdownMenuItem onSelect={() => void actions.extendTrial(u, 30)} data-testid={`button-extend-trial-${u.id}`}>
                                  <CalendarPlus /> {u.plan === "free" ? "Offrir 30 jours d'essai" : "Prolonger l'essai de 30 jours"}
                                </DropdownMenuItem>
                              )}
                              {u.plan !== "active" && (
                                <DropdownMenuItem onSelect={() => void actions.activate(u)} data-testid={`button-activate-${u.id}`}>
                                  <BadgeCheck /> Passer en abonnée
                                </DropdownMenuItem>
                              )}
                              {me?.id !== u.id && (
                                <DropdownMenuItem onSelect={() => void actions.enterAccount(u)} data-testid={`button-impersonate-${u.id}`}>
                                  <LogIn /> Se connecter à sa place
                                </DropdownMenuItem>
                              )}
                              {u.plan !== "suspended" && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onSelect={() => void actions.suspend(u)} className="text-destructive focus:text-destructive" data-testid={`button-suspend-${u.id}`}>
                                    <Ban /> Suspendre
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </AppLayout>
  );
}
