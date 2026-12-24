import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { zodMessage } from "./zod-message";

const schema = z.object({
  phone: z.string().max(5),
  email: z.string().email("Vérifiez votre adresse e-mail."),
});
const refuse = (body: unknown, labels = {}) => {
  const r = schema.safeParse(body);
  assert.equal(r.success, false);
  return zodMessage((r as { error: z.ZodError }).error, labels);
};

test("le champ en cause est nommé, en français", () => {
  assert.equal(refuse({ phone: "0123456789", email: "a@b.fr" }, { phone: "Téléphone" }).message, "Téléphone : 5 caractères au plus.");
  assert.equal(refuse({ email: "a@b.fr" }, { phone: "Téléphone" }).message, "Téléphone : à remplir.");
});

test("un message écrit dans le schéma passe tel quel", () => {
  const r = refuse({ phone: "0123", email: "marie@gmail" });
  assert.equal(r.message, "Vérifiez votre adresse e-mail.");
  assert.equal(r.field, "email");
  assert.equal(r.errors.length, 1);
});

test("un champ sans libellé ne laisse jamais passer l'anglais de Zod", () => {
  assert.doesNotMatch(refuse({ email: "a@b.fr" }).message, /Required|Invalid|phone/);
});
