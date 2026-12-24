/** Modèles de questionnaires fournis d'office, à adapter par la praticienne. */
import type { Question, QuestionType, Scoring } from "@shared/questionnaire";

export function newQuestion(): Question {
  return { id: crypto.randomUUID(), label: "", type: "text", required: false };
}

// 5 questions d'anamnèse pré-remplies (modifiables/supprimables) pour ne pas
// partir d'une feuille blanche. Couvre les piliers d'un bilan de vitalité :
// motif, antécédents, alimentation/digestion, sommeil/énergie, stress/hygiène de vie.
function defaultQuestions(): Question[] {
  const labels = [
    "Quel est le motif principal de votre consultation et quels sont vos objectifs de santé ?",
    "Quels sont vos antécédents médicaux personnels et familiaux ? Suivez-vous un traitement ou prenez-vous des compléments actuellement ?",
    "Décrivez une journée alimentaire type (repas, boissons, grignotages). Comment se passent votre digestion et votre transit (ballonnements, lourdeurs, régularité) ?",
    "Comment qualifieriez-vous votre sommeil (durée, endormissement, réveils nocturnes) et votre niveau d'énergie au cours de la journée ?",
    "Comment évaluez-vous votre niveau de stress et votre gestion des émotions ? Quelle est votre activité physique, et votre consommation de tabac, d'alcool ou d'excitants ?",
  ];
  return labels.map((label, i) => ({
    id: crypto.randomUUID(),
    label,
    type: "textarea" as QuestionType,
    required: i === 0,
  }));
}

export const TYPE_LABELS: Record<QuestionType, string> = {
  text: "Texte court",
  textarea: "Texte long",
  choice: "Choix unique",
  multi: "Choix multiple",
  scale: "Échelle (1–10)",
};

// Lot 4 (actions C6+C7) — modèles thématiques prêts à l'emploi. Le contenu
// métier est volontairement générique (pas de diagnostic, pas de prescription).
function q(label: string, type: QuestionType = "textarea", required = false): Question {
  return { id: crypto.randomUUID(), label, type, required };
}
/** Question « échelle » obligatoire d'un bilan noté ; `reverse` : 10 = défavorable. */
function sc(label: string, reverse = false): Question {
  return { id: crypto.randomUUID(), label, type: "scale", required: true, ...(reverse ? { reverse: true } : {}) };
}

