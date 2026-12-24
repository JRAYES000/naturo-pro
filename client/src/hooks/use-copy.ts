import { useToast } from "@/hooks/use-toast";
import { tenantPathUrl } from "@/lib/tenant";

/** Copie un texte et le dit. Presse-papiers refusé : le texte s'affiche, à copier à la main. */
export function useCopy() {
  const { toast } = useToast();
  return async (text: string, title = "Copié", description?: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title, description, variant: "success" });
      return true;
    } catch {
      toast({ title: "Copie impossible, voici le texte", description: text, variant: "destructive" });
      return false;
    }
  };
}

/** « Copier mon lien de réservation », le même partout dans l'application. */
export function useCopyBookingLink(slug: string | null | undefined) {
  const copy = useCopy();
  return slug
    ? () => copy(tenantPathUrl(slug), "Lien de réservation copié", "Collez-le dans un message ou sur vos réseaux.")
    : undefined;
}
