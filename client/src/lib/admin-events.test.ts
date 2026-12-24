import { test } from "node:test";
import assert from "node:assert/strict";
import { ANALYTICS_EVENTS } from "../../../server/analytics";
import { eventDetail, eventLabel } from "./admin-events";

test("chaque événement du serveur a son libellé, un inconnu reste lisible", () => {
  for (const ev of ANALYTICS_EVENTS) assert.notEqual(eventLabel(ev).toLowerCase(), ev.replace(/_/g, " "), ev === "signup" ? "" : `${ev} sans libellé`);
  assert.equal(eventLabel("nouvel_evenement"), "Nouvel evenement");
});

test("détail d'un événement : fonction ou compte, jamais le JSON brut", () => {
  assert.equal(eventDetail('{"feature":"invoices","path":"/api/invoices","method":"GET"}'), "factures");
  assert.equal(eventDetail('{"targetId":3,"targetName":"Marie Dupont"}'), "Marie Dupont");
  assert.equal(eventDetail('{"noteId":12}'), null);
  assert.equal(eventDetail(null), null);
  assert.equal(eventDetail("pas du JSON"), null);
});
