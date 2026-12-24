/**
 * client/src/lib/template-vars-check.ts — variables inconnues d'un modèle, avant son
 * enregistrement : une faute de frappe ({{cilent.name}}) partait telle quelle chez la cliente.
 */
import { TEMPLATE_VARS, varName } from "./template-vars";

export function findUnknownTemplateVars(text: string): string[] {
  const known = new Set(TEMPLATE_VARS.map((v) => varName(v.placeholder)));
  const found = new Set<string>();
  for (const m of Array.from(text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g))) {
    // Conditions des anciens modèles : {{#if variable}} … {{/if}}, que le serveur comprend.
    const name = m[1].replace(/^#if\s+/, "");
    if (name !== "/if" && !known.has(name)) found.add(`{{${m[1]}}}`);
  }
  return Array.from(found);
}
