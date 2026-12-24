/**
 * script/retour-arriere.cjs — prépare la base pour une image d'avant la migration 0017.
 *
 * À jouer AVANT d'y revenir : cette version-là ne sait ni lire les clés chiffrées (server/user-keys.ts), ni
 * remplir les variables d'e-mail récentes, ni laisser une relance éteinte, ni déduire un acompte.
 * Sans effet si on le rejoue. N'affiche ni clé, ni donnée de cliente.
 *
 *   docker exec -i naturo-pro node - < /opt/naturo-pro/src/script/retour-arriere.cjs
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

/** Bloc {{#if}} autour d'une variable inconnue : l'ancienne version retire le bloc, au lieu de montrer le code. */
const guard = (html, pattern) => html.split(/(\{\{#if[\s\S]*?\{\{\/if\}\})/)
  .map((part, i) => (i % 2 ? part : part.replace(pattern, (m) => `{{#if ${/appointment\.payment|confirmLink/.exec(m)[0]}}}${m}{{/if}}`)))
  .join("");

/** Modèle d'e-mail enregistré par la version récente, lisible par l'ancienne. */
function forOldVersion(html) {
  const renamed = html
    .replace(/\{\{\s*client\.firstName\s*\}\}/g, "{{client.name}}")
    .replace(/\{\{\s*appointment\.(?:when|day)\s*\}\}/g, "{{appointment.date}}");
  const button = /<a\b[^>]*\{\{\s*confirmLink\s*\}\}[^>]*>[\s\S]*?<\/a>/g;
  const line = /<(p|li)\b[^>]*>(?:(?!<\/?\1\b|\{\{)[\s\S])*\{\{\s*appointment\.payment\s*\}\}(?:(?!<\/?\1\b|\{\{)[\s\S])*<\/\1>/g;
  return [button, line, /\{\{\s*(?:appointment\.payment|confirmLink)\s*\}\}/g].reduce(guard, renamed);
}

async function main() {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT) || 3306, user: DB_USER, password: DB_PASSWORD, database: DB_NAME });
  let keys = 0;
  for (const [column, purpose] of [["resend_api_key", "resend-api-key"], ["stripe_secret_key", "stripe-secret-key"]]) {
    const [rows] = await db.query(`select id, ${column} as sealed from users where ${column} like 'v1.%'`);
    for (const row of rows) {
      await db.query(`update users set ${column} = ? where id = ?`, [open(row.sealed, purpose), row.id]);
      keys++;
    }
  }
  let templates = 0;
  const [saved] = await db.query("select id, subject, body_html as body from email_templates");
  for (const row of saved) {
    const [subject, body] = [forOldVersion(row.subject), forOldVersion(row.body)];
    if (subject === row.subject && body === row.body) continue;
    await db.query("update email_templates set subject = ?, body_html = ? where id = ?", [subject, body, row.id]);
    templates++;
  }
  // L'ancienne version relance dès que le modèle existe : celui d'une relance éteinte est mis de côté.
  // De retour sur la version récente : update email_templates set kind = 'relance' where kind = 'relance_coupee'.
  const [muted] = await db.query("update email_templates t join users u on u.id = t.user_id set t.kind = 'relance_coupee' where t.kind = 'relance' and u.followup_enabled = 0");
  const [prepaid] = await db.query("select id from invoices where prepaid_cents > 0 and status in ('issued', 'sent')");
  console.log(`clés remises en clair : ${keys} ; modèles d'e-mail adaptés : ${templates} ; relances éteintes mises de côté : ${muted.affectedRows}`);
  console.log("factures dont la page publique redemandera l'acompte déjà versé (identifiants) :", prepaid.map((row) => row.id).join(", ") || "aucune");
  await db.end();
}

// Lu sur l'entrée standard (docker exec), le fichier s'appelle « [stdin] » ; importé par son test, il ne touche à rien.
if (require.main === module || __filename === "[stdin]") main().catch((e) => { console.error("échec :", e.message); process.exit(1); });
module.exports = { forOldVersion };
