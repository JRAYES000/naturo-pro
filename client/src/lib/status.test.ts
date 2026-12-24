import { test } from "node:test";
import assert from "node:assert/strict";
import { planStatus, statusMeta } from "./status";

test("formule d'un compte : gratuit, essai en cours, essai terminé, abonnée, suspendue", () => {
  const label = (plan: string, fin: number | null) => statusMeta("plan", planStatus(plan, fin, 1000)).label;
  assert.equal(label("free", null), "Gratuit");
  assert.equal(label("free", 500), "Gratuit");
  assert.equal(label("trial", 2000), "Essai");
  assert.equal(label("trial", null), "Essai", "sans date de fin : essai illimité");
  assert.equal(label("trial", 500), "Essai terminé");
  assert.equal(label("active", 500), "Abonnée");
  assert.equal(label("suspended", null), "Suspendue");
});
