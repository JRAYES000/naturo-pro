import { useQuery } from "@tanstack/react-query";
import { Notice } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";

interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
}

export function useGoogleStatus() {
  return useQuery<GoogleStatus>({
    queryKey: ["/api/google/status"],
    queryFn: async () => (await apiRequest("GET", "/api/google/status")).json(),
    staleTime: 60_000,
  });
}

/** Google absent : ce qui ne se fait plus tout seul, et de quoi le relier. Rien si le serveur ne le propose pas. */
export function GoogleStatusBanner() {
  const { data } = useGoogleStatus();
  if (!data || !data.configured || data.connected) return null;
  return (
    <Notice
      className="mb-4"
      tone="warning"
      title="Google Agenda n'est pas connecté"
      testid="banner-google-status"
      action={
        <Button size="sm" variant="outline" className="bg-card text-foreground" onClick={() => { window.location.href = "/api/auth/google"; }} data-testid="button-google-reconnect">
          Connecter Google
        </Button>
      }
    >
      Vos rendez-vous ne vont pas dans Google Agenda, et les liens Google Meet ne se créent pas tout seuls.
    </Notice>
  );
}
