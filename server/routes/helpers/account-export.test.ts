/**
 * Export RGPD : chaque table d'une praticienne est exportée ou écartée pour une raison écrite,
 * et aucun jeton, clé ou mot de passe n'en sort.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { getTableColumns, getTableName } from "drizzle-orm";
import { storage, USER_SCOPED_TABLES } from "../../storage";
import { createTestUser, deleteTestUsers, startTestApp } from "../../test-support";
import { registerAuthRoutes } from "../auth";
import { createContext } from "../_context";
import { EXPORTED, NOT_EXPORTED, isSecretColumn } from "./account-export";

after(deleteTestUsers);

test("toute table d'une praticienne est exportée, ou écartée avec une raison", () => {
  const known = [...EXPORTED.map(([, t]) => t), ...NOT_EXPORTED.map(([t]) => t)].map((t) => getTableName(t as any)).sort();
  assert.deepEqual(known, USER_SCOPED_TABLES.map((t) => getTableName(t as any)).sort(),
    "Table ajoutée ? La nommer dans EXPORTED ou NOT_EXPORTED (account-export.ts).");
  for (const [table, reason] of NOT_EXPORTED) assert.ok(reason.length > 5, getTableName(table as any));
});

test("les colonnes qui ouvrent un accès sont reconnues", () => {
  const secrets = EXPORTED.flatMap(([, t]) => Object.keys(getTableColumns(t as any)).filter(isSecretColumn)).sort();
  assert.deepEqual(secrets, ["cancelToken", "confirmToken", "onlinePaymentSessionId", "optOutToken", "publicToken", "stripeSessionId", "token"]);
  for (const c of ["passwordHash", "totpSecret", "totpBackupCodes", "totpLastCounter", "brevoApiKey", "resendApiKey", "stripeSecretKey", "googleCalendarToken"]) {
    assert.ok(isSecretColumn(c), c);
  }
});

test("le fichier est un JSON complet, avec les documents et sans secret", async () => {
  const app = await startTestApp((a) => registerAuthRoutes(a, createContext()));
  try {
    const u = await createTestUser({ resendApiKey: "re_secret_123", stripeSecretKey: "sk_test_secret_123", photoUrl: "data:photo" });
    const c = await storage.createClient(u.id, { firstName: "Julie", lastName: "« Test »" } as any);
    await storage.ensureClientOptOutToken(c.id);
    for (let i = 0; i < 3; i++) {
      await storage.createClientDocument({ userId: u.id, clientId: c.id, filename: `${i}.pdf`, dataBase64: "A".repeat(200_000) } as any);
    }
    const inv = await storage.createInvoice({ userId: u.id, number: "F-1", status: "sent", issueDate: 1, createdAt: 1, updatedAt: 1 } as any);
    const token = await storage.ensureInvoicePublicToken(inv.id);
    await storage.replaceInvoiceItems(inv.id, [{ invoiceId: inv.id, description: "Séance" } as any]);

    const r = await (await app.as(u))("GET", "/api/auth/me/export");
    assert.equal(r.status, 200);
    assert.equal(r.data.profile.photoUrl, "data:photo");
    assert.equal(r.data.documents.length, 3);
    assert.equal(r.data.documents[2].dataBase64.length, 200_000);
    assert.equal(r.data.invoices[0].items[0].description, "Séance");
    assert.deepEqual([r.data.counts.clients, r.data.counts.documents, r.data.counts.invoices, r.data.counts.programs], [1, 3, 1, 0]);
    for (const secret of ["re_secret_123", "sk_test_secret_123", token, u.passwordHash!]) assert.ok(!r.text.includes(secret));
  } finally {
    await app.close();
  }
});