export interface StarterTemplate {
  key: string;
  name: string;
  description: string;
  questions: () => Question[];
  scoring?: () => Scoring;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    key: "premiere",
    name: "Anamnèse, première consultation",
    description: "Questionnaire à remplir avant le premier rendez-vous.",
    questions: defaultQuestions,
  },
  {
    key: "emonctoires",
    name: "Bilan des émonctoires",
    description: "État des portes de sortie de l'organisme : foie, intestins, reins, peau, poumons.",
    questions: () => [
      q("Comment se passe votre digestion après les repas (lourdeurs, ballonnements, somnolence) ?", "textarea", true),
      q("Votre transit est-il régulier ? À quelle fréquence allez-vous à la selle ?"),
      q("Comment est votre peau en ce moment (boutons, eczéma, sécheresse, transpiration) ?"),
      q("Buvez-vous suffisamment d'eau ? Décrivez vos urines (couleur, fréquence).", "textarea"),
      q("Êtes-vous sujet(te) aux troubles respiratoires (encombrement, mucosités, sinusite) ?"),
      q("Sur une échelle de 1 à 10, comment évaluez-vous votre niveau d'énergie général ?", "scale"),
    ],
  },
  {
    key: "sommeil-stress",
    name: "Bilan sommeil et stress",
    description: "Qualité du sommeil, charge mentale et gestion du stress au quotidien.",
    questions: () => [
      q("Décrivez votre sommeil : heure de coucher, endormissement, réveils nocturnes, forme au réveil.", "textarea", true),
      q("Sur une échelle de 1 à 10, quel est votre niveau de stress moyen ces dernières semaines ?", "scale"),
      q("Quelles sont vos principales sources de stress ou de préoccupation actuellement ?"),
      q("Que faites-vous aujourd'hui pour décompresser (sport, méditation, écrans, autre) ?"),
      q("Consommez-vous des excitants (café, thé, alcool, tabac) ? En quelle quantité et à quels moments ?"),
      q("Ressentez-vous des tensions physiques liées au stress (mâchoires, épaules, ventre) ?"),
    ],
  },
  {
    key: "alimentation",
    name: "Bilan alimentation et digestion",
    description: "Journée alimentaire type, habitudes et confort digestif.",
    questions: () => [
      q("Décrivez précisément une journée alimentaire type (repas, boissons, grignotages, horaires).", "textarea", true),
      q("Y a-t-il des aliments que vous ne digérez pas ou que vous évitez ? Pourquoi ?"),
      q("Comment évaluez-vous votre confort digestif (ballonnements, acidité, lourdeurs, transit) ?"),
      q("Cuisinez-vous maison ? Quelle place ont les produits transformés dans votre alimentation ?"),
      q("Avez-vous des envies ou compulsions particulières (sucre, sel, fromage…) ? À quels moments ?"),
      q("Sur une échelle de 1 à 10, quelle est votre satisfaction globale vis-à-vis de votre alimentation ?", "scale"),
    ],
  },
  {
    key: "cycle-hormonal",
    name: "Bilan cycle et équilibre hormonal",
    description: "Cycle féminin, symptômes associés et hygiène de vie hormonale.",
    questions: () => [
      q("Décrivez votre cycle : régularité, durée, abondance, douleurs éventuelles.", "textarea", true),
      q("Ressentez-vous des symptômes prémenstruels (irritabilité, seins tendus, fringales, migraines) ?"),
      q("Où en êtes-vous dans votre vie hormonale (contraception, grossesse, allaitement, périménopause) ?"),
      q("Comment sont votre énergie et votre moral au fil du cycle ?"),
      q("Suivez-vous un traitement hormonal ou avez-vous des antécédents hormonaux ou thyroïdiens connus ?"),
      q("Sur une échelle de 1 à 10, à quel point ces symptômes impactent-ils votre quotidien ?", "scale"),
    ],
  },
  // Lot 3a — bilans notés : à refaire à chaque rendez-vous pour suivre l'évolution.
  {
    key: "note-vitalite",
    name: "Bilan noté : vitalité",
    description: "Score de vitalité sur 100, à refaire régulièrement pour mesurer les progrès.",
    questions: () => [
      sc("De 1 à 10, quelle est votre énergie au réveil ?"),
      sc("De 1 à 10, quelle est votre énergie en fin de journée ?"),
      sc("De 1 à 10, comment évaluez-vous la qualité de votre sommeil ?"),
      sc("De 1 à 10, comment évaluez-vous votre confort digestif ?"),
      sc("De 1 à 10, comment va votre moral ?"),
      sc("De 1 à 10, comment évaluez-vous votre concentration ?"),
      sc("De 1 à 10, à quel point avez-vous envie de bouger ?"),
      sc("De 1 à 10, à quelle fréquence avez-vous des coups de fatigue ? (10 = très souvent)", true),
    ],
    scoring: () => ({ higherIsBetter: true, bands: [{ upTo: 39, label: "Vitalité basse" }, { upTo: 69, label: "Vitalité moyenne" }, { upTo: 100, label: "Bonne vitalité" }] }),
  },
  {
    key: "note-stress",
    name: "Bilan noté : stress",
    description: "Niveau de stress perçu sur 100 (plus le score est bas, mieux c'est).",
    questions: () => [
      sc("De 1 à 10, à quel point vous sentez-vous tendu(e) ou nerveux(se) ?"),
      sc("De 1 à 10, à quel point avez-vous du mal à vous détendre ?"),
      sc("De 1 à 10, à quel point vos pensées tournent-elles en boucle le soir ?"),
      sc("De 1 à 10, à quel point vous sentez-vous débordé(e) ?"),
      sc("De 1 à 10, à quel point êtes-vous irritable en ce moment ?"),
      sc("De 1 à 10, à quel point ressentez-vous des tensions physiques (mâchoires, épaules, ventre) ?"),
      sc("De 1 à 10, à quel point vous sentez-vous reposé(e) au réveil ? (10 = très reposé)", true),
    ],
    scoring: () => ({ higherIsBetter: false, bands: [{ upTo: 33, label: "Stress faible" }, { upTo: 66, label: "Stress modéré" }, { upTo: 100, label: "Stress élevé" }] }),
  },
  {
    key: "note-digestion",
    name: "Bilan noté : confort digestif",
    description: "Inconfort digestif sur 100 (plus le score est bas, mieux c'est).",
    questions: () => [
      sc("De 1 à 10, à quel point êtes-vous gêné(e) par des ballonnements ?"),
      sc("De 1 à 10, à quel point ressentez-vous des lourdeurs après les repas ?"),
      sc("De 1 à 10, à quel point souffrez-vous de remontées acides ou de brûlures ?"),
      sc("De 1 à 10, à quel point votre transit est-il irrégulier ?"),
      sc("De 1 à 10, à quel point êtes-vous fatigué(e) après les repas ?"),
      sc("De 1 à 10, quel plaisir avez-vous à manger ? (10 = beaucoup)", true),
    ],
    scoring: () => ({ higherIsBetter: false, bands: [{ upTo: 33, label: "Bon confort digestif" }, { upTo: 66, label: "Inconfort modéré" }, { upTo: 100, label: "Inconfort marqué" }] }),
  },
];
