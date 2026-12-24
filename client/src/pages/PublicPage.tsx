import { useEffect } from "react";
import { useParams, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarOff, CloudOff, Clock, Heart, Info, Leaf, MapPin, ShieldCheck } from "lucide-react";
import { appointmentPlace, practiceAddress } from "@shared/appointment-place";
import { practitionerTitle, profileTitle, titleCase } from "@shared/display-name";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PractitionerPhoto } from "@/components/PractitionerPhoto";
import { PublicMessage } from "@/components/PublicMessage";
import { SocialLinks } from "@/components/SocialLinks";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { brandThemeVars } from "@/lib/brand-theme";
import { durationLabel, publicPrice } from "@/lib/format";
import { publicQuery } from "@/lib/public-data";
import { displayBio } from "@/lib/public-page";
import { getBaseDomain, getCurrentTenant, isOnTenantSubdomain } from "@/lib/tenant";

const VALUES = [
  { icon: Leaf, title: "Approche naturelle", text: "Solutions douces et personnalisées, à votre rythme." },
  { icon: Heart, title: "À votre écoute", text: "Un accompagnement bienveillant et sans jugement." },
  { icon: ShieldCheck, title: "Confidentialité", text: "Vos données sont protégées et restent confidentielles." },
];

const PHOTO = "h-44 w-44 text-6xl sm:h-56 sm:w-56";

