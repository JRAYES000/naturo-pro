import { test } from "node:test";
import assert from "node:assert/strict";
import { errorSummary, errorResponse, isDuplicateKeyError, messageForUser, GENERIC_ERROR_MESSAGE } from "./errors";

/** Forme d'une DrizzleQueryError : la requête et ses paramètres sont dans le message. */
function drizzleError(cause: Record<string, unknown>) {
  return Object.assign(new Error("Failed query: insert into clients (last_name, allergies) values (?, ?)\nparams: Durand,gluten"), {
    query: "insert into clients (last_name, allergies) values (?, ?)",
    params: ["Durand", "gluten"],
    cause,
  });
}

test("une erreur de base ne livre ni la requête ni les données saisies", () => {
  const err = drizzleError({ code: "ER_BAD_NULL_ERROR", sqlMessage: "Column 'last_name' cannot be null" });
  assert.deepEqual(errorResponse(err), { status: 500, message: GENERIC_ERROR_MESSAGE });
  assert.equal(messageForUser(err), GENERIC_ERROR_MESSAGE);

  const journal = errorSummary(err);
  assert.match(journal, /ER_BAD_NULL_ERROR/);
  assert.match(journal, /last_name/, "le nom de la colonne aide à dépanner");
  assert.doesNotMatch(journal, /Durand|gluten|insert into/);
});

test("la valeur recopiée par MariaDB est masquée, apostrophe comprise", () => {
  const journal = errorSummary(drizzleError({
    code: "ER_DUP_ENTRY",
    sqlMessage: "Duplicate entry 'l'olivier@exemple.fr' for key 'users_email_unique'",
  }));
  assert.doesNotMatch(journal, /olivier/);
  assert.match(journal, /users_email_unique/);
});

test("un doublon est reconnu sous l'enveloppe de Drizzle, une colonne vide n'en est pas un", () => {
  assert.equal(isDuplicateKeyError(drizzleError({ code: "ER_DUP_ENTRY", errno: 1062 })), true);
  assert.equal(isDuplicateKeyError(Object.assign(new Error("UNIQUE constraint failed"), { code: "SQLITE_CONSTRAINT_UNIQUE" })), true);
  assert.equal(isDuplicateKeyError(drizzleError({ code: "SQLITE_CONSTRAINT_NOTNULL" })), false);
  assert.equal(isDuplicateKeyError(new Error("autre chose")), false);
});

test("un texte trop long pour la base se dit, sans citer la colonne", () => {
  const { status, message } = errorResponse(drizzleError({ code: "ER_DATA_TOO_LONG", sqlMessage: "Data too long for column 'city' at row 1" }));
  assert.equal(status, 400);
  assert.match(message, /trop long/);
  assert.doesNotMatch(message, /city/);
  // Ce que MariaDB répond quand la coupe tombe au milieu d'un « é » (relevé sur 11.8).
  const accents = drizzleError({ code: "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD", sqlMessage: "Incorrect string value: '\\xC3' for column `users`.`bio` at row 1" });
  assert.equal(errorResponse(accents).status, 400);
});

test("un nombre trop grand pour la base se dit aussi", () => {
  const { status, message } = errorResponse(drizzleError({ code: "ER_WARN_DATA_OUT_OF_RANGE", sqlMessage: "Out of range value for column 'price_cents' at row 1" }));
  assert.equal(status, 400);
  assert.match(message, /trop grand/);
});

test("une erreur métier garde son message, une erreur imprévue garde sa pile au journal", () => {
  assert.deepEqual(errorResponse(Object.assign(new Error("Créneau déjà pris"), { status: 409 })), { status: 409, message: "Créneau déjà pris" });
  const inattendue = new TypeError("x is undefined");
  assert.deepEqual(errorResponse(inattendue), { status: 500, message: GENERIC_ERROR_MESSAGE });
  assert.match(errorSummary(inattendue), /TypeError: x is undefined[\s\S]+errors\.test\.ts/);
});

test("un envoi trop lourd ou illisible est expliqué en français", () => {
  assert.deepEqual(errorResponse({ type: "entity.too.large", status: 413, message: "request entity too large" }), { status: 413, message: "Fichier trop volumineux." });
  assert.equal(errorResponse({ type: "entity.parse.failed", status: 400, message: "Unexpected token" }).message, "Requête illisible.");
});
