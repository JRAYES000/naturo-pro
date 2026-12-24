import { test } from "node:test";
import assert from "node:assert/strict";
import { readBillingReturn, withoutBillingReturn } from "./billing-return";

test("retour de paiement : lu dans l'adresse, puis effacé sans toucher au reste", () => {
  assert.deepEqual(readBillingReturn("?billing=success&session_id=cs_test_a1B2c3D4"), { kind: "success", sessionId: "cs_test_a1B2c3D4" });
  assert.deepEqual(readBillingReturn("?billing=success&session_id={CHECKOUT_SESSION_ID}"), { kind: "success", sessionId: null });
  assert.deepEqual(readBillingReturn("?billing=cancel"), { kind: "cancel" });
  assert.equal(readBillingReturn("?google=ok"), null);
  assert.equal(withoutBillingReturn("?billing=success&session_id=cs_test_a1B2c3D4&google=ok"), "?google=ok");
  assert.equal(withoutBillingReturn("?billing=cancel"), "");
});
