// Modèles d'e-mails : ce que la cliente lit, à partir d'un vrai rendez-vous.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TEMPLATES, emailShell, type EmailKind } from "./defaults";
import { htmlToText, renderTemplate } from "./render";
import { appointmentVars, reminderSendAt, whenLabel } from "./appointment-vars";

const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 9); // lundi 28 décembre, 10 h à Paris
const user = { name: "L'Atelier", email: "cabinet@ex.fr", address: "3 rue des Lilas", city: "Lyon", slug: "atelier", publicPageEnabled: true };
const appt = { startAt: NOW + 28.5 * H, endAt: NOW + 30 * H, location: "cabinet", clientFirstName: "Léa", clientLastName: "Martin", clientEmail: "lea@ex.fr" };
const cat = { name: "Bilan", durationMinutes: 60, priceCents: 7000 };
const vars = (over: object = {}, confirmLink = "https://app/confirmer") =>
  appointmentVars({ appt: { ...appt, ...over }, cat, user, now: NOW, confirmLink, cancelLink: "https://app/gerer" });

test("textes d'origine : aucune variable oubliée, l'heure dite une seule fois", () => {
  for (const kind of Object.keys(DEFAULT_TEMPLATES) as EmailKind[]) {
    const r = renderTemplate(DEFAULT_TEMPLATES[kind], vars());
    assert.doesNotMatch(r.subject + r.html + r.text, /\{\{|\}\}/, kind);
    assert.ok((r.text.match(/14:30/g) ?? []).length <= 1, `${kind} répète l'heure`);
  }
});

test("lignes sans valeur : retirées avec leur libellé et leur bouton", () => {
  const r = renderTemplate(DEFAULT_TEMPLATES.reminder_d1, vars({}, ""));
  assert.doesNotMatch(r.html, /visio|Règlement|Je confirme/);
  assert.match(r.html, /Déplacer ou annuler/);
  const visio = renderTemplate(DEFAULT_TEMPLATES.confirmation, vars({ location: "visio", googleMeetLink: "https://meet.google.com/abc" }));
  assert.match(visio.html, /href="https:\/\/meet\.google\.com\/abc"/);
});

test("lieu : cabinet avec son adresse, jamais l'adresse du cabinet pour une visio", () => {
  assert.match(vars()["appointment.address"]!, /3 rue des Lilas/);
  assert.doesNotMatch(vars({ location: "visio" })["appointment.address"]!, /Lilas/);
  assert.match(vars({ location: "12 quai Perrache" })["appointment.address"]!, /12 quai Perrache/);
  assert.doesNotMatch(vars({ location: "domicile" })["appointment.address"]!, /Lilas/);
});

test("durée réelle du rendez-vous, pas celle de la prestation", () => {
  assert.equal(vars()["appointment.duration"]!.replace(/\s/g, " "), "1 h 30");
});

test("« demain » seulement la veille", () => {
  assert.equal(whenLabel(NOW + 2 * H, NOW), "aujourd'hui");
  assert.equal(whenLabel(NOW + 24 * H, NOW), "demain");
  assert.equal(whenLabel(NOW + 48 * H, NOW), "le mercredi 30 décembre");
  assert.equal(whenLabel(NOW + 24 * 7 * H, NOW), "le lundi 4 janvier 2027");
});

test("rappel : la veille à l'heure choisie, changement d'heure compris", () => {
  assert.equal(reminderSendAt(Date.UTC(2026, 11, 30, 13), 10), Date.UTC(2026, 11, 29, 9));
  assert.equal(reminderSendAt(Date.UTC(2026, 2, 29, 12), 10), Date.UTC(2026, 2, 28, 9));
});

test("objet en texte brut, corps échappé, aucun en-tête injectable", () => {
  const r = renderTemplate(
    { subject: "{{practitioner.name}} : {{client.name}}", bodyHtml: "<p>{{client.name}}</p>" },
    { "practitioner.name": "L'Atelier", "client.name": "Léa <b>\r\nBcc: x@y.fr" },
  );
  assert.equal(r.subject, "L'Atelier : Léa <b>Bcc: x@y.fr");
  assert.match(r.html, /Léa &lt;b&gt;/);
});

test("ancien modèle : condition {{#if}} respectée, faute de frappe laissée visible", () => {
  const tpl = { subject: "Rdv", bodyHtml: "<p>{{#if appointment.meetLink}}Visio{{/if}}{{#if appointment.address}}Sur place{{/if}} {{client.nmae}}</p>" };
  const r = renderTemplate(tpl, vars());
  assert.doesNotMatch(r.html, /Visio/);
  assert.match(r.html, /Sur place \{\{client\.nmae\}\}/);
});

test("ancien modèle en page complète : gardé tel quel, lien de désinscription ajouté", () => {
  const r = renderTemplate({ subject: "Bonjour", bodyHtml: "<html><body><p>Salut</p></body></html>" }, {}, { unsubscribeUrl: "https://app/stop" });
  assert.match(r.html, /<p>Salut<\/p>.*https:\/\/app\/stop.*<\/body>/s);
});

test("règlement : dit ce qui est payé, ne réclame rien sinon", () => {
  assert.equal(vars()["appointment.payment"], "");
  assert.equal(vars({ paymentStatus: "paid", paymentAmountCents: 7000 })["appointment.payment"], "Payé");
});

test("habillage : titre échappé, styles dans les balises, version texte lisible", () => {
  const html = emailShell("<x>", '<h1>Bonjour</h1><a href="https://a.fr" class="btn btn-primary">Voir</a>', { brand: "Marie & Co" });
  assert.match(html, /<title>&lt;x&gt;<\/title>/);
  assert.match(html, /<h1 style="/);
  assert.match(html, /Marie &amp; Co/);
  assert.equal(htmlToText('<p>Un &amp; deux</p><p><a href="https://a.fr">Voir</a></p>'), "Un & deux\nVoir (https://a.fr)");
});