function PublicPageSkeleton() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Chargement de la page">
      <div className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </div>
      </div>
      <div className="leaf-bg">
        <div className="mx-auto grid max-w-5xl grid-cols-1 items-center gap-8 px-4 py-12 sm:px-6 lg:grid-cols-[224px,1fr] lg:gap-12 lg:py-16">
          <Skeleton className="mx-auto h-44 w-44 rounded-full sm:h-56 sm:w-56" />
          <div className="space-y-3">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-24 w-full max-w-xl" />
            <Skeleton className="h-12 w-52 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PublicPage() {
  const params = useParams<{ slug?: string }>();
  // Sur un sous-domaine, le slug n'est pas dans l'adresse : le serveur le lit dans le nom de domaine.
  const onSub = isOnTenantSubdomain();
  const slug = params.slug ?? getCurrentTenant() ?? "";
  const { data, isLoading, error, refetch } = useQuery({ ...publicQuery(onSub ? "_self" : slug), enabled: onSub || !!slug });
  const naturo = data?.naturo;

  // Même titre que celui du serveur : Google garde celui d'après le JavaScript. Rien n'est écrit tant
  // que la fiche n'est pas là, le titre du serveur reste affiché.
  useEffect(() => {
    if (!naturo) return;
    document.title = profileTitle(naturo.name, naturo.city);
    return () => { document.title = "Naturo Pro"; };
  }, [naturo?.name, naturo?.city]);

  if (isLoading) return <PublicPageSkeleton />;

  if (!data || !naturo) {
    const gone = (error as { status?: number } | null)?.status === 404 || (!onSub && !slug);
    return gone ? (
      <PublicMessage
        icon={CalendarOff} title="Page introuvable" testid="public-page-error"
        action={<Button asChild size="lg" variant="outline" data-testid="link-go-home"><a href={`https://${getBaseDomain()}/naturopathes`}>Voir l'annuaire des naturopathes</a></Button>}
      >
        <p>Cette page n'existe pas ou n'est plus en ligne. Vérifiez le lien, ou demandez-le à votre praticienne.</p>
      </PublicMessage>
    ) : (
      <PublicMessage
        icon={CloudOff} title="Impossible de charger la page" testid="public-page-error"
        action={<Button size="lg" onClick={() => void refetch()} data-testid="button-retry-load">Réessayer</Button>}
      >
        <p>{(error as Error | null)?.message ?? "Vérifiez votre connexion, puis réessayez."}</p>
      </PublicMessage>
    );
  }

  const { categories } = data;
  const name = titleCase(naturo.name);
  const city = naturo.city ? titleCase(naturo.city) : null;
  const address = practiceAddress({ address: naturo.address, city });
  const bookHref = onSub ? "/book" : `/p/${naturo.slug}/book`;
  // Sans prestation, « Prendre rendez-vous » mènerait à une liste vide.
  const canBook = categories.length > 0;

  return (
    <div className="min-h-screen bg-background" style={brandThemeVars(naturo.primaryColor, naturo.accentColor)}>
      <PractitionerHeader
        name={name} photoUrl={naturo.photoUrl} className="max-w-5xl"
        action={canBook && (
          <Button asChild data-testid="cta-header-book">
            <Link href={bookHref}><span className="sm:hidden">Réserver</span><span className="hidden sm:inline">Prendre rendez-vous</span></Link>
          </Button>
        )}
      />

      <main>
        <section className="leaf-bg">
          <div className="mx-auto grid max-w-5xl grid-cols-1 items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[224px,1fr] lg:gap-12 lg:py-16">
            {naturo.photoPending
              ? <Skeleton className="mx-auto h-44 w-44 rounded-full sm:h-56 sm:w-56" />
              : <PractitionerPhoto name={name} photoUrl={naturo.photoUrl} className={`mx-auto ${PHOTO}`} />}
            <div className="min-w-0">
              <h1 className="text-3xl leading-tight text-primary [overflow-wrap:anywhere] sm:text-4xl lg:text-5xl" data-testid="text-practitioner-name">{name}</h1>
              <p className="mt-1 text-lg font-semibold">{practitionerTitle(city)}</p>
              {address && (
                <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground" data-testid="text-practitioner-location">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {address}
                </p>
              )}
              <p className="mt-5 max-w-[65ch] whitespace-pre-line leading-relaxed" data-testid="text-bio">{displayBio(naturo.bio)}</p>
              {naturo.specialties.length > 0 && (
                <ul className="mt-5 flex flex-wrap gap-2" aria-label="Spécialités">
                  {naturo.specialties.map((s) => (
                    <li key={s} className="rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold text-primary">{s}</li>
                  ))}
                </ul>
              )}
              <SocialLinks instagram={naturo.instagram} facebook={naturo.facebook} websiteUrl={naturo.websiteUrl} className="mt-5" />
              {canBook && (
                <>
                  {!naturo.newClientsAllowed && (
                    <Alert className="mt-6 max-w-xl" role="note" data-testid="alert-no-new-clients">
                      <Info className="h-4 w-4" aria-hidden="true" />
                      <AlertDescription>
                        {name} n'accepte pas de nouvelle cliente en ligne pour le moment. Déjà suivie&nbsp;? Réservez avec l'adresse e-mail qu'elle connaît.
                      </AlertDescription>
                    </Alert>
                  )}
                  <Button asChild size="lg" className="mt-6 w-full sm:w-auto" data-testid="cta-hero-book">
                    <Link href={bookHref}>Prendre rendez-vous <ArrowRight aria-hidden="true" /></Link>
                  </Button>
                  <p className="mt-2 text-sm text-muted-foreground" data-testid="text-booking-promise">
                    {naturo.requiresApproval
                      ? "Votre demande est transmise, vous recevez la réponse par e-mail sous 48 h."
                      : "Vous recevez une confirmation par e-mail dès la réservation."}
                  </p>
                </>
              )}
            </div>
          </div>
        </section>

        <section className="py-12 lg:py-16">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <h2 className="mb-6 text-2xl text-heading sm:text-3xl">Prestations</h2>
            {categories.length === 0 ? (
              <div className="card-naturo py-10 text-center" data-testid="text-no-services">
                <p className="font-bold text-heading">La réservation en ligne n'est pas encore ouverte</p>
                <p className="mt-1 text-sm text-muted-foreground">Revenez un peu plus tard.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                {categories.map((c) => (
                  <div key={c.id} className="card-naturo flex flex-col" data-testid={`service-${c.id}`}>
                    <h3 className="text-lg leading-snug sm:text-xl">{c.name}</h3>
                    {c.description && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{c.description}</p>}
                    <ul className="mb-5 mt-4 space-y-1.5 text-sm">
                      <li className="flex items-center gap-2"><Clock className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> {durationLabel(c.durationMinutes)}</li>
                      <li className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> {appointmentPlace(c.location, { address: naturo.address, city }).label}</li>
                    </ul>
                    <div className="mt-auto flex items-center justify-between gap-3">
                      <strong className="text-lg text-primary">{publicPrice(c.priceCents)}</strong>
                      <Button asChild variant="outline" data-testid={`button-book-${c.id}`}>
                        <Link href={`${bookHref}/${c.id}`} aria-label={`Réserver : ${c.name}`}>Réserver <ArrowRight aria-hidden="true" /></Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="bg-secondary/40 py-10 lg:py-14">
          <ul className="mx-auto grid max-w-5xl grid-cols-1 gap-6 px-4 sm:grid-cols-3 sm:gap-8 sm:px-6">
            {VALUES.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <Icon className="mb-2 h-6 w-6 text-primary" aria-hidden="true" />
                <h3 className="text-base">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        {canBook && (
          <section className="mx-auto max-w-3xl px-4 py-12 text-center sm:px-6 lg:py-16">
            <h2 className="text-2xl text-heading sm:text-3xl">Prendre rendez-vous avec {name}</h2>
            <p className="mb-6 mt-2 text-muted-foreground">Choisissez une prestation, puis un créneau libre dans son agenda.</p>
            <Button asChild size="lg" className="w-full sm:w-auto" data-testid="cta-final-book">
              <Link href={bookHref}>Prendre rendez-vous <ArrowRight aria-hidden="true" /></Link>
            </Button>
          </section>
        )}
      </main>

      <footer className="border-t border-border py-6 sm:py-8">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 px-4 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <span>© {new Date().getFullYear()} {name}</span>
          <a href={`/#/espace/connexion/${naturo.slug}`} className="inline-flex items-center font-bold text-primary tactile:min-h-11" data-testid="link-client-portal">
            Mon espace cliente
          </a>
          {/* Adresse absolue : sur un sous-domaine, « / » est la page de la praticienne. */}
          <span>Page propulsée par <a href={`https://${getBaseDomain()}/`} className="font-bold text-primary">Naturo Pro</a></span>
        </div>
      </footer>
    </div>
  );
}
