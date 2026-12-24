/**
 * Espace cliente — tableau de bord : prochains rendez-vous, questionnaires à
 * remplir, programmes, bilans, documents partagés, factures et devis.
 */
import { useEffect, type ReactNode } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  ArrowRight, CalendarDays, CalendarPlus, ClipboardList, FileDown, Gauge, Leaf, LogOut, Mail, MapPin, Phone, Receipt, Video, Wallet,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/Loading";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDateCabinet, formatDateHeureCabinet, formatPrice, fuseauDifferentDuCabinet, telHref } from "@/lib/format";
import { dayKey } from "@shared/cabinet-period";
import { clientDocumentStatus } from "@/lib/portal";
import { STATUS_PILL } from "@/lib/status";
import { PortalFailure, type PortalPractitioner } from "./PortalFailure";

export interface PortalData {
  client: { firstName: string; lastName: string; email: string | null };
  practitioner: PortalPractitioner & { phone: string | null; email: string | null };
  /** Sa page de réservation, si elle est en ligne. */
  bookingUrl: string | null;
  upcoming: Array<{
    id: number; startAt: number; endAt: number; status: string; categoryName: string | null;
    place: string; meetLink: string | null; payment: { label: string; dueCents: number } | null; manageUrl: string | null;
  }>;
  invoices: Array<{ id: number; docType: string; number: string; status: string; issueDate: number; dueDate: number | null; totalCents: number; dueCents: number; url: string }>;
  programmes: Array<{ id: number; title: string; startDate: string | null }>;
  questionnaires: Array<{ id: number; name: string; url: string }>;
  bilans: Array<{ id: number; name: string; score: number; label: string | null; submittedAt: number }>;
  documents: Array<{ id: number; filename: string; sizeBytes: number | null }>;
}

const DOC_NAMES: Record<string, string> = { devis: "Devis", avoir: "Avoir" };
const ROW = "flex min-h-11 items-center justify-between gap-3 py-3 text-sm";
const ROW_LINK = `${ROW} rounded-sm font-semibold text-foreground hover:text-primary`;
/** Un nom de fichier sans espace ou une adresse passent à la ligne au lieu de pousser la page. */
const NAME = "min-w-0 [overflow-wrap:anywhere]";

function Section({ icon: Icon, title, children, testid }: { icon: LucideIcon; title: string; children: ReactNode; testid: string }) {
  return (
    <section className="card-naturo [&>ul:last-child]:-mb-3" data-testid={testid}>
      <h2 className="mb-1 flex items-center gap-2 text-lg"><Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /> {title}</h2>
      {children}
    </section>
  );
}

