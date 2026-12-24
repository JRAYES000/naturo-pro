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
    "Aucun traitement car enceinte de 3 mois", "Aucun médicament car enceinte", "Aucun (enceinte de 3 mois)", "Aucun traitement (enceinte)",
    "Pas de traitement car enceinte", "Ne fume plus parce qu'enceinte",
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

test("detectClientRisks — question sur la grossesse ou l'allaitement au présent, répondue oui", () => {
  const cas: Record<string, SafetyKey[]> = {
    "Grossesse en cours ?": ["grossesse"], "Êtes-vous enceinte ?": ["grossesse"], "Êtes-vous actuellement enceinte ?": ["grossesse"],
    "Pensez-vous être enceinte ?": ["grossesse"], "Grossesse ?": ["grossesse"], "Votre grossesse se passe-t-elle bien ?": ["grossesse"],
    "Êtes-vous enceinte ou souhaitez-vous l'être ?": ["grossesse"],
    "Allaitez-vous ?": ["allaitement"], "Allaitez-vous ou avez-vous allaité ?": ["allaitement"], "Allaitement en cours": ["allaitement"],
    "Êtes-vous enceinte ou allaitante ?": ["grossesse", "allaitement"], "Grossesse ou allaitement en cours ?": ["grossesse", "allaitement"],
    "Êtes-vous enceinte, allaitante ou en projet de grossesse ?": ["grossesse", "allaitement"],
    // Passé, projet, proche ou attestation : rien.
    "Avez-vous déjà été enceinte ?": [], "Avez-vous déjà été enceinte ou allaité ?": [], "Souhaitez-vous une grossesse ?": [],
    "Combien de grossesses ?": [], "Avez-vous eu une grossesse difficile ?": [], "Êtes-vous en projet de grossesse ?": [],
    "Êtes-vous déjà tombée enceinte ?": [], "Essayez-vous d'être enceinte ?": [], "Vos grossesses se sont-elles bien passées ?": [],
    "Avez-vous allaité vos enfants ?": [], "Avez-vous été allaitée ?": [], "Votre fille est-elle enceinte ?": [],
    "Je confirme ne pas être enceinte ni allaitante": [], "Prenez-vous un traitement ?": [],
  };
  for (const [question, attendu] of Object.entries(cas)) {
    for (const oui of ["Oui", "oui, tout va bien"]) assert.deepEqual(risques({ antecedents: `Autre\n→ rien\n\n${question}\n→ ${oui}` }), attendu, question);
    assert.deepEqual(risques({ antecedents: `${question}\n→ Non` }), [], question);
  }
  assert.deepEqual(risques({ antecedents: "Grossesse ?\n→ Oui, en 2019" }), []);
  // Question au présent : l'année citée dans la réponse parle d'autre chose.
  for (const [texte, attendu] of [
    ["Grossesse en cours ?\n→ Oui, de 4 mois (fausse couche en 2024)", "grossesse"], ["Êtes-vous enceinte ?\n→ Oui, 2e grossesse, la première en 2021", "grossesse"],
    ["Allaitez-vous ?\n→ Oui, mon fils né en novembre 2025", "allaitement"],
  ] as const) assert.deepEqual(risques({ antecedents: texte }), [attendu], texte);
});

test("detectClientRisks — grossesse datée de l'an dernier ou dite avec son histoire : toujours en cours", () => {
  const lu = (antecedents: string) => detectClientRisks({ antecedents }, new Date(2027, 0, 10)).map((r) => r.key);
  for (const texte of [
    "Enceinte depuis octobre 2026", "Grossesse en cours depuis novembre 2026", "Êtes-vous enceinte ?\n→ Oui, depuis octobre 2026",
    "Enceinte de 5 mois après 2 ans d'essai", "Enceinte de 5 mois après une fausse couche en 2024", "Enceinte après 2 ans d'essai",
    "Enceinte depuis plus de 3 mois", "Enceinte de plus d'un mois", "Enceinte de 5 mois ne dort pas",
    "Projet d'accouchement à domicile : enceinte de 7 mois", "Grossesse en cours après un long projet", "Grossesse actuelle après une FIV",
  ]) assert.deepEqual(lu(texte), ["grossesse"], texte);
  for (const texte of ["Allaite depuis octobre 2026", "Allaite depuis plus de 6 mois", "Ne fume pas et allaite son bébé"]) assert.deepEqual(lu(texte), ["allaitement"], texte);
  for (const texte of [
    "Enceinte depuis octobre 2025", "Enceinte en 2026", "Enceinte de jumeaux en 2026", "Allaite depuis 2024",
    "N'est plus enceinte de jumeaux", "Pas de grossesse en cours", "Plus de grossesse en cours", "Grossesse en cours : non", "Aucune grossesse en cours",
    "Quand elle était enceinte de sa fille", "Était enceinte de 5 mois", "A été enceinte de jumeaux", "Difficulté à tomber enceinte depuis 2 ans",
    "Essaie d'être enceinte depuis 2 ans", "Souhaite être enceinte de nouveau",
    "Projet de grossesse en cours", "Désir de grossesse en cours", "Projet d'une deuxième grossesse en cours",
    // La question posée n'est pas une réponse, même quand la suite parle d'allaitement.
    "Allaitement en cours ?\n→ Non\nA allaité 6 mois",
  ]) assert.deepEqual(lu(texte), [], texte);
});

test("detectClientRisks — grossesse : seuls les mots qui touchent l'état le nient ou le datent", () => {
  for (const texte of [
    "Désir de grossesse (enceinte de 6 semaines)", "Pas de pilule (enceinte)", "Ne fume plus depuis qu'elle est enceinte",
    "Enceinte (fausse couche en 2024)", "Hypothyroïdie (2015) - enceinte", "Vient de tomber enceinte", "En plus, enceinte de jumeaux",
    "A arrêté le tabac quand elle a su qu'elle était enceinte", "Projet d'une 2e grossesse réalisé : enceinte de 3 mois",
  ]) assert.deepEqual(risques({ antecedents: texte }), ["grossesse"], texte);
  for (const texte of [
    "Aucun risque d'être enceinte", "Ni enceinte ni allaitante", "2019 : enceinte de Léo", "Enceinte (2019)", "Pas encore enceinte",
    "Peur d'être enceinte", "Désir de grossesse", "Projet d'une 2e grossesse",
  ]) assert.deepEqual(risques({ antecedents: texte }), [], texte);
  const hormonale = "Où en êtes-vous dans votre vie hormonale (contraception, grossesse, allaitement, périménopause) ?";
  for (const [question, reponse, attendu] of [
    ["Êtes-vous enceinte ? Si oui, de combien de mois ?", "5 mois", ["grossesse"]], ["Êtes-vous enceinte ? Si oui, de combien de semaines ?", "22 SA", ["grossesse"]],
    ["Allaitez-vous ? Si oui, depuis combien de temps ?", "Depuis 6 mois", ["allaitement"]],
    ["Grossesse en cours ou passée ?", "Oui, 2 enfants nés en 2015 et 2018", []],
    [hormonale, "Grossesse", ["grossesse"]], [hormonale, "Allaitement", ["allaitement"]], [hormonale, "Désir de grossesse", []], [hormonale, "2 grossesses", []],
  ] as Array<[string, string, SafetyKey[]]>) assert.deepEqual(risques({ antecedents: `${question}\n→ ${reponse}` }), attendu, `${question} ${reponse}`);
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
