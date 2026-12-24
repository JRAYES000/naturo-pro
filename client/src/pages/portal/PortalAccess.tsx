/**
 * Espace cliente — ouverture du lien reçu par e-mail : échange du jeton à usage
 * unique contre la session (cookie), puis arrivée sur l'espace.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Loader2 } from "lucide-react";
import { PublicMessage } from "@/components/PublicMessage";
import { portalFailure } from "@/lib/portal";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { PortalFailure } from "./PortalFailure";

export default function PortalAccess() {
  const { slug, token = "" } = useParams<{ slug?: string; token: string }>();
  const [, navigate] = useLocation();
  const [error, setError] = useState<unknown>(null);
  const done = useRef(false);

  const open = useCallback(async () => {
    setError(null);
    try {
      await apiRequest("POST", "/api/public/portal/exchange", { token });
    } catch (e) {
      // Lien rouvert depuis le même appareil : la session qu'il a ouverte est peut-être encore bonne.
      const stillOpen = portalFailure(e) === "expired" && await apiRequest("GET", "/api/portal/me").then(() => true, () => false);
      if (!stillOpen) return setError(e);
    }
    queryClient.removeQueries({ queryKey: ["/api/portal/me"] });
    navigate("/espace", { replace: true });
  }, [token, navigate]);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void open();
  }, [open]);

  if (error) return <PortalFailure error={error} kind="lien" slug={slug} onRetry={open} />;
  return (
    <PublicMessage title="Ouverture de votre espace" testid="portal-access">
      <p className="flex items-center justify-center gap-2" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Un instant…</p>
    </PublicMessage>
  );
}
