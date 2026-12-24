import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  const [route] = useLocation();
  const inApp = route.startsWith("/app") || route.startsWith("/admin");
  useEffect(() => { document.title = "Page introuvable · Naturo Pro"; }, [route]);
  return (
    <main className="min-h-screen w-full flex items-center justify-center leaf-bg px-4 py-10">
      <div className="max-w-md text-center">
        <Logo className="mb-10 justify-center" />
        <h1 className="text-3xl mb-3">Page introuvable</h1>
        <p className="text-muted-foreground mb-8">
          Cette adresse ne mène à aucune page. Le lien est peut-être incomplet, ou la page a été retirée.
        </p>
        <Button asChild size="lg">
          <Link href={inApp ? "/app" : "/"}>{inApp ? "Tableau de bord" : "Revenir à l'accueil"}</Link>
        </Button>
      </div>
    </main>
  );
}
