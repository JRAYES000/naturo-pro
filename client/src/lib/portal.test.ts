import { test } from "node:test";
import assert from "node:assert/strict";
import { clientDocumentStatus, portalFailure, programmeTiming } from "./portal";

const NOW = Date.UTC(2026, 11, 24, 12);
const label = (docType: string, status: string, dueDate?: number) => clientDocumentStatus({ docType, status, dueDate }, NOW)?.label;

test("facture : la cliente lit si elle doit payer", () => {
  assert.equal(label("facture", "issued"), "À régler");
  assert.equal(label("facture", "sent", Date.UTC(2026, 11, 24, 1)), "À régler", "le jour de l'échéance");
  assert.equal(label("facture", "sent", Date.UTC(2026, 11, 20)), "En retard");
  assert.equal(label("facture", "paid", Date.UTC(2026, 11, 20)), "Payée");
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
  assert.equal(portalFailure({ status: 400 }), "expired", "lien coupé : un nouveau lien, pas « Réessayer »");
  assert.equal(portalFailure({ status: 404 }), "missing");
  assert.equal(portalFailure(new Error("réseau")), "failed");
  assert.equal(portalFailure({ status: 503 }), "failed");
});

test("programme : le premier jour à venir, ou le dernier jour passé", () => {
  const stages = [{ start: "2027-01-10", end: "2027-01-30" }, { start: "2027-02-10", end: "2027-02-28" }];
  assert.deepEqual(programmeTiming(stages, "2026-12-24"), { state: "before", day: "2027-01-10" });
  assert.equal(programmeTiming(stages, "2027-01-10"), null, "le premier jour");
  assert.equal(programmeTiming(stages, "2027-02-05"), null, "entre deux étapes");
  assert.equal(programmeTiming(stages, "2027-02-28"), null, "le dernier jour");
  assert.deepEqual(programmeTiming(stages, "2027-03-01"), { state: "after", day: "2027-02-28" });
  assert.equal(programmeTiming([{ start: null, end: null }], "2027-03-01"), null, "sans date");
  assert.equal(programmeTiming([...stages, { start: null, end: null }], "2027-03-01"), null, "dernière étape sans durée");
});
