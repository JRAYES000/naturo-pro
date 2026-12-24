import { test } from "node:test";
import assert from "node:assert/strict";
import { clientDocumentStatus, portalFailure } from "./portal";

const NOW = Date.UTC(2026, 11, 24, 12);
const label = (docType: string, status: string, dueDate?: number) => clientDocumentStatus({ docType, status, dueDate }, NOW)?.label;

test("facture : la cliente lit si elle doit payer", () => {
  assert.equal(label("facture", "issued"), "À régler");
  assert.equal(label("facture", "sent", Date.UTC(2026, 11, 24, 1)), "À régler", "le jour de l'échéance");
  assert.equal(label("facture", "sent", Date.UTC(2026, 11, 20)), "En retard");
  assert.equal(label("facture", "paid", Date.UTC(2026, 11, 20)), "Réglée");
  assert.equal(label("facture", "cancelled", Date.UTC(2026, 11, 20)), "Annulée");
  const credited = { docType: "facture", status: "sent", dueDate: Date.UTC(2026, 11, 20), dueCents: 0 };
  assert.equal(clientDocumentStatus(credited, NOW)?.label, "Rien à régler", "un avoir couvre toute la facture");
});

test("devis et avoir", () => {
  assert.equal(label("devis", "sent"), "En attente de votre réponse");
  assert.equal(label("devis", "expired"), "Expiré");
  assert.equal(label("avoir", "issued"), undefined);
});

test("une panne n'est pas une session expirée", () => {
  assert.equal(portalFailure({ status: 401 }), "expired");
  assert.equal(portalFailure({ status: 410 }), "expired");
  assert.equal(portalFailure({ status: 404 }), "missing");
  assert.equal(portalFailure(new Error("réseau")), "failed");
  assert.equal(portalFailure({ status: 503 }), "failed");
});