const Detail = ({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) => (
  <p className="flex items-start gap-2 text-sm text-muted-foreground">
    <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span className={NAME}>{children}</span>
  </p>
);

export default function PortalHome() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { data, isLoading, error, refetch } = useQuery<PortalData>({ queryKey: ["/api/portal/me"] });
  const logout = useMutation({
    mutationFn: () => apiRequest("POST", "/api/portal/logout", {}),
    onSuccess: () => {
      navigate(data ? `/espace/connexion/${data.practitioner.slug}` : "/");
      queryClient.removeQueries({ queryKey: ["/api/portal/me"] });
      queryClient.removeQueries({ queryKey: ["/api/portal/programmes"] });
    },
    onError: (e: Error) => toast({ title: "Déconnexion impossible", description: e.message, variant: "destructive" }),
  });

  const name = data?.practitioner.name;
  useEffect(() => { if (name) document.title = `Mon espace cliente · ${name}`; }, [name]);

  if (isLoading) return <main className="flex min-h-screen items-center justify-center leaf-bg"><Loading label="Chargement de votre espace…" /></main>;
  if (!data) return <PortalFailure error={error} kind="session" onRetry={refetch} />;
  const { practitioner } = data;

  return (
    <div className="min-h-screen leaf-bg">
      <PractitionerHeader name={practitioner.name} photoUrl={practitioner.photoUrl} href={data.bookingUrl ?? undefined}
        action={
          <Button variant="ghost" className="h-11 w-11 px-0 sm:h-9 sm:w-auto sm:px-3" onClick={() => logout.mutate()} disabled={logout.isPending}
            aria-label="Se déconnecter" data-testid="button-portal-logout">
            <LogOut /> <span className="hidden sm:inline">Se déconnecter</span>
          </Button>
        } />
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
        <div>
          <h1 className={`text-2xl ${NAME}`}>Bonjour {data.client.firstName}</h1>
          <p className="text-muted-foreground">Votre suivi, au même endroit.</p>
        </div>

        <Section icon={CalendarDays} title="Mes rendez-vous" testid="portal-appointments">
          {data.upcoming.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Aucun rendez-vous à venir.</p>
          ) : (
            <>
              {fuseauDifferentDuCabinet() && <p className="mt-2 text-sm text-muted-foreground">Horaires en heure française (Paris).</p>}
              <ul className="divide-y">
                {data.upcoming.map((a, i) => (
                  <li key={a.id} className="space-y-1.5 py-4" data-testid={`portal-appointment-${a.id}`}>
                    <p className={`font-bold text-heading ${i === 0 ? "text-lg" : ""}`}><span className="inline-block first-letter:uppercase">{formatDateHeureCabinet(a.startAt)}</span></p>
                    <p className="text-sm text-foreground">
                      {a.categoryName || "Rendez-vous"}
                      {a.status === "pending" && <span className="text-muted-foreground">, en attente de confirmation</span>}
                    </p>
                    <Detail icon={MapPin}>{a.place}</Detail>
                    {a.meetLink && (
                      <Detail icon={Video}><a href={a.meetLink} target="_blank" rel="noreferrer" className="font-bold text-primary hover:underline">Rejoindre la visio</a></Detail>
                    )}
                    {a.payment && <Detail icon={Wallet}>{a.payment.label}</Detail>}
                    {a.manageUrl && <a href={a.manageUrl} className="inline-flex min-h-11 items-center text-sm font-bold text-primary hover:underline">Déplacer ou annuler</a>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.bookingUrl && (
            <Button asChild size="lg" variant={data.upcoming.length ? "outline" : "default"} className="mt-3 w-full sm:w-auto">
              <Link href={data.bookingUrl} data-testid="link-portal-book"><CalendarPlus /> Prendre rendez-vous</Link>
            </Button>
          )}
        </Section>

        {data.questionnaires.length > 0 && (
          <Section icon={ClipboardList} title="À remplir" testid="portal-questionnaires">
            <ul className="divide-y">
              {data.questionnaires.map((q) => (
                <li key={q.id}>
                  <a href={q.url} className={ROW_LINK}><span className={NAME}>{q.name}</span> <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /></a>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {data.programmes.length > 0 && (
          <Section icon={Leaf} title="Mes programmes" testid="portal-programmes">
            <ul className="divide-y">
              {data.programmes.map((p) => (
                <li key={p.id}>
                  <Link href={`/espace/programme/${p.id}`} className={ROW_LINK} data-testid={`link-portal-programme-${p.id}`}>
                    <span className={NAME}>
                      {p.title}
                      {p.startDate && <span className="block font-normal text-muted-foreground">{p.startDate > dayKey(Date.now()) ? "À partir du" : "Depuis le"} {formatDateCabinet(`${p.startDate}T12:00:00Z`)}</span>}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {data.bilans.length > 0 && (
          <Section icon={Gauge} title="Mes bilans" testid="portal-bilans">
            <ul className="divide-y">
              {data.bilans.map((b) => (
                <li key={b.id} className={`${ROW} flex-wrap gap-y-1`}>
                  <span className={NAME}><span className="font-semibold">{b.name}</span> <span className="block text-muted-foreground">{formatDateCabinet(b.submittedAt)}</span></span>
                  <span className={`font-bold text-heading ${NAME}`}>{b.score}/100{b.label ? `, ${b.label}` : ""}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {data.documents.length > 0 && (
          <Section icon={FileDown} title="Documents partagés" testid="portal-documents">
            <ul className="divide-y">
              {data.documents.map((d) => (
                <li key={d.id}>
                  <a href={`/api/portal/documents/${d.id}`} className={ROW_LINK}><span className={NAME}>{d.filename}</span> <FileDown className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /></a>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {data.invoices.length > 0 && (
          <Section icon={Receipt} title="Factures et devis" testid="portal-invoices">
            <ul className="divide-y">
              {data.invoices.map((i) => {
                const status = clientDocumentStatus(i);
                return (
                  <li key={i.id}>
                    <a href={i.url} target="_blank" rel="noreferrer" className={`${ROW_LINK} flex-wrap gap-y-1`}>
                      <span className={NAME}>{DOC_NAMES[i.docType] ?? "Facture"} {i.number} <span className="block font-normal text-muted-foreground">{formatDateCabinet(i.issueDate)}</span></span>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="sm:text-right">
                          <span className="font-bold tabular-nums">{formatPrice(i.totalCents)}</span>
                          {i.dueCents > 0 && i.dueCents < i.totalCents && (
                            <span className="block font-normal text-muted-foreground tabular-nums" data-testid={`text-due-${i.id}`}>reste {formatPrice(i.dueCents)}</span>
                          )}
                        </span>
                        {status && <span className={`${STATUS_PILL} ${status.className}`}>{status.label}</span>}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <PortalContact practitioner={practitioner} />
      </main>
    </div>
  );
}

/** Joindre la praticienne : l'adresse et le numéro s'ouvrent au doigt. */
export function PortalContact({ practitioner }: { practitioner: { name: string; email: string | null; phone: string | null } }) {
  const link = "inline-flex min-h-11 items-center gap-2 font-bold text-primary hover:underline";
  return (
    <section className="text-center text-sm text-muted-foreground">
      <p>Une question ? Contactez {practitioner.name}.</p>
      <div className="flex flex-wrap justify-center gap-x-5">
        {practitioner.email && <a href={`mailto:${practitioner.email}`} className={`${link} ${NAME}`}><Mail className="h-4 w-4 shrink-0" aria-hidden="true" /> {practitioner.email}</a>}
        {practitioner.phone && <a href={telHref(practitioner.phone)} className={link}><Phone className="h-4 w-4 shrink-0" aria-hidden="true" /> {practitioner.phone}</a>}
      </div>
    </section>
  );
}
