import { useState } from "react";
import { Sparkles } from "lucide-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Notice } from "@/components/Notice";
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
    <Notice
      icon={Sparkles}
      title="Bienvenue dans votre Studio contenu"
      className="mb-4"
      testid="studio-intro-banner"
      action={
        <Button variant="outline" disabled={seenMut.isPending} onClick={() => { setDismissed(true); seenMut.mutate(); }} data-testid="button-studio-intro-dismiss">
          J'ai compris
        </Button>
      }
    >
      Choisissez un sujet, puis le format, et générez. Votre lien de réservation est déjà inséré, et tout est écrit{" "}
      <strong>dans votre voix, sans jamais d'allégation médicale</strong>. Vous relisez et vous publiez vous-même.
    </Notice>
  );
}
