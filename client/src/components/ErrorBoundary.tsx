import { Component, type ReactNode } from "react";
import { useLocation } from "wouter";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Fichier absent après une mise en ligne : seule la nouvelle version de la page peut l'ouvrir. */
const MISSING_CODE = /dynamically imported module|preload CSS|module script failed/i;

class Boundary extends Component<{ route: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(previous: { route: string }) {
    if (this.state.error && previous.route !== this.props.route) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const missingCode = MISSING_CODE.test(error.message);
    const [title, advice] =
      missingCode && !navigator.onLine ? ["Connexion au serveur impossible", "Vérifiez votre réseau, puis rechargez la page."]
      : missingCode ? ["Une nouvelle version est en ligne", "Rechargez la page pour continuer."]
      : ["Cette page n'a pas pu s'afficher", "Ce que vous avez déjà enregistré n'est pas touché. Rechargez la page pour réessayer."];
    const home = this.props.route.startsWith("/app") ? "/#/app" : "/";
    return (
      <div className="min-h-screen flex items-center justify-center leaf-bg px-4 py-10">
        <div className="card-naturo w-full max-w-md" role="alert" data-testid="text-page-error">
          <h1 className="text-2xl mb-2">{title}</h1>
          <p className="text-muted-foreground mb-6">{advice}</p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={() => window.location.reload()} data-testid="button-reload-page">
              <RefreshCw /> Recharger la page
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={home} onClick={() => window.setTimeout(() => window.location.reload(), 0)}>
                {home === "/" ? "Revenir à l'accueil" : "Tableau de bord"}
              </a>
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

/** Une erreur d'affichage reste dans la page fautive : changer d'écran remet l'application en route. */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const [route] = useLocation();
  return <Boundary route={route}>{children}</Boundary>;
}
