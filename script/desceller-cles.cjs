/**
 * script/desceller-cles.cjs — remet en clair les clés Stripe et Resend des praticiennes.
 *
 * À jouer AVANT de revenir à une image d'avant la migration 0017 : elle ne sait pas lire les clés
 * chiffrées (server/user-keys.ts). Sans effet si on le rejoue. N'affiche que le nombre de clés.
 *
 *   docker exec -i naturo-pro node - < /opt/naturo-pro/src/script/desceller-cles.cjs
 */
const crypto = require("node:crypto");
const mysql = require("mysql2/promise");

// Même format et même dérivation que server/einvoicing/token-crypto.ts.
const keyFor = (purpose) => Buffer.from(crypto.hkdfSync("sha256", process.env.SESSION_SECRET, "naturo-pro", purpose, 32));
function open(value, purpose) {
  const [, iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor(purpose), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

async function main() {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT) || 3306, user: DB_USER, password: DB_PASSWORD, database: DB_NAME });
  let count = 0;
  for (const [column, purpose] of [["resend_api_key", "resend-api-key"], ["stripe_secret_key", "stripe-secret-key"]]) {
    const [rows] = await db.query(`select id, ${column} as sealed from users where ${column} like 'v1.%'`);
    for (const row of rows) {
      await db.query(`update users set ${column} = ? where id = ?`, [open(row.sealed, purpose), row.id]);
      count++;
    }
  }
  console.log("clés remises en clair :", count);
  await db.end();
}
main().catch((e) => { console.error("échec :", e.message); process.exit(1); });
