/**
 * server/routes/anamnese-prompt.test.ts — action 15 (Lot 2)
 *
 * buildProgrammePrompt est la seule pièce déterministe de la génération IA :
 * on verrouille que les réponses sont libellées par leur question, que les
 * réponses vides disparaissent, et que le cadre de sortie (sections markdown,
 * pas de prescription) est bien dans la consigne.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildProgrammePrompt, clientHealthLines, mapAnswersToClientFields } from "./anamnese";
import { detectClientRisks } from "@shared/solutions";

const questions = [
  { id: "q1", label: "Motif principal" },
  { id: "q2", label: "Sommeil" },
  { id: "q3", label: "Stress" },
];

test("buildProgrammePrompt — réponses libellées par la question", () => {
  const p = buildProgrammePrompt({
    templateName: "Bilan de vitalité",
    questions,
    answers: { q1: "Fatigue", q2: ["Réveils nocturnes", "6h/nuit"], q3: 7 },
    clientFirstName: "Marie",
  });
  assert.ok(p.includes("Bilan de vitalité"));
  assert.ok(p.includes("pour Marie"));
  assert.ok(p.includes("- Motif principal : Fatigue"));
  assert.ok(p.includes("- Sommeil : Réveils nocturnes, 6h/nuit"));
  assert.ok(p.includes("- Stress : 7"));
});

test("buildProgrammePrompt — réponses vides omises, réponse orpheline gardée", () => {
  const p = buildProgrammePrompt({
    templateName: "T",
    questions,
    answers: { q1: "", q2: [], mystere: "valeur" },
  });
  assert.ok(!p.includes("Motif principal :"));
  assert.ok(!p.includes("Sommeil :"));
  assert.ok(p.includes("- Question supprimée du modèle : valeur"));
});

test("buildProgrammePrompt — cadre de sortie présent (sections markdown, pas de prescription)", () => {
  const p = buildProgrammePrompt({ templateName: "T", questions: [], answers: { x: "y" } });
  assert.ok(p.includes("## "));
  assert.ok(/pas de prescription/i.test(p));
  assert.ok(/4 à 6 sections/i.test(p));
});

test("buildProgrammePrompt — allergies, antécédents et traitements de la fiche partent à l'IA, pas le pense-bête", () => {
  const fiche = {
    dateOfBirth: "1980-01-01", allergies: "Astéracées", antecedents: null, currentTreatments: "Xarelto 20 mg",
    penseBete: "Paie toujours en retard",
  };
  const p = buildProgrammePrompt({ templateName: "T", questions, answers: { q1: "Fatigue" }, clientHealth: clientHealthLines(fiche) });
  assert.match(p, /Allergies : Astéracées/);
  assert.match(p, /Traitements en cours : Xarelto 20 mg/);
  assert.match(p, /Antécédents : non renseignés/);
  assert.match(p, /Âge : \d+ ans/);
  assert.ok(!p.includes("retard"));
});

test("mapAnswersToClientFields — chaque réponse va dans son champ, le reste est signalé", () => {
  const questions = [
    { id: "all", label: "Avez-vous des allergies ou intolérances connues ?" },
    { id: "ant", label: "Quels sont vos antécédents médicaux personnels et familiaux ? Suivez-vous un traitement ou prenez-vous des compléments actuellement ?" },
    { id: "med", label: "Prenez-vous des médicaments ou compléments ?" },
    { id: "hor", label: "Suivez-vous un traitement hormonal ?" },
    { id: "gro", label: "Où en êtes-vous dans votre vie hormonale (contraception, grossesse, allaitement, périménopause) ?" },
    { id: "som", label: "Comment est votre sommeil ?" },
    { id: "com", label: "Quels compléments\nprenez-vous ?" },
    { id: "div", label: "Comment m'avez-vous connue ?" },
  ];
  const mapped = mapAnswersToClientFields(questions, {
    all: ["chats", "acariens"], ant: "Hypothyroïdie traitée", med: "Zoloft 50 mg", hor: "Non", gro: "Périménopause",
    som: "Réveils fréquents", com: "Magnésium", div: "Par une amie", perdue: "Ancienne réponse",
  });
  assert.match(mapped.allergies!, /→ chats, acariens/);
  assert.match(mapped.antecedents!, /→ Hypothyroïdie traitée[\s\S]*→ Périménopause/);
  assert.match(mapped.currentTreatments!, /→ Zoloft 50 mg[\s\S]*→ Non/);
  assert.match(mapped.lifestyleNotes!, /→ Réveils fréquents[\s\S]*Quels compléments prenez-vous \?\n→ Magnésium/);
  assert.deepEqual(mapped.skipped.map((s) => s.id), ["div", "perdue"]);
});

test("mapAnswersToClientFields — « Êtes-vous enceinte ? » rejoint la fiche, où les alertes la lisent", () => {
  const { antecedents, skipped } = mapAnswersToClientFields([{ id: "e", label: "Êtes-vous enceinte ou allaitante ?" }], { e: "Oui" });
  assert.deepEqual(skipped, []);
  assert.deepEqual(detectClientRisks({ antecedents }).map((r) => r.key).sort(), ["allaitement", "grossesse"]);
});

test("mapAnswersToClientFields — réponses vides ignorées", () => {
  assert.deepEqual(
    mapAnswersToClientFields([{ id: "a", label: "Allergies ?" }], { a: "" }),
    { allergies: null, antecedents: null, currentTreatments: null, lifestyleNotes: null, skipped: [] },
  );
});
