/**
 * shared/solutions.ts — bibliothèque de référence : catégories, précautions
 * structurées et rapprochement avec le profil d'une cliente.
 *
 * Précautions = drapeaux par critère (grossesse, anticoagulants…) à deux niveaux :
 * « ci » (contre-indiqué, à éviter) ou « prudence » (avis, dose, surveillance).
 * Un critère absent veut dire « rien de signalé », jamais « sans risque » : l'UI le
 * dit en clair. Le texte libre `contraindications` reste la référence détaillée.
 *
 * Les traitements de la cliente sont du texte libre (saisie aidée par la BDPM) :
 * on y cherche substances et noms commerciaux courants par classe. Repérage
 * informatif, jamais exhaustif ni un avis médical.
 */

export const SOLUTION_CATEGORIES = [
  "Plante",
  "Huile essentielle",
  "Complément",
  "Fleur de Bach",
  "Bourgeon",
  "Hydrolat",
  "Oligo-élément",
] as const;

export const SOLUTION_CATEGORY_PLURALS: Record<string, string> = {
  "Plante": "Plantes",
  "Huile essentielle": "Huiles essentielles",
  "Complément": "Compléments",
  "Fleur de Bach": "Fleurs de Bach",
  "Bourgeon": "Bourgeons",
  "Hydrolat": "Hydrolats",
  "Oligo-élément": "Oligo-éléments",
};

export const SAFETY_CRITERIA = [
  { key: "grossesse", label: "Grossesse", kind: "profil" },
  { key: "allaitement", label: "Allaitement", kind: "profil" },
  { key: "enfant", label: "Enfant", kind: "profil" },
  { key: "epilepsie", label: "Épilepsie", kind: "profil" },
  { key: "anticoagulant", label: "Anticoagulants", kind: "traitement" },
  { key: "antidepresseur", label: "Antidépresseurs", kind: "traitement" },
  { key: "sedatif", label: "Somnifères, anxiolytiques", kind: "traitement" },
  { key: "antidiabetique", label: "Diabète", kind: "traitement" },
  { key: "cardio", label: "Tension, cœur", kind: "traitement" },
  { key: "hormonal", label: "Hormones, contraception", kind: "traitement" },
  { key: "thyroide", label: "Thyroïde", kind: "traitement" },
] as const;

export type SafetyKey = (typeof SAFETY_CRITERIA)[number]["key"];
export type SafetyLevel = "ci" | "prudence";
export type Safety = Partial<Record<SafetyKey, SafetyLevel>>;

export const SAFETY_KEYS = SAFETY_CRITERIA.map((c) => c.key) as SafetyKey[];
export const SAFETY_LABELS = Object.fromEntries(SAFETY_CRITERIA.map((c) => [c.key, c.label])) as Record<SafetyKey, string>;
export const SAFETY_LEVEL_LABELS: Record<SafetyLevel, string> = { ci: "Contre-indiqué", prudence: "Prudence" };

export function normalizeText(s: string | null | undefined): string {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Lecture tolérante de la colonne JSON `safety` (clés et niveaux inconnus ignorés). */
export function parseSafety(raw: string | null | undefined): Safety {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    const out: Safety = {};
    if (obj && typeof obj === "object") {
      for (const k of SAFETY_KEYS) if (obj[k] === "ci" || obj[k] === "prudence") out[k] = obj[k];
    }
    return out;
  } catch {
    return {};
  }
}

/** Sérialisation stable (ordre des critères), null si rien de signalé. */
export function serializeSafety(s: Safety | null | undefined): string | null {
  if (!s) return null;
  const out: Safety = {};
  for (const k of SAFETY_KEYS) if (s[k] === "ci" || s[k] === "prudence") out[k] = s[k];
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

export function parseList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : [];
  } catch {
    return [];
  }
}

export function serializeList(list: string[] | null | undefined): string | null {
  const clean = Array.from(new Set((list || []).map((x) => x.trim()).filter(Boolean)));
  return clean.length ? JSON.stringify(clean) : null;
}

