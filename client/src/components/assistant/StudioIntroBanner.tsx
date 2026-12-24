import { useState } from "react";
import { Sparkles } from "lucide-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

/**
 * Bandeau d'onboarding « première fois » du Studio contenu.
 * S'affiche tant que `introSeen` est faux (flag backend `studioIntroSeenAt`).
 * « J'ai compris » → POST /api/content/intro-seen → disparaît définitivement.
 * Réutilise la requête ["/api/content/profile"] déjà câblée (cache partagé).
 */
export function StudioIntroBanner() {
  const { toast } = useToast();
  const [dismissed, setDismissed] = useState(false);
  const { data } = useQuery<{ introSeen: boolean }>({ queryKey: ["/api/content/profile"] });
  const seenMut = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/content/intro-seen"),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["/api/content/profile"] }); },
    onError: (e: Error) => {
      setDismissed(false);
      toast({ title: "L'introduction n'a pas pu être fermée", description: e.message, variant: "destructive" });
    },
  });

  if (dismissed || !data || data.introSeen) return null;

  return (
    <div className="mb-4 flex items-start gap-3 rounded-lg border border-primary/20 bg-secondary/40 p-4" data-testid="studio-intro-banner">
      <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="mb-1 font-bold text-heading">Bienvenue dans votre Studio contenu</p>
        <p className="text-sm text-muted-foreground">
          Créez des posts Instagram et Facebook pour attirer des clientes : choisissez un sujet, puis le format, et générez.
          Votre lien de réservation est déjà inséré, et tout est écrit{" "}
          <strong className="text-foreground">dans votre voix, sans jamais d'allégation médicale</strong>. Vous relisez et vous publiez vous-même.
        </p>
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          disabled={seenMut.isPending}
          onClick={() => { setDismissed(true); seenMut.mutate(); }}
          data-testid="button-studio-intro-dismiss"
        >
          J'ai compris
        </Button>
      </div>
    </div>
  );
}
