import { test } from "node:test";
import assert from "node:assert/strict";
import { toApiError, isSessionLoss, UNAVAILABLE_MESSAGE } from "./api-error";

test("le message et le code du serveur arrivent intacts à l'écran", () => {
  const err = toApiError(409, JSON.stringify({ message: "Créneau déjà pris", code: "CONFLICT", conflictId: 12 }));
  assert.equal(err.message, "Créneau déjà pris");
  assert.equal(err.status, 409);
  assert.equal(err.code, "CONFLICT");
  assert.equal(err.body.conflictId, 12);
});

test("une réponse en texte simple est affichée telle quelle", () => {
  assert.equal(toApiError(502, "L'assistant n'a pas pu répondre.").message, "L'assistant n'a pas pu répondre.");
});

test("une page HTML du proxy ou un corps vide donne un message en français, avec le statut", () => {
  for (const raw of ["<html><body>502 Bad Gateway</body></html>", ""]) {
    const err = toApiError(502, raw);
    assert.equal(err.message, UNAVAILABLE_MESSAGE);
    assert.equal(err.status, 502);
  }
  assert.doesNotMatch(toApiError(400, JSON.stringify({ errors: [] })).message, /[{}]/);
});

test("seul un 401 de l'espace privé vaut session expirée", () => {
  assert.equal(isSessionLoss(401, "/api/clients"), true);
  assert.equal(isSessionLoss(401, "/api/appointments/3"), true);
  for (const url of ["/api/auth/login", "/api/auth/me", "/api/auth/2fa/disable", "/api/portal/me", "/api/public/portal/exchange"]) {
    assert.equal(isSessionLoss(401, url), false, url);
  }
  assert.equal(isSessionLoss(403, "/api/clients"), false);
});
