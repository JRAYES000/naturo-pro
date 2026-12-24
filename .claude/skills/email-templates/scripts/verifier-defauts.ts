/**
 * Rend chaque template e-mail par défaut de Naturo Pro et signale tout `{{…}}` resté
 * dans le sujet ou le HTML (variable mal orthographiée ou absente de TEMPLATE_VAR_NAMES,
 * bloc `{{#if}}` mal fermé). Avertit aussi, sans échouer, des variables absentes de l'éditeur
 * (client/src/lib/template-vars.ts). Lecture seule : ni base de données, ni envoi.
 *
 * Usage, depuis la racine du dépôt naturo-pro :
 *   npx tsx .claude/skills/email-templates/scripts/verifier-defauts.ts
 * Code de sortie : 0 si tout est propre, 1 sinon.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const load = (file: string) => import(pathToFileURL(resolve(process.cwd(), file)).href);

// Une valeur par nom de TEMPLATE_VAR_NAMES (render.ts). Nouvelle variable = une ligne ici.
const FULL: Record<string, string> = {
  "client.name": "Marie Dupont",
  "client.firstName": "Marie",
  "client.email": "marie@exemple.fr",
  "appointment.date": "samedi 9 mai 2026",
  "appointment.day": "samedi 9 mai 2026",
  "appointment.when": "demain, samedi 9 mai à 14h00",
  "appointment.time": "14h00",
  "appointment.duration": "60 min",
  "appointment.category": "Consultation",
  "appointment.address": "1 rue de l'Exemple, Paris",
  "appointment.meetLink": "https://meet.google.com/abc-defg-hij",
  "appointment.payment": "Acompte de 18 € réglé",
  "practitioner.name": "Claire Martin",
  "practitioner.email": "claire@exemple.fr",
  "confirmLink": "https://exemple.fr/confirmer/XXXXX",
  "cancelLink": "https://exemple.fr/annuler/XXXXX",
  "bookingLink": "https://exemple.fr/p/claire",
};
// Même jeu, valeurs vides : les blocs {{#if}} doivent disparaître sans laisser de trace.
const EMPTY = Object.fromEntries(Object.keys(FULL).map((k) => [k, ""]));

const LEFTOVER = /\{\{[^}]*\}\}/g;

async function main(): Promise<void> {
  const { DEFAULT_TEMPLATES } = await load("server/email-templates/defaults.ts");
  const { renderTemplate } = await load("server/email-templates/render.ts");

  let failures = 0;
  for (const kind of Object.keys(DEFAULT_TEMPLATES)) {
    for (const [label, vars] of [["variables remplies", FULL], ["variables vides", EMPTY]] as const) {
      const { subject, html } = renderTemplate(DEFAULT_TEMPLATES[kind], vars);
      const left = [...new Set(`${subject}\n${html}`.match(LEFTOVER) ?? [])];
      if (left.length > 0) {
        failures++;
        console.log(`ECHEC  ${kind} (${label}) : ${left.join(" ")}`);
      } else {
        console.log(`ok     ${kind} (${label})`);
      }
    }
  }
  const { TEMPLATE_VARS } = await load("client/src/lib/template-vars.ts");
  const known = new Set(TEMPLATE_VARS.map((v: { placeholder: string }) => v.placeholder));
  const missing = Object.keys(FULL).map((k) => `{{${k}}}`).filter((p) => !known.has(p));
  if (missing.length > 0) console.log(`ATTENTION  absentes de TEMPLATE_VARS : ${missing.join(" ")}`);
  console.log(failures === 0 ? "Aucun {{…}} restant." : `${failures} rendu(s) avec des {{…}} restants.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
