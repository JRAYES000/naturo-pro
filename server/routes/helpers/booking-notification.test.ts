/**
 * server/routes/helpers/booking-notification.test.ts — Lot 3
 *
 * La praticienne n'était prévenue d'une réservation en ligne qu'en cas
 * d'annulation ou de report. Ce test verrouille le rendu de la notification
 * « nouvelle réservation » : sujet exploitable, lien vers le bon chemin
 * (/#/app/agenda — /#/agenda est une page 404), échappement HTML.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderNewBookingNotification, renderUnverifiedBookingNotification } from "./email-sending";

test("renderNewBookingNotification — sujet, contenu et lien agenda corrects", () => {
  const r = renderNewBookingNotification({
    clientName: "Marie Durand",
    rdvDateText: "vendredi 14 août 2026 à 14h30",
    categoryName: "Bilan naturopathique",
    clientEmail: "marie@ex.fr",
    clientPhone: "06 12 34 56 78",
    depositCents: 2000,
    appUrl: "https://app.ecole-naturo.fr",
  });
  assert.equal(r.subject, "Nouvelle réservation — Marie Durand, vendredi 14 août 2026 à 14h30");
  assert.ok(r.html.includes("Bilan naturopathique"));
  assert.match(r.html, /en ligne : 20\s€/);
  assert.ok(r.html.includes("https://app.ecole-naturo.fr/#/app/agenda"));
  assert.ok(!r.html.includes('/#/agenda"'), "le lien /#/agenda (sans /app) est une page 404");
  assert.ok(r.text.includes("marie@ex.fr"));
});

test("notification — lieu, lien de visio à envoyer, et demande qui ouvre l'agenda", () => {
  const visio = renderNewBookingNotification({ clientName: "Marie", rdvDateText: "demain", place: "En visio", visioLinkMissing: true });
  assert.ok(visio.text.includes("Lieu : En visio\nPensez à envoyer le lien de connexion"));
  const demande = renderNewBookingNotification({ clientName: "Marie", rdvDateText: "demain", pending: true });
  assert.ok(demande.html.includes('/#/app/agenda"'), "les demandes se valident dans l'agenda");
});

test("renderNewBookingNotification — nom vide et HTML échappé", () => {
  const r = renderNewBookingNotification({
    clientName: "  ",
    rdvDateText: "demain",
    clientEmail: "<script>x</script>",
  });
  assert.ok(r.subject.includes("(cliente inconnue)"));
  assert.ok(!r.html.includes("<script>"));
});

test("adresse non confirmée : la date et le lien, rien sur la cliente", () => {
  const m = renderUnverifiedBookingNotification({ rdvDateText: "lundi 3 août 2026 à 09:00", appUrl: "https://exemple.test" });
  assert.match(m.subject, /Nouvelle réservation — lundi 3 août/);
  assert.match(m.html, /https:\/\/exemple\.test\/#\/app\/agenda/);
  assert.match(m.text, /Confirmez votre adresse e-mail/);
  assert.match(renderUnverifiedBookingNotification({ rdvDateText: "x", pending: true }).subject, /à valider/);
});