// ── Balisage semi-automatique depuis le texte des précautions ───────────────
// Sert au catalogue de base (corrigé à la main via des surcharges, cf.
// server/solutions-enrich.ts) et au brouillon IA. Une phrase qui cite le critère
// avec un mot d'exclusion = « ci », sinon « prudence ».

const CRITERIA_PATTERNS: Record<SafetyKey, RegExp> = {
  grossesse: /grossesse|enceinte|trimestre/,
  allaitement: /allait/,
  enfant: /enfant|bebe|nourrisson|moins de \d+ ans|< ?\d+ ans/,
  epilepsie: /epilep|convuls/,
  anticoagulant: /anticoagul|antiagreg|anti-agreg|fluidifiant|\bavk\b|vitamine k|warfarine|saignement|hemorrag/,
  antidepresseur: /antidepress|\bisrs\b|serotonin/,
  sedatif: /sedatif|somnifer|anxiolyt|benzodiaz|hypnoti/,
  antidiabetique: /diabet|hypoglyc|insuline|glycemi/,
  cardio: /hypertension|tension arterielle|cardiaque|cardio|digitali|hypotens|beta-?bloq|antihypert/,
  hormonal: /contracepti|pilule|hormon|oestrog|estrog/,
  thyroide: /thyro/,
};

const EXCLUSION = /contre-indiqu|interdit|eviter|deconseill|proscri|jamais|pas de |pas chez|pas sous|ne pas/;

export function deriveSafety(text: string | null | undefined): Safety {
  const out: Safety = {};
  const clauses = normalizeText(text).split(/[.;]\s*/);
  for (const clause of clauses) {
    if (!clause) continue;
    const level: SafetyLevel = EXCLUSION.test(clause) ? "ci" : "prudence";
    for (const k of SAFETY_KEYS) {
      if (!CRITERIA_PATTERNS[k].test(clause)) continue;
      if (out[k] !== "ci") out[k] = level;
    }
  }
  return out;
}

// ── Traitements de la cliente → critères ────────────────────────────────────
// Substances (DCI) et noms commerciaux courants, en minuscules sans accents.

