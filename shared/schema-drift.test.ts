/**
 * shared/schema-drift.test.ts — Test de non-divergence des schémas Drizzle
 *
 * Vérifie que schema.ts (SQLite) et schema-mysql.ts (MySQL) exportent les mêmes
 * tables, avec les mêmes colonnes, obligatoires aux mêmes endroits.
 *
 * Runner : node:test (intégré Node 24), lancé via `npm run test` (tsx --test).
 * Aucune connexion DB — uniquement les définitions Drizzle statiques.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";

import * as sqlite from "./schema";
import * as mysql from "./schema-mysql";

// ─── Tables à comparer : toutes celles qu'exporte l'un ou l'autre schéma ─────
// La liste tenue à la main avait déjà quatre tables de retard.
const NAME = Symbol.for("drizzle:Name");
const tablesOf = (schema: Record<string, any>) =>
  Object.keys(schema).filter((k) => schema[k] && typeof schema[k] === "object" && NAME in schema[k]).sort();

/** Colonnes d'une table, avec leur caractère obligatoire : « email* », « phone ». */
const columnsOf = (table: any): string[] =>
  Object.values(getTableColumns(table) as Record<string, { name: string; notNull: boolean }>)
    .map((c) => `${c.name}${c.notNull ? "*" : ""}`)
    .sort();

// ─── Test 1 : mêmes tables des deux côtés ────────────────────────────────────
test("drift — mêmes tables exportées SQLite↔MySQL", () => {
  assert.ok(tablesOf(sqlite as any).length > 30, "aucune table trouvée : le repérage des exports est cassé");
  assert.deepEqual(tablesOf(sqlite as any), tablesOf(mysql as any));
});

// Obligatoires en production, facultatives en local : y écrire `null` passe les tests et échoue
// chez les praticiennes. La liste ne doit que raccourcir. Elle subsiste parce que drizzle-kit ne
// sait pas reconstruire une table indexée sur une base locale existante (« index already exists »).
const STRICTER_IN_PRODUCTION = new Set([
  "appointmentCategories.is_active", "appointments.reminder_sent",
  ...["email_reminders_enabled", "public_page_enabled", "is_demo", "theme_preference", "daily_recap_enabled",
    "reminder_hour_local", "recap_hour_local", "billing_vat_enabled", "billing_vat_rate", "billing_vat_on_debits",
    "auto_invoice_on_completed", "booking_requires_approval", "booking_new_clients_allowed",
    "invoice_counter_year", "invoice_counter_value", "review_request_enabled"].map((c) => `users.${c}`),
]);

// ─── Test 2 : mêmes colonnes, obligatoires aux mêmes endroits ────────────────
for (const nom of tablesOf(sqlite as any)) {
  test(`drift — colonnes de la table "${nom}" identiques SQLite↔MySQL (* = obligatoire)`, () => {
    const production = columnsOf((mysql as any)[nom])
      .map((c) => (STRICTER_IN_PRODUCTION.has(`${nom}.${c.slice(0, -1)}`) ? c.slice(0, -1) : c));
    assert.deepEqual(columnsOf((sqlite as any)[nom]), production);
  });
}

// ─── Test 3 : exhaustivité du cascade RGPD ───────────────────────────────────
// Toute table portant un `user_id` DOIT figurer dans USER_SCOPED_TABLES, sinon la
// suppression de compte (RGPD art. 17) laisse des données orphelines derrière elle.
// C'est exactement ce qui était arrivé : 7 tables couvertes sur 18, dont les
// documents de santé des clients.
test("cascade RGPD — toute table avec user_id est couverte par deleteUserCascade", async () => {
  const { USER_SCOPED_TABLES } = await import("../server/storage");

  const couvertes = new Set(
    (USER_SCOPED_TABLES as readonly any[]).map((t) => Object.values(getTableColumns(t))[0].table[Symbol.for("drizzle:Name")]),
  );

  const manquantes: string[] = [];
  for (const [exportName, t] of Object.entries(sqlite as Record<string, any>)) {
    if (!t || typeof t !== "object" || !(Symbol.for("drizzle:Name") in t)) continue;
    const nomTable = t[Symbol.for("drizzle:Name")];
    if (nomTable === "users") continue; // supprimée à part, en dernier
    const aUserId = Object.values(getTableColumns(t) as Record<string, { name: string }>)
      .some((c) => c.name === "user_id");
    if (aUserId && !couvertes.has(nomTable)) manquantes.push(`${exportName} ("${nomTable}")`);
  }

  assert.deepEqual(
    manquantes,
    [],
    `Tables avec user_id absentes de USER_SCOPED_TABLES (server/storage.ts) :\n  ${manquantes.join("\n  ")}\n` +
      `→ leurs lignes survivraient à la suppression du compte.`,
  );
});

// ─── Test 5 : une migration MySQL se rejoue ──────────────────────────────────
// MariaDB valide chaque ligne aussitôt : sans `IF NOT EXISTS`, une migration coupée en route échoue au
// démarrage suivant, et l'application ne revient pas. drizzle-kit ne l'écrit pas : à ajouter à la main
// après `npm run db:generate:mysql`.
test("migrations MySQL — rejouables si l'arrêt survient en route", () => {
  const files = readdirSync("migrations-mysql").filter((f) => f.endsWith(".sql") && f >= "0017");
  assert.ok(files.length >= 3);
  for (const f of files) {
    const once = readFileSync(`migrations-mysql/${f}`, "utf8").split("\n")
      .filter((l) => /^(CREATE|DROP|ALTER TABLE \S+ (ADD|DROP)) /.test(l) && !/ IF (NOT )?EXISTS /.test(l));
    assert.deepEqual(once, [], f);
  }
});

// ─── Test 4 : le DDL SQLite crée bien TOUTES les tables du schéma ─────────────
// Six tables (assistant IA + base de connaissances) manquaient au bloc
// `CREATE TABLE IF NOT EXISTS` de server/storage.ts. Sur une base vierge — clone du
// dépôt, intégration continue — le Naturobot était entièrement cassé et
// deleteUserCascade levait « no such table », donc la suppression de compte RGPD
// échouait. Invisible en production, où les tables existent via les migrations MySQL.
test("DDL SQLite — aucune table du schéma ne manque à la création", async () => {
  const { db } = await import("../server/db");
  const manquantes: string[] = [];
  for (const t of Object.values(sqlite as Record<string, any>)) {
    if (!t || typeof t !== "object" || !(NAME in t)) continue;
    try {
      await (db as any).all(`SELECT 1 FROM ${t[NAME]} LIMIT 1`);
    } catch {
      manquantes.push(t[NAME]);
    }
  }
  assert.deepEqual(
    manquantes, [],
    `Tables déclarées dans shared/schema.ts mais jamais créées par le DDL SQLite de `
      + `server/storage.ts :\n  ${manquantes.join("\n  ")}`,
  );
});
