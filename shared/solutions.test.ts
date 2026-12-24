import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveSafety, parseSafety, serializeSafety, parseList, serializeList,
  detectClientRisks, ageFromBirthDate, safetyAlerts, solutionsMentioned,
  hasUnrecognizedTreatments, ageLimitOf, unmetAgeLimit, type SafetyKey,
} from "./solutions";

test("deriveSafety — exclusion = ci, sinon prudence, par phrase", () => {
  assert.deepEqual(
    deriveSafety("Contre-indiqué avec les anticoagulants ; prudence en cas de troubles thyroïdiens. Grossesse/allaitement : avis requis."),
    { anticoagulant: "ci", thyroide: "prudence", grossesse: "prudence", allaitement: "prudence" },
  );
  assert.deepEqual(deriveSafety("Interdite enfant < 7 ans, épileptiques."), { enfant: "ci", epilepsie: "ci" });
  // « immunodépression » n'est pas un antidépresseur.
  assert.deepEqual(deriveSafety("Immunodépression sévère : avis médical."), {});
  assert.deepEqual(deriveSafety(null), {});
});

test("parseSafety / serializeSafety — tolérants et stables", () => {
  assert.deepEqual(parseSafety('{"grossesse":"ci","inconnu":"ci","enfant":"peut-etre"}'), { grossesse: "ci" });
  assert.deepEqual(parseSafety("pas du json"), {});
  assert.equal(serializeSafety({ enfant: "prudence", grossesse: "ci" }), '{"grossesse":"ci","enfant":"prudence"}');
  assert.equal(serializeSafety({}), null);
});

test("parseList / serializeList — dédoublonne et nettoie", () => {
  assert.equal(serializeList([" Mélisse ", "Mélisse", ""]), '["Mélisse"]');
  assert.deepEqual(parseList('["Mélisse", 3, " "]'), ["Mélisse"]);
  assert.equal(serializeList([]), null);
});

test("detectClientRisks — traitements, antécédents, âge", () => {
  const now = new Date(2026, 9, 19);
  const risks = detectClientRisks({
    currentTreatments: "KARDÉGIC 75 mg, LÉVOTHYROX 50 µg ; Xanax le soir",
    antecedents: "Épilepsie dans l'enfance",
    dateOfBirth: "2018-03-02",
  }, now);
  assert.deepEqual(risks.map((r) => r.key), ["enfant", "epilepsie", "anticoagulant", "sedatif", "thyroide"]);
  assert.deepEqual(risks.find((r) => r.key === "anticoagulant")!.reasons, ["kardegic"]);
  assert.deepEqual(risks.find((r) => r.key === "enfant")!.reasons, ["8 ans"]);
  // Un mot dans un autre mot ne déclenche rien (« tension » ≠ traitement).
  assert.deepEqual(detectClientRisks({ currentTreatments: "Aucun traitement" }, now), []);
});

test("ageFromBirthDate — années révolues", () => {
  const now = new Date(2026, 9, 19);
  assert.equal(ageFromBirthDate("2016-10-19", now), 10);
  assert.equal(ageFromBirthDate("2016-10-20", now), 9);
  assert.equal(ageFromBirthDate("19/10/2016", now), null);
});

test("safetyAlerts — contre-indications d'abord, seuls les critères demandés", () => {
  assert.deepEqual(
    safetyAlerts({ grossesse: "prudence", anticoagulant: "ci", thyroide: "prudence" }, ["grossesse", "anticoagulant"]),
    [{ key: "anticoagulant", level: "ci" }, { key: "grossesse", level: "prudence" }],
  );
});

