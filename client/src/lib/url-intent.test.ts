import { test } from "node:test";
import assert from "node:assert/strict";
import { readIntent, withIntent } from "./url-intent";

test("une intention écrite se relit à l'identique", () => {
  for (const intent of [
    { isNew: true, client: 12, id: null, filter: null },
    { isNew: false, client: null, id: 7, filter: null },
    { isNew: false, client: null, id: null, filter: "retard" },
  ]) {
    assert.deepEqual(readIntent(withIntent("/app/agenda", intent).split("?")[1]), intent);
  }
});

test("sans intention, l'adresse reste nue ; une valeur illisible est ignorée", () => {
  assert.equal(withIntent("/app/agenda", {}), "/app/agenda");
  assert.deepEqual(readIntent("?client=abc&id=-3&new=oui"), { isNew: false, client: null, id: null, filter: null });
});
