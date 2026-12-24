/**
 * Espace cliente — demande d'un lien de connexion (sans mot de passe). La réponse
 * est identique que l'adresse soit connue ou non : rien ne révèle qui est cliente.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { CheckCircle2, Mail, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { PractitionerHeader } from "@/components/PractitionerHeader";
import { PublicMessage } from "@/components/PublicMessage";
import { portalFailure } from "@/lib/portal";
import { apiRequest } from "@/lib/queryClient";
import type { PortalPractitioner } from "./PortalFailure";

export default function PortalLogin() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { data: practitioner, error: unknownPractitioner } = useQuery<PortalPractitioner & { hasPublicPage: boolean }>({
    queryKey: ["/api/public/portal/practitioner", slug],
  });

  const name = practitioner?.name;
  useEffect(() => { document.title = name ? `Mon espace cliente · ${name}` : "Mon espace cliente"; }, [name]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await apiRequest("POST", "/api/public/portal/request-link", { slug, email: email.trim() });
      setSent(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // Sans ce contrôle, une adresse mal recopiée annoncerait un e-mail qui n'arrive jamais.
  if (unknownPractitioner && portalFailure(unknownPractitioner) === "missing") {
    return (
      <PublicMessage icon={UserX} title="Adresse introuvable" testid="portal-unknown"
        action={<Button asChild size="lg" variant="outline"><Link href="/">Revenir à l'accueil</Link></Button>}>
        <p>Cette adresse ne correspond à aucune praticienne. Vérifiez le lien, ou demandez-le à votre praticienne.</p>
      </PublicMessage>
    );
  }

  return (
    <div className="flex min-h-screen flex-col leaf-bg">
      {practitioner && (
        <PractitionerHeader name={practitioner.name} photoUrl={practitioner.photoUrl} href={practitioner.hasPublicPage ? `/p/${practitioner.slug}` : undefined} />
      )}
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 text-center">
            <h1 className="text-3xl">Mon espace cliente</h1>
            <p className="mt-2 text-muted-foreground">Rendez-vous, programmes, documents et factures, au même endroit.</p>
          </div>
          <div className="card-naturo">
            {sent ? (
              <div className="space-y-3 text-center" role="status" data-testid="portal-link-sent">
                <CheckCircle2 className="mx-auto h-10 w-10 text-primary" aria-hidden="true" />
                <h2 className="text-lg">Vérifiez votre boîte e-mail</h2>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  Si <strong className="text-foreground">{email.trim()}</strong> correspond à une fiche cliente, un lien de connexion vient de partir.
                </p>
                <p className="text-sm text-muted-foreground">Il est valable 30 minutes et ne sert qu'une seule fois. Pensez aux courriers indésirables.</p>
                <Button variant="outline" className="w-full" onClick={() => setSent(false)} data-testid="button-portal-change-email">
                  Changer d'adresse ou renvoyer
                </Button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <Field label="Votre adresse e-mail" help="Celle que vous avez donnée à votre praticienne." error={error}>
                  <Input id="portal-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
                    placeholder="vous@exemple.fr" data-testid="input-portal-email" />
                </Field>
                <Button type="submit" disabled={loading} size="lg" className="w-full" data-testid="button-portal-request">
                  <Mail /> {loading ? "Envoi…" : "Recevoir mon lien de connexion"}
                </Button>
              </form>
            )}
          </div>
          {practitioner?.hasPublicPage && (
            <p className="mt-4 text-center text-sm text-muted-foreground">
              Pas encore cliente ? <Link href={`/p/${practitioner.slug}`} className="inline-flex min-h-11 items-center font-bold text-primary hover:underline">Prendre rendez-vous</Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