test("solutionsMentioned — nom complet, nom sans parenthèse, pas de doublon court", () => {
  const all = [{ name: "Romarin" }, { name: "Romarin à cinéole (HE)" }, { name: "Lavande vraie (HE)" }, { name: "Thym" }];
  assert.deepEqual(
    solutionsMentioned(["Lavande vraie (HE) : 2 gouttes", "Romarin à cinéole en friction"], all).map((s) => s.name),
    ["Romarin à cinéole (HE)", "Lavande vraie (HE)"],
  );
  assert.deepEqual(solutionsMentioned(["Tisane de thym le soir"], all).map((s) => s.name), ["Thym"]);
});

const NOW = new Date(2026, 9, 19);
const risques = (c: Parameters<typeof detectClientRisks>[0]) => detectClientRisks(c, NOW).map((r) => r.key);

test("detectClientRisks — marques courantes, une par une", () => {
  const attendus: Record<string, SafetyKey> = {
    "Lantus": "antidiabetique", "NovoRapid": "antidiabetique", "Humalog": "antidiabetique", "Toujeo": "antidiabetique",
    "Mounjaro": "antidiabetique", "Galvus": "antidiabetique", "L-Thyroxin Henning": "thyroide", "Euthyrox": "thyroide",
    "DuoPlavin": "anticoagulant", "Aspégic": "anticoagulant", "Arixtra": "anticoagulant", "CoAprovel": "cardio",
    "Kenzen": "cardio", "Exforge": "cardio", "Entresto": "cardio", "Flécaïne": "cardio", "Cérazette": "hormonal",
    "Adépal": "hormonal", "Jaydess": "hormonal", "Lutéran": "hormonal", "Slinda": "hormonal", "Stablon": "antidepresseur",
    "Tofranil": "antidepresseur", "Urbanyl": "sedatif", "Donormyl": "sedatif", "Gardenal": "epilepsie",
    "Zonegran": "epilepsie", "Micropakine": "epilepsie",
  };
  for (const [marque, classe] of Object.entries(attendus)) assert.deepEqual(risques({ currentTreatments: `${marque} 20 mg` }), [classe], marque);
});

test("detectClientRisks — traitement rangé dans les antécédents : repéré, avec sa provenance", () => {
  const importe = "— Questionnaire « Bilan » du 01/10/2026 à 10:00 —\nSuivez-vous un traitement ?\n→ Zoloft 50 mg, Xarelto 20 mg";
  assert.deepEqual(detectClientRisks({ antecedents: importe }, NOW), [
    { key: "anticoagulant", reasons: ["xarelto, dans les antécédents"] },
    { key: "antidepresseur", reasons: ["zoloft, dans les antécédents"] },
  ]);
});

test("detectClientRisks — la question posée n'est pas une réponse", () => {
  assert.deepEqual(risques({
    currentTreatments: "Prenez-vous la pilule ou un anticoagulant ?\n→ Non",
    antecedents: "Êtes-vous enceinte ou épileptique ?\n→ Non",
  }), []);
});

test("detectClientRisks — ce qui est nié, arrêté ou familial n'alerte pas ; le doute alerte", () => {
  for (const texte of [
    "Pas de pilule", "aucun anticoagulant", "Xanax arrêté en 2020", "sans contraception", "Allergie à l'aspirine",
    "Plus de pilule depuis 2020", "ne prend plus de Xarelto", "Ne prend plus le Xarelto", "n'est plus sous Xarelto",
    "Xarelto 20 mg arrêté", "Xarelto (arrêté)", "Coversyl 5/1,25 arrêté",
  ]) {
    assert.deepEqual(risques({ currentTreatments: texte }), [], texte);
  }
  for (const texte of ["Mère sous Xarelto", "Pas d'épilepsie", "père épileptique"]) assert.deepEqual(risques({ antecedents: texte }), [], texte);
  for (const texte of [
    "Aucun traitement sauf Xarelto", "Xarelto, ne pas arrêter", "Xarelto jamais arrêté", "Pas d'aspirine, Xarelto le soir",
    "Levothyrox plus Xarelto", "De plus Xarelto 20", "Levothyrox\nplus Xarelto", "En plus de Xarelto",
    "Xarelto 20 mg (Kardégic arrêté)", "Xarelto + Zoloft arrêté", "Xarelto puis Zoloft arrêté", "Xarelto / Zoloft arrêté",
    "Xarelto et tabac arrêté", "Comme ma mère je prends du Xarelto", "Pas de changement : Xarelto",
  ]) assert.ok(risques({ currentTreatments: texte }).includes("anticoagulant"), texte);
});

