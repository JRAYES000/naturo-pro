import { Link } from "wouter";
import { CloudOff, FileQuestion, Link2Off } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PublicMessage } from "@/components/PublicMessage";
import { portalFailure } from "@/lib/portal";

export interface PortalPractitioner { name: string; slug: string; photoUrl: string | null }

interface PortalFailureProps {
  error: unknown;
  onRetry: () => unknown;
  /** Ce que la cliente ouvrait : son lien reçu par e-mail, ou sa session. */
  kind: "lien" | "session";
  /** Adresse de la praticienne lue dans le lien, quand le serveur ne peut plus la rendre. */
  slug?: string;
}

/** Espace fermé : dit pourquoi et propose toujours une suite. */
export function PortalFailure({ error, onRetry, kind, slug }: PortalFailureProps) {
  const practitioner: PortalPractitioner | undefined = (error as any)?.body?.practitioner;
  const target = practitioner?.slug ?? slug;
  const failure = portalFailure(error);
  const header = practitioner && <PractitionerHeader name={practitioner.name} photoUrl={practitioner.photoUrl} />;

  if (failure === "failed") {
    return (
      <PublicMessage icon={CloudOff} title="Votre espace ne répond pas" testid="portal-error"
        action={<Button size="lg" onClick={() => void onRetry()} data-testid="button-portal-retry">Réessayer</Button>}>
        <p>{(error as Error)?.message || "Vérifiez votre connexion, puis réessayez."}</p>
      </PublicMessage>
    );
  }
  if (failure === "missing") {
    return (
      <PublicMessage icon={FileQuestion} title="Ce programme n'est plus disponible" testid="portal-missing"
        action={<Button asChild size="lg"><Link href="/espace">Revenir à mon espace</Link></Button>}>
        <p>Votre praticienne l'a peut-être retiré ou remplacé.</p>
      </PublicMessage>
    );
  }
  return (
    <>
      {header}
      <PublicMessage icon={Link2Off} title={kind === "lien" ? "Votre lien a expiré" : "Votre session a expiré"} testid="portal-expired"
        action={target
          ? <Button asChild size="lg"><Link href={`/espace/connexion/${target}`} data-testid="link-portal-new-link">Recevoir un nouveau lien</Link></Button>
          : <Button asChild size="lg" variant="outline"><Link href="/">Revenir à l'accueil</Link></Button>}>
        <p>{kind === "lien" ? "Un lien de connexion ne sert qu'une fois, pour protéger vos données." : "Pour protéger vos données, l'accès se referme au bout d'un moment."}</p>
        {target
          ? <p>Demandez-en un nouveau : il arrive par e-mail en quelques instants.</p>
          : <p>Demandez une nouvelle invitation à votre praticienne, ou ouvrez sa page de réservation, puis « Mon espace cliente ».</p>}
      </PublicMessage>
    </>
  );
}
