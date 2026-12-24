/**
 * Affichage de l'agenda : couleurs lisibles et dates en français.
 *
 * react-big-calendar écrit ses dates à l'américaine (« décembre 21 – 27 ») et pose un
 * texte blanc sur n'importe quelle couleur de prestation. La praticienne choisit cette
 * couleur librement : sur un vert menthe, le nom de la cliente devenait illisible.
 */
import { format, isSameMonth, isSameYear } from "date-fns";
import { fr } from "date-fns/locale";
import { daysBetween } from "@shared/cabinet-period";
import { formatHeureCabinet, formatJourCabinet, premierDuMois } from "@shared/format";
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
};
type PrestationAffichee = { id: number; name: string; color?: string | null };

/** Fond, encre et bord d'un rendez-vous, identiques dans toutes les vues du calendrier. */
export function apparenceRdv(rdv: RdvAffiche, prestations: PrestationAffichee[]): { fond: string; encre: string; bord?: string } {
  if (rdv.source === "google") {
    const fond = rdv.status === "blocked" ? "#d1d5db" : "#6b7280";
    return { fond, encre: encreSur(fond) };
  }
  // Le créneau est retenu, rien n'est confirmé : un contour, pas un aplat. Couleurs dans agenda.css, pour le thème sombre.
  if (rdv.status === "pending") return { fond: "var(--demande-fond)", encre: "var(--demande-encre)", bord: "1px dashed var(--demande-encre)" };
  const choisie = prestations.find((p) => p.id === rdv.categoryId)?.color?.trim() || "";
  const fond = /^#[0-9a-f]{6}$/i.test(choisie) ? choisie : COULEUR_PAR_DEFAUT;
  return { fond, encre: encreSur(fond) };
}

/** « Confirmé · Nadia Benali · Bilan iridologie », sans séparateur orphelin. */
export function titreRdv(rdv: RdvAffiche, prestations: PrestationAffichee[]): string {
  const etat = rdv.status === "pending" ? "À valider" : rdv.clientConfirmedAt ? "Confirmé" : "";
  const prestation = prestations.find((p) => p.id === rdv.categoryId)?.name ?? "";
  return [etat, nomRdv(rdv), prestation].filter(Boolean).join(" · ");
}

export const nomRdv = (rdv: Pick<RdvAffiche, "clientFirstName" | "clientLastName">): string =>
  [rdv.clientFirstName, rdv.clientLastName].map((x) => x?.trim()).filter(Boolean).join(" ") || "Sans nom";

/** « GG » pour Gabriel Guillaume : la vue Semaine du téléphone. Un seul mot : ses deux premières lettres. */
export function initialesRdv(rdv: Pick<RdvAffiche, "clientFirstName" | "clientLastName">): string {
  const mots = [rdv.clientFirstName, rdv.clientLastName].map((x) => x?.trim() ?? "").filter(Boolean);
  return (mots.length > 1 ? mots[0][0] + mots[1][0] : nomRdv(rdv).slice(0, 2)).toLocaleUpperCase("fr");
}

const HEURE = 3_600_000;
/** Échéance d'une demande à valider : « dans 14 min », « dans 5 h », « demain à 14:00 », « samedi à 14:00 », « dans 9 jours ». */
export function echeance(at: number, now: number): string {
  const reste = Math.max(0, at - now), jours = daysBetween(now, at);
  if (reste < HEURE) return `dans ${Math.max(1, Math.round(reste / 60_000))} min`;
  if (reste < 24 * HEURE || jours < 1) return `dans ${Math.floor(reste / HEURE)} h`;
  if (jours > 6) return `dans ${jours} jours`;
  return `${jours === 1 ? "demain" : formatJourCabinet(at).split(" ")[0]} à ${formatHeureCabinet(at)}`;
}

const enFrancais = (motif: string) => (d: Date) => premierDuMois(format(d, motif, { locale: fr }));

/** « 21 – 27 décembre 2026 », « 28 novembre – 4 décembre 2026 », « 28 décembre 2026 – 3 janvier 2027 ». */
export function plageDeDates({ start, end }: { start: Date; end: Date }): string {
  const debut = isSameMonth(start, end) ? "d" : isSameYear(start, end) ? "d MMMM" : "d MMMM yyyy";
  return premierDuMois(`${enFrancais(debut)(start)} – ${enFrancais("d MMMM yyyy")(end)}`);
}

/** Formats de date du calendrier (prop `formats` de react-big-calendar). */
export const FORMATS_AGENDA = {
  dateFormat: enFrancais("d"),
  dayFormat: enFrancais("EEE d"),
  weekdayFormat: enFrancais("EEE"),
  monthHeaderFormat: enFrancais("MMMM yyyy"),
  dayHeaderFormat: enFrancais("EEEE d MMMM yyyy"),
  dayRangeHeaderFormat: plageDeDates,
  agendaHeaderFormat: plageDeDates,
  agendaDateFormat: enFrancais("EEEE d MMMM"),
};