test("detectClientRisks — grossesse et allaitement en cours, pas le passé ni la famille", () => {
  for (const texte of [
    "Enceinte de 5 mois", "Grossesse en cours", "→ enceinte, 2e trimestre", "Enceinte d'une fille", "Enceinte de sa deuxième fille",
    "Femme enceinte de 5 mois", "Mère de deux filles, enceinte",
  ]) {
    assert.deepEqual(detectClientRisks({ antecedents: texte }, NOW), [{ key: "grossesse", reasons: ["antécédents : à vérifier"] }], texte);
  }
  for (const texte of ["Allaite son bébé", "Allaite sa fille", "Mère allaitante"]) assert.deepEqual(risques({ antecedents: texte }), ["allaitement"], texte);
  for (const texte of [
    "2 grossesses", "désir de grossesse", "mère diabétique", "n'est pas enceinte", "enceinte en 2019", "sœur enceinte",
    "Sa fille est enceinte", "Fille enceinte de 3 mois", "sa mère était enceinte", "Grossesse en cours de sa sœur", "Sa fille allaite", "sa sœur est allaitante",
    "A allaité 6 mois", "A allaite 6 mois", "n'allaite plus", "Diabète quand elle était enceinte",
  ]) assert.deepEqual(risques({ antecedents: texte }), [], texte);
});

test("hasUnrecognizedTreatments — signale un silence qui ne vaut pas feu vert", () => {
  assert.equal(hasUnrecognizedTreatments("Machinol 5 mg"), true);
  assert.equal(hasUnrecognizedTreatments("Kardégic 75 mg"), false);
  for (const vide of [null, "", "Aucun traitement", "Néant", "Non", "Prenez-vous des médicaments ?\n→ Non"]) {
    assert.equal(hasUnrecognizedTreatments(vide), false, String(vide));
  }
});

test("ageLimitOf — l'âge écrit dans la fiche, le plus élevé", () => {
  assert.equal(ageLimitOf("Interdit aux moins de 18 ans. Prudence < 6 ans."), 18);
  assert.equal(ageLimitOf("Grossesse"), null);
  const now = new Date(2026, 9, 19);
  assert.equal(unmetAgeLimit("Interdit aux moins de 18 ans", "2011-05-02", now), 18, "15 ans");
  assert.equal(unmetAgeLimit("Prudence < 6 ans", "2011-05-02", now), null);
  assert.equal(unmetAgeLimit("Interdit aux moins de 18 ans", null, now), null, "âge inconnu");
});

test("solutionsMentioned — chaque conseil se lit seul, un aliment n'est pas une huile essentielle", () => {
  const all = [
    { name: "Romarin", category: "Plante" }, { name: "Romarin à cinéole (HE)", category: "Huile essentielle" },
    { name: "Citron (HE)", category: "Huile essentielle" }, { name: "Olive (Olive)", category: "Fleur de Bach" },
    { name: "Rescue (fleurs de Bach)", category: "Fleur de Bach" },
  ];
  const noms = (...items: string[]) => solutionsMentioned(items, all).map((s) => s.name);
  assert.deepEqual(noms("Romarin à cinéole en friction", "Infusion de romarin"), ["Romarin", "Romarin à cinéole (HE)"]);
  assert.deepEqual(noms("Eau tiède et citron le matin", "Huile d'olive à chaque repas"), []);
  assert.deepEqual(noms("Citron : 2 gouttes en diffusion", "Rescue en cas de stress"), ["Citron (HE)", "Rescue (fleurs de Bach)"]);
});
