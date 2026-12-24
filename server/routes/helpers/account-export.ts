/**
 * server/routes/helpers/account-export.ts — toutes les données d'un compte en un fichier JSON (RGPD)
 *
 * Le fichier s'écrit table par table et par petits lots : les documents joints sont stockés en
 * base64, un export entier en mémoire pourrait dépasser plusieurs centaines de Mo.
 */
import type { Writable } from "node:stream";
import { once } from "node:events";
import { storage, USER_SCOPED_TABLES } from "../../storage";
import {
  invoices, consultationNotes, appointments, clients, appointmentCategories, availabilitySlots, sessions,
  anamnesisResponses, anamnesisTemplates, programs, clientDocuments, packages, naturalSolutions, emailTemplates,
  aiChatMessages, aiDiscussions, aiChatUsage, contentPosts, stripeProcessedSessions, analyticsEvents,
  aiSavedReplies, blockedDates, einvoicingConnections, clientFollowups, clientBroadcasts, clientPortalTokens,
  programCheckins, slugHistory,
} from "@shared/schema-active";
import { publicUser } from "./tokens";

type UserTable = (typeof USER_SCOPED_TABLES)[number];

/** Nom de chaque table dans le fichier. */
export const EXPORTED: [string, UserTable][] = [
  ["categories", appointmentCategories],
  ["availability", availabilitySlots],
  ["blockedDates", blockedDates],
  ["clients", clients],
  ["appointments", appointments],
  ["notes", consultationNotes],
  ["followups", clientFollowups],
  ["anamnesisTemplates", anamnesisTemplates],
  ["anamnesisResponses", anamnesisResponses],
  ["programs", programs],
  ["programCheckins", programCheckins],
  ["packages", packages],
  ["invoices", invoices],
  ["naturalSolutions", naturalSolutions],
  ["emailTemplates", emailTemplates],
  ["broadcasts", clientBroadcasts],
  ["contentPosts", contentPosts],
  ["discussions", aiDiscussions],
  ["discussionMessages", aiChatMessages],
  ["savedReplies", aiSavedReplies],
  ["previousPageAddresses", slugHistory],
  ["documents", clientDocuments],
];

/** Tables laissées de côté, chacune pour une raison écrite. */
export const NOT_EXPORTED: [UserTable, string][] = [
  [sessions, "jetons de connexion"],
  [clientPortalTokens, "jetons de l'espace cliente"],
  [einvoicingConnections, "jetons de la plateforme de facturation"],
  [stripeProcessedSessions, "marqueur technique des paiements"],
  [analyticsEvents, "mesure d'usage interne"],
  [aiChatUsage, "compteur de quota"],
];

/** Colonne qui ouvre un accès : jeton, clé, mot de passe, identifiant de paiement. */
export const isSecretColumn = (name: string): boolean =>
  /token|secret|apikey|password|totp(?!enabledat)|sessionid/i.test(name);

const withoutSecrets = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !isSecretColumn(k)));

export async function writeAccountExport(out: Writable, user: { id: number }): Promise<void> {
  const write = async (text: string) => {
    if (!out.write(text)) await Promise.race([once(out, "drain"), once(out, "close")]);
    if (out.destroyed) throw new Error("téléchargement interrompu");
  };
  const counts: Record<string, number> = {};
  await write(`{\n"exportedAt": ${JSON.stringify(new Date().toISOString())},\n"profile": ${JSON.stringify(withoutSecrets(publicUser(user)!), null, 2)}`);
  for (const [name, table] of EXPORTED) {
    // Un document pèse jusqu'à 5 Mo : un seul à la fois.
    const limit = table === clientDocuments || table === contentPosts ? 1 : 200;
    counts[name] = 0;
    await write(`,\n"${name}": [`);
    for (let after = 0; ;) {
      const rows = await storage.listUserRows(table, user.id, after, limit);
      for (const row of rows) {
        const items = table === invoices ? { items: await storage.getInvoiceItems(row.id) } : {};
        await write(`${counts[name]++ ? "," : ""}\n${JSON.stringify({ ...withoutSecrets(row), ...items })}`);
      }
      if (rows.length < limit) break;
      after = rows[rows.length - 1].id;
    }
    await write("]");
  }
  await write(`,\n"counts": ${JSON.stringify(counts)}\n}\n`);
}
