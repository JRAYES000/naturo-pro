/**
 * server/routes/helpers/csv-clients.ts — import CSV de fiches clients (Lot 3)
 *
 * Parse un CSV de coordonnées (prénom, nom, email, téléphone) exporté d'Excel,
 * Google Contacts, Outlook ou d'un autre logiciel. Uniquement des COORDONNÉES : les
 * champs santé ne passent jamais par l'import (cohérent avec le socle gratuit).
 */

export interface CsvClientRow {
  ligne: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

export interface CsvParseResult {
  rows: CsvClientRow[];
  erreurs: Array<{ ligne: number; motif: string }>;
  avertissements: Array<{ ligne: number; motif: string }>;
  /** Colonnes remplies que l'import ne reprend pas, telles qu'écrites dans le fichier. */
  colonnesIgnorees: string[];
  erreurGlobale?: string;
}

export const CSV_MAX_ROWS = 500;

type Column = keyof Omit<CsvClientRow, "ligne">;

/** Normalise un en-tête : minuscules, sans accents ni ponctuation. */
function normHeader(h: string): string {
  return h.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "");
}

const HEADER_MAP: Record<string, Column> = {
  prenom: "firstName", firstname: "firstName", givenname: "firstName",
  nom: "lastName", lastname: "lastName", nomdefamille: "lastName", familyname: "lastName",
  email: "email", mail: "email", courriel: "email", adresseemail: "email",
  telephone: "phone", tel: "phone", phone: "phone", portable: "phone", mobile: "phone",
};

/**
 * Colonnes des exports Google Contacts et Outlook : « E-mail 1 - Value », « Tél. mobile »… Leur
 * colonne voisine « Label » ou « Type » porte un mot, pas l'adresse. Prénom et nom restent aux
 * noms exacts, sinon « Nom de l'entreprise » deviendrait un nom.
 */
function guessColumn(header: string): Column | undefined {
  if (/(label|type|libelle)$/.test(header)) return undefined;
  if (/mail|courriel|messagerie/.test(header)) return "email";
  if (/phone|portable|mobile|^tel/.test(header) && !/fax|telecop/.test(header)) return "phone";
  return undefined;
}

/**
 * Découpe un CSV en lignes de champs. Un champ entre guillemets peut contenir le séparateur,
 * un guillemet doublé ou des retours à la ligne ; `ligne` est celle où l'enregistrement commence.
 */