const TREATMENT_KEYWORDS: Partial<Record<SafetyKey, string[]>> = {
  anticoagulant: [
    "warfarine", "coumadine", "fluindione", "previscan", "acenocoumarol", "sintrom", "apixaban", "eliquis",
    "rivaroxaban", "xarelto", "dabigatran", "pradaxa", "edoxaban", "lixiana", "heparine", "lovenox", "enoxaparine",
    "innohep", "tinzaparine", "fragmine", "dalteparine", "kardegic", "resitune", "aspirine", "acetylsalicylique",
    "clopidogrel", "plavix", "ticagrelor", "brilique", "prasugrel", "efient", "anticoagulant",
    "duoplavin", "aspegic", "arixtra", "fondaparinux",
  ],
  antidepresseur: [
    "sertraline", "zoloft", "fluoxetine", "prozac", "paroxetine", "deroxat", "escitalopram", "seroplex", "citalopram",
    "seropram", "venlafaxine", "effexor", "duloxetine", "cymbalta", "mirtazapine", "norset", "amitriptyline",
    "laroxyl", "clomipramine", "anafranil", "agomelatine", "valdoxan", "vortioxetine", "brintellix", "fluvoxamine",
    "floxyfral", "milnacipran", "ixel", "lithium", "teralithe", "antidepresseur",
    "stablon", "tianeptine", "tofranil", "imipramine",
  ],
  sedatif: [
    "alprazolam", "xanax", "bromazepam", "lexomil", "diazepam", "valium", "oxazepam", "seresta", "lorazepam",
    "temesta", "prazepam", "lysanxia", "clorazepate", "tranxene", "zolpidem", "stilnox", "zopiclone", "imovane",
    "hydroxyzine", "atarax", "clonazepam", "rivotril", "lormetazepam", "noctamide", "loprazolam", "havlane",
    "etifoxine", "stresam", "somnifere", "anxiolytique",
    "urbanyl", "clobazam", "donormyl", "doxylamine",
  ],
  antidiabetique: [
    "metformine", "glucophage", "stagid", "insuline", "gliclazide", "diamicron", "glimepiride", "amarel",
    "sitagliptine", "januvia", "xelevia", "janumet", "semaglutide", "ozempic", "rybelsus", "dulaglutide",
    "trulicity", "liraglutide", "victoza", "empagliflozine", "jardiance", "dapagliflozine", "forxiga", "antidiabetique",
    "lantus", "toujeo", "novorapid", "humalog", "mounjaro", "tirzepatide", "galvus", "vildagliptine",
  ],
  cardio: [
    "amlodipine", "amlor", "ramipril", "triatec", "perindopril", "coversyl", "enalapril", "renitec", "lisinopril",
    "losartan", "cozaar", "valsartan", "tareg", "irbesartan", "aprovel", "candesartan", "atacand", "olmesartan",
    "telmisartan", "micardis", "bisoprolol", "cardensiel", "detensiel", "nebivolol", "temerit", "atenolol",
    "tenormine", "metoprolol", "propranolol", "avlocardyl", "hydrochlorothiazide", "esidrex", "indapamide", "fludex",
    "furosemide", "lasilix", "spironolactone", "aldactone", "digoxine", "amiodarone", "cordarone", "nicardipine",
    "loxen", "diltiazem", "tildiem", "verapamil", "isoptine", "antihypertenseur",
    "coaprovel", "kenzen", "exforge", "entresto", "sacubitril", "flecaine", "flecainide",
  ],
  hormonal: [
    "pilule", "contraceptif", "contraception", "levonorgestrel", "desogestrel", "optimizette", "leeloo", "minidril",
    "jasmine", "drospirenone", "ethinylestradiol", "estradiol", "provames", "oestrogel", "utrogestan", "progesterone",
    "dienogest", "visanne", "tamoxifene", "letrozole", "femara", "anastrozole", "arimidex", "implanon", "nexplanon",
    "nuvaring", "mirena", "hormonotherapie", "traitement hormonal",
    "cerazette", "adepal", "jaydess", "luteran", "chlormadinone", "slinda",
  ],
  thyroide: [
    "levothyrox", "levothyroxine", "l-thyroxine", "thyroxine", "euthyral", "tcaps", "neomercazole", "carbimazole",
    "thiamazole", "thyrozol", "propylthiouracile", "l-thyroxin", "euthyrox",
  ],
  epilepsie: [
    "valproate", "depakine", "depakote", "levetiracetam", "keppra", "lamotrigine", "lamictal", "carbamazepine",
    "tegretol", "oxcarbazepine", "trileptal", "topiramate", "epitomax", "lacosamide", "vimpat", "phenytoine",
    "di-hydan", "gabapentine", "neurontin", "pregabaline", "lyrica", "antiepileptique",
    "gardenal", "phenobarbital", "zonegran", "zonisamide", "micropakine",
  ],
};

