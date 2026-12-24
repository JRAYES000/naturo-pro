/**
 * La production ne connaît que les colonnes écrites dans migrations-mysql/. Une colonne ajoutée au
 * schéma sans `npm run db:generate:mysql` passe tous les tests en local et fait tomber la page en ligne.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import { is } from "drizzle-orm";
import * as mysql from "./schema-mysql";

const META = "migrations-mysql/meta";

test("migrations — la dernière migration MySQL contient tout le schéma", () => {
  const dernier = readdirSync(META).filter((f) => f.endsWith("_snapshot.json")).sort().at(-1)!;
  const instantane = JSON.parse(readFileSync(`${META}/${dernier}`, "utf8"));
  const enBase = Object.values<any>(instantane.tables)
    .flatMap((t) => Object.values<any>(t.columns).map((c) => `${t.name}.${c.name} ${c.type}${c.notNull ? " obligatoire" : ""}`));
  const dansLeCode = Object.values(mysql)
    .filter((t): t is MySqlTable => is(t, MySqlTable))
    .map((t) => getTableConfig(t))
    .flatMap((t) => t.columns.map((c) => `${t.name}.${c.name} ${c.getSQLType()}${c.notNull ? " obligatoire" : ""}`));

  assert.ok(dansLeCode.length > 200, "aucune colonne trouvée : le repérage des tables est cassé");
  assert.deepEqual(dansLeCode.sort(), enBase.sort(), "schéma et migrations divergent : npm run db:generate:mysql");
});
