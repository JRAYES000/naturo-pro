import { test } from "node:test";
import assert from "node:assert/strict";
import { maybeSamePerson, samePerson } from "./same-person";

const lea = { firstName: "Léa", lastName: "Martin" };

test("samePerson — le prénom décide, sans accent ni casse, champs inversés compris", () => {
  assert.equal(samePerson(lea, { firstName: "LEA ", lastName: "Martin" }), true);
  assert.equal(samePerson(lea, { firstName: "Martin", lastName: "Léa" }), true);
  assert.equal(samePerson(lea, { firstName: "Anne", lastName: "Martin" }), false);
  assert.equal(samePerson(lea, { firstName: null, lastName: null }), false);
  assert.equal(samePerson({ firstName: "", lastName: "Martin" }, { firstName: "", lastName: "Martin" }), false);
});

test("maybeSamePerson — sans nom ou avec la seule initiale, c'est encore elle", () => {
  assert.equal(maybeSamePerson(lea, { firstName: "L.", lastName: "Martin" }), true);
  assert.equal(maybeSamePerson(lea, { firstName: null, lastName: "" }), true);
  assert.equal(maybeSamePerson(lea, { firstName: "Anne", lastName: "Martin" }), false);
  assert.equal(maybeSamePerson(lea, { firstName: null, lastName: "Martin" }), false);
});