export interface DetectedRisk {
  key: SafetyKey;
  /** Ce qui a déclenché le repérage (mot du traitement, âge…), pour l'afficher. */
  reasons: string[];
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function containsWord(haystack: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(word)}`).test(haystack);
}

const fileLines = (raw: string | null | undefined) => (raw || "").replace(/’/g, "'").replace(/œ/gi, "oe").split(/\r?\n/);

/**
 * Texte de la fiche découpé en propositions, accents gardés. Dans un report de questionnaire
 * (« Question ⏎ → Réponse »), seule la réponse compte : « Prenez-vous des médicaments ? » n'alerte pas.
 */
function rawClauses(raw: string | null | undefined): string[] {
  const lines = fileLines(raw);
  return lines
    .filter((l, i) => !/^\s*→/.test(lines[i + 1] ?? "") && !/^\s*— Questionnaire «/.test(l))
    .flatMap((l) => l.replace(/^\s*→\s*/, "").split(/[.,;](?!\d)|\s(?:mais|sauf|hormis|et|car|puisque|parce que)\s|\s(?:puis|parce )qu'/i));
}
const clientClauses = (raw: string | null | undefined) => rawClauses(raw).map(normalizeText).filter(Boolean);

/** « de », « du », « d' »… devant un nom de traitement ou de maladie. */
const ARTICLE = "(?:de la |de l'|des |du |de |d'|la |le |les |l'|aux |au |a la |a l'|a )?";
const NEGATED = `(?:aucune?|pas|sans|jamais(?: pris| eu)?|allergi\\w*|intoleran\\w*) (?:sous )?${ARTICLE}(?:(?:traitement|medicament|prise) )?${ARTICLE}`;
/** « Ne prend plus de… », « Plus de… » en tête. Entre deux médicaments, « plus » veut dire « et ». */
const NO_LONGER = `(?:(?:^|[^a-z])(?:n'|ne )(?:(?! pas | plus )[^+(]){1,30} plus |^plus (?=sous |de |d'|des |du ))(?:sous )?${ARTICLE}`;
/** Ce qui sépare un médicament de son « arrêté » : ni un autre produit, ni « jamais arrêté ». */
const BEFORE_STOPPED = "((?:(?!(?:pas|jamais|non) (?:arrete|stoppe))(?!/(?!\\d))(?:[^,;+(]|,(?=\\d))){0,30})";
const RELATIVE = "(?:mere|pere|parents?|grands?-\\w+|soeurs?|freres?|tantes?|oncles?|filles?|fils|mari|conjoint)";

/**
 * Le mot est cité au présent pour la cliente elle-même. Seules les tournures sans équivoque sont
 * écartées (« pas de… », « … arrêté », « mère sous… ») : dans le doute, on alerte.
 */
function concernsClient(clause: string, word: string, relativeVerb = "(?:sous|prend|traitee? par|traitee? avec) "): boolean {
  if (!containsWord(clause, word)) return false;
  const w = `${escapeRegExp(word)}`;
  if (new RegExp(`(?:^|[^a-z])${NEGATED}${w}`).test(clause) || new RegExp(`${NO_LONGER}${w}`).test(clause)) return false;
  if (new RegExp(`(?:^|[^a-z])${RELATIVE}(?: (?!et |je |j'|moi )\\S+){0,2} ${relativeVerb}${ARTICLE}${w}`).test(clause)) return false;
  const stopped = new RegExp(`${w}${BEFORE_STOPPED} \\(?(?:arretee?s?|stoppee?s?)(?: |\\)|$)(?!(?:le |la |les |de )(?!\\d))`).exec(clause);
  // « Xarelto puis Kardégic arrêté » : c'est le second qui est arrêté.
  return !stopped || Object.values(TREATMENT_KEYWORDS).some((words) => words.some((o) => containsWord(stopped[1].replace(/^\S+/, ""), o)));
}

const PREGNANT = /(?:^|[^a-z])enceinte|grossesse (?:en cours|actuelle)/;
/** « Plus de 5 mois » est une durée, « plus enceinte » une fin. */
const NO_MORE = "plus(?! d(?:e |')\\S+ (?:mois|semaines?|ans?|sa)(?:$|[^a-z]))";
/** « Aucune grossesse », pas « aucun » : « Aucun traitement (enceinte) » parle d'une grossesse en cours. */
const NEGATED_PREGNANCY = `pas|non|jamais|${NO_MORE}|aucune|quand|lorsque?|lors|ete|etai\\w*|tomber`;
const NOT_PREGNANT = new RegExp(`\\b(?:${NEGATED_PREGNANCY}|desir|souhait\\w*|essai\\w*|projet|depuis que|apres|avant|fin de)\\b`);
/** Dite sans équivoque, un essai ou un projet cité à côté ne l'annule plus ; « essaie d'être enceinte de nouveau », si. */
const SURELY_PREGNANT = /(?:^|[^a-z])enceinte (?:de |d'|depuis )|^enceinte apres |grossesse (?:en cours|actuelle)/;
const WANTS = "\\b(?:desir|souhait|essa|projet|envie|veut|voudrai|aimerai)\\w* ";
const NOT_SURELY_PREGNANT = new RegExp(`\\b(?:${NEGATED_PREGNANCY})\\b|${WANTS}(?:.*\\betre enceinte|(?:(?:de|d'une|une|nouvelle|seconde|deuxieme|2e|troisieme|3e) )*grossesse)`);
/** « … après une fausse couche en 2025 », « … ne dort pas » : la suite ne parle plus de la grossesse en cours. */
const AFTER_PREGNANCY = /((?:enceinte|grossesse (?:en cours|actuelle)).*?) (?:(?:apres|qui|ne|a) |n').*/;
const BREASTFEEDING = /(?:^|[^a-zà-ÿ])allaite(?:$|[^a-zà-ÿ])|(?:^|[^a-zà-ÿ])allaitante|allaitement (?:en cours|actuel)/;
const NOT_BREASTFEEDING = new RegExp(`(?:^|[^a-zà-ÿ])(?:pas|non|jamais|${NO_MORE}|aucun|ai|a été|été|quand)(?:$|[^a-zà-ÿ])|(?:^|[^a-zà-ÿ])a allaite`);

/**
 * C'est une proche qui est enceinte ou qui allaite. « Enceinte d'une fille », « allaite sa fille » et
 * « mère allaitante » parlent bien de la cliente.
 */
const RELATIVE_MOTHER = "(?:^|[^a-zà-ÿ])(?:(?:sa|ma) (?:belle-)?(?:mère|mere|femme)|(?:(?:sa|ma) )?(?:belle-)?(?:sœur|soeur|fille|compagne|nièce|niece|cousine))s?(?: (?!et |je |moi |de |d')\\S+){0,2} ";
const RELATIVE_PREGNANT = new RegExp(`${RELATIVE_MOTHER}enceinte|grossesse \\S+(?: \\S+)? (?:de|chez|pour) (?:sa|ma|la) (?:belle-)?(?:mere|femme|soeur|fille|compagne|niece|cousine)`);
const RELATIVE_NURSING = new RegExp(`${RELATIVE_MOTHER}allait`);

/**
 * Questions auxquelles « oui » suffit. Celles posées au présent (`…_NOW`) alertent même si elles citent
 * aussi le passé ou un projet ; les autres se taisent dès qu'elles en parlent (`ASKS_OTHERWISE`).
 */
const ASKS_PREGNANT = /(?:^|[^a-z])enceinte|grossesse(?![s(])/;
const ASKS_PREGNANT_NOW = /(?:etes-vous|es-tu|vous etes|tu es)(?: (?!pas |deja |ete |tombee? )\S+){0,2} enceinte|grossesse (?:est )?(?:en cours|actuelle)/;
const ASKS_NURSING = /(?:^|[^a-zà-ÿ])allait(?:ez|e|ante|ement)(?![a-zà-ÿ])/;
const ASKS_NURSING_NOW = /allaitez-vous|vous allaitez|(?:etes-vous|es-tu)(?: (?!pas |deja |ete )\S+){0,3} allaitante|allaitement (?:est )?(?:en cours|actuel)/;
const ASKS_OTHERWISE = /\b(?:deja|eu|ete|connu|combien|nombre|antecedents?|precedent\w*|dernier\w*|passees?|le passe|apres|depuis|lors|suite|souhait\w*|desir\w*|projet\w*|envisag\w*|prevo\w*|essa\w*|cherche\w*|voul\w*|tomb\w*|evit\w*|naissance|mere|fille|soeur|famille|compagne|conjointe)\b|\bn(?:e |')|avez-vous (?:\S+ )?allaite\b/;

/** Grossesse ou allaitement en cours : les antécédents parlent surtout du passé, on ne retient que le présent. */
function currentMaternity(raw: string | null | undefined, now: Date): SafetyKey[] {
  // « Enceinte depuis octobre 2026 », lu en janvier 2027, est toujours au présent.
  const past = (clause: string) => {
    const oldest = now.getFullYear() - (/(?:enceinte|en cours|allait).* depuis /.test(clause) ? 1 : 0);
    return (clause.match(/\b(?:19|20)\d\d\b/g) ?? []).some((y) => Number(y) < oldest);
  };
  const pregnant = clientClauses(raw).some((c) => {
    if (!PREGNANT.test(c) || RELATIVE_PREGNANT.test(c)) return false;
    if (!SURELY_PREGNANT.test(c)) return !NOT_PREGNANT.test(c) && !past(c);
    const said = c.replace(AFTER_PREGNANCY, "$1");
    return !NOT_SURELY_PREGNANT.test(said) && !past(said);
  });
  // Accents gardés ici : « allaite » (présent) et « allaité » (passé) ne se distinguent que par eux.
  const nursing = rawClauses(raw).map((c) => c.toLowerCase())
    .some((c) => BREASTFEEDING.test(c) && !NOT_BREASTFEEDING.test(c) && !RELATIVE_NURSING.test(c) && !past(c));
  const lines = fileLines(raw);
  const saysYes = (asks: RegExp, asksNow: RegExp) => lines.some((l, i) => {
    const answer = /^\s*→\s*(oui\b.*)/i.exec(lines[i + 1] ?? "")?.[1];
    if (!answer || !asks.test(l.toLowerCase())) return false;
    // Au présent, « oui » suffit : l'année citée ensuite parle d'autre chose (« Oui, fausse couche en 2024 »).
    const question = normalizeText(l);
    return asksNow.test(question) || (!ASKS_OTHERWISE.test(question) && !past(`enceinte ${normalizeText(answer)}`));
  });
  const saysPregnant = saysYes(ASKS_PREGNANT, ASKS_PREGNANT_NOW);
  const saysNursing = saysYes(ASKS_NURSING, ASKS_NURSING_NOW);
  return [...(pregnant || saysPregnant ? ["grossesse" as const] : []), ...(nursing || saysNursing ? ["allaitement" as const] : [])];
}

function recognizedTreatments(raw: string | null | undefined): Array<[SafetyKey, string]> {
  const clauses = clientClauses(raw);
  if (!clauses.length) return [];
  return (Object.entries(TREATMENT_KEYWORDS) as [SafetyKey, string[]][])
    .flatMap(([k, words]) => words.filter((w) => clauses.some((c) => concernsClient(c, w))).map((w): [SafetyKey, string] => [k, w]));
}

/**
 * Des traitements sont notés mais aucun n'est reconnu : l'absence d'alerte ne veut alors rien dire,
 * l'écran doit demander à la praticienne de vérifier elle-même.
 */
export function hasUnrecognizedTreatments(currentTreatments: string | null | undefined): boolean {
  const written = clientClauses(currentTreatments).filter((c) => /[a-z]/.test(c) && !/^(?:non|aucune?|neant|rien|ras|pas (?:de|d'))(?:$|[^a-z])/.test(c));
  return written.length > 0 && !recognizedTreatments(currentTreatments).length;
}

/** Âge en années révolues depuis une date « AAAA-MM-JJ », null si illisible. */
export function ageFromBirthDate(dateOfBirth: string | null | undefined, now: Date = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth || "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) age--;
  return age >= 0 && age < 130 ? age : null;
}

export const CHILD_AGE_LIMIT = 12;

/**
 * Âge en dessous duquel la fiche elle-même écarte la solution (« < 18 ans », « moins de 6 ans »),
 * le plus élevé si elle en cite plusieurs, `null` si elle n'en donne aucun.
 */
export function ageLimitOf(contraindications: string | null | undefined): number | null {
  const ages = Array.from(normalizeText(contraindications).matchAll(/(?:<|moins de) ?(\d{1,2}) ?ans/g), (m) => Number(m[1]));
  return ages.length ? Math.max(...ages) : null;
}

/** Âge minimal de la fiche que la cliente n'a pas atteint ; `null` sinon, ou si l'un des deux est inconnu. */
export function unmetAgeLimit(contraindications: string | null | undefined, dateOfBirth: string | null | undefined, now: Date = new Date()): number | null {
  const limit = ageLimitOf(contraindications);
  const age = ageFromBirthDate(dateOfBirth, now);
  return limit !== null && age !== null && age < limit ? limit : null;
}

/**
 * Critères qui concernent une cliente : traitements repérés dans `currentTreatments` et dans les
 * antécédents, épilepsie, grossesse ou allaitement en cours, enfant (< 12 ans).
 */
export function detectClientRisks(
  client: { currentTreatments?: string | null; antecedents?: string | null; dateOfBirth?: string | null },
  now: Date = new Date(),
): DetectedRisk[] {
  const out = new Map<SafetyKey, Set<string>>();
  const add = (k: SafetyKey, reason: string) => {
    if (!out.has(k)) out.set(k, new Set());
    out.get(k)!.add(reason);
  };
  const treatments = recognizedTreatments(client.currentTreatments);
  for (const [k, w] of treatments) add(k, w);
  const current = new Set(treatments.map(([, w]) => w));
  for (const [k, w] of recognizedTreatments(client.antecedents)) if (!current.has(w)) add(k, `${w}, dans les antécédents`);
  if (clientClauses(client.antecedents).some((c) => concernsClient(c, "epilep", ""))) add("epilepsie", "antécédents");
  for (const k of [...currentMaternity(client.antecedents, now), ...currentMaternity(client.currentTreatments, now)]) {
    add(k, "antécédents : à vérifier");
  }
  const age = ageFromBirthDate(client.dateOfBirth, now);
  if (age !== null && age < CHILD_AGE_LIMIT) add("enfant", `${age} ans`);
  return SAFETY_KEYS.filter((k) => out.has(k)).map((k) => ({ key: k, reasons: Array.from(out.get(k)!) }));
}

export interface SafetyAlert {
  key: SafetyKey;
  level: SafetyLevel;
}

/** Croisement fiche × critères : ce qui doit alerter, contre-indications d'abord. */
export function safetyAlerts(safety: Safety, keys: readonly SafetyKey[]): SafetyAlert[] {
  const alerts = keys.filter((k) => safety[k]).map((k) => ({ key: k, level: safety[k]! }));
  return alerts.sort((a, b) => (a.level === b.level ? 0 : a.level === "ci" ? -1 : 1));
}

/** Nom courant (« Impatience », « Citron ») qui ne désigne la fiche que si le conseil parle de sa forme. */
const COMMON_FORM = /huile essentielle|(?:^|[^a-z])he(?:$|[^a-z])|goutte|diffus|inhal|friction|massage|fleurs? de bach|elixir|quintessence/;
const isEverydayName = (s: { name: string; category?: string | null }, base: string) =>
  base === "citron" || (s.category === "Fleur de Bach" && !/fleurs? de bach/i.test(s.name));

/**
 * Fiches citées dans le texte d'un programme : le nom (sans parenthèse, ex. « Lavande vraie (HE) »
 * → « lavande vraie ») apparaît dans un conseil. Chaque conseil se lit seul : « Romarin à cinéole »
 * dans l'un n'efface pas « Romarin » dans l'autre.
 */
export function solutionsMentioned<T extends { name: string; category?: string | null }>(items: string[], solutions: T[]): T[] {
  const named = solutions.map((s) => ({ s, full: normalizeText(s.name), base: normalizeText(s.name.replace(/\s*\([^)]*\)\s*/g, " ")) }));
  const found = new Set<T>();
  for (const text of items.map(normalizeText)) {
    if (!text) continue;
    const matched = named.filter(({ s, full, base }) =>
      text.includes(full) || (base.length >= 4 && containsWord(text, base) && (!isEverydayName(s, base) || COMMON_FORM.test(text))));
    // Nom court (« Romarin ») ignoré quand une fiche plus précise qui le contient est citée dans le même conseil.
    for (const m of matched) if (!matched.some((x) => x.base !== m.base && x.base.includes(m.base))) found.add(m.s);
  }
  return solutions.filter((s) => found.has(s));
}
