type Named = { firstName?: string | null; lastName?: string | null };

const nameKey = (s: string | null | undefined): string =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * La fiche est-elle celle de la personne nommée ? À vérifier en plus de l'adresse e-mail : une mère et
 * sa fille partagent parfois la même. Le prénom doit concorder ; il est cherché dans les deux champs
 * saisis, prénom et nom étant souvent inversés. Dans le doute, non.
 */
export function samePerson(file: Named, typed: Named): boolean {
  const first = nameKey(file.firstName);
  return !!first && [nameKey(typed.firstName), nameKey(typed.lastName)].includes(first);
}

/**
 * Règle plus large, pour effacer les traces d'une cliente : une réservation sans nom, ou signée de sa
 * seule initiale, est aussi la sienne.
 */
export function maybeSamePerson(file: Named, typed: Named): boolean {
  const first = nameKey(typed.firstName);
  if (samePerson(file, typed) || (!first && !nameKey(typed.lastName))) return true;
  return first.length === 1 && nameKey(file.firstName).startsWith(first);
}
