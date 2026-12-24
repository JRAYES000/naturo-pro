/**
 * Lieu d'un rendez-vous, écrit de la même façon à l'écran, dans les e-mails et dans l'agenda.
 *
 * `location` porte soit un type (cabinet, visio, domicile), soit une adresse saisie à la main.
 * Affiché tel quel, il donnait « Adresse : cabinet » à la cliente, jamais la rue.
 */
export type PlaceKind = "cabinet" | "visio" | "domicile" | "autre";

export interface AppointmentPlace {
  kind: PlaceKind;
  /** « Au cabinet, 12 rue des Plantes, Lyon », « En visio », « À votre domicile ». */
  label: string;
}

/** Rue et ville sur une ligne, sans répéter la ville quand la rue la contient déjà. */
export function practiceAddress(practice: { address?: string | null; city?: string | null }): string {
  const address = practice.address?.trim() ?? "";
  const city = practice.city?.trim() ?? "";
  if (!address || !city || address.toLowerCase().includes(city.toLowerCase())) return address || city;
  return `${address}, ${city}`;
}

export function appointmentPlace(
  location: string | null | undefined,
  practice: { address?: string | null; city?: string | null },
  /** À qui parle-t-on ? La praticienne lit « Au domicile de la cliente ». */
  reader: "cliente" | "praticienne" = "cliente",
): AppointmentPlace {
  const value = location?.trim() ?? "";
  switch (value.toLowerCase()) {
    case "":
    case "cabinet": {
      const address = practiceAddress(practice);
      return { kind: "cabinet", label: address ? `Au cabinet, ${address}` : "Au cabinet" };
    }
    case "visio":
      return { kind: "visio", label: "En visio" };
    case "domicile":
      return { kind: "domicile", label: reader === "cliente" ? "À votre domicile" : "Au domicile de la cliente" };
    default:
      return { kind: "autre", label: value };
  }
}

/**
 * Lieu écrit à la cliente. Une visio sans lien le dit : l'e-mail confirmait le rendez-vous sans
 * expliquer comment se connecter, ni que le lien viendrait plus tard.
 */
export function clientPlaceLabel(
  location: string | null | undefined, meetLink: string | null | undefined,
  practice: { address?: string | null; city?: string | null },
): string {
  const place = appointmentPlace(location, practice);
  return place.kind === "visio" && !meetLink ? "En visio, votre naturopathe vous enverra le lien de connexion" : place.label;
}
