import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { zodMessage } from "./zod-message";

const refusal = (schema: z.ZodTypeAny, body: unknown, labels = {}) => {
  const r = schema.safeParse(body);
  assert.equal(r.success, false);
  return zodMessage((r as { error: z.ZodError }).error, labels);
};
const message = (schema: z.ZodTypeAny, body: unknown, labels = {}) => refusal(schema, body, labels).message;

test("le champ en cause est nommé, en français, le libellé de la route d'abord", () => {
  const schema = z.object({ phone: z.string().max(5) });
  assert.equal(message(schema, { phone: "0123456789" }), "Téléphone : 5 caractères au maximum.");
  assert.equal(message(schema, {}, { phone: "Portable" }), "Portable : à remplir.");
  assert.equal(message(z.object({ content: z.array(z.object({ items: z.array(z.string().min(1)) })) }), { content: [{ items: ["a", ""] }] }), "Conseil : à remplir.");
  assert.equal(message(z.object({ durationMinutes: z.number().positive() }), { durationMinutes: 0 }), "Durée : à remplir.");
});

test("un message écrit dans le schéma passe tel quel, précédé du champ s'il n'est qu'une fin de phrase", () => {
  const r = refusal(z.object({ email: z.string().email("Vérifiez votre adresse e-mail.") }), { email: "marie@gmail" });
  assert.deepEqual([r.message, r.field, r.errors.length], ["Vérifiez votre adresse e-mail.", "email", 1]);
  const lien = z.object({ lien: z.string().max(3, "lien trop long, utilisez le lien court") });
  assert.equal(message(lien, { lien: "abcd" }, { lien: "Avis" }), "Avis : lien trop long, utilisez le lien court.");
});

test("une adresse facultative mal écrite est dite mal écrite", () => {
  for (const schema of [z.string().email().or(z.literal("")), z.union([z.literal(""), z.string().email()])]) {
    assert.equal(message(z.object({ email: schema }), { email: "marie@" }), "E-mail : adresse incomplète ou mal écrite.");
  }
});

test("un champ sans libellé ne laisse jamais passer l'anglais de Zod", () => {
  const generic = "Un des champs n'est pas valide. Vérifiez votre saisie.";
  assert.equal(message(z.object({ x: z.string() }), {}), generic);
  assert.equal(message(z.object({}).strict(), { userId: 3 }), generic);
  assert.equal(message(z.object({ x: z.enum(["a"]) }), { x: "b" }), generic);
  assert.equal(message(z.record(z.number()), { constructor: "b" }), generic);
});
