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

// ── Grossesse et allaitement en cours ──
// Les antécédents parlent surtout du passé : seul le présent compte. Et seuls les mots qui touchent l'état
// le nient ou le datent : « Pas de pilule (enceinte) » ou « Ne fume plus depuis qu'elle est enceinte » alertent.

/** Petits mots admis entre une négation, un souhait ou un passé et l'état : « pas de », « projet d'une 2e ». */
const LINK = "(?: ?(?:a|au|de|d'|du tout|la|une?|etre|tombee|actuellement|encore|nouvelle|autre|seconde|premiere|deuxieme|troisieme|\\d(?:e|eme|nde?|re)|(?:enceinte|allaitante) ?(?:ou|ni|/)))* ?$";
const DENIED = "pas|plus|non|jamais|ni|sans|aucune?(?: (?:risque|signe|symptome|suspicion|possibilite|chance|projet|desir|souhait|envie))?";
const WISHED = "(?:(?:desir|souhait|essa[iy]|projet|envie|peur|crain|cherch|esper|envisag|tent|difficult)\\w*|veut|voul\\w+|voudr\\w+|aimer\\w+|tomber|pour etre)(?: ?:)?";
const NOT_BEFORE = new RegExp(`(?:^|[^a-z])(?:(?:${DENIED}|${WISHED}|etai\\w*|ete)(?![a-z])${LINK}|(?:n'|ne |a |ai |avai\\w* |(?:quand |lorsqu(?:e |'))(?:elle |je )?(?:est |suis )?)$)`);
/** « En plus », « vient de tomber enceinte », « a appris qu'elle était enceinte » : ces mots-là ne nient rien. */
const HARMLESS = /(?:^|[^a-z])(?:(?:en|de) plus|vien[st] (?:juste )?de tomber|(?:su|appris|apprendre|decouvert) qu(?:'elle|e j') ?etai[st]) $/;
/** « Enceinte : non », « Grossesse en cours ? Pas encore ». « (non immunisée) » et « : pas de traitement » parlent d'autre chose. */
const NOT_AFTER = /^(?:[ /]*(?:ou )?(?:enceinte|allaitante|allaitement))?[\s?:(=]*(?:non(?! [a-z])|non (?:pas|plus|jamais|mais|merci)(?![a-z])|(?:pas|plus|jamais|aucune?)(?: (?:encore|actuellement|du tout|a ma connaissance|pour (?:le moment|l'instant)|en ce moment))?(?:$|\))|plus depuis )/;

/** Un morceau de phrase se date seul : « Enceinte (fausse couche en 2024) », « Hypothyroïdie (2015) - enceinte ». */
const PART = /[():→]|\s[-–—]\s|\/(?!\d)/;
const ONLY_DATE = /^(?:(?:en|le|depuis|des|vers|debut|fin|courant|nee?s?|ete|hiver|automne|printemps|janv\w*|fev\w*|mars|avr\w*|mai|juin|juil\w*|aout|sept\w*|oct\w*|nov\w*|dec\w*|\d\d?)[ ./-]+)*(?:19|20)\d\d$/;

function hasOldYear(text: string, now: Date): boolean {
  // « Enceinte depuis octobre 2026 », lu en janvier 2027, est toujours au présent.
  const oldest = now.getFullYear() - (/(?:^| )depuis /.test(text) ? 1 : 0);
  return (text.match(/\b(?:19|20)\d\d\b/g) ?? []).some((y) => Number(y) < oldest);
}

const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

interface MaternityState {
  /** L'état dit au présent, après ce qui le précède. Les accents comptent : « allaite » est un présent, « allaité » un passé. */
  said: RegExp;
  /** La suite ne date plus l'état : « … après une fausse couche en 2024 », « … ne dort pas ». */
  elsewhere: RegExp;
  relative: RegExp;
  asked: RegExp;
  /** Question posée au présent : elle alerte même si elle cite aussi le passé ou un projet. */
  askedNow: RegExp;
  /** Réponse qui reprend le mot proposé par la question : « (contraception, grossesse, allaitement…) ». */
  answered: RegExp;
}

/** La cliente est dite dans cet état aujourd'hui : ni nié, ni souhaité, ni daté d'une année passée. */
function isStated(clause: string, state: MaternityState, now: Date): boolean {
  if (state.relative.test(stripAccents(clause))) return false;
  return Array.from(clause.matchAll(state.said)).some((m) => {
    const before = stripAccents(clause.slice(0, m.index + m[1].length));
    const after = stripAccents(clause.slice(m.index + m[0].length));
    const left = before.split(PART).map((x) => x.trim());
    const right = after.replace(state.elsewhere, "").split(PART).map((x) => x.trim());
    // Une date seule à côté compte aussi : « 2019 : enceinte de Léo », « Enceinte (2019) ».
    const near = [left.pop(), right[0], ...[left.pop(), right[1]].filter((x) => x && ONLY_DATE.test(x))].join(" ");
    if (hasOldYear(near, now)) return false;
    if (/^[\s?:=(]*oui\b/.test(after)) return true;
    return (HARMLESS.test(before) || !NOT_BEFORE.test(before)) && !NOT_AFTER.test(after);
  });
}

/** C'est une proche qui est enceinte ou qui allaite. « Enceinte d'une fille », « allaite sa fille » et « mère allaitante » parlent de la cliente. */
const RELATIVE_MOTHER = "(?:^|[^a-z])(?:(?:sa|ma) (?:belle-)?(?:mere|femme)|(?:belle-)?(?:soeur|fille|compagne|niece|cousine|amie|copine|collegue|voisine))s?(?: (?!et |je |moi |de |d')\\S+){0,2} ";
const MATERNITY: Record<"grossesse" | "allaitement", MaternityState> = {
  grossesse: {
    said: /(^|[^a-zà-ÿ])(?:enceinte(?![a-zà-ÿ]| (?:\d+|deux|trois|plusieurs) fois)|grossesse(?: ?:? ?(?:en cours(?! d'année)|actuelle)| ?[:?] ?(?:oui|\d+ ?(?:mois|sa|semaines?)))|attend (?:un|son|des)(?: \S+)? (?:b[ée]b[ée]s?|enfants?|jumeaux))/g,
    elsewhere: / (?:(?:apres|qui|ne(?! en | le )|a(?! nouveau)) |n').*/,
    relative: new RegExp(`${RELATIVE_MOTHER}(?:enceinte|attend)|grossesse \\S+(?: \\S+)? (?:de|chez|pour) (?:sa|ma|la) (?:belle-)?(?:mere|femme|soeur|fille|compagne|niece|cousine)`),
    asked: /(?:^|[^a-z])enceinte|grossesse(?![s(])/,
    askedNow: /(?:etes-vous|es-tu|vous etes|tu es)(?: (?!pas |deja |ete |tombee? )\S+){0,2} enceinte|grossesse (?:est )?(?:en cours|actuelle)/,
    answered: /^(?:(?:une|ma|\d\S*|premiere|deuxieme|troisieme) )*grossesse(?! (?:passee|terminee|precedente|prevue|souhaitee|envisagee|arretee|extra|il y a|en projet))(?![a-z])/,
  },
  allaitement: {
    said: /(^|[^a-zà-ÿ])(?:allaite(?![a-zà-ÿ])|allaitante|allaitement(?: (?:maternel|exclusif|mixte))?(?: ?:? ?(?:en cours|actuel)| depuis| ?[:?] ?oui)|allaitement (?:exclusif|mixte)$)/g,
    elsewhere: / (?:(?:apres|qui|nee?s?|a) |n').*/,
    relative: new RegExp(`${RELATIVE_MOTHER}allait`),
    asked: /(?:^|[^a-zà-ÿ])allait(?:ez|e|ante|ement)(?![a-zà-ÿ])/,
    askedNow: /allaitez-vous|vous allaitez|(?:etes-vous|es-tu)(?: (?!pas |deja |ete )\S+){0,3} allaitante|allaitement (?:est )?(?:en cours|actuel)/,
    answered: /^allaitement(?! (?:passe|termine|arrete|fini|prevu|souhaite|il y a|en projet))(?![a-z])/,
  },
};
const ASKS_PAST = /\b(?:deja|eu|ete|antecedents?|precedent\w*|dernier\w*|passees?|le passe)\b|avez-vous (?:\S+ )?allaite\b/;
const ASKS_OTHERWISE = new RegExp(`${ASKS_PAST.source}|\\b(?:connu|combien|nombre|apres|depuis|lors|suite|souhait\\w*|desir\\w*|projet\\w*|envisag\\w*|prevo\\w*|essa\\w*|cherche\\w*|voul\\w*|tomb\\w*|evit\\w*|naissance|mere|fille|soeur|famille|compagne|conjointe)\\b|\\bn(?:e |')`);
const PLAN = /\b(?:projet|souhait|desir|envisag|essa[iy]|prevo)/;
/** « Si oui, de combien de mois ? » : « 5 mois », « 22 SA » ou « depuis 6 semaines » vaut un oui. */
const DURATION = /^(?:(?:de|d'|depuis|environ|presque|bientot|deja|a) ?)*(?:[1-9]\d?(?:er?|eme|nd)? ?|un |deux |trois |quatre |cinq |six |sept |huit |neuf )(?:mois|semaines?|sem|sa|trimestre|jours?|ans?)(?![a-z])/;

/** Grossesse ou allaitement en cours, d'après une phrase de la fiche ou la réponse à une question. */
function currentMaternity(raw: string | null | undefined, now: Date): SafetyKey[] {
  const clauses = rawClauses(raw).map((c) => c.toLowerCase().replace(/\s+/g, " ").trim());
  const lines = fileLines(raw);
  return (["grossesse", "allaitement"] as const).filter((key) => {
    const state = MATERNITY[key];
    return clauses.some((c) => isStated(c, state, now)) || lines.some((line, i) => {
      const reply = /^\s*→\s*(.+)/.exec(lines[i + 1] ?? "")?.[1];
      if (!reply || !state.asked.test(line.toLowerCase())) return false;
      const [question, answer] = [normalizeText(line), normalizeText(reply)];
      if (state.askedNow.test(question)) {
        return (/^oui\b/.test(answer) || DURATION.test(answer))
          && !(ASKS_PAST.test(question) && hasOldYear(answer, now)) && !(PLAN.test(question) && PLAN.test(answer));
      }
      if (ASKS_OTHERWISE.test(question) || hasOldYear(answer, now)) return false;
      return /^oui\b/.test(answer) || rawClauses(reply).map(normalizeText).some((c) => {
        const word = state.answered.exec(c)?.[0];
        return !!word && !NOT_AFTER.test(c.slice(word.length));
      });
    });
  });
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
