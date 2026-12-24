import { Link } from "wouter";
import { AlertTriangle, ArrowLeft, Calendar, CalendarCog, CalendarPlus, Check, Clock, Mail, MapPin, User } from "lucide-react";
import { appointmentPlace } from "@shared/appointment-place";
import { Button } from "@/components/ui/button";
import { durationLabel, formatHeureCabinet, formatJourCabinet, publicPrice } from "@/lib/format";

interface BookingConfirmationProps {
  confirmed: {
    when: Date;
    cat: { name: string; durationMinutes: number; priceCents: number; location: string | null; description?: string | null };
    /** Lieu enregistré sur le rendez-vous : l'adresse de la cliente à domicile. */
    location?: string | null;
  };
  naturo: { name: string; address?: string | null; city?: string | null };
  email: string;
  backHref: string;
  /** Le serveur dit si un e-mail peut vraiment partir. */
  emailConfigured?: boolean;
  /** Demande soumise à validation de la praticienne (pas encore confirmée). */
  pending?: boolean;
  /** Page de gestion du rendez-vous, utile surtout quand aucun e-mail ne part. */
  manageUrl?: string | null;
}

export function BookingConfirmation({ confirmed, naturo, email, backHref, emailConfigured, pending, manageUrl }: BookingConfirmationProps) {
  const { when, cat } = confirmed;
  const place = appointmentPlace(confirmed.location || cat.location, naturo);
  const token = manageUrl?.split("/").pop();

  return (
    <div className="mx-auto max-w-md py-6 text-center sm:py-8" data-testid="booking-confirmation">
      <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Check className="h-8 w-8" strokeWidth={3} aria-hidden="true" />
      </div>

      <h1 id="booking-step-title" tabIndex={-1} className="mb-3 text-3xl text-heading outline-none" data-testid="text-confirmation-title">
        {pending ? <>Demande envoyée&nbsp;!</> : <>C'est confirmé&nbsp;!</>}
      </h1>
      <p className="mb-2 text-muted-foreground">
        {pending
          ? <><strong className="text-foreground">{naturo.name}</strong> valide chaque demande et vous répond sous 48&nbsp;h. En attendant, ce créneau est retenu pour vous.</>
          : <>Votre rendez-vous avec <strong className="text-foreground">{naturo.name}</strong> est enregistré.</>}
      </p>
      {emailConfigured === false ? (
        <p className="mb-8 text-sm text-foreground" data-testid="text-confirmation-no-email">
          <AlertTriangle className="mr-1.5 inline-block h-4 w-4 align-[-3px] text-destructive" aria-hidden="true" />
          Notez la date et l'heure : vous ne recevrez <strong>pas</strong> d'e-mail de confirmation.
        </p>
      ) : (
        <p className="mb-8 text-sm text-muted-foreground">
          <Mail className="mr-1.5 inline-block h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
          {pending ? "Un récapitulatif de votre demande vous a été envoyé à " : "Une confirmation vous a été envoyée par e-mail à "}
          <strong className="text-foreground [overflow-wrap:anywhere]" data-testid="text-confirmation-email">{email}</strong>.
        </p>
      )}

      <div className="card-naturo mb-6 text-left" data-testid="card-booking-recap">
        <h2 className="text-lg" data-testid="text-recap-service">{cat.name}</h2>
        {cat.description && <p className="mt-1 text-sm text-muted-foreground">{cat.description}</p>}
        <ul className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
          <li className="flex gap-3">
            <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>
              <strong className="block first-letter:uppercase" data-testid="text-recap-day">{formatJourCabinet(when)}</strong>
              <span data-testid="text-recap-time">à {formatHeureCabinet(when)}</span>
            </span>
          </li>
          <li className="flex gap-3">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span data-testid="text-recap-duration">{durationLabel(cat.durationMinutes)}</span>
          </li>
          <li className="flex gap-3">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span data-testid={place.kind === "cabinet" ? "text-recap-address" : "text-recap-location"}>{place.label}</span>
          </li>
          <li className="flex gap-3">
            <User className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span data-testid="text-recap-practitioner">{naturo.name}</span>
          </li>
        </ul>
        <p className="mt-4 flex items-baseline justify-between border-t border-border pt-4 text-sm">
          Tarif <strong className="text-base" data-testid="text-recap-price">{publicPrice(cat.priceCents)}</strong>
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {manageUrl && (
          <Button asChild size="lg" data-testid="link-manage-booking">
            <a href={manageUrl}><CalendarCog aria-hidden="true" /> Déplacer ou annuler ce rendez-vous</a>
          </Button>
        )}
        {token && !pending && (
          <Button asChild size="lg" variant="outline" data-testid="link-add-to-calendar">
            <a href={`/api/public/manage/${token}/rendez-vous.ics`}><CalendarPlus aria-hidden="true" /> Ajouter à mon agenda</a>
          </Button>
        )}
        <Button asChild size="lg" variant="ghost" data-testid="button-back-public">
          <Link href={backHref}><ArrowLeft aria-hidden="true" /> Revenir à la page de {naturo.name}</Link>
        </Button>
      </div>
    </div>
  );
}
