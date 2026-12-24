import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answerRows, cleanQuestions, findMissingRequiredAnswers, parseAnswers, parseQuestions, questionsOfResponse,
  templateProblem, usableDraft, DELETED_QUESTION_LABEL, type DraftQuestion, type Question,
} from "./questionnaire";

const texte = (id: string, label = "Votre sommeil ?"): Question => ({ id, label, type: "text" });

test("une réponse reçue garde ses questions d'origine quand le modèle change", () => {
  const modele = { questions: JSON.stringify([texte("q1", "Êtes-vous non-fumeuse ?")]) };
  const figee = { questionsSnapshot: JSON.stringify([texte("q1", "Fumez-vous ?")]) };
  assert.equal(questionsOfResponse(figee, modele)[0].label, "Fumez-vous ?");
  // Réponse d'avant la copie : le modèle actuel sert de repli.
  assert.equal(questionsOfResponse({ questionsSnapshot: null }, modele)[0].label, "Êtes-vous non-fumeuse ?");
  assert.deepEqual(questionsOfResponse({}, undefined), []);
});

test("la réponse à une question supprimée reste visible", () => {
  const rows = answerRows([texte("q1")], { q1: "Bon", disparue: "Pollen", vide: "" });
  assert.deepEqual(rows.map((r) => [r.label, r.answer]), [["Votre sommeil ?", "Bon"], [DELETED_QUESTION_LABEL, "Pollen"]]);
});

test("lecture tolérante de ce qui est en base", () => {
  assert.deepEqual(parseQuestions("pas du json"), []);
  assert.deepEqual(parseQuestions('{"a":1}'), []);
  assert.deepEqual(parseAnswers("[1]"), {});
  assert.deepEqual(parseAnswers(null), {});
});

test("une question à choix sans aucun choix ne bloque jamais l'envoi", () => {
  const q = { id: "q1", required: true, type: "multi", options: [] as string[] };
  assert.deepEqual(findMissingRequiredAnswers([q], {}), []);
  assert.deepEqual(findMissingRequiredAnswers([{ ...q, options: ["Oui"] }], {}), ["q1"]);
  assert.deepEqual(findMissingRequiredAnswers([{ id: "q2", required: true }], { q2: "   " }), ["q2"]);
});

test("à l'enregistrement, le choix tapé sans « + » est gardé et les restes d'un autre type partent", () => {
  const drafts: DraftQuestion[] = [
    { id: "a", label: " Sommeil ", type: "choice", options: ["Bon"], pendingOption: " Mauvais " },
    { id: "b", label: "Énergie", type: "scale", options: ["Bon"], reverse: true },
    { id: "c", label: "Motif", type: "text", options: ["Bon"], reverse: true, pendingOption: "x" },
  ];
  assert.deepEqual(cleanQuestions(drafts), [
    { id: "a", label: "Sommeil", type: "choice", options: ["Bon", "Mauvais"] },
    { id: "b", label: "Énergie", type: "scale", reverse: true },
    { id: "c", label: "Motif", type: "text" },
  ]);
});

test("un modèle inutilisable est refusé, avec le numéro de la question ou du palier", () => {
  const bon = { name: "Bilan", questions: [texte("a")] };
  assert.equal(templateProblem(bon), null);
  assert.equal(templateProblem({ ...bon, name: " " })?.field, "name");
  assert.equal(templateProblem({ ...bon, questions: [] })?.field, "questions");
  assert.match(templateProblem({ ...bon, questions: [texte("a"), texte("b", " ")] })!.message, /question 2 /);
  assert.deepEqual(
    templateProblem({ questions: [{ id: "a", label: "Sommeil", type: "choice", options: ["Bon"] }] })?.field,
    "options",
  );
  // Une seule case à cocher est un accord, pas une erreur.
  assert.equal(templateProblem({ questions: [{ id: "a", label: "Accord", type: "multi", options: ["Oui"] }] }), null);
});

test("un barème incomplet est refusé au lieu d'être effacé en silence", () => {
  const questions: Question[] = [{ id: "a", label: "Énergie", type: "scale" }];
  const bands = [{ upTo: 39, label: "Basse" }, { upTo: 100, label: "" }];
  assert.equal(templateProblem({ questions, scoring: { higherIsBetter: true, bands } })?.message, "Donnez un nom au palier 2.");
  assert.equal(templateProblem({ questions, scoring: { higherIsBetter: true, bands: [bands[0], { upTo: 39, label: "Haute" }] } })?.index, 1);
  assert.equal(templateProblem({ questions: [texte("a")], scoring: { higherIsBetter: true, bands: [bands[0]] } })?.field, "scoring");
  assert.equal(templateProblem({ questions, scoring: { higherIsBetter: true, bands: [bands[0]] } }), null);
});

test("brouillon relu : ce que la page ne sait plus afficher est écarté", () => {
  const questions: Question[] = [
    texte("t"), { id: "e", label: "Énergie", type: "scale" },
    { id: "c", label: "Sommeil", type: "choice", options: ["Bon", "Mauvais"] },
    { id: "m", label: "Gênes", type: "multi", options: ["Peau", "Dos"] }, { id: "v", label: "Sans choix", type: "multi", options: [] },
  ];
  assert.deepEqual(
    usableDraft(questions, { t: "Oui", e: 7, c: "Moyen", m: ["Dos", "Genou"], v: "Libre", disparue: "x" }),
    { t: "Oui", e: 7, m: ["Dos"], v: "Libre" },
  );
  assert.deepEqual(usableDraft(questions, { t: ["liste"], e: "7", c: "Bon", m: "Dos" }), { c: "Bon" });
});
