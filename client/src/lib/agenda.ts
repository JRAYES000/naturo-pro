/**
 * Affichage de l'agenda : couleurs lisibles et dates en français.
 *
 * react-big-calendar écrit ses dates à l'américaine (« décembre 21 – 27 ») et pose un
 * texte blanc sur n'importe quelle couleur de prestation. La praticienne choisit cette
 * couleur librement : sur un vert menthe, le nom de la cliente devenait illisible.
 */
import { format, isSameMonth, isSameYear } from "date-fns";
import { fr } from "date-fns/locale";
import { contrastRatio } from "./public-page";

const COULEUR_PAR_DEFAUT = "#186749";
// Du plus fidèle à la charte au plus sûr : le noir atteint 4,5:1 là où les deux autres échouent.
const ENCRES = ["#ffffff", "#1b4332", "#000000"];

/** Couleur de texte lisible (4,5:1 au moins) sur un fond donné. */
export function encreSur(fond: string): string {
  return ENCRES.find((encre) => (contrastRatio(fond, encre) ?? 21) >= 4.5) ?? "#000000";
}

type RdvAffiche = {
  source?: string | null;
  status?: string | null;
  categoryId?: number | null;
  clientFirstName?: string | null;
  clientLastName?: string | null;
  clientConfirmedAt?: number | null;
  clientCancelledAt?: number | null;
};
type PrestationAffichee = { id: number; name: string; color?: string | null };

/** Fond, encre et état d'un rendez-vous, identiques dans toutes les vues du calendrier. */
export function apparenceRdv(rdv: RdvAffiche, prestations: PrestationAffichee[]) {
  if (rdv.source === "google") {
    const fond = rdv.status === "blocked" ? "#d1d5db" : "#6b7280";
    return { fond, encre: encreSur(fond), annule: false };
  }
  // Même rouge clair que la pastille « Annulé » : visible sans crier plus fort que l'actif.
  if (rdv.clientCancelledAt) return { fond: "#fee2e2", encre: "#991b1b", annule: true };
  const choisie = prestations.find((p) => p.id === rdv.categoryId)?.color?.trim() || "";
  const fond = /^#[0-9a-f]{6}$/i.test(choisie) ? choisie : COULEUR_PAR_DEFAUT;
  return { fond, encre: encreSur(fond), annule: false };
}

/** « Confirmé · Nadia Benali · Bilan iridologie », sans séparateur orphelin. */
export function titreRdv(rdv: RdvAffiche, prestations: PrestationAffichee[]): string {
  const etat = rdv.clientCancelledAt ? "Annulé" : rdv.clientConfirmedAt ? "Confirmé" : "";
  const nom = [rdv.clientFirstName, rdv.clientLastName].map((x) => x?.trim()).filter(Boolean).join(" ");
  const prestation = prestations.find((p) => p.id === rdv.categoryId)?.name ?? "";
  return [etat, nom || "Sans nom", prestation].filter(Boolean).join(" · ");
}

const enFrancais = (motif: string) => (d: Date) => format(d, motif, { locale: fr });

/** « 21 – 27 décembre 2026 », « 28 novembre – 4 décembre 2026 », « 28 décembre 2026 – 3 janvier 2027 ». */
export function plageDeDates({ start, end }: { start: Date; end: Date }): string {
  const debut = isSameMonth(start, end) ? "d" : isSameYear(start, end) ? "d MMMM" : "d MMMM yyyy";
  return `${enFrancais(debut)(start)} – ${enFrancais("d MMMM yyyy")(end)}`;
}

/** Formats de date du calendrier (prop `formats` de react-big-calendar). */
export const FORMATS_AGENDA = {
  dayFormat: enFrancais("EEE d"),
  weekdayFormat: enFrancais("EEE"),
  monthHeaderFormat: enFrancais("MMMM yyyy"),
  dayHeaderFormat: enFrancais("EEEE d MMMM yyyy"),
  dayRangeHeaderFormat: plageDeDates,
  agendaHeaderFormat: plageDeDates,
  agendaDateFormat: enFrancais("EEEE d MMMM"),
};