export function splitCsv(text: string, sep: string): Array<{ ligne: number; cells: string[] }> {
  const out: Array<{ ligne: number; cells: string[] }> = [];
  let cells: string[] = [], cur = "", inQuotes = false, ligne = 1, start = 1;
  const closeRecord = () => {
    cells.push(cur.trim());
    out.push({ ligne: start, cells });
    cells = []; cur = "";
  };
  for (let i = 0; i < text.length; i++) {
    let ch = text[i];
    if (ch === "\r") { if (text[i + 1] === "\n") i++; ch = "\n"; }
    if (ch === "\n") ligne++;
    if (inQuotes) {
      if (ch !== '"') cur += ch;
      else if (text[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = false;
    } else if (ch === '"' && cur.trim() === "") { inQuotes = true; cur = ""; }
    else if (ch === sep) { cells.push(cur.trim()); cur = ""; }
    else if (ch === "\n") { closeRecord(); start = ligne; }
    else cur += ch;
  }
  if (cur || cells.length) closeRecord();
  return out;
}

export function parseClientsCsv(csv: string): CsvParseResult {
  const res: CsvParseResult = { rows: [], erreurs: [], avertissements: [], colonnesIgnorees: [] };
  const text = csv.replace(/^\ufeff/, ""); // BOM Excel
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0];
  if (!firstLine.trim()) {
    res.erreurGlobale = "Fichier vide.";
    return res;
  }

  // Séparateur : celui qui découpe le plus l'en-tête (Excel FR exporte en « ; »).
  const sep = [";", ",", "\t"].reduce((best, s) =>
    firstLine.split(s).length > firstLine.split(best).length ? s : best, ";");
  const [head, ...records] = splitCsv(text, sep);
  const filled = records.filter((r) => r.cells.some(Boolean));

  const headers = head.cells.map(normHeader);
  const columns: Array<Column | undefined> = headers.map((h) => HEADER_MAP[h]);
  headers.forEach((h, i) => { columns[i] ??= guessColumn(h); });
  const cellsOf = (cells: string[], column: Column) => columns.map((c, i) => (c === column ? cells[i] || "" : "")).filter(Boolean);
  if (!columns.includes("firstName") || !columns.includes("lastName")) {
    res.erreurGlobale =
      "Colonnes obligatoires introuvables : il faut au minimum « Prénom » et « Nom » en première ligne.";
    return res;
  }
  if (filled.length > CSV_MAX_ROWS) {
    res.erreurGlobale = `Fichier trop volumineux : ${filled.length} lignes (maximum ${CSV_MAX_ROWS}).`;
    return res;
  }
  res.colonnesIgnorees = head.cells.filter((h, i) => h && !columns[i] && filled.some((r) => r.cells[i]));

  for (const { ligne, cells } of filled) {
    const warn = (motif: string) => res.avertissements.push({ ligne, motif });
    // La base refuse un texte plus long que sa colonne : on coupe, et on le dit.
    const cut = (value: string, max: number, what: string) => {
      if (value.length <= max) return value;
      warn(`${what} coupé à ${max} caractères`);
      return value.slice(0, max).trim();
    };
    const oneLine = (v: string | undefined) => (v || "").replace(/\s+/g, " ").trim();
    const firstName = oneLine(cellsOf(cells, "firstName")[0]);
    const lastName = oneLine(cellsOf(cells, "lastName")[0]);
    if (!firstName || !lastName) {
      res.erreurs.push({ ligne, motif: "prénom ou nom manquant" });
      continue;
    }
    let email: string | null = oneLine(cellsOf(cells, "email")[0]) || null;
    if (email && (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      warn(`e-mail invalide ignoré (${email.slice(0, 60)})`);
      email = null;
    }
    const phone = oneLine(cellsOf(cells, "phone")[0]);
    res.rows.push({
      ligne,
      firstName: cut(firstName, 255, "prénom"),
      lastName: cut(lastName, 255, "nom"),
      email,
      phone: phone ? cut(phone, 50, "téléphone") : null,
    });
  }
  return res;
}

export type ExistingContact = { firstName: string; lastName: string; email: string | null };

/**
 * Repère les lignes déjà connues : même nom ET même e-mail, ou e-mail absent d'un des deux côtés.
 * Deux homonymes avec deux adresses, ou une mère et sa fille qui partagent la leur, sont créées
 * toutes les deux. Rejouer le même fichier ne recrée personne.
 */
export function duplicateFinder(existing: ExistingContact[]) {
  const byName = new Map<string, Array<string | null>>();
  const emails = new Set<string>();
  const nameKey = (c: ExistingContact) => `${c.firstName} ${c.lastName}`.toLowerCase().replace(/\s+/g, " ").trim();
  const emailKey = (c: ExistingContact) => c.email?.trim().toLowerCase() || null;
  const add = (c: ExistingContact) => {
    const key = nameKey(c), email = emailKey(c);
    byName.set(key, [...(byName.get(key) ?? []), email]);
    if (email) emails.add(email);
  };
  existing.forEach(add);
  return {
    add,
    isDuplicate: (c: ExistingContact) => {
      const email = emailKey(c);
      return (byName.get(nameKey(c)) ?? []).some((known) => !known || !email || known === email);
    },
    sharesEmail: (c: ExistingContact) => { const email = emailKey(c); return !!email && emails.has(email); },
  };
}
