import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeAiDraft, type AiProposal } from "./solution-draft";

const vide: AiProposal = { properties: "", usageNotes: "", contraindications: "", form: "", cureDuration: "", safety: {} };
const ia: AiProposal = { ...vide, properties: "Calmante", contraindications: "Grossesse", safety: { grossesse: "prudence", enfant: "ci" } };

test("les textes saisis sont conservés, seuls les champs vides se complètent", () => {
  const { draft } = mergeAiDraft({ ...vide, contraindications: "Mes précautions" }, ia);
  assert.equal(draft.contraindications, "Mes précautions");
  assert.equal(draft.properties, "Calmante");
});

test("une contre-indication saisie n'est jamais abaissée, une prudence peut devenir une contre-indication", () => {
  const { draft } = mergeAiDraft({ ...vide, safety: { grossesse: "ci", enfant: "prudence", thyroide: "prudence" } }, ia);
  assert.deepEqual(draft.safety, { grossesse: "ci", enfant: "ci", thyroide: "prudence" });
});

test("relancer après un changement de nom remplace la première proposition, sauf ce qui a été retouché", () => {
  const premier = mergeAiDraft(vide, ia);
  const retouche = { ...premier.draft, contraindications: "Grossesse et allaitement" };
  const { draft } = mergeAiDraft(retouche, { ...vide, properties: "Tonique", contraindications: "Enfant", safety: { cardio: "prudence" } }, premier.filled);
  assert.equal(draft.properties, "Tonique");
  assert.equal(draft.contraindications, "Grossesse et allaitement");
  assert.deepEqual(draft.safety, { cardio: "prudence" });
});
