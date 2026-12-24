import { test } from "node:test";
import assert from "node:assert/strict";
import { isLockedDemoUser, isLockedForDemo } from "./demo-guard";

test("compte de démonstration : reconnu en production seulement", () => {
  const avant = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    assert.equal(isLockedDemoUser({ isDemo: true, email: "a@example.invalid" }), true);
    assert.equal(isLockedDemoUser({ isDemo: false, email: "marie@demo.fr" }), true);
    assert.equal(isLockedDemoUser({ isDemo: false, email: "a@example.invalid" }), false);
    assert.equal(isLockedDemoUser(undefined), false);
    process.env.NODE_ENV = "development";
    assert.equal(isLockedDemoUser({ isDemo: true }), false);
  } finally {
    if (avant === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = avant;
  }
});

test("compte de démonstration : l'agenda reste modifiable, ni la page publique ni les envois", () => {
  for (const [m, p] of [
    ["PATCH", "/api/profile"], ["DELETE", "/api/auth/me"], ["POST", "/api/auth/2fa/setup"], ["POST", "/api/auth/change-email"],
    ["POST", "/api/broadcasts"], ["POST", "/api/appointments/3/send-reminder"], ["POST", "/api/clients/3/portal-invite"],
    ["POST", "/api/notes/3/compte-rendu/envoyer"], ["POST", "/API/Categories/"],
    ["PUT", "/api/email-templates/rappel"], ["DELETE", "/api/email-templates/preview"],
  ]) assert.equal(isLockedForDemo(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ["GET", "/api/profile"], ["GET", "/api/auth/me"], ["POST", "/api/auth/login"], ["POST", "/api/auth/logout"],
    ["POST", "/api/appointments"], ["PATCH", "/api/clients/3"], ["POST", "/api/public/marie/book"],
    ["POST", "/api/email-templates/rappel/preview"],
  ]) assert.equal(isLockedForDemo(m, p), false, `${m} ${p}`);
});
