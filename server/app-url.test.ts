import { test } from "node:test";
import assert from "node:assert/strict";
import { appUrl } from "./app-url";

test("sans variable en production, les liens mènent au site et jamais à l'ordinateur local", () => {
  assert.equal(appUrl({ NODE_ENV: "production" }), "https://app.ecole-naturo.fr");
  assert.equal(appUrl({ NODE_ENV: "development" }), "http://localhost:3000");
  assert.equal(appUrl({ APP_URL: "https://a.test/", PUBLIC_URL: "https://b.test" }), "https://a.test");
  assert.equal(appUrl({ PUBLIC_URL: "https://b.test" }), "https://b.test");
});
