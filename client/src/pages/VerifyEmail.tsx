import { useEffect, useState } from "react";
import { Link, useParams, useLocation } from "wouter";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";

/** `error` : le lien est mort. `failed` : la vérification n'a pas abouti, le même lien peut encore servir. */
type Status = "loading" | "success" | "already" | "error" | "failed";

const TITLES: Record<Status, string> = {
  loading: "Vérification en cours…",
  success: "Adresse confirmée",
  already: "Votre adresse est déjà confirmée",
  error: "Ce lien n'est plus valable",
  failed: "Vérification impossible",
};

export default function VerifyEmail() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [, navigate] = useLocation();
  const { user, refetch } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [resending, setResending] = useState(false);

  useEffect(() => { document.title = "Confirmation de l'adresse · Naturo Pro"; }, []);
  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!token) {
        setStatus("error");
        return;
      }
      try {
        const r = await (await apiRequest("POST", `/api/auth/verify-email/${encodeURIComponent(token)}`)).json();
        if (cancelled) return;
        await queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
        await refetch();
        setStatus(r.alreadyVerified ? "already" : "success");
      } catch (e: any) {
        if (cancelled) return;
        if ([400, 404, 410].includes(e?.status)) return setStatus("error");
        setErrorMessage(e?.message || "Réessayez dans un instant.");
        setStatus("failed");
      }
    }
    run();
    return () => { cancelled = true; };
  }, [token]);

  async function resend() {
    setResending(true);
    try {
      const r = await (await apiRequest("POST", "/api/auth/resend-verification")).json();
      if (r.alreadyVerified) {
        await refetch();
        setStatus("already");
        return;
      }
      toast({ title: "E-mail envoyé", description: "Un nouveau lien vient de partir. Pensez aux indésirables." });
    } catch (e: any) {
      toast({ title: "E-mail non envoyé", description: e?.message || "Réessayez dans quelques minutes.", variant: "destructive" });
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="min-h-screen leaf-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="mb-6 inline-flex items-center tactile:min-h-11"><Logo /></Link>
        </div>
        <div className="card-naturo text-center">
          {status === "loading" && (
            <>
              <Loader2 className="h-12 w-12 mx-auto mb-4 animate-spin text-primary" aria-hidden="true" />
              <h1 className="mb-2 text-2xl">{TITLES.loading}</h1>
              <p className="text-muted-foreground">Nous validons votre lien.</p>
            </>
          )}
          {(status === "success" || status === "already") && (
            <>
              <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-primary" aria-hidden="true" />
              <h1 className="mb-2 text-2xl">{TITLES[status]}</h1>
              <p className="mb-6 text-muted-foreground">{status === "already" ? "Vous n'avez rien d'autre à faire." : "Merci. Votre compte est complet."}</p>
              <Button
                onClick={() => navigate("/app")}
                size="lg" className="w-full"
                data-testid="button-goto-dashboard"
              >
                {user ? "Ouvrir mon espace" : "Se connecter"}
              </Button>
            </>
          )}
          {status === "failed" && (
            <>
              <AlertCircle className="h-12 w-12 mx-auto mb-4 text-destructive" aria-hidden="true" />
              <h1 className="mb-2 text-2xl">{TITLES.failed}</h1>
              <p className="mb-6 text-muted-foreground">{errorMessage}</p>
              <Button onClick={() => window.location.reload()} size="lg" className="w-full" data-testid="button-retry-verification">Réessayer</Button>
            </>
          )}
          {status === "error" && (
            <>
              <AlertCircle className="h-12 w-12 mx-auto mb-4 text-destructive" aria-hidden="true" />
              <h1 className="mb-2 text-2xl">{TITLES.error}</h1>
              <p className="mb-6 text-muted-foreground">
                Il est incomplet, expiré ou remplacé par un lien plus récent.
                {!user && " Connectez-vous, puis touchez « Renvoyer le lien » en haut de votre espace."}
              </p>
              {user ? (
                <Button onClick={resend} disabled={resending} size="lg" className="w-full" data-testid="button-resend-verification">
                  {resending ? "Envoi…" : "Recevoir un nouveau lien"}
                </Button>
              ) : (
                <Button asChild size="lg" className="w-full">
                  <Link href="/login" data-testid="button-resend-verification">Se connecter</Link>
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
