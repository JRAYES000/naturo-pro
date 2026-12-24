import { test } from "node:test";
import assert from "node:assert/strict";
import { patchPackageSchema, sessionsConflict } from "./packages";
import { packageFormSchema, packageUpdateBody, remainingLabel } from "../../client/src/lib/package-form";

const form = { clientId: "12", name: "Pack 5 séances", totalSessions: 5, usedSessions: 3, priceCents: 25000, notes: "" };

test("modification d'un forfait : le serveur accepte ce que l'écran envoie", () => {
  const body = packageUpdateBody(packageFormSchema.parse(form));
  assert.deepEqual(patchPackageSchema.parse(body), { name: "Pack 5 séances", totalSessions: 5, usedSessions: 3, priceCents: 25000, notes: null });
});

test("total inférieur aux séances déjà faites : refusé à l'écran et au serveur", () => {
  assert.equal(packageFormSchema.safeParse({ ...form, totalSessions: 2 }).success, false);
  assert.match(sessionsConflict(2, 3)!, /3 séances sont déjà utilisées/);
  assert.equal(sessionsConflict(3, 3), null);
});

test("séances restantes en toutes lettres", () => {
  assert.equal(remainingLabel({ usedSessions: 4, totalSessions: 10 }), "6 séances restantes sur 10");
  assert.equal(remainingLabel({ usedSessions: 9, totalSessions: 10 }), "1 séance restante sur 10");
  assert.equal(remainingLabel({ usedSessions: 10, totalSessions: 10 }), "Aucune séance restante sur 10");
});
