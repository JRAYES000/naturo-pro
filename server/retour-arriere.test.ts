/**
 * Retour à une image d'avant la migration 0017 : un modèle d'e-mail enregistré depuis ne doit jamais
 * montrer un code {{…}} à une cliente.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { getDefaultTemplate } from "./email-templates/defaults";

const { forOldVersion } = createRequire(import.meta.url)("../script/retour-arriere.cjs") as { forOldVersion: (html: string) => string };

/** Les règles de l'ancienne version : bloc {{#if}} retiré, variable simple laissée telle quelle, quand le nom est inconnu. */
const OLD_VARS = [
  "client.name", "client.email", "appointment.date", "appointment.time", "appointment.duration", "appointment.category", "appointment.address",
  "appointment.meetLink", "practitioner.name", "practitioner.email", "cancelLink", "bookingLink",
];
const renderedByOldVersion = (template: string) => template
  .replace(/\{\{#if\s+([^}\s]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, name, body) => (OLD_VARS.includes(name) ? body : ""))
  .replace(/\{\{([^}#/][^}]*)\}\}/g, (m, name) => (OLD_VARS.includes(name.trim()) ? "x" : m));

test("retour arrière : aucun code visible dans les e-mails, et le rejouer ne change rien", () => {
  for (const kind of ["confirmation", "reminder_d1", "cancellation", "relance"] as const) {
    const { subject, bodyHtml } = getDefaultTemplate(kind);
    for (const part of [subject, bodyHtml]) {
      const converted = forOldVersion(part);
      assert.doesNotMatch(renderedByOldVersion(converted), /\{\{/, kind);
      assert.equal(forOldVersion(converted), converted);
    }
  }
  const reminder = renderedByOldVersion(forOldVersion(getDefaultTemplate("reminder_d1").bodyHtml));
  assert.doesNotMatch(reminder, /Je confirme ma venue|Règlement/, "ni bouton mort, ni ligne vide");
  assert.match(reminder, /Déplacer ou annuler/);
  assert.equal(
    forOldVersion("<p>Le {{ appointment.day }}, {{appointment.payment}}</p>"),
    "<p>Le {{appointment.date}}, {{#if appointment.payment}}{{appointment.payment}}{{/if}}</p>",
  );
});
