/**
 * Message d'un corps refusé, avec le champ à corriger : « Code postal : 20 caractères au plus. »
 * Un champ absent de la table rend « Données invalides », comme avant.
 */
import type { ZodError } from "zod";

const FIELDS: Record<string, string> = {
  firstName: "Prénom", lastName: "Nom", email: "E-mail", phone: "Téléphone", dateOfBirth: "Date de naissance",
  address: "Adresse", postalCode: "Code postal", city: "Ville", allergies: "Allergies", antecedents: "Antécédents",
  currentTreatments: "Traitements en cours", lifestyleNotes: "Hygiène de vie", penseBete: "Pense-bête",
  companyName: "Raison sociale", companySiret: "SIREN ou SIRET", companyVatNumber: "N° de TVA",
  heightCm: "Taille", weightKg: "Poids", title: "Titre", section: "Titre de section", items: "Conseil",
  durationDays: "Durée", startDate: "Date de début", filename: "Nom du fichier",
};

export function validationMessage(error: ZodError, fallback = "Données invalides"): string {
  // Une union (e-mail valide ou vide) range la vraie cause dans ses sous-erreurs.
  const first = error.errors[0];
  const issue = first?.code === "invalid_union" ? { ...first.unionErrors[0]?.errors[0], path: first.path } : first;
  const field = issue && [...issue.path].reverse().map((p) => FIELDS[String(p)]).find(Boolean);
  if (!issue || !field) return fallback;
  switch (issue.code) {
    case "too_big":
      if (issue.type === "string") return `${field} : ${issue.maximum} caractères au maximum.`;
      return issue.type === "number" ? `${field} : ${issue.maximum} au maximum.` : `${field} : valeur à corriger.`;
    case "too_small":
      return issue.type === "number" ? `${field} : ${issue.minimum} au minimum.` : `${field} : à remplir.`;
    case "invalid_string":
      return issue.validation === "email" ? `${field} : adresse à corriger.` : `${field} : format à corriger.`;
    default:
      return `${field} : valeur à corriger.`;
  }
}
