import { test } from "node:test";
import assert from "node:assert/strict";
import { bootUrl } from "./boot-url";

const depuis = (url: string) => {
  const { pathname, search, hash } = new URL(url, "https://app.exemple.fr");
  return bootUrl({ pathname, search, hash });
};

test("un lien vers l'inscription garde son paramètre et ouvre la bonne page", () => {
  assert.equal(depuis("/inscription?parrain=ABCD12"), "/?parrain=ABCD12#/inscription");
  assert.equal(depuis("/inscription?fbclid=x"), "/?fbclid=x#/inscription");
  assert.equal(depuis("/login?utm_source=lettre"), "/?utm_source=lettre#/login");
  assert.equal(depuis("/app/agenda"), "/#/app/agenda");
});

test("un paramètre écrit derrière le # est ramené devant", () => {
  assert.equal(depuis("/#/app?billing=success"), "/?billing=success#/app");
  assert.equal(depuis("/?utm_source=a#/manage/abc?utm_medium=b"), "/?utm_source=a&utm_medium=b#/manage/abc");
});

test("les pages publiques et les adresses déjà correctes ne bougent pas", () => {
  for (const url of ["/", "/?fbclid=x", "/p/marie", "/p/marie/book/3?gclid=1", "/book", "/#/app/agenda", "/?billing=success#/app", "/#fonctionnalites"]) {
    assert.equal(depuis(url), null, url);
  }
});
