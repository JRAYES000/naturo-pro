/**
 * server/auth.test.ts
 *
 * Garde-fou contre la régression qui rendait la suppression de compte RGPD
 * impossible : `DELETE /api/auth/me` comparait `hashPassword(saisie)` au hash
 * stocké. bcrypt tirant un sel aléatoire à chaque appel, l'égalité était TOUJOURS
 * fausse → 403 systématique, même avec le bon mot de passe.
 *
 * Si le premier test casse, c'est que quelqu'un a réintroduit la comparaison par
 * égalité de hash quelque part.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import cookieParser from "cookie-parser";
import { hashPassword, newToken, readSessionToken, SESSION_COOKIE, verifyPassword } from "./auth";

const PWD = "un-mot-de-passe-correct";

test("hashPassword n'est PAS déterministe — comparer deux hashs est toujours faux", () => {
  assert.notEqual(hashPassword(PWD), hashPassword(PWD));
});

test("verifyPassword accepte le bon mot de passe", () => {
  assert.equal(verifyPassword(PWD, hashPassword(PWD)), true);
});

test("verifyPassword refuse un mauvais mot de passe", () => {
  assert.equal(verifyPassword("mauvais", hashPassword(PWD)), false);
});

test("verifyPassword refuse un hash vide sans lever (compte sans mot de passe, ex. Google)", () => {
  assert.equal(verifyPassword(PWD, ""), false);
});

/** Requête passée par le vrai cookie-parser, comme en production. */
function requete(entetes: Record<string, string>): any {
  const req: any = { headers: entetes, header: (n: string) => entetes[n.toLowerCase()] };
  cookieParser()(req, {} as any, () => {});
  return req;
}

test("readSessionToken rend le jeton d'un cookie ou d'un en-tête Bearer", () => {
  const jeton = newToken();
  assert.equal(readSessionToken(requete({ cookie: `${SESSION_COOKIE}=${jeton}` })), jeton);
  assert.equal(readSessionToken(requete({ authorization: `Bearer ${jeton}` })), jeton);
  assert.equal(readSessionToken(requete({})), null);
});

test("readSessionToken refuse tout ce qui n'est pas un jeton émis par l'application", () => {
  for (const valeur of ["j:[0]", "j:1", "j:true", 'j:{"a":1}', "0", "abc", newToken().toUpperCase(), newToken() + "0"]) {
    assert.equal(readSessionToken(requete({ cookie: `${SESSION_COOKIE}=${encodeURIComponent(valeur)}` })), null, valeur);
    assert.equal(readSessionToken(requete({ authorization: `Bearer ${valeur}` })), null, valeur);
  }
});
