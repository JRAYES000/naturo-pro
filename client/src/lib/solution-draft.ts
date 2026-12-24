/** Fiche solution en cours de saisie, et complément proposé par l'IA sans écraser ce que la praticienne a écrit. */
import type { Safety, SafetyKey } from "@shared/solutions";

const AI_TEXTS = ["properties", "usageNotes", "contraindications", "form", "cureDuration"] as const;
export type AiProposal = Record<(typeof AI_TEXTS)[number], string> & { safety: Safety };

export interface AiFilled { texts: Partial<AiProposal>; safety: Safety }
export const NOTHING_FILLED: AiFilled = { texts: {}, safety: {} };

/**
 * Complète les champs vides, et ceux que l'IA avait remplis et que personne n'a retouchés depuis.
 * Précautions : la plus sévère des deux gagne, une contre-indication saisie n'est jamais abaissée.
 */
export function mergeAiDraft<T extends AiProposal>(current: T, proposal: AiProposal, previous: AiFilled = NOTHING_FILLED): { draft: T; filled: AiFilled } {
  const draft: T = { ...current, safety: { ...current.safety } };
  const filled: AiFilled = { texts: {}, safety: {} };
  for (const k of AI_TEXTS) {
    const mine = current[k].trim() && current[k] !== previous.texts[k];
    if (mine || !proposal[k]) continue;
    draft[k] = proposal[k];
    filled.texts[k] = proposal[k];
  }
  for (const k of Object.keys(previous.safety) as SafetyKey[]) {
    if (draft.safety[k] === previous.safety[k]) delete draft.safety[k];
  }
  for (const [k, level] of Object.entries(proposal.safety) as [SafetyKey, Safety[SafetyKey]][]) {
    if (draft.safety[k] === "ci" || draft.safety[k] === level) continue;
    draft.safety[k] = level;
    filled.safety[k] = level;
  }
  return { draft, filled };
}
