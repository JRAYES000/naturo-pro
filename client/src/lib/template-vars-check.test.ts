import test from "node:test";
import assert from "node:assert/strict";
import { findUnknownTemplateVars } from "./template-vars-check";
import { addConfirmButton, TEMPLATE_VARS, varName, subjectFromLabels, subjectWithLabels, withChips, withoutChips } from "./template-vars";
import { DEFAULT_TEMPLATES } from "../../../server/email-templates/defaults";
import { TEMPLATE_VAR_NAMES } from "../../../server/email-templates/render";

test("findUnknownTemplateVars — variables connues acceptées, fautes de frappe détectées", () => {
  assert.deepEqual(findUnknownTemplateVars("Bonjour {{client.name}}"), []);
  assert.deepEqual(findUnknownTemplateVars("Bonjour {{cilent.name}}"), ["{{cilent.name}}"]);
  // Espaces tolérés autour du nom, doublons dédupliqués
  assert.deepEqual(
    findUnknownTemplateVars("{{ client.name }} et {{foo}} puis {{foo}}"),
    ["{{foo}}"],
  );
  assert.deepEqual(findUnknownTemplateVars("Aucune variable ici"), []);
});

test("modèles d'origine et anciennes conditions : aucune fausse alerte", () => {
  for (const [kind, t] of Object.entries(DEFAULT_TEMPLATES)) {
    assert.deepEqual(findUnknownTemplateVars(`${t.subject}\n${t.bodyHtml}`), [], kind);
  }
  assert.deepEqual(findUnknownTemplateVars("{{#if appointment.address}}Lieu{{/if}}"), []);
  assert.deepEqual(findUnknownTemplateVars("{{#if appointment.adresse}}Lieu{{/if}}"), ["{{#if appointment.adresse}}"]);
});

test("l'éditeur propose exactement les variables que le serveur remplit", () => {
  assert.deepEqual(TEMPLATE_VARS.map((v) => varName(v.placeholder)).sort(), [...TEMPLATE_VAR_NAMES].sort());
});

test("étiquettes : aller et retour sans perte, liens et fautes de frappe intacts", () => {
  for (const t of Object.values(DEFAULT_TEMPLATES)) assert.equal(withoutChips(withChips(t.bodyHtml)), t.bodyHtml);
  const vu = withChips('<p>Bonjour {{ client.name }} {{cilent.name}}</p><a href="{{cancelLink}}">Gérer</a>');
  assert.match(vu, /<span contenteditable="false" data-var="client\.name">Nom de la cliente<\/span> \{\{cilent\.name\}\}/);
  assert.match(vu, /href="\{\{cancelLink\}\}"/);
  // Le navigateur réécrit les attributs de l'étiquette après une frappe.
  assert.equal(withoutChips('<b><span style="color:red" data-var="client.name" contenteditable="false">Nom <i>x</i></span></b>'), "<b>{{client.name}}</b>");
});

test("objet : noms français entre crochets, code du modèle à l'enregistrement", () => {
  for (const t of Object.values(DEFAULT_TEMPLATES)) assert.equal(subjectFromLabels(subjectWithLabels(t.subject)), t.subject);
  assert.equal(subjectWithLabels("RDV {{appointment.time}} [urgent] {{faute}}"), "RDV [Heure] [urgent] {{faute}}");
});

test("ancien rappel : le bouton de confirmation rejoint les boutons existants", () => {
  assert.match(addConfirmButton('<p>a</p><div class="btn-row"><a href="{{cancelLink}}">x</a></div>'), /<div class="btn-row"><a href="\{\{confirmLink\}\}"[^>]*>Je confirme ma venue<\/a> <a/);
  assert.match(addConfirmButton("<html><body><p>a</p></body></html>"), /confirmLink.*<\/body>/);
});
