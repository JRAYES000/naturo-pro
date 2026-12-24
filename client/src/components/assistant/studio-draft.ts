import { useSyncExternalStore } from "react";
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

// Gardé hors du composant : le contenu survit à un passage par l'agenda, et une rédaction en cours
// continue de s'y écrire. Rien n'est enregistré : un rechargement l'efface, comme un changement de
// compte (`auth.tsx` recharge alors la page). Pas dans le cache des requêtes, qui prévient les
// composants après coup : une frappe rapide y perdait des lettres.
let draft = EMPTY;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const readDraft = (): StudioDraft => draft;
export const patchDraft = (patch: Partial<StudioDraft>): void => {
  draft = { ...draft, ...patch };
  listeners.forEach((l) => l());
};
export const useStudioDraft = (): StudioDraft => useSyncExternalStore(subscribe, readDraft);

/** Le contenu et ses visuels, sans les réglages du formulaire. */
export const resultOf = ({ text, meta, postId, saved, deck, deckSource, background }: StudioDraft): Result =>
  ({ text, meta, postId, saved, deck, deckSource, background });

/** Contenu affiché, à garder pour « Version précédente ». */
export const snapshot = (rewrite: boolean): StudioDraft["previous"] => (draft.text ? { ...resultOf(draft), rewrite } : null);
