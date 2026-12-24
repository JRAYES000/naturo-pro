/**
 * server/routes/helpers/csv-clients.test.ts — import CSV de clients (Lot 3)
 *
 * Verrouille le parseur : séparateurs ; , et tabulation, en-têtes français
 * accentués, guillemets, lignes invalides en erreur, emails invalides en
 * avertissement (le contact est importé sans email, pas perdu), plafond de
 * lignes. C'est la porte d'entrée de données externes → cas tordus d'abord.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { duplicateFinder, parseClientsCsv, splitCsv, CSV_MAX_ROWS } from "./csv-clients";

test("parseClientsCsv — export Excel FR (séparateur ; et accents)", () => {
  const r = parseClientsCsv("Prénom;Nom;E-mail;Téléphone\nMarie;Durand;marie@ex.fr;06 12 34 56 78\nLuc;Roy;;\n");
  assert.equal(r.erreurGlobale, undefined);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0], { ligne: 2, firstName: "Marie", lastName: "Durand", email: "marie@ex.fr", phone: "06 12 34 56 78" });
  assert.deepEqual(r.rows[1], { ligne: 3, firstName: "Luc", lastName: "Roy", email: null, phone: null });
});

test("parseClientsCsv — séparateur virgule et guillemets (virgule dans un champ)", () => {
  const r = parseClientsCsv('firstname,lastname,email\n"Anne-Marie","De la Tour, épouse Roy",am@ex.fr\n');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].lastName, "De la Tour, épouse Roy");
});

test("parseClientsCsv — guillemet échappé \"\" dans un champ", () => {
  assert.deepEqual(splitCsv('a;"dit ""oui""";c', ";"), [{ ligne: 1, cells: ["a", 'dit "oui"', "c"] }]);
});

test("parseClientsCsv — sans colonnes Prénom/Nom → erreur globale", () => {
  const r = parseClientsCsv("email;telephone\na@b.fr;06\n");
  assert.ok(r.erreurGlobale?.includes("Prénom"));
});

test("parseClientsCsv — nom manquant → erreur de ligne, email invalide → avertissement sans perdre le contact", () => {
  const r = parseClientsCsv("prenom;nom;email\nMarie;;x\nLuc;Roy;pas-un-email\n");
  assert.deepEqual(r.erreurs, [{ ligne: 2, motif: "prénom ou nom manquant" }]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].email, null);
  assert.equal(r.avertissements.length, 1);
});

test("parseClientsCsv — plafond de lignes", () => {
  const lignes = ["prenom;nom"];
  for (let i = 0; i <= CSV_MAX_ROWS; i++) lignes.push(`P${i};N${i}`);
  const r = parseClientsCsv(lignes.join("\n"));
  assert.ok(r.erreurGlobale?.includes("maximum"));
});

test("parseClientsCsv — un champ sur plusieurs lignes ne coupe pas l'enregistrement", () => {
  const r = parseClientsCsv('Prénom;Nom;Notes;Email\r\nMarie;Durand;"Ligne 1\r\nLigne 2; suite";marie@ex.fr\r\nLuc;;;\r\nAnne;Roy;;\r\n');
  assert.deepEqual(r.rows.map((x) => [x.ligne, x.firstName, x.email]), [[2, "Marie", "marie@ex.fr"], [5, "Anne", null]]);
  assert.deepEqual(r.erreurs, [{ ligne: 4, motif: "prénom ou nom manquant" }], "le numéro reste celui du fichier");
  assert.deepEqual(r.colonnesIgnorees, ["Notes"]);
});

test("parseClientsCsv — exports Google Contacts et Outlook : adresses et numéros repris", () => {
  const google = parseClientsCsv("First Name,Last Name,Organization Name,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value\nLéa,Roy,ACME,Home,lea@ex.fr,Mobile,06 11 22 33 44\n");
  assert.deepEqual(google.rows[0], { ligne: 2, firstName: "Léa", lastName: "Roy", email: "lea@ex.fr", phone: "06 11 22 33 44" });
  assert.deepEqual(google.colonnesIgnorees, ["Organization Name", "E-mail 1 - Label", "Phone 1 - Label"]);
  const outlook = parseClientsCsv("Prénom,Nom,Nom de l'entreprise,Adresse de messagerie,Télécopie (bureau),Tél. mobile\nLéa,Roy,ACME,lea@ex.fr,01 00 00 00 00,06 11 22 33 44\n");
  assert.equal(outlook.rows[0].lastName, "Roy");
  assert.equal(outlook.rows[0].email, "lea@ex.fr");
  assert.equal(outlook.rows[0].phone, "06 11 22 33 44");
});

test("parseClientsCsv — textes plus longs que la base : coupés et signalés, e-mail trop long écarté", () => {
  const r = parseClientsCsv(`prenom;nom;telephone;email\nMarie;${"N".repeat(300)};${"0".repeat(60)};${"a".repeat(260)}@ex.fr\n`);
  assert.equal(r.rows[0].lastName.length, 255);
  assert.equal(r.rows[0].phone!.length, 50);
  assert.equal(r.rows[0].email, null);
  assert.equal(r.avertissements.length, 3);
  assert.ok(r.avertissements.every((a) => a.ligne === 2));
});

test("duplicateFinder — homonymes et adresse partagée ne sont pas des doublons, un fichier rejoué oui", () => {
  const c = (firstName: string, email: string | null) => ({ firstName, lastName: "Martin", email });
  const d = duplicateFinder([c("Marie", "marie@ex.fr")]);
  assert.equal(d.isDuplicate(c("marie", "MARIE@ex.fr")), true);
  assert.equal(d.isDuplicate(c("Marie", null)), true, "sans adresse, on ne peut pas les distinguer");
  assert.equal(d.isDuplicate(c("Marie", "autre@ex.fr")), false);
  assert.equal(d.isDuplicate(c("Zoé", "marie@ex.fr")), false);
  assert.equal(d.sharesEmail(c("Zoé", "marie@ex.fr")), true);
});
