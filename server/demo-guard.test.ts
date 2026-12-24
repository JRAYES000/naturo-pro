import { test } from "node:test";
import assert from "node:assert/strict";
import { isLockedForDemo } from "./demo-guard";

test("compte de démonstration : l'agenda reste modifiable, pas la page publique, les envois ni l'IA", () => {
  for (const [m, p] of [
    ["PATCH", "/api/profile"], ["DELETE", "/api/auth/me"], ["POST", "/api/auth/2fa/setup"], ["POST", "/api/auth/change-email"],
    ["POST", "/api/broadcasts"], ["POST", "/api/appointments/3/send-reminder"], ["POST", "/api/clients/3/portal-invite"],
    ["POST", "/api/notes/3/compte-rendu/envoyer"], ["POST", "/API/discussions/3/messages/"], ["POST", "/api/content/generate"],
  ]) assert.equal(isLockedForDemo(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ["GET", "/api/profile"], ["GET", "/api/auth/me"], ["POST", "/api/auth/login"], ["POST", "/api/auth/logout"],
    ["POST", "/api/appointments"], ["PATCH", "/api/clients/3"], ["POST", "/api/public/marie/book"],
  ]) assert.equal(isLockedForDemo(m, p), false, `${m} ${p}`);
});
