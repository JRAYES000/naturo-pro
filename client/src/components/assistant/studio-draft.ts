import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import type { CarouselDeck } from "@/lib/slide-canvas";
import type { ContentFormat, StudioChannel } from "@/lib/studio-content";

export type TopicType = "client_theme" | "theme" | "libre";
export interface ContentMeta { channel: StudioChannel; format: ContentFormat; topic: string }

/** Contenu affiché à droite, avec ses visuels. */
interface Result {
  text: string;
  /** Canal, format et sujet de ce contenu : les réglages peuvent changer ensuite. */
  meta: ContentMeta | null;
  /** Fiche de « Mes contenus » qui le porte : enregistrer de nouveau la met à jour. */
  postId: number | null;
  /** Le contenu affiché est identique à la fiche. */
  saved: boolean;
  deck: CarouselDeck | null;
  /** Texte dont les visuels sont tirés : s'il diffère de `text`, ils sont périmés. */
  deckSource: string | null;
  background: string | null;
}

export interface StudioDraft extends Result {
  channel: StudioChannel;
  format: ContentFormat;
  topic: string;
  topicType: TopicType;
  previous: (Result & { rewrite: boolean }) | null;
}

export const EMPTY_RESULT: Result = { text: "", meta: null, postId: null, saved: false, deck: null, deckSource: null, background: null };
const EMPTY: StudioDraft = { ...EMPTY_RESULT, channel: "instagram", format: "carrousel", topic: "", topicType: "theme", previous: null };

// Gardé dans le cache des requêtes : le contenu survit à un passage par l'agenda, et une rédaction
// en cours continue de s'y écrire. Rien n'est enregistré, un rechargement de la page l'efface.
const KEY = ["studio-draft"];
queryClient.setQueryDefaults(KEY, { gcTime: Infinity, staleTime: Infinity });

export const readDraft = (): StudioDraft => queryClient.getQueryData<StudioDraft>(KEY) ?? EMPTY;
export const patchDraft = (patch: Partial<StudioDraft>): void => {
  queryClient.setQueryData<StudioDraft>(KEY, { ...readDraft(), ...patch });
};
export const useStudioDraft = (): StudioDraft => useQuery<StudioDraft>({ queryKey: KEY, queryFn: readDraft, initialData: readDraft }).data;

/** Contenu affiché, à garder pour « Version précédente ». */
export function snapshot(rewrite: boolean): StudioDraft["previous"] {
  const { text, meta, postId, saved, deck, deckSource, background } = readDraft();
  return text ? { text, meta, postId, saved, deck, deckSource, background, rewrite } : null;
}
