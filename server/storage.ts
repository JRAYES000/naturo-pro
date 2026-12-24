/**
 * server/storage.ts — Database access layer
 *
 * Uses the Drizzle `db` instance from ./db (SQLite or MySQL depending on the
 * DB_DRIVER environment variable).  All methods are async/await.
 *
 * Dual-driver notes
 * ─────────────────
 * • SQLite Drizzle  : supports .returning() — we use it for inserts/updates.
 * • MySQL Drizzle   : no .returning() — we re-select after write operations.
 *   The `insertOrUpdate` helpers below abstract that difference.
 *
 * • .get() is SQLite-only.  We use the `first()` helper instead (works on
 *   both drivers since db.select()... always returns a Promise<Row[]>).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import {
  users, appointmentCategories, availabilitySlots, clients, appointments,
  consultationNotes, sessions, invoices, invoiceItems, emailTemplates,
  anamnesisTemplates, anamnesisResponses, programs, clientDocuments, naturalSolutions,
  packages, aiChatMessages, aiDiscussions, aiChatUsage,
  assistantSettings, kbDocuments, kbChunks, contentPosts, stripeProcessedSessions,
  analyticsEvents, aiSavedReplies, blockedDates, einvoicingConnections,
  clientFollowups, clientBroadcasts, clientPortalTokens, programCheckins, medications, slugHistory,
} from "@shared/schema-active";
import type {
  User, InsertUser, AppointmentCategory, InsertCategory, AvailabilitySlot,
  InsertAvailability, Client, InsertClient, Appointment, InsertAppointment,
  ConsultationNote, InsertNote, Session, Invoice, InsertInvoice,
  InvoiceItem, InsertInvoiceItem, EmailTemplate,
  AnamnesisTemplate, InsertAnamnesisTemplate, AnamnesisResponse, InsertAnamnesisResponse,
  Program, InsertProgram, ClientDocument, InsertClientDocument,
  NaturalSolution, InsertNaturalSolution,
  Package, InsertPackage, AiChatMessage, AiChatUsage,
  AssistantSettings, KbDocument, KbChunk, ContentPost, AnalyticsEvent,
  AiSavedReply, BlockedDate, EInvoicingConnection, ClientFollowup, ClientBroadcast,
  ClientPortalToken, ProgramCheckin, Medication,
} from "@shared/schema-active";
import type { AiDiscussion } from "@shared/schema";
import { eq, ne, and, gt, gte, lt, lte, desc, like, or, sql, isNull, isNotNull, inArray, notInArray, getTableColumns } from "drizzle-orm";
import { db, DB_DRIVER } from "./db";
import { errorSummary, isDuplicateKeyError } from "./errors";
import type { SeoProfile } from "./seo-pages";
import { rankThemes } from "./social-content";
import { NATUROBOT_FEEDBACK_EVENT } from "./naturobot";
import { DISCUSSION_DEFAULT_TITLE } from "@shared/naturobot";
// Fonction pure (formatage du numéro) — pas de cycle : invoices.ts n'importe pas storage.
import { buildInvoiceNumber, invoiceNumberPrefix, getYearFromMs } from "./invoices";
import { isProvisionalNumber } from "./einvoicing/document";
import { creditedByInvoice } from "@shared/invoice-amounts";
import { maybeSamePerson } from "@shared/same-person";
import { noteHasContent } from "@shared/consultation-note";
import { openUserKeys, sealUserKeys, isSealed, USER_KEY_FIELDS } from "./user-keys";
import { CLIENT_HEALTH_FIELDS } from "@shared/plan-access";

/**
 * Facture sans l'identité figée de la praticienne : son logo en base64 pèse jusqu'à 270 Ko par
 * document, et aucune liste ne l'affiche.
 */
export type InvoiceSummary = Omit<Invoice, "practitionerSnapshot">;
const { practitionerSnapshot: _snapshot, ...INVOICE_SUMMARY } = getTableColumns(invoices);

// Re-export db so that routes.ts can import it directly (backwards-compat)
export { db };

/** Spécialités stockées en JSON texte → tableau. Ne lève jamais. */
function parseSpecialties(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [];
  } catch {
    return [];
  }
}

// ── Chantier C — types de projection pour les hot paths de storage.ts ──────────
// listAppointments alimente GET /api/appointments (Agenda + Dashboard), GET
// /api/stats/overview, le récapitulatif du jour et la relance. La réservation publique passe par
// listOverlapping. Champs vérifiés par grep exhaustif de tous les consommateurs serveur (stats.ts,
// reminders.ts, appointments.ts) et frontend (Agenda.tsx, Dashboard.tsx, ClientDetail.tsx,
// ConsultationNote.tsx, Settings.tsx). Ne PAS ajouter de champ ici sans vérifier ses consommateurs.
export type AppointmentListRow = Pick<Appointment,
  | "id" | "userId" | "clientId" | "categoryId"
  | "startAt" | "endAt" | "status"
  | "clientFirstName" | "clientLastName" | "clientEmail" | "clientPhone"
  | "notesBefore" | "location" | "googleMeetLink"
  | "paymentStatus" | "paymentAmountCents" | "source"
  | "reminderSent" | "reminderSentAt"
  | "clientConfirmedAt" | "clientCancelledAt"
  // confirmToken / cancelToken : lus par le test e2e via GET /api/appointments
  // après génération par le cron de rappel J-1 (server/routes/reminders.ts).
  // Non consommés côté client, mais font partie du contrat de l'endpoint
  // /api/appointments — laisser ces 2 colonnes dans la projection.
  | "confirmToken" | "cancelToken"
>;

/** Créneau occupé d'un agenda (`listOverlapping`). */
export type BusyAppointment = Pick<Appointment, "id" | "startAt" | "endAt" | "status" | "clientFirstName" | "clientLastName">;

// listAppointmentsForReminder alimente uniquement le cron de rappel J-1
// (server/routes/helpers/reminders.ts : sendRemindersForUser + buildReminder).
export type AppointmentReminderRow = Pick<Appointment,
  | "id" | "userId" | "categoryId" | "clientId"
  | "clientFirstName" | "clientLastName" | "clientEmail"
  | "startAt" | "location" | "paymentStatus" | "notesBefore" | "googleMeetLink"
  | "status" | "reminderSent" | "clientCancelledAt"
  | "confirmToken" | "cancelToken"
>;

// ── Schéma SQLite (développement) ────────────────────────────────────────────
//
// Les tables ne sont plus créées ici. Ce bloc contenait ~450 lignes de
// CREATE TABLE et d'ALTER TABLE écrites à la main, qu'il fallait tenir en phase
// avec shared/schema.ts à chaque évolution — et qui ont fini par diverger : six
// tables (assistant IA, base de connaissances) manquaient, rendant le Naturobot
// inopérant et la suppression de compte RGPD impossible sur toute base vierge.
//
// La source unique est désormais shared/schema.ts, appliquée par `drizzle-kit push`
// (script npm `db:push`, lancé automatiquement par `predev` et `pretest`).
// En production MySQL, c'est `drizzle-kit migrate` sur des migrations versionnées.


// ── Migrations MySQL (production) ────────────────────────────────────────────
//
// Remplace ~180 lignes d'ALTER TABLE et de CREATE TABLE best-effort, chacune dans son
// try/catch : on ne savait jamais ce qui avait réellement été appliqué, un échec pour
// une vraie raison (droits, disque plein) était indiscernable d'un « déjà fait », et
// l'app démarrait quand même sur un schéma incomplet.
//
// Désormais : migrations versionnées générées depuis shared/schema-mysql.ts
// (`drizzle-kit generate --config=drizzle.config.mysql.ts`), appliquées une seule fois
// et tracées dans la table `__drizzle_migrations`.
//
// La base de production a été AMORCÉE le 28/07/2026 : son schéma correspondait déjà
// exactement au schéma Drizzle (vérifié colonne par colonne), la migration 0000 y a donc
// été marquée appliquée sans être rejouée.
//
// ⚠️ Échec = arrêt du démarrage, volontairement. Une application qui tourne sur un schéma
// à moitié migré corrompt des données ; mieux vaut un redémarrage qui échoue bruyamment.
async function runMysqlMigrations(): Promise<void> {
  const { migrate } = await import("drizzle-orm/mysql2/migrator");
  await migrate(db, { migrationsFolder: "migrations-mysql" });
  console.log("[db][migrate] migrations MySQL à jour");
}

// Backfill : rattache les messages legacy (discussion_id NULL) à une discussion
// « Discussion générale » par praticienne. Idempotent : ne fait rien si tout est rattaché.
export async function backfillLegacyDiscussions(): Promise<void> {
  try {
    const orphans = await storage.listLegacyChatUserIds(); // userIds ayant des messages sans discussionId
    for (const userId of orphans) {
      const disc = await storage.createDiscussion({
        userId, clientId: null, theme: null, title: "Discussion générale",
      });
      await storage.assignLegacyMessagesToDiscussion(userId, disc.id);
    }
    if (orphans.length) console.log(`[db][backfill] ${orphans.length} fil(s) legacy → « Discussion générale »`);
  } catch (e: any) {
    console.warn("[db][backfill] discussions legacy (best-effort) :", errorSummary(e));
  }
}

/** Rattrapage des notes sans fiche (cf. linkOrphanNotes). Idempotent, best-effort. */
async function linkOrphanNotes(): Promise<void> {
  await storage.linkOrphanNotes().catch((e) => console.warn("[db][backfill] notes sans fiche :", errorSummary(e)));
}

/**
 * Promesse résolue lorsque les migrations MySQL sont appliquées.
 * En SQLite (dev), no-op résolu immédiatement. index.ts l'attend avant de seeder.
 * Rejette si une migration échoue : l'application ne démarre pas sur un schéma incomplet.
 * Chaîne ensuite le backfill des discussions legacy (idempotent, best-effort).
 */
export const migrationsReady: Promise<void> =
  (DB_DRIVER === "mysql" ? runMysqlMigrations() : Promise.resolve())
    .then(() => backfillLegacyDiscussions())
    .then(linkOrphanNotes)
    .then(async () => void (await sealPlainUserKeys()));

/**
 * Chiffre les clés Stripe et Resend enregistrées en clair avant le 24/12/2026. Sans effet
 * ensuite. Un échec les laisse en clair : elles restent lisibles, personne n'est bloqué.
 */
export async function sealPlainUserKeys(): Promise<number> {
  let sealed = 0;
  try {
    const rows = await db.select({ id: users.id, resendApiKey: users.resendApiKey, stripeSecretKey: users.stripeSecretKey }).from(users);
    for (const { id, ...keys } of rows) {
      const plain = Object.fromEntries(USER_KEY_FIELDS.filter((f) => keys[f] && !isSealed(keys[f])).map((f) => [f, keys[f]]));
      if (!Object.keys(plain).length) continue;
      await storage.updateUser(id, plain);
      sealed++;
    }
    if (sealed) console.log(`[db][clés] ${sealed} compte(s) : clés Stripe et Resend chiffrées`);
  } catch (e) {
    console.warn("[db][clés] chiffrement reporté :", errorSummary(e));
  }
  return sealed;
}

// ── Dual-driver write helpers ─────────────────────────────────────────────────

/** Colonnes d'un document sans son contenu, qui pèse plusieurs mégaoctets. */
const DOCUMENT_META = {
  id: clientDocuments.id,
  userId: clientDocuments.userId,
  clientId: clientDocuments.clientId,
  filename: clientDocuments.filename,
  mimeType: clientDocuments.mimeType,
  sizeBytes: clientDocuments.sizeBytes,
  kind: clientDocuments.kind,
  sharedWithClient: clientDocuments.sharedWithClient,
  createdAt: clientDocuments.createdAt,
};

/**
 * Perform an INSERT and return the inserted row.
 *
 * SQLite: uses .returning() (single round-trip).
 * MySQL : inserts then re-selects by auto-generated id.
 */
async function dbInsertReturning<T extends { id: number }>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  values: any,
): Promise<T> {
  if (DB_DRIVER !== "mysql") {
    // SQLite path — .returning() is supported
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = await (db as any).insert(table).values(values).returning();
    return rows[0] as T;
  }
  // MySQL path — insert then re-select
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await (db as any).insert(table).values(values);
  // mysql2 result[0] is a ResultSetHeader with insertId
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insertId: number = (result as any)[0]?.insertId ?? result?.insertId;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any).select().from(table).where(eq(table.id, insertId));
  return rows[0] as T;
}

/**
 * Perform an UPDATE and return the updated row (or undefined if not found).
 *
 * SQLite: uses .returning().
 * MySQL : updates then re-selects.
 */
async function dbUpdateReturning<T extends { id: number }>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  id: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patch: any,
): Promise<T | undefined> {
  // Aucun champ connu dans l'envoi : rien à écrire, et Drizzle refuse une mise à jour vide.
  if (Object.values(patch).every((v) => v === undefined)) {
    return (await db.select().from(table).where(eq(table.id, id)))[0] as T | undefined;
  }
  if (DB_DRIVER !== "mysql") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = await (db as any).update(table).set(patch).where(eq(table.id, id)).returning();
    return rows[0] as T | undefined;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).update(table).set(patch).where(eq(table.id, id));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any).select().from(table).where(eq(table.id, id));
  return rows[0] as T | undefined;
}

/** Ligne de `users` telle que le code la lit : clés Stripe et Resend déchiffrées. */
async function userRow(query: Promise<User[]>): Promise<User | undefined> {
  return openUserKeys((await query)[0]);
}
const userRows = async (query: Promise<User[]>): Promise<User[]> => (await query).map((u) => openUserKeys(u)!);

// ── first() helper ────────────────────────────────────────────────────────────
// Replaces .get() which is SQLite-only.
async function first<T>(queryPromise: Promise<T[]>): Promise<T | undefined> {
  const rows = await queryPromise;
  return rows[0];
}

/**
 * Toutes les tables portant une colonne `user_id`, dans l'ordre de suppression
 * du cascade RGPD (`deleteUserCascade`). `users` est exclue : elle est supprimée
 * en dernier, à part.
 *
 * Cette liste EST le droit à l'effacement (RGPD art. 17). L'ancienne version du
 * cascade en couvrait 7 sur 18 : les documents clients (PDF d'analyses, donc des
 * données de santé au sens de l'art. 9), les anamnèses, les programmes, les
 * forfaits et l'historique IA survivaient à la suppression du compte, alors que
 * la réponse affichait « toutes vos données ont été supprimées ».
 *
 * Exhaustivité vérifiée par shared/schema-drift.test.ts : ajouter une table avec
 * un `user_id` sans l'ajouter ici fait échouer les tests.
 *
 * NB : natural_solutions contient aussi les solutions GLOBALES (user_id NULL),
 * qui ne matchent pas `eq(userId, …)` et sont donc préservées. Voulu.
 */
export const USER_SCOPED_TABLES = [
  invoices,
  consultationNotes,
  appointments,
  clients,
  appointmentCategories,
  availabilitySlots,
  sessions,
  anamnesisResponses,
  anamnesisTemplates,
  programs,
  clientDocuments,
  packages,
  naturalSolutions,
  emailTemplates,
  aiChatMessages,
  aiDiscussions,
  aiChatUsage,
  contentPosts,
  stripeProcessedSessions,
  analyticsEvents,
  aiSavedReplies,
  blockedDates,
  einvoicingConnections,
  clientFollowups,
  clientBroadcasts,
  clientPortalTokens,
  programCheckins,
  slugHistory,
] as const;

/**
 * Ce qui reste d'un compte inactif qui a émis des factures (pièces à conserver 10 ans).
 * Toute autre table à `user_id` est vidée par `eraseHealthData`, une table ajoutée demain comprise.
 */
const KEPT_WITH_INVOICES: readonly unknown[] = [
  invoices, stripeProcessedSessions, slugHistory, analyticsEvents,
  appointmentCategories, availabilitySlots,
  clients, // traitées à part : seules les fiches facturées restent, sans donnée de santé
];

/**
 * Sérialise les tâches d'un même utilisateur : une chaîne de promesses par userId.
 * Node est mono-thread, donc il suffit d'enchaîner — aucune primitive de verrou.
 * Utilisé par la numérotation des factures, où lire et incrémenter le compteur
 * doivent former un tout indivisible.
 *
 * Une tâche lancée depuis une tâche en cours de la même praticienne passe tout de suite : placée
 * derrière elle dans la file, elle l'attendrait, et les deux se bloqueraient pour toujours.
 */
const filesParUser = new Map<number, Promise<unknown>>();
type Tour = { userId: number; enCours: boolean; parent?: Tour };
const tourActuel = new AsyncLocalStorage<Tour>();
export function serialiserParUser<T>(userId: number, action: () => Promise<T>): Promise<T> {
  const parent = tourActuel.getStore();
  for (let t = parent; t; t = t.parent) if (t.enCours && t.userId === userId) return action();
  const tour: Tour = { userId, enCours: true, parent };
  const tache = () => tourActuel.run(tour, async () => {
    try { return await action(); } finally { tour.enCours = false; }
  });
  const precedent = filesParUser.get(userId) ?? Promise.resolve();
  // .catch() sur le maillon précédent : un échec ne doit pas bloquer la file.
  const suivant = precedent.then(tache, tache);
  // On mémorise une version « neutralisée » pour ne pas propager d'unhandled rejection.
  const file = suivant.then(() => undefined, () => undefined);
  filesParUser.set(userId, file);
  // La file vide est oubliée, sauf si une autre tâche s'y est ajoutée entre-temps.
  void file.then(() => { if (filesParUser.get(userId) === file) filesParUser.delete(userId); });
  return suivant;
}

function parseMetadata(raw: string | null): Record<string, unknown> {
  try { return JSON.parse(raw || "{}") ?? {}; } catch { return {}; }
}

/** Contenu du Studio sans son fond d'image, qui pèse jusqu'à plusieurs Mo (cf. getContentPostBackground). */
export type ContentPostSummary = Omit<ContentPost, "backgroundImage">;
type ContentPostPatch = {
  body?: string; status?: string; title?: string; publishedAt?: number | null;
  slidesJson?: string | null; backgroundImage?: string | null;
};
const CONTENT_POST_SUMMARY = {
  id: contentPosts.id, userId: contentPosts.userId, channel: contentPosts.channel,
  format: contentPosts.format, theme: contentPosts.theme, title: contentPosts.title,
  body: contentPosts.body, status: contentPosts.status, slidesJson: contentPosts.slidesJson,
  createdAt: contentPosts.createdAt, updatedAt: contentPosts.updatedAt,
  publishedAt: contentPosts.publishedAt,
};

/** Lignes modifiées : better-sqlite3 rend { changes }, mysql2 rend [{ affectedRows }]. */
export function affectedRows(result: any): number {
  return Number(result?.changes ?? result?.[0]?.affectedRows ?? 0);
}

/** Compte sans sa photo ni son logo, qui pèsent plusieurs centaines de Ko : assez partout où rien ne les affiche. */
export type LightUser = Omit<User, "photoUrl" | "billingLogoBase64">;
const lightUserColumns = () => {
  const { photoUrl: _photo, billingLogoBase64: _logo, ...columns } = getTableColumns(users);
  return columns;
};

/** Ce que l'import Google compare avant d'écrire, événement compris. */
const GOOGLE_LINK_COLUMNS = {
  id: appointments.id,
  googleEventId: appointments.googleEventId,
  userId: appointments.userId,
  clientId: appointments.clientId,
  clientFirstName: appointments.clientFirstName,
  source: appointments.source,
  location: appointments.location,
  notesBefore: appointments.notesBefore,
  status: appointments.status,
  startAt: appointments.startAt,
  endAt: appointments.endAt,
};
export type GoogleLinkedAppointment = Pick<Appointment, keyof typeof GOOGLE_LINK_COLUMNS>;

/** Page publique d'une praticienne : son compte, ses prestations, et le profil que lisent les moteurs. */
export type PublicPage = { user: User; categories: AppointmentCategory[]; profile: SeoProfile };

// ── Interface ─────────────────────────────────────────────────────────────────
/** Ligne de la liste des comptes, côté administration. */
export type AdminUserRow = Pick<User, "id" | "email" | "name" | "slug" | "plan" | "trialEndsAt" | "stripeSubscriptionId"
  | "emailVerifiedAt" | "onboardingCompletedAt" | "createdAt"> & {
  _stats: { appointments: number; clients: number; invoices: number };
};

export interface IStorage {
  // Users
  getUserById(id: number): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserBySlug(slug: string): Promise<User | undefined>;
  getUserBySlugLight(slug: string): Promise<LightUser | undefined>;
  createUser(data: InsertUser & { createdAt: number }): Promise<User>;
  updateUser(id: number, patch: Partial<User>): Promise<User | undefined>;
  countUsers(): Promise<number>;
  listUsersWithGoogleToken(): Promise<LightUser[]>;
  listUsersWithEmailConfig(): Promise<LightUser[]>;
  listUsersWithStripeKey(): Promise<LightUser[]>;
  recordEmailResult(userId: number, error: string | null): Promise<void>;
  listPublicProfilesForSeo(): Promise<SeoProfile[]>;
  getPublicPage(slug: string): Promise<PublicPage | undefined>;
  getSeoProfileBySlug(slug: string): Promise<SeoProfile | undefined>;
  // Phase 3 Lot 4 — admin
  listUsersForAdmin(limit: number, offset: number): Promise<AdminUserRow[]>;
  countAppointmentsForUser(userId: number): Promise<number>;
  countClientsForUser(userId: number): Promise<number>;
  countInvoicesForUser(userId: number): Promise<number>;
  getUserByEmailVerifyToken(token: string): Promise<User | undefined>;
  getUserByPasswordResetToken(token: string): Promise<User | undefined>;

  // Sessions
  createSession(userId: number, token: string, expiresAt: number): Promise<Session>;
  getSessionByToken(token: string): Promise<Session | undefined>;
  deleteSession(token: string): Promise<void>;
  purgeExpiredSessions(): Promise<number>;
  deleteSessionsForUser(userId: number): Promise<void>;

  // Categories
  listCategories(userId: number): Promise<AppointmentCategory[]>;
  getCategory(id: number): Promise<AppointmentCategory | undefined>;
  createCategory(data: InsertCategory): Promise<AppointmentCategory>;
  updateCategory(id: number, patch: Partial<AppointmentCategory>): Promise<AppointmentCategory | undefined>;
  deleteCategory(id: number): Promise<void>;

  // Availability
  listAvailability(userId: number): Promise<AvailabilitySlot[]>;
  replaceAvailability(userId: number, slots: InsertAvailability[]): Promise<AvailabilitySlot[]>;

  // Clients
  listClients(userId: number, search?: string): Promise<Client[]>;
  getClient(id: number): Promise<Client | undefined>;
  findClientByEmail(userId: number, email: string): Promise<Client | undefined>;
  createClient(userId: number, data: InsertClient): Promise<Client>;
  updateClient(id: number, patch: Partial<Client>): Promise<Client | undefined>;
  appointmentsToErase(client: Client): Promise<{ hers: Appointment[]; kept: number }>;
  deleteClient(id: number): Promise<void>;

  // Appointments
  // Chantier C (projection colonnes, 30/07/2026) : listAppointments alimente l'Agenda,
  // le Dashboard, /api/stats/overview et la disponibilité publique — c'est LE hot path
  // (audit perf : ~61ms de mapping Drizzle sur 27 colonnes × 4000 lignes vs ~10ms en SQL
  // brut). Les consommateurs (grep exhaustif server/routes/*.ts + client/src/pages/*)
  // n'utilisent que les 20 champs listés ci-dessous ; le retour est donc réduit à un
  // Pick<Appointment,...> plutôt qu'un Appointment complet. Colonnes exclues, jamais lues
  // par aucun consommateur : confirmToken, cancelToken, stripeSessionId, googleEventId,
  // depositAmountCents, reviewEmailSentAt, createdAt.
  listAppointments(userId: number, from?: number, to?: number): Promise<AppointmentListRow[]>;
  listAllAppointments(userId: number): Promise<Appointment[]>;
  listAppointmentCategories(userId: number, ids: number[]): Promise<Array<{ id: number; categoryId: number | null }>>;
  listOverlapping(userId: number, from: number, to: number): Promise<BusyAppointment[]>;
  getAppointment(id: number): Promise<Appointment | undefined>;
  // Consommateur unique : server/routes/helpers/google-sync.ts (import Google Calendar).
  getAppointmentByGoogleEventId(userId: number, googleEventId: string): Promise<GoogleLinkedAppointment | undefined>;
  listAppointmentsByGoogleEventIds(userId: number, ids: string[]): Promise<GoogleLinkedAppointment[]>;
  // Consommateur unique : google-sync.ts (réconciliation suppression). N'utilise que id/googleEventId/source.
  listAppointmentsWithGoogleEventId(userId: number, from: number, to: number): Promise<Pick<Appointment, "id" | "clientId" | "googleEventId" | "source" | "status" | "endAt">[]>;
  listAppointmentsToSyncToGoogle(userId: number, now: number): Promise<Appointment[]>;
  appointmentHasRecords(id: number): Promise<boolean>;
  deleteFutureGoogleBlocks(userId: number, now: number): Promise<number>;
  getAppointmentByConfirmToken(token: string): Promise<Appointment | undefined>;
  getAppointmentByCancelToken(token: string): Promise<Appointment | undefined>;
  getAppointmentByStripeSessionId(sessionId: string): Promise<Appointment | undefined>;
  // PHASE 3.5-B — Manage token
  setCancelToken(appointmentId: number, token: string): Promise<Appointment | undefined>;
  ensureCancelToken(appointmentId: number): Promise<string>;
  // Consommateur unique : server/routes/helpers/reminders.ts (cron rappel J-1). Grep
  // exhaustif de sendRemindersForUser + buildReminder → 16 champs sur 27.
  listAppointmentsForReminder(userId: number, fromMs: number, toMs: number): Promise<AppointmentReminderRow[]>;
  createAppointment(data: InsertAppointment): Promise<Appointment>;
  createAppointments(series: InsertAppointment[]): Promise<Appointment[]>;
  updateAppointment(id: number, patch: Partial<Appointment>): Promise<Appointment | undefined>;
  deleteAppointment(id: number): Promise<"deleted" | "cancelled">;
  listClientAppointments(clientId: number): Promise<Appointment[]>;

  // Notes
  getNoteByAppointment(appointmentId: number): Promise<ConsultationNote | undefined>;
  getNote(id: number): Promise<ConsultationNote | undefined>;
  listClientNotes(clientId: number): Promise<ConsultationNote[]>;
  createNote(data: InsertNote & { createdAt: number; updatedAt: number }): Promise<ConsultationNote>;
  updateNote(id: number, patch: Partial<ConsultationNote>): Promise<ConsultationNote | undefined>;

  // Phase 3 Lot 5 — GDPR : cascade delete
  deleteUserCascade(userId: number): Promise<void>;

  // Phase 3 — Reminders log
  listAppointmentsForReminderLog(userId: number, fromTs: number, toTs: number): Promise<Appointment[]>;

  // Avis Google — RDV passés depuis ≥ 2j sans demande d'avis envoyée
  listAppointmentsForReviewRequest(userId: number, beforeMs: number): Promise<Appointment[]>;

  // Invoices
  listInvoices(userId: number, opts?: { status?: string; from?: number; to?: number; clientId?: number }): Promise<InvoiceSummary[]>;
  listInvoiceNumbers(userId: number, prefix: string): Promise<string[]>;
  getInvoice(id: number): Promise<Invoice | undefined>;
  getInvoiceItems(invoiceId: number): Promise<InvoiceItem[]>;
  createInvoice(data: InsertInvoice & { createdAt: number; updatedAt: number }): Promise<Invoice>;
  createInvoiceWithItems(data: InsertInvoice & { createdAt: number; updatedAt: number }, items: Omit<InsertInvoiceItem, "invoiceId">[]): Promise<Invoice>;
  updateInvoice(id: number, patch: Partial<Invoice>): Promise<Invoice | undefined>;
  deleteInvoice(id: number): Promise<void>;
  replaceInvoiceItems(invoiceId: number, items: InsertInvoiceItem[]): Promise<InvoiceItem[]>;
  getInvoiceByAppointment(userId: number, appointmentId: number): Promise<Invoice | undefined>;
  listCreditNotes(invoiceId: number): Promise<InvoiceSummary[]>;
  isStripeSessionProcessed(sessionId: string): Promise<boolean>;
  markStripeSessionProcessed(userId: number, sessionId: string, appointmentId: number | null): Promise<boolean>;
  unmarkStripeSession(sessionId: string): Promise<void>;
  nextInvoiceCounter(userId: number, year: number): Promise<number>;
  issueInvoice(id: number, userId: number, now: number, patch: Partial<Invoice>): Promise<Invoice | undefined>;

  // PHASE 3.5-C — Email templates
  getEmailTemplate(userId: number, kind: string): Promise<EmailTemplate | undefined>;
  listEmailTemplates(userId: number): Promise<EmailTemplate[]>;
  upsertEmailTemplate(userId: number, kind: string, data: { subject: string; bodyHtml: string }): Promise<EmailTemplate>;

  // Anamnèse — templates et réponses
  listAnamnesisTemplates(userId: number): Promise<AnamnesisTemplate[]>;
  getAnamnesisTemplate(id: number): Promise<AnamnesisTemplate | undefined>;
  createAnamnesisTemplate(data: InsertAnamnesisTemplate & { userId: number }): Promise<AnamnesisTemplate>;
  updateAnamnesisTemplate(id: number, patch: Partial<AnamnesisTemplate>): Promise<AnamnesisTemplate | undefined>;
  deleteAnamnesisTemplate(id: number): Promise<void>;
  createAnamnesisResponse(data: Omit<InsertAnamnesisResponse, "createdAt"> & { userId: number; token: string }): Promise<AnamnesisResponse>;
  getAnamnesisResponseByToken(token: string): Promise<AnamnesisResponse | undefined>;
  getAnamnesisResponse(id: number): Promise<AnamnesisResponse | undefined>;
  updateAnamnesisResponse(id: number, patch: Partial<AnamnesisResponse>): Promise<AnamnesisResponse | undefined>;
  deleteAnamnesisResponse(id: number): Promise<void>;
  listAnamnesisResponses(userId: number, clientId?: number): Promise<AnamnesisResponse[]>;

  // Programmes d'hygiène de vie
  listPrograms(userId: number, clientId?: number): Promise<Program[]>;
  getProgram(id: number): Promise<Program | undefined>;
  createProgram(data: InsertProgram & { userId: number }): Promise<Program>;
  updateProgram(id: number, patch: Partial<Program>): Promise<Program | undefined>;
  deleteProgram(id: number): Promise<void>;

  // Documents client
  listClientDocuments(userId: number, clientId: number): Promise<Omit<ClientDocument, "dataBase64">[]>;
  getClientDocument(id: number): Promise<ClientDocument | undefined>;
  getClientDocumentMeta(id: number): Promise<Omit<ClientDocument, "dataBase64"> | undefined>;
  createClientDocument(data: InsertClientDocument): Promise<Omit<ClientDocument, "dataBase64">>;
  deleteClientDocument(id: number): Promise<void>;

  // Base de solutions naturelles (globales + perso du praticien)
  listNaturalSolutions(userId: number): Promise<NaturalSolution[]>;
  getNaturalSolution(id: number): Promise<NaturalSolution | undefined>;
  createNaturalSolution(data: InsertNaturalSolution): Promise<NaturalSolution>;
  updateNaturalSolution(id: number, patch: Partial<NaturalSolution>): Promise<NaturalSolution | undefined>;
  deleteNaturalSolution(id: number): Promise<void>;
  countGlobalNaturalSolutions(): Promise<number>;

  // Forfaits / carnets de séances
  listPackages(userId: number, clientId?: number): Promise<Package[]>;
  getPackage(id: number): Promise<Package | undefined>;
  createPackage(data: InsertPackage & { userId: number }): Promise<Package>;
  updatePackage(id: number, patch: Partial<Package>): Promise<Package | undefined>;
  usePackageSession(id: number, userId: number): Promise<Package | null>;
  restorePackageSession(id: number, userId: number): Promise<Package | null>;
  deletePackage(id: number): Promise<void>;

  // Assistant IA — discussions
  listDiscussions(userId: number): Promise<AiDiscussion[]>;
  getDiscussion(id: number): Promise<AiDiscussion | undefined>;
  createDiscussion(d: { userId: number; clientId: number | null; theme: string | null; title?: string }): Promise<AiDiscussion>;
  updateDiscussion(id: number, patch: Partial<{ title: string; theme: string | null; clientId: number | null }>): Promise<AiDiscussion | undefined>;
  touchDiscussion(id: number): Promise<void>;
  deleteDiscussion(id: number): Promise<void>;
  detachClientFromDiscussions(clientId: number): Promise<void>;
  // Assistant IA — messages (scopés par discussion)
  listDiscussionMessages(discussionId: number, limit?: number): Promise<AiChatMessage[]>;
  createDiscussionMessage(d: { discussionId: number; userId: number; role: string; content: string }): Promise<AiChatMessage>;
  deleteDiscussionMessages(discussionId: number, ids: number[]): Promise<void>;
  searchDiscussionMessages(userId: number, q: string, limit?: number): Promise<AiChatMessage[]>;
  // Backfill legacy
  listLegacyChatUserIds(): Promise<number[]>;
  assignLegacyMessagesToDiscussion(userId: number, discussionId: number): Promise<void>;
  // Quota (inchangé)
  incrementAiChatUsage(userId: number, day: string): Promise<number>;
  decrementAiChatUsage(userId: number, day: string): Promise<void>;

  // Assistant IA — instructions globales + base de connaissances (RAG)
  getAssistantInstructions(): Promise<string>;
  setAssistantInstructions(text: string): Promise<void>;
  listKbDocuments(): Promise<KbDocument[]>;
  createKbDocument(d: { title: string; filename: string | null; mimeType: string | null; charCount: number; status: string; error: string | null; folder?: string | null }): Promise<KbDocument>;
  updateKbDocument(id: number, patch: { status: string; error: string | null }): Promise<KbDocument | undefined>;
  deleteKbDocument(id: number): Promise<void>;
  deleteKbChunks(documentId: number): Promise<void>;
  insertKbChunks(rows: { documentId: number; chunkIndex: number; content: string; embedding: string }[]): Promise<void>;
  listAllKbChunks(): Promise<KbChunk[]>;

  // Studio contenu
  createContentPost(d: { userId: number; channel: string; format: string; theme: string | null; title: string; body: string; slidesJson?: string | null; backgroundImage?: string | null }): Promise<ContentPostSummary>;
  listContentPosts(userId: number, status?: string): Promise<ContentPostSummary[]>;
  getContentPostBackground(id: number): Promise<{ userId: number; backgroundImage: string | null } | undefined>;
  getContentPost(id: number): Promise<ContentPostSummary | undefined>;
  updateContentPost(id: number, patch: ContentPostPatch): Promise<ContentPostSummary | undefined>;
  deleteContentPost(id: number): Promise<void>;
  getClientThemeStats(userId: number, sinceMs: number): Promise<Array<{ theme: string; count: number }>>;
  updateUserMarketing(userId: number, patch: { marketingTone: string | null; marketingAudience: string | null }): Promise<void>;
  markStudioIntroSeen(userId: number): Promise<void>;

  // Lot 1 (action 9) — analytics de conversion
  createAnalyticsEvent(userId: number, event: string, metadata?: Record<string, unknown>): Promise<void>;
  countAnalyticsByEvent(sinceMs?: number): Promise<Array<{ event: string; count: number }>>;
  listRecentAnalyticsEvents(limit?: number): Promise<Array<AnalyticsEvent & { userName: string | null }>>;
  purgeBlockedFeatureEvents(beforeMs: number): Promise<void>;
  listUserAnalyticsEvents(userId: number, event: string): Promise<AnalyticsEvent[]>;
  listAnalyticsEventsByName(event: string, limit?: number): Promise<AnalyticsEvent[]>;
  deleteNaturobotFeedback(userId: number, match: { discussionId: number } | { messageId: number }): Promise<void>;
  // Lot 1 (action 11) — purge des comptes gratuits inactifs
  listPurgeCandidates(cutoffMs: number): Promise<LightUser[]>;
}

// ── Implementation ────────────────────────────────────────────────────────────
export class DatabaseStorage implements IStorage {
  // ── Users ──────────────────────────────────────────────────────────────────
  async getUserById(id: number): Promise<User | undefined> {
    return userRow(db.select().from(users).where(eq(users.id, id)));
  }

  /** Compte de la session, lu à chaque appel : sans la photo ni le logo, trop lourds pour cet usage. */
  async getSessionUser(id: number): Promise<LightUser | undefined> {
    return userRow(db.select(lightUserColumns()).from(users).where(eq(users.id, id)));
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    return userRow(db.select().from(users).where(eq(users.email, email.toLowerCase())));
  }

  async getUserBySlug(slug: string): Promise<User | undefined> {
    const current = await userRow(db.select().from(users).where(eq(users.slug, slug)));
    if (current) return current;
    const past = await this.pastSlugOwner(slug);
    return past ? this.getUserById(past) : undefined;
  }

  /** Comme `getUserBySlug`, sans photo ni logo : pour un créneau ou un sous-domaine. */
  async getUserBySlugLight(slug: string): Promise<LightUser | undefined> {
    const current = await userRow(db.select(lightUserColumns()).from(users).where(eq(users.slug, slug)));
    if (current) return current;
    const past = await this.pastSlugOwner(slug);
    return past ? this.getSessionUser(past) : undefined;
  }

  /** À qui appartenait cette ancienne adresse de page. */
  private async pastSlugOwner(slug: string): Promise<number | undefined> {
    const [past] = await db.select({ userId: slugHistory.userId }).from(slugHistory).where(eq(slugHistory.slug, slug));
    return past?.userId;
  }

  /** Garde l'ancienne adresse de page à sa propriétaire ; `next`, si elle la reprend, sort de l'historique. */
  async rememberSlug(userId: number, previous: string, next: string): Promise<void> {
    await db.delete(slugHistory).where(and(eq(slugHistory.userId, userId), inArray(slugHistory.slug, [previous, next])));
    await db.insert(slugHistory).values({ userId, slug: previous, createdAt: Date.now() });
  }

  /** Compte rattaché à un abonnement ou à un client Stripe de la plateforme. */
  async getUserByStripe(ids: { subscriptionId?: string | null; customerId?: string | null }): Promise<User | undefined> {
    const bySubscription = ids.subscriptionId
      ? await userRow(db.select().from(users).where(eq(users.stripeSubscriptionId, ids.subscriptionId)))
      : undefined;
    if (bySubscription || !ids.customerId) return bySubscription;
    return userRow(db.select().from(users).where(eq(users.stripeCustomerId, ids.customerId)));
  }

  async getUserByEmailVerifyToken(token: string): Promise<User | undefined> {
    return userRow(db.select().from(users).where(eq(users.emailVerifyToken, token)));
  }

  async getUserByPasswordResetToken(token: string): Promise<User | undefined> {
    return userRow(db.select().from(users).where(eq(users.passwordResetToken, token)));
  }

  async deleteUserCascade(userId: number): Promise<void> {
    // invoice_items est la seule table sans user_id : on passe par les factures.
    const userInvoices = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.userId, userId));
    for (const inv of userInvoices) {
      await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id));
    }
    // Puis TOUTES les tables portant un user_id (cf. USER_SCOPED_TABLES).
    for (const table of USER_SCOPED_TABLES) {
      await db.delete(table).where(eq((table as any).userId, userId));
    }
    await db.delete(users).where(eq(users.id, userId));
  }

  /** Lignes d'une table d'un compte, par lots : l'export ne charge jamais tout en mémoire. */
  async listUserRows(table: (typeof USER_SCOPED_TABLES)[number], userId: number, afterId: number, limit: number): Promise<any[]> {
    const t = table as any;
    return db.select().from(t).where(and(eq(t.userId, userId), gt(t.id, afterId))).orderBy(t.id).limit(limit);
  }

  /** Au moins une facture ou un avoir émis (les devis et les brouillons n'engagent à rien). */
  async hasIssuedInvoices(userId: number): Promise<boolean> {
    const rows = await db.select({ id: invoices.id }).from(invoices)
      .where(and(eq(invoices.userId, userId), ne(invoices.status, "draft"), ne(invoices.docType, "devis"))).limit(1);
    return rows.length > 0;
  }

  /** Rendez-vous à venir, ou pris depuis `since`, hors agenda personnel importé de Google. */
  async hasRecentOrFutureAppointments(userId: number, since: number, now = Date.now()): Promise<boolean> {
    const rows = await db.select({ id: appointments.id }).from(appointments).where(and(
      eq(appointments.userId, userId),
      or(isNull(appointments.status), notInArray(appointments.status, ["cancelled", "blocked"])),
      or(isNull(appointments.source), ne(appointments.source, "google")),
      or(gt(appointments.startAt, now), gte(appointments.createdAt, since)),
    )).limit(1);
    return rows.length > 0;
  }

  /**
   * Compte inactif qui a émis des factures : tout part sauf les factures, leurs lignes et
   * l'identité de facturation. Le compte peut se rouvrir ; sa page publique est hors ligne.
   */
  async eraseHealthData(userId: number): Promise<void> {
    for (const table of USER_SCOPED_TABLES) {
      if (!KEPT_WITH_INVOICES.includes(table)) await db.delete(table).where(eq((table as any).userId, userId));
    }
    const invoiced = await db.select({ id: invoices.clientId }).from(invoices).where(eq(invoices.userId, userId));
    const kept = invoiced.map((r: { id: number | null }) => r.id).filter(Boolean) as number[];
    await db.delete(clients).where(and(eq(clients.userId, userId), ...(kept.length ? [notInArray(clients.id, kept)] : [])));
    await db.update(clients).set({
      ...Object.fromEntries(CLIENT_HEALTH_FIELDS.map((f) => [f, null])), optOutToken: null,
    } as any).where(eq(clients.userId, userId));
    await this.updateUser(userId, {
      publicPageEnabled: false, dashboardNote: null, stripeSubscriptionId: null, googleCalendarToken: null, googleCalendarEmail: null,
      resendApiKey: null, stripeSecretKey: null, brevoApiKey: null, smsRemindersEnabled: false,
    } as any);
  }

  async createUser(data: InsertUser & { createdAt: number }): Promise<User> {
    return openUserKeys(await dbInsertReturning<User>(users, sealUserKeys({ ...data, email: data.email.toLowerCase() })))!;
  }

  async updateUser(id: number, patch: Partial<User>): Promise<User | undefined> {
    return openUserKeys(await dbUpdateReturning<User>(users, id, sealUserKeys(patch)));
  }

  async countUsers(): Promise<number> {
    const rows = await db.select({ c: sql<number>`count(*)` }).from(users);
    return rows[0]?.c ?? 0;
  }

  async listUsersWithGoogleToken(): Promise<LightUser[]> {
    const rows = await userRows(db.select(lightUserColumns()).from(users).where(isNotNull(users.googleCalendarToken)));
    return rows.filter((u) => !!u.googleCalendarToken);
  }

  /** Praticiennes qui encaissent avec leur propre compte Stripe, la dernière inscrite d'abord. */
  async listUsersWithStripeKey(): Promise<LightUser[]> {
    const rows = await userRows(db.select(lightUserColumns()).from(users).where(isNotNull(users.stripeSecretKey)).orderBy(desc(users.createdAt)));
    return rows.filter((u) => !!u.stripeSecretKey);
  }

  // ── Base publique des médicaments (BDPM) ───────────────────────────────────

  async countMedications(): Promise<number> {
    const rows = await db.select({ c: sql<number>`count(*)` }).from(medications);
    return Number(rows[0]?.c ?? 0);
  }

  async lastMedicationsUpdate(): Promise<number | null> {
    const rows = await db.select({ m: sql<number>`max(${medications.updatedAt})` }).from(medications);
    return rows[0]?.m ? Number(rows[0].m) : null;
  }

  /**
   * Recherche par mots (tous présents, sans accents) dans les noms ; les noms qui
   * commencent par le premier mot d'abord, puis les spécialités commercialisées.
   * `normalizedWords` : déjà en minuscules sans accents (bdpm.normalizeSearch).
   */
  async searchMedications(normalizedWords: string[], limit = 15): Promise<Medication[]> {
    const words = normalizedWords.map((w) => w.replace(/[%_\\]/g, "")).filter(Boolean).slice(0, 4);
    if (!words.length) return [];
    return db.select().from(medications)
      .where(and(...words.map((w) => like(medications.search, `%${w}%`))))
      .orderBy(sql`case when ${medications.search} like ${words[0] + "%"} then 0 else 1 end`, desc(medications.commercialized), medications.name)
      .limit(limit);
  }

  /**
   * Remplace la copie locale par une nouvelle version du fichier : mise à jour par
   * lots (insertion ou remplacement selon le code CIS), puis suppression des
   * spécialités absentes du nouveau fichier.
   */
  async replaceMedications(rows: Array<Omit<Medication, "updatedAt">>, now: number): Promise<void> {
    const cols = ["name", "search", "form", "routes", "holder", "commercialized", "updated_at"];
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500).map((r) => ({ ...r, updatedAt: now }));
      const q: any = db.insert(medications).values(batch as any);
      if (DB_DRIVER === "mysql") {
        const key = (c: string) => (c === "updated_at" ? "updatedAt" : c);
        await q.onDuplicateKeyUpdate({ set: Object.fromEntries(cols.map((c) => [key(c), sql.raw(`VALUES(\`${c}\`)`)])) });
      } else {
        const key = (c: string) => (c === "updated_at" ? "updatedAt" : c);
        await q.onConflictDoUpdate({ target: medications.cis, set: Object.fromEntries(cols.map((c) => [key(c), sql.raw(`excluded.${c}`)])) });
      }
    }
    await db.delete(medications).where(sql`${medications.updatedAt} < ${now}`);
  }

  // ── Lot 3c — parrainage ────────────────────────────────────────────────────

  async getUserByReferralCode(code: string): Promise<User | undefined> {
    if (!code) return undefined;
    return userRow(db.select().from(users).where(eq(users.referralCode, code.trim().toUpperCase())));
  }

  /** Code de parrainage personnel, créé au premier besoin (8 caractères sans ambiguïté). */
  async ensureReferralCode(userId: number): Promise<string> {
    const u = await this.getUserById(userId);
    if (!u) throw new Error(`Utilisateur ${userId} introuvable`);
    if ((u as any).referralCode) return (u as any).referralCode;
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let essai = 0; essai < 8; essai++) {
      const bytes = randomBytes(8);
      let code = "";
      for (let i = 0; i < bytes.length; i++) code += alphabet[bytes[i] % alphabet.length];
      try {
        await db.update(users).set({ referralCode: code } as any).where(and(eq(users.id, userId), isNull(users.referralCode)));
        const after = await this.getUserById(userId);
        if ((after as any)?.referralCode) return (after as any).referralCode;
      } catch (e: any) {
        if (!isDuplicateKeyError(e)) throw e;
      }
    }
    throw new Error("Code de parrainage impossible à générer");
  }

  /**
   * Réserve la récompense d'une filleule : la mise à jour conditionnelle (encore
   * vide) garantit qu'un webhook rejoué ne récompense pas deux fois.
   */
  async claimReferralReward(userId: number, now = Date.now()): Promise<boolean> {
    await db.update(users).set({ referralRewardedAt: now } as any)
      .where(and(eq(users.id, userId), isNull(users.referralRewardedAt)));
    const after = await this.getUserById(userId);
    return (after as any)?.referralRewardedAt === now;
  }

  async listReferredUsers(userId: number): Promise<LightUser[]> {
    return userRows(db.select(lightUserColumns()).from(users).where(eq(users.referredByUserId, userId)).orderBy(desc(users.createdAt)));
  }

  /** Lot 3b — praticiennes ayant activé les rappels SMS par leur compte Brevo. */
  async listUsersWithSmsReminders(): Promise<LightUser[]> {
    const rows = await userRows(db.select(lightUserColumns()).from(users)
      .where(and(eq(users.smsRemindersEnabled, true), isNotNull(users.brevoApiKey), isNotNull(users.brevoSmsSender))));
    return rows.filter((u) => !!u.brevoApiKey && !!u.brevoSmsSender);
  }

  /** Lot 3b — rendez-vous confirmés de la période, sans rappel SMS envoyé, avec un téléphone ici ou dans la fiche liée. */
  async listAppointmentsForSmsReminder(userId: number, fromMs: number, toMs: number): Promise<Appointment[]> {
    const rows: Appointment[] = await db.select().from(appointments).where(and(
      eq(appointments.userId, userId), gte(appointments.startAt, fromMs), lte(appointments.startAt, toMs),
      isNull(appointments.smsReminderSentAt),
    ));
    return rows.filter((a) => a.status === "confirmed" && !!(a.clientPhone || a.clientId) && !a.clientCancelledAt);
  }

  async listUsersWithEmailConfig(): Promise<LightUser[]> {
    const rows = await userRows(db.select(lightUserColumns()).from(users)
      .where(and(isNotNull(users.resendApiKey), isNotNull(users.emailFromAddress))));
    return rows.filter((u) => !!u.resendApiKey && !!u.emailFromAddress);
  }

  /**
   * Note le résultat d'un envoi d'e-mail : `error` est déjà un message pour la praticienne.
   * Un succès n'écrit que s'il y a une panne à effacer.
   */
  async recordEmailResult(userId: number, error: string | null): Promise<void> {
    if (error) await db.update(users).set({ lastEmailError: error.slice(0, 500), lastEmailErrorAt: Date.now() } as any).where(eq(users.id, userId));
    else await db.update(users).set({ lastEmailError: null, lastEmailErrorAt: null } as any).where(and(eq(users.id, userId), isNotNull(users.lastEmailErrorAt)));
  }

  /**
   * Profils publics enrichis, pour le rendu SEO serveur (audit 15/08/2026).
   *
   * Remplace l'ancien listPublicPagesForSitemap() qui ne renvoyait que slug +
   * createdAt : le sitemap, l'annuaire et le corps pré-rendu des pages praticien
   * ont besoin de la ville, de la bio, des spécialités et des prestations pour
   * décider ce qui est indexable (cf. isIndexable dans server/seo-pages.ts).
   *
   * Deux requêtes, pas N+1 : les praticiens d'un côté, toutes leurs prestations
   * actives de l'autre, recollées en mémoire. Sans la photo : aucune de ces pages ne
   * l'affiche, et une photo importée pèse 300 à 450 Ko en base.
   */
  async listPublicProfilesForSeo(): Promise<SeoProfile[]> {
    // Annotation explicite : `users` vient de schema-active, typé `any` pour
    // absorber la différence SQLite/MySQL — sans elle, les callbacks plus bas
    // héritent d'un paramètre implicitement `any` (noImplicitAny).
    const rows: {
      id: number; slug: string; name: string; city: string | null; address: string | null;
      bio: string | null; billingCountry: string | null; specialties: string | null;
      createdAt: number; publicPageUpdatedAt: number | null; isDemo: boolean | null;
    }[] = await db
      .select({
        id: users.id,
        slug: users.slug,
        name: users.name,
        city: users.city,
        address: users.address,
        bio: users.bio,
        billingCountry: users.billingCountry,
        specialties: users.specialties,
        createdAt: users.createdAt,
        publicPageUpdatedAt: users.publicPageUpdatedAt,
        isDemo: users.isDemo,
      })
      .from(users)
      .where(eq(users.publicPageEnabled, true));

    if (rows.length === 0) return [];

    const cats = await db
      .select({
        userId: appointmentCategories.userId,
        name: appointmentCategories.name,
        durationMinutes: appointmentCategories.durationMinutes,
        priceCents: appointmentCategories.priceCents,
        description: appointmentCategories.description,
      })
      .from(appointmentCategories)
      .where(
        and(inArray(appointmentCategories.userId, rows.map((r) => r.id)), eq(appointmentCategories.isActive, true)),
      );

    const byUser = new Map<number, SeoProfile["services"]>();
    for (const c of cats) {
      const list = byUser.get(c.userId) ?? [];
      list.push({
        name: c.name,
        durationMinutes: c.durationMinutes,
        priceCents: c.priceCents,
        description: c.description ?? null,
      });
      byUser.set(c.userId, list);
    }

    return rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      city: r.city ?? null,
      address: r.address ?? null,
      bio: r.bio ?? null,
      photoUrl: null,
      country: r.billingCountry ?? null,
      specialties: parseSpecialties(r.specialties),
      createdAt: r.createdAt,
      publicPageUpdatedAt: r.publicPageUpdatedAt ?? null,
      isDemo: Boolean(r.isDemo),
      services: byUser.get(r.id) ?? [],
    }));
  }

  /**
   * Page publique d'UNE praticienne, pour le rendu serveur de /p/:slug, en une seule lecture du compte.
   * Renvoie undefined si le slug n'existe pas ou si la page est désactivée —
   * l'appelant répond alors 404 (A3), au lieu de servir le SPA en 200.
   */
  async getPublicPage(slug: string): Promise<PublicPage | undefined> {
    const u = await this.getUserBySlug(slug);
    if (!u || !u.publicPageEnabled) return undefined;
    const categories = await this.listCategories(u.id);
    const services = categories
      .filter((c) => c.isActive)
      .map((c) => ({
        name: c.name,
        durationMinutes: c.durationMinutes,
        priceCents: c.priceCents,
        description: c.description ?? null,
      }));
    const profile: SeoProfile = {
      slug: u.slug,
      name: u.name,
      city: u.city ?? null,
      address: u.address ?? null,
      bio: u.bio ?? null,
      photoUrl: u.photoUrl ?? null,
      country: u.billingCountry ?? null,
      specialties: parseSpecialties(u.specialties),
      createdAt: u.createdAt,
      publicPageUpdatedAt: u.publicPageUpdatedAt ?? null,
      isDemo: Boolean(u.isDemo),
      services,
    };
    return { user: u, categories, profile };
  }

  async getSeoProfileBySlug(slug: string): Promise<SeoProfile | undefined> {
    return (await this.getPublicPage(slug))?.profile;
  }

  // Phase 3 Lot 4 — admin
  /** Comptes pour l'administration : ni photo, ni logo, ni secret, et les compteurs en trois requêtes. */
  async listUsersForAdmin(limit: number, offset: number): Promise<AdminUserRow[]> {
    const rows: Omit<AdminUserRow, "_stats">[] = await db.select({
      id: users.id, email: users.email, name: users.name, slug: users.slug, plan: users.plan,
      trialEndsAt: users.trialEndsAt, stripeSubscriptionId: users.stripeSubscriptionId,
      emailVerifiedAt: users.emailVerifiedAt, onboardingCompletedAt: users.onboardingCompletedAt, createdAt: users.createdAt,
    }).from(users).orderBy(desc(users.createdAt), desc(users.id)).limit(limit).offset(offset);
    if (!rows.length) return [];
    const ids = rows.map((u) => u.id);
    const countBy = async (table: any): Promise<Map<number, number>> => {
      const counts: { userId: number; c: number }[] = await db.select({ userId: table.userId, c: sql<number>`count(*)` })
        .from(table).where(inArray(table.userId, ids)).groupBy(table.userId);
      return new Map(counts.map((r) => [r.userId, Number(r.c)]));
    };
    const [appts, cls, invs] = await Promise.all([countBy(appointments), countBy(clients), countBy(invoices)]);
    return rows.map((u) => ({
      ...u,
      _stats: { appointments: appts.get(u.id) ?? 0, clients: cls.get(u.id) ?? 0, invoices: invs.get(u.id) ?? 0 },
    }));
  }

  async countAppointmentsForUser(userId: number): Promise<number> {
    const rows = await db.select({ c: sql<number>`count(*)` }).from(appointments).where(eq(appointments.userId, userId));
    return Number(rows[0]?.c ?? 0);
  }

  async countClientsForUser(userId: number): Promise<number> {
    const rows = await db.select({ c: sql<number>`count(*)` }).from(clients).where(eq(clients.userId, userId));
    return Number(rows[0]?.c ?? 0);
  }

  async countInvoicesForUser(userId: number): Promise<number> {
    const rows = await db.select({ c: sql<number>`count(*)` }).from(invoices).where(eq(invoices.userId, userId));
    return Number(rows[0]?.c ?? 0);
  }

  // ── Sessions ───────────────────────────────────────────────────────────────
  async createSession(userId: number, token: string, expiresAt: number): Promise<Session> {
    return dbInsertReturning<Session>(sessions, { userId, token, expiresAt });
  }

  async getSessionByToken(token: string): Promise<Session | undefined> {
    return first(db.select().from(sessions).where(eq(sessions.token, token)));
  }

  /** Supprime les sessions expirées. Rien ne les purgeait : la table grossissait sans fin. */
  async purgeExpiredSessions(): Promise<number> {
    const expirees = await db.select({ id: sessions.id }).from(sessions)
      .where(lte(sessions.expiresAt, Date.now()));
    if (expirees.length) await db.delete(sessions).where(lte(sessions.expiresAt, Date.now()));
    return expirees.length;
  }

  /** Révoque toutes les sessions d'un utilisateur (changement de mot de passe). */
  async deleteSessionsForUser(userId: number): Promise<void> {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteSession(token: string): Promise<void> {
    await db.delete(sessions).where(eq(sessions.token, token));
  }

  // ── Categories ─────────────────────────────────────────────────────────────
  async listCategories(userId: number): Promise<AppointmentCategory[]> {
    return db
      .select()
      .from(appointmentCategories)
      .where(eq(appointmentCategories.userId, userId));
  }

  async getCategory(id: number): Promise<AppointmentCategory | undefined> {
    return first(
      db.select().from(appointmentCategories).where(eq(appointmentCategories.id, id)),
    );
  }

  async createCategory(data: InsertCategory): Promise<AppointmentCategory> {
    return dbInsertReturning<AppointmentCategory>(appointmentCategories, data);
  }

  async updateCategory(id: number, patch: Partial<AppointmentCategory>): Promise<AppointmentCategory | undefined> {
    return dbUpdateReturning<AppointmentCategory>(appointmentCategories, id, patch);
  }

  async deleteCategory(id: number): Promise<void> {
    await db.delete(appointmentCategories).where(eq(appointmentCategories.id, id));
  }

  // ── Availability ───────────────────────────────────────────────────────────
  async listAvailability(userId: number): Promise<AvailabilitySlot[]> {
    return db
      .select()
      .from(availabilitySlots)
      .where(eq(availabilitySlots.userId, userId));
  }

  /**
   * Les nouvelles plages sont écrites, en une requête, AVANT que les anciennes soient retirées :
   * une coupure au milieu laisse un planning entier, jamais une semaine vide.
   */
  async replaceAvailability(userId: number, slots: InsertAvailability[]): Promise<AvailabilitySlot[]> {
    // En file : deux onglets qui enregistrent en même temps mélangeraient leurs plages.
    return serialiserParUser(userId, async () => {
      const old = (await this.listAvailability(userId)).map((s) => s.id);
      if (slots.length) await db.insert(availabilitySlots).values(slots.map((s) => ({ ...s, userId })));
      if (old.length) await db.delete(availabilitySlots).where(inArray(availabilitySlots.id, old));
      return this.listAvailability(userId);
    });
  }

  // ── Clients ────────────────────────────────────────────────────────────────
  async listClients(userId: number, search?: string): Promise<Client[]> {
    if (search && search.trim()) {
      const q = `%${search.trim().toLowerCase()}%`;
      return db
        .select()
        .from(clients)
        .where(
          and(
            eq(clients.userId, userId),
            or(
              like(sql`lower(${clients.firstName})`, q),
              like(sql`lower(${clients.lastName})`, q),
              like(sql`lower(${clients.email})`, q),
            ),
          ),
        );
    }
    return db
      .select()
      .from(clients)
      .where(eq(clients.userId, userId))
      .orderBy(desc(clients.createdAt));
  }

  async getClient(id: number): Promise<Client | undefined> {
    return first(db.select().from(clients).where(eq(clients.id, id)));
  }

  async findClientByEmail(userId: number, email: string): Promise<Client | undefined> {
    if (!email) return undefined;
    return first(
      db
        .select()
        .from(clients)
        // La casse saisie dans la fiche ne compte pas : « Marie@… » et « marie@… » sont la même cliente.
        .where(and(eq(clients.userId, userId), sql`lower(${clients.email}) = ${email.trim().toLowerCase()}`)),
    );
  }

  /** Toutes les fiches d'une adresse, archivées comprises : une même boîte sert parfois à deux clientes. */
  async listClientsByEmail(userId: number, email: string): Promise<Client[]> {
    if (!email) return [];
    return db.select().from(clients)
      .where(and(eq(clients.userId, userId), sql`lower(${clients.email}) = ${email.trim().toLowerCase()}`));
  }

  async listActiveClientsByEmail(userId: number, email: string): Promise<Client[]> {
    return (await this.listClientsByEmail(userId, email)).filter((c) => !c.archivedAt);
  }

  async createClient(userId: number, data: InsertClient): Promise<Client> {
    return dbInsertReturning<Client>(clients, { ...data, userId, createdAt: Date.now() });
  }

  async updateClient(id: number, patch: Partial<Client>): Promise<Client | undefined> {
    return dbUpdateReturning<Client>(clients, id, patch);
  }

  /**
   * Rendez-vous dont l'identité part avec la fiche : ceux qui y sont reliés, et ceux pris en ligne sans
   * fiche à la même adresse, si aucune autre fiche ne l'a et si le prénom peut être le sien.
   * `kept` : rendez-vous sans fiche à cette adresse, laissés intacts dans le doute ; les annulés ne
   * comptent pas, l'agenda ne les montre plus.
   */
  async appointmentsToErase(client: Client): Promise<{ hers: Appointment[]; kept: number }> {
    const linked = await this.listClientAppointments(client.id);
    const email = client.email?.trim().toLowerCase();
    if (!email) return { hers: linked, kept: 0 };
    const sameEmail: { id: number }[] = await db.select({ id: clients.id }).from(clients)
      .where(and(eq(clients.userId, client.userId), sql`lower(${clients.email}) = ${email}`));
    const orphans: Appointment[] = await db.select().from(appointments)
      .where(and(eq(appointments.userId, client.userId), isNull(appointments.clientId), sql`lower(${appointments.clientEmail}) = ${email}`));
    // Une adresse partagée : les rendez-vous de sa fille ou de sa mère restent intacts.
    const erased = sameEmail.some((c) => c.id !== client.id) ? []
      : orphans.filter((a) => maybeSamePerson(client, { firstName: a.clientFirstName, lastName: a.clientLastName }));
    return { hers: [...linked, ...erased], kept: orphans.filter((a) => a.status !== "cancelled" && !erased.includes(a)).length };
  }

  /**
   * Supprime une fiche cliente ET tout ce qui s'y rattache.
   *
   * Seule la ligne `clients` était supprimée : les comptes-rendus de consultation, les
   * documents de santé (PDF d'analyses), les réponses d'anamnèse, les programmes et les
   * forfaits restaient en base indéfiniment — et les rendez-vous à venir gardaient leur
   * client_id, donc les rappels automatiques continuaient de partir à une personne
   * censée avoir été effacée. C'est le droit à l'effacement (RGPD art. 17) appliqué à
   * une cliente, pas seulement au compte de la praticienne.
   *
   * Les rendez-vous sont CONSERVÉS (ils portent l'historique comptable et le lien avec
   * les factures) mais détachés : client_id passe à NULL, et tout ce qui vient de la cliente
   * est vidé (coordonnées, motif de la visite, adresse à domicile, liens de gestion et de visio).
   * Les rendez-vous pris en ligne et jamais reliés à la fiche : voir `appointmentsToErase`.
   */
  async deleteClient(id: number): Promise<void> {
    const client = await this.getClient(id);
    if (!client) return;
    const ids = (await this.appointmentsToErase(client)).hers.map((a) => a.id);
    // Le lien à la fiche compte aussi : un rendez-vous pris pendant la suppression ne garde pas son nom.
    const hers = ids.length ? or(eq(appointments.clientId, id), inArray(appointments.id, ids))! : eq(appointments.clientId, id);
    // Une note écrite avant que le rendez-vous soit relié à la fiche n'a pas de client_id.
    if (ids.length) await db.delete(consultationNotes).where(inArray(consultationNotes.appointmentId, ids));
    await db.delete(consultationNotes).where(eq(consultationNotes.clientId, id));
    await db.delete(clientDocuments).where(eq(clientDocuments.clientId, id));
    await db.delete(anamnesisResponses).where(eq(anamnesisResponses.clientId, id));
    await db.delete(programs).where(eq(programs.clientId, id));
    await db.delete(packages).where(eq(packages.clientId, id));
    await db.delete(clientFollowups).where(eq(clientFollowups.clientId, id));
    await db.delete(clientPortalTokens).where(eq(clientPortalTokens.clientId, id));
    await db.delete(programCheckins).where(eq(programCheckins.clientId, id));
    // Lot 5 (QC Client) — les RDV FUTURS du client supprimé sont annulés, pas
    // laissés « confirmed » et anonymes sur le calendrier (RDV fantômes).
    await db.update(appointments)
      .set({ status: "cancelled" } as any)
      .where(and(hers, gte(appointments.startAt, Date.now())));
    // Un lieu type (cabinet, visio…) reste ; une adresse saisie peut être celle de la cliente.
    await db.update(appointments).set({ location: null } as any)
      .where(and(hers, notInArray(appointments.location, ["cabinet", "visio", "domicile"])));
    await db.update(appointments)
      .set({
        clientId: null, clientFirstName: null, clientLastName: null, clientEmail: null, clientPhone: null,
        notesBefore: null, googleMeetLink: null, confirmToken: null, cancelToken: null,
      } as any)
      .where(hers);
    await db.delete(clients).where(eq(clients.id, id));
  }

  /**
   * Lot 5 (action P21) — date du dernier RDV par client (map clientId → startAt max),
   * pour enrichir la liste des Clients sans rapatrier tout l'historique.
   */
  async mapClientLastAppointment(userId: number): Promise<Array<{ clientId: number; lastApptAt: number | null; nextApptAt: number | null }>> {
    // Dernier RDV passé et prochain RDV à venir, séparés : un RDV futur n'est pas un « dernier RDV ».
    const now = Date.now();
    const rows = await db
      .select({
        clientId: appointments.clientId,
        lastApptAt: sql<number | null>`max(case when ${appointments.startAt} <= ${now} then ${appointments.startAt} end)`,
        nextApptAt: sql<number | null>`min(case when ${appointments.startAt} > ${now} then ${appointments.startAt} end)`,
      })
      .from(appointments)
      .where(and(eq(appointments.userId, userId), sql`${appointments.clientId} IS NOT NULL`, sql`${appointments.status} NOT IN ('cancelled', 'blocked', 'pending')`))
      .groupBy(appointments.clientId);
    // MySQL rend les agrégats bigint en chaîne : on normalise en nombre.
    const toMs = (v: unknown) => (v == null ? null : Number(v));
    return rows
      .filter((r: { clientId: number | null }) => r.clientId != null)
      .map((r: { clientId: number | null; lastApptAt: unknown; nextApptAt: unknown }) => ({
        clientId: r.clientId as number,
        lastApptAt: toMs(r.lastApptAt),
        nextApptAt: toMs(r.nextApptAt),
      }));
  }

  // ── Appointments ───────────────────────────────────────────────────────────
  /**
   * Rendez-vous d'un praticien. Sans bornes, la fenêtre par défaut couvre 12 mois
   * glissants : l'agenda appelait la route sans paramètres et rapatriait TOUT
   * l'historique à chaque ouverture, pour n'en afficher qu'une semaine.
   */
  // Chantier C (30/07/2026) : projection — hot path #1 (Agenda, Dashboard, stats).
  // 23 colonnes sélectionnées sur 27 ; voir AppointmentListRow
  // pour la justification champ par champ. Colonnes exclues (jamais lues par aucun
  // consommateur) : stripeSessionId, googleEventId, depositAmountCents,
  // reviewEmailSentAt, createdAt.
  //
  // Note : confirmToken/cancelToken sont inclus car l'endpoint GET /api/appointments
  // les expose (contrat public de l'endpoint vérifié par le test e2e du parcours
  // cliente — lien de gestion généré par le rappel J-1).
  async listAppointments(userId: number, from?: number, to?: number): Promise<AppointmentListRow[]> {
    const now = Date.now();
    const debut = from ?? now - 365 * 86400000;
    const fin = to ?? now + 365 * 86400000;
    return db.select({
      id: appointments.id,
      userId: appointments.userId,
      clientId: appointments.clientId,
      categoryId: appointments.categoryId,
      startAt: appointments.startAt,
      endAt: appointments.endAt,
      status: appointments.status,
      clientFirstName: appointments.clientFirstName,
      clientLastName: appointments.clientLastName,
      clientEmail: appointments.clientEmail,
      clientPhone: appointments.clientPhone,
      notesBefore: appointments.notesBefore,
      location: appointments.location,
      googleMeetLink: appointments.googleMeetLink,
      paymentStatus: appointments.paymentStatus,
      paymentAmountCents: appointments.paymentAmountCents,
      source: appointments.source,
      reminderSent: appointments.reminderSent,
      reminderSentAt: appointments.reminderSentAt,
      clientConfirmedAt: appointments.clientConfirmedAt,
      clientCancelledAt: appointments.clientCancelledAt,
      confirmToken: appointments.confirmToken,
      cancelToken: appointments.cancelToken,
    }).from(appointments).where(and(
      eq(appointments.userId, userId),
      gte(appointments.startAt, debut),
      lte(appointments.startAt, fin),
    ));
  }

  /**
   * Rendez-vous non annulés qui occupent une partie de [from, to[, même commencés bien avant :
   * des congés de deux semaines venus de Google comptent encore le dixième jour.
   */
  async listOverlapping(userId: number, from: number, to: number): Promise<BusyAppointment[]> {
    return db.select({
      id: appointments.id,
      startAt: appointments.startAt,
      endAt: appointments.endAt,
      status: appointments.status,
      clientFirstName: appointments.clientFirstName,
      clientLastName: appointments.clientLastName,
    }).from(appointments).where(and(
      eq(appointments.userId, userId),
      // Colonne sans NOT NULL : une ligne sans statut occupe quand même l'agenda.
      sql`coalesce(${appointments.status}, 'confirmed') <> 'cancelled'`,
      lt(appointments.startAt, to),
      gt(appointments.endAt, from),
    ));
  }

  /** Sans borne de dates et avec toutes les colonnes : à réserver à ce qui relit vraiment tout l'historique. */
  async listAllAppointments(userId: number): Promise<Appointment[]> {
    return db.select().from(appointments).where(eq(appointments.userId, userId));
  }

  /** Prestation de chaque rendez-vous cité, quelle que soit sa date. */
  async listAppointmentCategories(userId: number, ids: number[]): Promise<Array<{ id: number; categoryId: number | null }>> {
    if (!ids.length) return [];
    return db.select({ id: appointments.id, categoryId: appointments.categoryId }).from(appointments)
      .where(and(eq(appointments.userId, userId), inArray(appointments.id, ids)));
  }

  async getAppointment(id: number): Promise<Appointment | undefined> {
    return first(db.select().from(appointments).where(eq(appointments.id, id)));
  }

  async getAppointmentByGoogleEventId(userId: number, googleEventId: string): Promise<GoogleLinkedAppointment | undefined> {
    return first(db.select(GOOGLE_LINK_COLUMNS).from(appointments)
      .where(and(eq(appointments.userId, userId), eq(appointments.googleEventId, googleEventId))));
  }

  /** Ceux de ces événements Google qui ont déjà leur rendez-vous : une lecture par lot, pas une par événement. */
  async listAppointmentsByGoogleEventIds(userId: number, ids: string[]): Promise<GoogleLinkedAppointment[]> {
    const rows: GoogleLinkedAppointment[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      rows.push(...await db.select(GOOGLE_LINK_COLUMNS).from(appointments)
        .where(and(eq(appointments.userId, userId), inArray(appointments.googleEventId, ids.slice(i, i + 500)))));
    }
    return rows;
  }

  async getAppointmentByConfirmToken(token: string): Promise<Appointment | undefined> {
    if (!token) return undefined;
    return first(db.select().from(appointments).where(eq(appointments.confirmToken, token)));
  }

  async getAppointmentByCancelToken(token: string): Promise<Appointment | undefined> {
    if (!token) return undefined;
    return first(db.select().from(appointments).where(eq(appointments.cancelToken, token)));
  }

  async getAppointmentByStripeSessionId(sessionId: string): Promise<Appointment | undefined> {
    if (!sessionId) return undefined;
    return first(db.select().from(appointments).where(eq(appointments.stripeSessionId, sessionId)));
  }

  /** RDV pour lesquels il faut envoyer un rappel J-1 (RDV du jour suivant non encore notifié). */
  // Chantier C : consommateur unique server/routes/helpers/reminders.ts (cron J-1) —
  // 17 colonnes sur 27, voir AppointmentReminderRow.
  async listAppointmentsForReminder(userId: number, fromMs: number, toMs: number): Promise<AppointmentReminderRow[]> {
    const rows = await db
      .select({
        id: appointments.id,
        userId: appointments.userId,
        categoryId: appointments.categoryId,
        clientId: appointments.clientId,
        clientFirstName: appointments.clientFirstName,
        clientLastName: appointments.clientLastName,
        clientEmail: appointments.clientEmail,
        startAt: appointments.startAt,
        location: appointments.location,
        paymentStatus: appointments.paymentStatus,
        notesBefore: appointments.notesBefore,
        googleMeetLink: appointments.googleMeetLink,
        status: appointments.status,
        reminderSent: appointments.reminderSent,
        clientCancelledAt: appointments.clientCancelledAt,
        confirmToken: appointments.confirmToken,
        cancelToken: appointments.cancelToken,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.userId, userId),
          gte(appointments.startAt, fromMs),
          lte(appointments.startAt, toMs),
        ),
      );
    // Filter en mémoire pour rester compatible SQLite + MySQL (booleans diffèrent)
    return rows.filter((a: AppointmentReminderRow) =>
      !a.reminderSent
      && a.status !== "cancelled"
      && a.status !== "blocked"
      && a.status !== "pending" // demande pas encore acceptée : pas de rappel
      && a.clientCancelledAt == null
      && (a.clientEmail || a.clientId), // nécessite un email accessible (direct ou via client)
    );
  }

  // Chantier C : consommateur unique google-sync.ts (événements disparus, changement de compte).
  async listAppointmentsWithGoogleEventId(userId: number, from: number, to: number): Promise<Pick<Appointment, "id" | "clientId" | "googleEventId" | "source" | "status" | "endAt">[]> {
    const rows = await db
      .select({
        id: appointments.id,
        clientId: appointments.clientId,
        googleEventId: appointments.googleEventId,
        source: appointments.source,
        status: appointments.status,
        endAt: appointments.endAt,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.userId, userId),
          gte(appointments.startAt, from),
          lte(appointments.startAt, to),
        ),
      );
    return rows.filter((a: { id: number; googleEventId: string | null; source: string | null }) => !!a.googleEventId);
  }

  /** Rendez-vous à venir que Google n'a pas (confirmés), qu'il a encore (annulés) ou qu'il montre tels qu'avant une panne. */
  async listAppointmentsToSyncToGoogle(userId: number, now: number): Promise<Appointment[]> {
    const rows: Appointment[] = await db.select().from(appointments)
      .where(and(eq(appointments.userId, userId), gte(appointments.startAt, now)))
      .orderBy(appointments.startAt);
    return rows.filter((a) => a.source !== "google"
      && (a.status === "cancelled" ? !!a.googleEventId
        : a.status !== "pending" && (!!a.googleOutdated || (a.status === "confirmed" && !a.googleEventId))));
  }

  async createAppointment(data: InsertAppointment): Promise<Appointment> {
    return dbInsertReturning<Appointment>(appointments, { ...data, createdAt: Date.now() });
  }

  /** Crée plusieurs rendez-vous d'un même compte d'un seul INSERT : une série existe en entier ou pas du tout. */
  async createAppointments(series: InsertAppointment[]): Promise<Appointment[]> {
    const createdAt = Date.now();
    const values = series.map((a) => ({ ...a, createdAt }));
    if (DB_DRIVER !== "mysql") return db.insert(appointments).values(values).returning();
    const result: any = await db.insert(appointments).values(values);
    const firstId: number = result[0]?.insertId ?? result?.insertId;
    return db.select().from(appointments)
      .where(and(eq(appointments.userId, series[0].userId), eq(appointments.createdAt, createdAt), gte(appointments.id, firstId)))
      .orderBy(appointments.id);
  }

  async updateAppointment(id: number, patch: Partial<Appointment>): Promise<Appointment | undefined> {
    return dbUpdateReturning<Appointment>(appointments, id, patch);
  }

  /** Le rendez-vous porte-t-il une note, une facture ou un règlement ? */
  async appointmentHasRecords(id: number): Promise<boolean> {
    const invoice = await first(db.select({ id: invoices.id }).from(invoices).where(eq(invoices.appointmentId, id)));
    return !!invoice || !!(await this.getNoteByAppointment(id)) || !!(await this.getAppointment(id))?.paymentAmountCents;
  }

  /**
   * Efface un rendez-vous, sauf s'il porte une note de consultation : la note ne s'ouvre que par lui.
   * Il est alors annulé, et la note reste lisible. Rend ce qui a été fait.
   */
  async deleteAppointment(id: number): Promise<"deleted" | "cancelled"> {
    if (noteHasContent(await this.getNoteByAppointment(id))) {
      await this.updateAppointment(id, { status: "cancelled" });
      return "cancelled";
    }
    await db.delete(consultationNotes).where(eq(consultationNotes.appointmentId, id));
    await db.delete(appointments).where(eq(appointments.id, id));
    return "deleted";
  }

  /** À la déconnexion de Google : les blocages importés à venir ferment des créneaux que plus rien ne rouvrira. */
  async deleteFutureGoogleBlocks(userId: number, now: number): Promise<number> {
    const rows: { id: number }[] = await db.select({ id: appointments.id }).from(appointments).where(and(
      eq(appointments.userId, userId), eq(appointments.source, "google"), eq(appointments.status, "blocked"), gte(appointments.endAt, now),
    ));
    let n = 0;
    for (const { id } of rows) {
      if (await this.appointmentHasRecords(id)) continue;
      await this.deleteAppointment(id);
      n++;
    }
    return n;
  }

  /**
   * Lot 3a — rendez-vous d'une cliente pour son espace : ceux rattachés à sa fiche
   * ET ceux réservés en ligne avec son adresse, tant qu'ils ne sont rattachés à aucune
   * fiche : une mère et sa fille suivies avec la même adresse ne se voient pas.
   */
  async listAppointmentsForPortal(userId: number, clientId: number, email: string | null): Promise<Appointment[]> {
    const parEmail = email ? and(isNull(appointments.clientId), sql`lower(${appointments.clientEmail}) = ${email.toLowerCase()}`) : undefined;
    return db.select().from(appointments)
      .where(and(eq(appointments.userId, userId), parEmail ? or(eq(appointments.clientId, clientId), parEmail) : eq(appointments.clientId, clientId)))
      .orderBy(desc(appointments.startAt));
  }

  async listClientAppointments(clientId: number): Promise<Appointment[]> {
    return db
      .select()
      .from(appointments)
      .where(eq(appointments.clientId, clientId))
      .orderBy(desc(appointments.startAt));
  }

  // ── Notes ──────────────────────────────────────────────────────────────────
  /** La plus récente : deux enregistrements simultanés ont pu laisser deux notes au même rendez-vous. */
  async getNoteByAppointment(appointmentId: number): Promise<ConsultationNote | undefined> {
    return first(
      db
        .select()
        .from(consultationNotes)
        .where(eq(consultationNotes.appointmentId, appointmentId))
        .orderBy(desc(consultationNotes.updatedAt), desc(consultationNotes.id)),
    );
  }

  /** La note suit la fiche de son rendez-vous. */
  async setNoteClient(appointmentId: number, clientId: number | null): Promise<void> {
    await db.update(consultationNotes).set({ clientId }).where(eq(consultationNotes.appointmentId, appointmentId));
  }

  /** Notes écrites avant que leur rendez-vous soit rattaché à une fiche : absentes de la fiche et de sa suppression. */
  async linkOrphanNotes(): Promise<void> {
    await db.update(consultationNotes)
      .set({ clientId: sql`(select ${appointments.clientId} from ${appointments} where ${appointments.id} = ${consultationNotes.appointmentId})` })
      .where(and(
        isNull(consultationNotes.clientId),
        inArray(consultationNotes.appointmentId, db.select({ id: appointments.id }).from(appointments).where(sql`${appointments.clientId} is not null`)),
      ));
  }

  async getNote(id: number): Promise<ConsultationNote | undefined> {
    return first(db.select().from(consultationNotes).where(eq(consultationNotes.id, id)));
  }

  async listClientNotes(clientId: number): Promise<ConsultationNote[]> {
    return db
      .select()
      .from(consultationNotes)
      .where(eq(consultationNotes.clientId, clientId))
      .orderBy(desc(consultationNotes.createdAt));
  }

  async createNote(data: InsertNote & { createdAt: number; updatedAt: number }): Promise<ConsultationNote> {
    return dbInsertReturning<ConsultationNote>(consultationNotes, data);
  }

  async updateNote(id: number, patch: Partial<ConsultationNote>): Promise<ConsultationNote | undefined> {
    return dbUpdateReturning<ConsultationNote>(consultationNotes, id, { ...patch, updatedAt: Date.now() });
  }

  // ── Invoices ──────────────────────────────────────────────────────────────
  async listInvoices(
    userId: number,
    opts?: { status?: string; from?: number; to?: number; clientId?: number },
  ): Promise<InvoiceSummary[]> {
    const conds = [eq(invoices.userId, userId)];
    if (opts?.status) conds.push(eq(invoices.status, opts.status));
    if (opts?.from) conds.push(gte(invoices.issueDate, opts.from));
    if (opts?.to) conds.push(lte(invoices.issueDate, opts.to));
    if (opts?.clientId) conds.push(eq(invoices.clientId, opts.clientId));
    return db.select(INVOICE_SUMMARY).from(invoices).where(and(...conds)).orderBy(desc(invoices.issueDate), desc(invoices.id));
  }

  async listInvoiceNumbers(userId: number, prefix: string): Promise<string[]> {
    const rows: Array<{ number: string }> = await db
      .select({ number: invoices.number })
      .from(invoices)
      .where(and(eq(invoices.userId, userId), like(invoices.number, `${prefix}%`)));
    return rows.map((r) => r.number);
  }

  async getInvoice(id: number): Promise<Invoice | undefined> {
    return first(db.select().from(invoices).where(eq(invoices.id, id)));
  }

  async getInvoiceItems(invoiceId: number): Promise<InvoiceItem[]> {
    const rows = await db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, invoiceId));
    return (rows as InvoiceItem[]).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  }

  async createInvoice(data: InsertInvoice & { createdAt: number; updatedAt: number }): Promise<Invoice> {
    return dbInsertReturning<Invoice>(invoices, data);
  }

  /** Facture et lignes d'un bloc : une coupure entre les deux laissait un brouillon chiffré et sans ligne. */
  async createInvoiceWithItems(
    data: InsertInvoice & { createdAt: number; updatedAt: number }, items: Omit<InsertInvoiceItem, "invoiceId">[],
  ): Promise<Invoice> {
    const rows = (invoiceId: number) => items.map((it) => ({ ...it, invoiceId }));
    if (DB_DRIVER !== "mysql") {
      // better-sqlite3 refuse une transaction asynchrone.
      return db.transaction((tx: any) => {
        const inv: Invoice = tx.insert(invoices).values(data).returning().get();
        if (items.length) tx.insert(invoiceItems).values(rows(inv.id)).run();
        return inv;
      });
    }
    const id: number = await db.transaction(async (tx: any) => {
      const [{ insertId }] = await tx.insert(invoices).values(data);
      if (items.length) await tx.insert(invoiceItems).values(rows(insertId));
      return insertId;
    });
    return (await this.getInvoice(id))!;
  }

  async updateInvoice(id: number, patch: Partial<Invoice>): Promise<Invoice | undefined> {
    return dbUpdateReturning<Invoice>(invoices, id, { ...patch, updatedAt: Date.now() });
  }

  async deleteInvoice(id: number): Promise<void> {
    await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, id));
    await db.delete(invoices).where(eq(invoices.id, id));
  }

  /** Même principe que replaceAvailability : écrire d'abord, retirer ensuite. */
  async replaceInvoiceItems(invoiceId: number, items: InsertInvoiceItem[]): Promise<InvoiceItem[]> {
    const old = (await this.getInvoiceItems(invoiceId)).map((it) => it.id);
    if (items.length) {
      await db.insert(invoiceItems).values(items.map((it, i) => ({
        ...it, invoiceId, position: typeof it.position === "number" ? it.position : i,
      })));
    }
    if (old.length) await db.delete(invoiceItems).where(inArray(invoiceItems.id, old));
    return this.getInvoiceItems(invoiceId);
  }

  /**
   * Facture de la séance. Un devis lié au rendez-vous n'en tient pas lieu ; annulée, ou entièrement
   * corrigée par des avoirs émis, elle n'empêche plus de refacturer.
   */
  async getInvoiceByAppointment(userId: number, appointmentId: number): Promise<Invoice | undefined> {
    const list: Invoice[] = await db.select().from(invoices).where(and(
      eq(invoices.userId, userId), eq(invoices.appointmentId, appointmentId),
      eq(invoices.docType, "invoice"), ne(invoices.status, "cancelled"),
    )).orderBy(desc(invoices.id));
    for (const inv of list) {
      const credited = creditedByInvoice(await this.listCreditNotes(inv.id)).get(inv.id) || 0;
      if (!credited || credited < (inv.totalCents || 0)) return inv;
    }
    return undefined;
  }

  /** Avoirs, brouillons compris, qui corrigent cette facture. */
  async listCreditNotes(invoiceId: number): Promise<InvoiceSummary[]> {
    return db.select(INVOICE_SUMMARY).from(invoices)
      .where(and(eq(invoices.creditedInvoiceId, invoiceId), eq(invoices.docType, "avoir")));
  }

  // ── Reminders log ─────────────────────────────────────────────────────────
  /** Retourne les RDV de la plage [fromTs, toTs] pour la vue logs rappels. */
  async listAppointmentsForReminderLog(userId: number, fromTs: number, toTs: number): Promise<Appointment[]> {
    return db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.userId, userId),
          gte(appointments.startAt, fromTs),
          lte(appointments.startAt, toTs),
        ),
      )
      .orderBy(desc(appointments.startAt));
  }

  /**
   * Séances finies avant `beforeMs`, à qui demander un avis : une seule demande par cliente, une fois pour toutes.
   *
   * Borné aux jours précédents : activer l'option écrivait d'un coup à tout l'historique, plusieurs fois
   * à la même cliente. Une panne d'envoi de quelques jours reste rattrapée.
   * Un RDV Google importé plus de 2 jours après sa fin est écarté : relier son agenda (90 jours
   * d'historique) ou rattraper une panne de synchro enverrait sinon une demande à chaque invité passé.
   */
  async listAppointmentsForReviewRequest(userId: number, beforeMs: number): Promise<Appointment[]> {
    const fiches: Pick<Client, "id" | "email">[] = await db.select({ id: clients.id, email: clients.email }).from(clients).where(eq(clients.userId, userId));
    const emails = new Map(fiches.map((c) => [c.id, c.email]));
    const personne = (a: Pick<Appointment, "clientId" | "clientEmail">) =>
      ((a.clientId && emails.get(a.clientId)) || a.clientEmail || "").trim().toLowerCase() || `fiche-${a.clientId}`;

    const deja: Pick<Appointment, "clientId" | "clientEmail">[] = await db
      .select({ clientId: appointments.clientId, clientEmail: appointments.clientEmail })
      .from(appointments)
      // Une ancienne note reprise porte la même marque sans que rien ait été envoyé.
      .where(and(eq(appointments.userId, userId), sql`${appointments.reviewEmailSentAt} is not null`, sql`coalesce(${appointments.source}, '') <> 'import'`));
    const sollicitees = new Set(deja.map(personne));

    const rows: Appointment[] = await db.select().from(appointments).where(and(
      eq(appointments.userId, userId),
      lte(appointments.endAt, beforeMs),
      gte(appointments.endAt, beforeMs - 7 * 86400000),
    )).orderBy(desc(appointments.endAt));
    return rows.filter((a) => {
      if (!["confirmed", "completed"].includes(a.status ?? "confirmed") || a.source === "import") return false;
      if (a.source === "google" && a.createdAt - a.endAt > 2 * 86400000) return false;
      if ((!a.clientEmail && !a.clientId) || sollicitees.has(personne(a))) return false;
      sollicitees.add(personne(a));
      return true;
    });
  }

  /** Une session Stripe a-t-elle déjà donné lieu à un rendez-vous ? (marqueur durable) */
  async isStripeSessionProcessed(sessionId: string): Promise<boolean> {
    const row = await first(
      db.select({ id: stripeProcessedSessions.id })
        .from(stripeProcessedSessions)
        .where(eq(stripeProcessedSessions.sessionId, sessionId)),
    );
    return !!row;
  }

  /**
   * Marque une session Stripe comme traitée. Idempotent : une seconde insertion viole
   * la contrainte UNIQUE et est avalée — c'est justement le signal « déjà traité ».
   * Renvoie true si CE appel a posé le marqueur (donc si l'appelant peut créer le RDV).
   */
  async markStripeSessionProcessed(userId: number, sessionId: string, appointmentId: number | null): Promise<boolean> {
    try {
      await db.insert(stripeProcessedSessions).values({
        userId, sessionId, appointmentId, createdAt: Date.now(),
      });
      return true;
    } catch (e: any) {
      if (isDuplicateKeyError(e)) return false;
      throw e;
    }
  }

  /** À n'appeler que si rien n'a été enregistré pour cette session : le rattrapage la reprendra. */
  async unmarkStripeSession(sessionId: string): Promise<void> {
    await db.delete(stripeProcessedSessions).where(eq(stripeProcessedSessions.sessionId, sessionId));
  }

  async nextInvoiceCounter(userId: number, year: number): Promise<number> {
    // Le prochain numéro est DÉDUIT des factures déjà émises pour cette année-là,
    // et non d'un compteur stocké sur users.
    //
    // Les colonnes users.invoice_counter_{year,value} ne mémorisaient qu'UNE seule
    // année. Émettre une facture antidatée sur l'exercice précédent (cas courant en
    // janvier : les séances de décembre) écrasait le compteur de l'année en cours,
    // qui repartait ensuite à 1 et entrait en collision avec les numéros existants.
    // Elles sont conservées en base (données de production) mais ne sont plus ni
    // lues ni écrites.
    //
    // Cette fonction est en LECTURE SEULE : la concurrence est traitée en amont par
    // serialiserParUser et, en dernier ressort, par l'index UNIQUE(user_id, number)
    // avec retry — cf. issueInvoice.
    const prefixe = invoiceNumberPrefix(year);
    let max = 0;
    for (const number of await this.listInvoiceNumbers(userId, prefixe)) {
      const n = Number(number.slice(prefixe.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
    return max + 1;
  }

  /**
   * Émission d'une facture ou d'un avoir : le brouillon reçoit son numéro définitif
   * dans la séquence légale FACT-, daté du jour de l'émission.
   *
   * Le numéro n'est plus pris à la création du brouillon : supprimer un brouillon ne
   * laisse donc plus de trou dans la séquence, et l'ordre des numéros suit celui des
   * dates d'émission (art. 242 nonies A de l'annexe II du CGI : séquence chronologique
   * et continue).
   *
   * Lire le dernier numéro puis écrire le suivant doivent former un tout : les émissions d'une même
   * praticienne passent une par une (8 créations simultanées donnaient 8 fois le même numéro).
   * L'index UNIQUE(user_id, number) reste le filet si l'application tourne un jour en plusieurs
   * processus : la perdante est refusée par la base et réessaie avec un numéro frais.
   *
   * Un brouillon créé avant cette règle porte déjà un numéro FACT- : il le garde.
   */
  async issueInvoice(id: number, userId: number, now: number, patch: Partial<Invoice>): Promise<Invoice | undefined> {
    return serialiserParUser(userId, async () => {
      const current = await this.getInvoice(id);
      if (!current || current.userId !== userId) return undefined;
      if (current.status !== "draft") return current; // déjà émise : idempotent
      if (!isProvisionalNumber(current.number)) {
        return this.updateInvoice(id, { ...patch, issuedAt: now } as any);
      }
      const year = getYearFromMs(now);
      let derniere: unknown;
      for (let tentative = 1; tentative <= 8; tentative++) {
        const number = buildInvoiceNumber(year, await this.nextInvoiceCounter(userId, year));
        try {
          return await this.updateInvoice(id, { ...patch, number, issueDate: now, issuedAt: now } as any);
        } catch (e: any) {
          if (!isDuplicateKeyError(e)) throw e;
          derniere = e;
          console.warn(`[facture] numéro ${number} déjà pris à l'émission, nouvel essai (${tentative}/8)`);
        }
      }
      throw derniere;
    });
  }

  // ── PHASE 3.5-B — Manage token ———————————————————————————————————————
  /** Persiste un token d'annulation/report sur un RDV. */
  async setCancelToken(appointmentId: number, token: string): Promise<Appointment | undefined> {
    return dbUpdateReturning<Appointment>(appointments, appointmentId, { cancelToken: token } as any);
  }

  /**
   * Retourne le cancelToken existant du RDV, ou en génère un nouveau (32 hex chars),
   * le persiste, et le retourne. À appeler juste avant l’envoi de l’email de confirmation.
   *
   * Signature : ensureCancelToken(appointmentId: number): Promise<string>
   * Import    : import { storage } from "./storage";
   *             const token = await storage.ensureCancelToken(appt.id);
   */
  async ensureCancelToken(appointmentId: number): Promise<string> {
    const appt = await this.getAppointment(appointmentId);
    if (!appt) throw new Error(`Appointment ${appointmentId} introuvable`);
    const existing = (appt as any).cancelToken as string | null | undefined;
    if (existing) return existing;
    const newToken = randomBytes(16).toString("hex"); // 32 chars hex
    await this.setCancelToken(appointmentId, newToken);
    return newToken;
  }

  // ── PHASE 3.5-C — Email templates ─────────────────────────────────────

  async getEmailTemplate(userId: number, kind: string): Promise<EmailTemplate | undefined> {
    return first(
      db.select().from(emailTemplates).where(
        and(eq(emailTemplates.userId, userId), eq(emailTemplates.kind, kind)),
      ),
    );
  }

  async deleteEmailTemplate(userId: number, kind: string): Promise<void> {
    await db.delete(emailTemplates).where(and(eq(emailTemplates.userId, userId), eq(emailTemplates.kind, kind)));
  }

  async listEmailTemplates(userId: number): Promise<EmailTemplate[]> {
    return db.select().from(emailTemplates).where(eq(emailTemplates.userId, userId));
  }

  async upsertEmailTemplate(
    userId: number,
    kind: string,
    data: { subject: string; bodyHtml: string },
  ): Promise<EmailTemplate> {
    return serialiserParUser(userId, async () => {
      const existing = await this.getEmailTemplate(userId, kind);
      if (existing) {
        const updated = await dbUpdateReturning<EmailTemplate>(emailTemplates, existing.id, {
          subject: data.subject,
          bodyHtml: data.bodyHtml,
          updatedAt: Date.now(),
        });
        return updated!;
      }
      return dbInsertReturning<EmailTemplate>(emailTemplates, {
        userId,
        kind,
        subject: data.subject,
        bodyHtml: data.bodyHtml,
        updatedAt: Date.now(),
      });
    });
  }

  // ── Anamnèse — Templates ───────────────────────────────────────────────────

  async listAnamnesisTemplates(userId: number): Promise<AnamnesisTemplate[]> {
    return db
      .select()
      .from(anamnesisTemplates)
      .where(eq(anamnesisTemplates.userId, userId))
      .orderBy(desc(anamnesisTemplates.createdAt));
  }

  async getAnamnesisTemplate(id: number): Promise<AnamnesisTemplate | undefined> {
    return first(db.select().from(anamnesisTemplates).where(eq(anamnesisTemplates.id, id)));
  }

  async createAnamnesisTemplate(
    data: InsertAnamnesisTemplate & { userId: number },
  ): Promise<AnamnesisTemplate> {
    const now = Date.now();
    return dbInsertReturning<AnamnesisTemplate>(anamnesisTemplates, {
      ...data,
      createdAt: now,
      updatedAt: now,
    });
  }

  async updateAnamnesisTemplate(
    id: number,
    patch: Partial<AnamnesisTemplate>,
  ): Promise<AnamnesisTemplate | undefined> {
    return dbUpdateReturning<AnamnesisTemplate>(anamnesisTemplates, id, {
      ...patch,
      updatedAt: Date.now(),
    });
  }

  async deleteAnamnesisTemplate(id: number): Promise<void> {
    await db.delete(anamnesisTemplates).where(eq(anamnesisTemplates.id, id));
  }

  // ── Anamnèse — Réponses ────────────────────────────────────────────────────

  async createAnamnesisResponse(
    data: Omit<InsertAnamnesisResponse, "createdAt"> & { userId: number; token: string },
  ): Promise<AnamnesisResponse> {
    return dbInsertReturning<AnamnesisResponse>(anamnesisResponses, {
      ...data,
      createdAt: Date.now(),
    });
  }

  async getAnamnesisResponseByToken(token: string): Promise<AnamnesisResponse | undefined> {
    return first(
      db.select().from(anamnesisResponses).where(eq(anamnesisResponses.token, token)),
    );
  }

  async getAnamnesisResponse(id: number): Promise<AnamnesisResponse | undefined> {
    return first(db.select().from(anamnesisResponses).where(eq(anamnesisResponses.id, id)));
  }

  async updateAnamnesisResponse(
    id: number,
    patch: Partial<AnamnesisResponse>,
  ): Promise<AnamnesisResponse | undefined> {
    return dbUpdateReturning<AnamnesisResponse>(anamnesisResponses, id, patch);
  }

  async deleteAnamnesisResponse(id: number): Promise<void> {
    await db.delete(anamnesisResponses).where(eq(anamnesisResponses.id, id));
  }

  async listAnamnesisResponses(userId: number, clientId?: number): Promise<AnamnesisResponse[]> {
    const conds = [eq(anamnesisResponses.userId, userId)];
    if (clientId !== undefined) conds.push(eq(anamnesisResponses.clientId, clientId));
    return db
      .select()
      .from(anamnesisResponses)
      .where(and(...conds))
      .orderBy(desc(anamnesisResponses.createdAt));
  }

  // ── Programmes d'hygiène de vie ────────────────────────────────────────────

  async listPrograms(userId: number, clientId?: number): Promise<Program[]> {
    const conds = [eq(programs.userId, userId)];
    if (clientId !== undefined) conds.push(eq(programs.clientId, clientId));
    return db.select().from(programs).where(and(...conds)).orderBy(desc(programs.createdAt));
  }

  async getProgram(id: number): Promise<Program | undefined> {
    return first(db.select().from(programs).where(eq(programs.id, id)));
  }

  async createProgram(data: InsertProgram & { userId: number }): Promise<Program> {
    const now = Date.now();
    return dbInsertReturning<Program>(programs, { ...data, createdAt: now, updatedAt: now });
  }

  async updateProgram(id: number, patch: Partial<Program>): Promise<Program | undefined> {
    return dbUpdateReturning<Program>(programs, id, { ...patch, updatedAt: Date.now() });
  }

  async deleteProgram(id: number): Promise<void> {
    await db.delete(programCheckins).where(eq(programCheckins.programId, id));
    await db.delete(programs).where(eq(programs.id, id));
  }

  // ── Lot 3a — observance des programmes ─────────────────────────────────────

  /** Avec `clientId`, seulement ses relevés : un programme passé d'une cliente à l'autre garde ceux de la première. */
  async listProgramCheckins(programId: number, clientId?: number | null): Promise<ProgramCheckin[]> {
    const byProgram = eq(programCheckins.programId, programId);
    return db.select().from(programCheckins)
      .where(clientId ? and(byProgram, eq(programCheckins.clientId, clientId)) : byProgram)
      .orderBy(desc(programCheckins.day));
  }

  /** Dernière remarque écrite par une cliente dans ses relevés, tous programmes confondus. */
  async lastCheckinRemarkAt(clientId: number): Promise<number | null> {
    const row = await first<{ updatedAt: number }>(db.select({ updatedAt: programCheckins.updatedAt }).from(programCheckins)
      .where(and(eq(programCheckins.clientId, clientId), isNotNull(programCheckins.note)))
      .orderBy(desc(programCheckins.updatedAt)).limit(1));
    return row?.updatedAt ?? null;
  }

  /** Un relevé par programme et par jour : le second remplace le premier. */
  async upsertProgramCheckin(data: { userId: number; programId: number; clientId: number; day: string; adherence: number; energy: number | null; note: string | null }): Promise<ProgramCheckin> {
    return serialiserParUser(data.userId, async () => {
      const now = Date.now();
      const existing = await first<ProgramCheckin>(db.select().from(programCheckins)
        .where(and(eq(programCheckins.programId, data.programId), eq(programCheckins.day, data.day))));
      if (existing) {
        return (await dbUpdateReturning<ProgramCheckin>(programCheckins, existing.id, {
          clientId: data.clientId, adherence: data.adherence, energy: data.energy, note: data.note, updatedAt: now,
        }))!;
      }
      return dbInsertReturning<ProgramCheckin>(programCheckins, { ...data, createdAt: now, updatedAt: now });
    });
  }

  // ── Documents client ───────────────────────────────────────────────────────

  async listClientDocuments(userId: number, clientId: number): Promise<Omit<ClientDocument, "dataBase64">[]> {
    return db
      .select(DOCUMENT_META)
      .from(clientDocuments)
      .where(and(eq(clientDocuments.userId, userId), eq(clientDocuments.clientId, clientId)))
      .orderBy(desc(clientDocuments.createdAt));
  }

  async getClientDocument(id: number): Promise<ClientDocument | undefined> {
    return first(db.select().from(clientDocuments).where(eq(clientDocuments.id, id)));
  }

  /** Propriétaire et nom d'un document, sans relire ses mégaoctets. */
  async getClientDocumentMeta(id: number): Promise<Omit<ClientDocument, "dataBase64"> | undefined> {
    return first(db.select(DOCUMENT_META).from(clientDocuments).where(eq(clientDocuments.id, id)));
  }

  /** Rend la fiche du document sans son contenu : l'appelant l'a déjà. */
  async createClientDocument(data: InsertClientDocument): Promise<Omit<ClientDocument, "dataBase64">> {
    const values = { ...data, createdAt: Date.now() };
    if (DB_DRIVER !== "mysql") {
      return (await (db as any).insert(clientDocuments).values(values).returning(DOCUMENT_META))[0];
    }
    const result: any = await (db as any).insert(clientDocuments).values(values);
    return (await this.getClientDocumentMeta(result[0]?.insertId ?? result?.insertId))!;
  }

  async deleteClientDocument(id: number): Promise<void> {
    await db.delete(clientDocuments).where(eq(clientDocuments.id, id));
  }

  async updateClientDocument(id: number, patch: { sharedWithClient?: boolean }): Promise<void> {
    await db.update(clientDocuments).set(patch as any).where(eq(clientDocuments.id, id));
  }

  // ── Lot 3a — espace cliente : liens de connexion et sessions ───────────────

  async createPortalToken(data: { userId: number; clientId: number; tokenHash: string; kind: "link" | "session"; expiresAt: number }): Promise<ClientPortalToken> {
    return dbInsertReturning<ClientPortalToken>(clientPortalTokens, { ...data, usedAt: null, createdAt: Date.now() });
  }

  async getPortalToken(tokenHash: string): Promise<ClientPortalToken | undefined> {
    return first(db.select().from(clientPortalTokens).where(eq(clientPortalTokens.tokenHash, tokenHash)));
  }

  /**
   * Consomme un lien de connexion : une seule fois. La mise à jour conditionnelle
   * (used_at encore vide) départage deux clics simultanés sur le même lien.
   */
  async consumePortalLink(tokenHash: string, now = Date.now()): Promise<ClientPortalToken | null> {
    const t = await this.getPortalToken(tokenHash);
    if (!t || t.kind !== "link" || t.usedAt || t.expiresAt < now) return null;
    await db.update(clientPortalTokens).set({ usedAt: now } as any)
      .where(and(eq(clientPortalTokens.id, t.id), isNull(clientPortalTokens.usedAt)));
    const after = await this.getPortalToken(tokenHash);
    return after?.usedAt === now ? after : null;
  }

  async deletePortalToken(tokenHash: string): Promise<void> {
    await db.delete(clientPortalTokens).where(eq(clientPortalTokens.tokenHash, tokenHash));
  }

  /** Coupe l'accès d'une cliente à son espace : liens envoyés et sessions ouvertes. Rend leur nombre. */
  async deletePortalTokensForClient(clientId: number): Promise<number> {
    const mine = and(eq(clientPortalTokens.clientId, clientId), gte(clientPortalTokens.expiresAt, Date.now()));
    const active = await db.select({ kind: clientPortalTokens.kind, usedAt: clientPortalTokens.usedAt }).from(clientPortalTokens).where(mine);
    await db.delete(clientPortalTokens).where(eq(clientPortalTokens.clientId, clientId));
    return active.filter((t: { kind: string; usedAt: number | null }) => t.kind === "session" || !t.usedAt).length;
  }

  /** Purge des liens et sessions expirés (cron quotidien). */
  async purgeExpiredPortalTokens(now = Date.now()): Promise<void> {
    await db.delete(clientPortalTokens).where(lte(clientPortalTokens.expiresAt, now));
  }

  // ── Base de solutions naturelles ─────────────────────────────────────────────

  async listNaturalSolutions(userId: number): Promise<NaturalSolution[]> {
    // Globales (user_id NULL) + entrées perso du praticien.
    return db
      .select()
      .from(naturalSolutions)
      .where(or(sql`${naturalSolutions.userId} IS NULL`, eq(naturalSolutions.userId, userId)))
      .orderBy(naturalSolutions.category, naturalSolutions.name);
  }

  async getNaturalSolution(id: number): Promise<NaturalSolution | undefined> {
    return first(db.select().from(naturalSolutions).where(eq(naturalSolutions.id, id)));
  }

  async createNaturalSolution(data: InsertNaturalSolution): Promise<NaturalSolution> {
    const now = Date.now();
    return dbInsertReturning<NaturalSolution>(naturalSolutions, { ...data, createdAt: now, updatedAt: now });
  }

  async updateNaturalSolution(id: number, patch: Partial<NaturalSolution>): Promise<NaturalSolution | undefined> {
    return dbUpdateReturning<NaturalSolution>(naturalSolutions, id, { ...patch, updatedAt: Date.now() });
  }

  async deleteNaturalSolution(id: number): Promise<void> {
    await db.delete(naturalSolutions).where(eq(naturalSolutions.id, id));
  }

  async countGlobalNaturalSolutions(): Promise<number> {
    const rows = await db.select({ id: naturalSolutions.id }).from(naturalSolutions).where(sql`${naturalSolutions.userId} IS NULL`);
    return rows.length;
  }

  // ── Forfaits / carnets de séances ──────────────────────────────────────────

  async listPackages(userId: number, clientId?: number): Promise<Package[]> {
    const conds = [eq(packages.userId, userId)];
    if (clientId !== undefined) conds.push(eq(packages.clientId, clientId));
    return db.select().from(packages).where(and(...conds)).orderBy(desc(packages.createdAt));
  }

  async getPackage(id: number): Promise<Package | undefined> {
    return first(db.select().from(packages).where(eq(packages.id, id)));
  }

  async createPackage(data: InsertPackage & { userId: number }): Promise<Package> {
    const now = Date.now();
    return dbInsertReturning<Package>(packages, { ...data, createdAt: now, updatedAt: now });
  }

  async updatePackage(id: number, patch: Partial<Package>): Promise<Package | undefined> {
    return dbUpdateReturning<Package>(packages, id, { ...patch, updatedAt: Date.now() });
  }

  /**
   * Consomme une séance d'un forfait. Lire usedSessions puis renvoyer +1 depuis le
   * client (ancien comportement) perdait des séances sous usage concurrent : deux
   * "Utiliser une séance" quasi simultanées partaient de la même valeur de départ,
   * une des deux consommations disparaissait silencieusement. Même famille de
   * problème que la numérotation de facture (lire + incrémenter doivent former un
   * tout indivisible) — même solution : sérialiser par praticien.
   * Renvoie `null` si le forfait n'existe pas, n'appartient pas à ce praticien, ou
   * est déjà épuisé (rien à décrémenter).
   */
  async usePackageSession(id: number, userId: number): Promise<Package | null> {
    return serialiserParUser(userId, async () => {
      const pkg = await this.getPackage(id);
      if (!pkg || pkg.userId !== userId) return null;
      if (pkg.usedSessions >= pkg.totalSessions) return null;
      const updated = await dbUpdateReturning<Package>(packages, id, {
        usedSessions: pkg.usedSessions + 1,
        updatedAt: Date.now(),
      } as any);
      return updated ?? null;
    });
  }

  /** Rend une séance décomptée par erreur, sans descendre sous zéro. */
  async restorePackageSession(id: number, userId: number): Promise<Package | null> {
    return serialiserParUser(userId, async () => {
      const pkg = await this.getPackage(id);
      if (!pkg || pkg.userId !== userId || pkg.usedSessions <= 0) return null;
      return (await dbUpdateReturning<Package>(packages, id, {
        usedSessions: pkg.usedSessions - 1,
        updatedAt: Date.now(),
      } as any)) ?? null;
    });
  }

  async deletePackage(id: number): Promise<void> {
    await db.delete(packages).where(eq(packages.id, id));
  }

  // ── Assistant IA — discussions ───────────────────────────────────────────────
  async listDiscussions(userId: number): Promise<AiDiscussion[]> {
    return db.select().from(aiDiscussions)
      .where(eq(aiDiscussions.userId, userId))
      .orderBy(desc(aiDiscussions.updatedAt), desc(aiDiscussions.id));
  }
  async getDiscussion(id: number): Promise<AiDiscussion | undefined> {
    return first(db.select().from(aiDiscussions).where(eq(aiDiscussions.id, id)));
  }
  async createDiscussion(d: { userId: number; clientId: number | null; theme: string | null; title?: string }): Promise<AiDiscussion> {
    const now = Date.now();
    return dbInsertReturning<AiDiscussion>(aiDiscussions, {
      userId: d.userId, clientId: d.clientId, theme: d.theme,
      title: d.title ?? DISCUSSION_DEFAULT_TITLE, createdAt: now, updatedAt: now,
    });
  }
  async updateDiscussion(id: number, patch: Partial<{ title: string; theme: string | null; clientId: number | null }>): Promise<AiDiscussion | undefined> {
    await db.update(aiDiscussions).set({ ...patch, updatedAt: Date.now() }).where(eq(aiDiscussions.id, id));
    return this.getDiscussion(id);
  }
  async touchDiscussion(id: number): Promise<void> {
    await db.update(aiDiscussions).set({ updatedAt: Date.now() }).where(eq(aiDiscussions.id, id));
  }
  async deleteDiscussion(id: number): Promise<void> {
    const disc = await this.getDiscussion(id);
    // Un avis garde une copie de la question et de la réponse : elle part avec la discussion.
    if (disc) await this.deleteNaturobotFeedback(disc.userId, { discussionId: id });
    await db.delete(aiChatMessages).where(eq(aiChatMessages.discussionId, id));
    await db.delete(aiDiscussions).where(eq(aiDiscussions.id, id));
  }
  async detachClientFromDiscussions(clientId: number): Promise<void> {
    await db.update(aiDiscussions).set({ clientId: null }).where(eq(aiDiscussions.clientId, clientId));
  }

  // ── Studio contenu ───────────────────────────────────────────────────────────
  async createContentPost(d: { userId: number; channel: string; format: string; theme: string | null; title: string; body: string; slidesJson?: string | null; backgroundImage?: string | null }): Promise<ContentPostSummary> {
    const now = Date.now();
    const { backgroundImage: _fond, ...post } = await dbInsertReturning<ContentPost>(contentPosts, {
      userId: d.userId, channel: d.channel, format: d.format, theme: d.theme,
      title: d.title, body: d.body, status: "brouillon",
      slidesJson: d.slidesJson ?? null, backgroundImage: d.backgroundImage ?? null,
      createdAt: now, updatedAt: now, publishedAt: null,
    });
    return post;
  }

  /**
   * Liste les contenus SANS le fond d'image (`background_image`, LONGTEXT jusqu'à 4 Mo
   * de base64 par post). Un `select()` complet faisait descendre plusieurs dizaines de
   * Mo à chaque ouverture de la bibliothèque. Le fond est servi à la demande par
   * getContentPostBackground, quand l'utilisateur affiche ou télécharge les visuels.
   */
  async listContentPosts(userId: number, status?: string): Promise<ContentPostSummary[]> {
    const where = status
      ? and(eq(contentPosts.userId, userId), eq(contentPosts.status, status))
      : eq(contentPosts.userId, userId);
    return db.select(CONTENT_POST_SUMMARY).from(contentPosts).where(where)
      .orderBy(desc(contentPosts.updatedAt), desc(contentPosts.id));
  }

  /** Fond d'image d'un contenu, chargé à la demande (cf. listContentPosts). */
  async getContentPostBackground(id: number): Promise<{ userId: number; backgroundImage: string | null } | undefined> {
    return first(
      db.select({ userId: contentPosts.userId, backgroundImage: contentPosts.backgroundImage })
        .from(contentPosts).where(eq(contentPosts.id, id)),
    );
  }

  async getContentPost(id: number): Promise<ContentPostSummary | undefined> {
    return first(db.select(CONTENT_POST_SUMMARY).from(contentPosts).where(eq(contentPosts.id, id)));
  }

  async updateContentPost(id: number, patch: ContentPostPatch): Promise<ContentPostSummary | undefined> {
    const set: any = { updatedAt: Date.now() };
    if (patch.body !== undefined) set.body = patch.body;
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.status !== undefined) {
      set.status = patch.status;
      if (patch.status === "publie" && patch.publishedAt === undefined) set.publishedAt = Date.now();
    }
    // Date de publication : prévue (à publier) ou réelle (publié). Alimente le calendrier.
    if (patch.publishedAt !== undefined) set.publishedAt = patch.publishedAt;
    if (patch.slidesJson !== undefined) set.slidesJson = patch.slidesJson;
    if (patch.backgroundImage !== undefined) set.backgroundImage = patch.backgroundImage;
    await db.update(contentPosts).set(set).where(eq(contentPosts.id, id));
    return this.getContentPost(id);
  }

  async deleteContentPost(id: number): Promise<void> {
    await db.delete(contentPosts).where(eq(contentPosts.id, id));
  }

  async getClientThemeStats(userId: number, sinceMs: number): Promise<Array<{ theme: string; count: number }>> {
    const rows = await db
      .select({ theme: aiDiscussions.theme, count: sql<number>`count(*)` })
      .from(aiDiscussions)
      .where(and(eq(aiDiscussions.userId, userId), gte(aiDiscussions.createdAt, sinceMs)))
      .groupBy(aiDiscussions.theme);
    return rankThemes(rows as Array<{ theme: string | null; count: number }>);
  }

  async updateUserMarketing(userId: number, patch: { marketingTone: string | null; marketingAudience: string | null }): Promise<void> {
    await db.update(users).set({ marketingTone: patch.marketingTone, marketingAudience: patch.marketingAudience }).where(eq(users.id, userId));
  }

  async markStudioIntroSeen(userId: number): Promise<void> {
    await db.update(users).set({ studioIntroSeenAt: Date.now() }).where(eq(users.id, userId));
  }

  // ── Assistant IA — messages ──────────────────────────────────────────────────
  async listDiscussionMessages(discussionId: number, limit = 200): Promise<AiChatMessage[]> {
    const rows = await db.select().from(aiChatMessages)
      .where(eq(aiChatMessages.discussionId, discussionId))
      .orderBy(desc(aiChatMessages.createdAt), desc(aiChatMessages.id))
      .limit(limit);
    return rows.reverse();
  }
  async createDiscussionMessage(d: { discussionId: number; userId: number; role: string; content: string }): Promise<AiChatMessage> {
    return dbInsertReturning<AiChatMessage>(aiChatMessages, { ...d, createdAt: Date.now() });
  }
  async deleteDiscussionMessages(discussionId: number, ids: number[]): Promise<void> {
    if (!ids.length) return;
    await db.delete(aiChatMessages)
      .where(and(eq(aiChatMessages.discussionId, discussionId), inArray(aiChatMessages.id, ids)));
  }
  // Recherche plein texte dans les messages de la praticienne (discussions rattachées).
  async searchDiscussionMessages(userId: number, q: string, limit = 30): Promise<AiChatMessage[]> {
    const term = `%${q.toLowerCase().replace(/[!%_]/g, (c) => "!" + c)}%`;
    return db.select().from(aiChatMessages)
      .where(and(
        eq(aiChatMessages.userId, userId),
        sql`${aiChatMessages.discussionId} is not null`,
        sql`lower(${aiChatMessages.content}) like ${term} escape '!'`,
      ))
      .orderBy(desc(aiChatMessages.createdAt))
      .limit(limit);
  }
  // ── Backfill legacy ──────────────────────────────────────────────────────────
  async listLegacyChatUserIds(): Promise<number[]> {
    const rows = await db.selectDistinct({ userId: aiChatMessages.userId })
      .from(aiChatMessages).where(isNull(aiChatMessages.discussionId));
    return rows.map((r: { userId: number }) => r.userId);
  }
  async assignLegacyMessagesToDiscussion(userId: number, discussionId: number): Promise<void> {
    await db.update(aiChatMessages).set({ discussionId })
      .where(and(eq(aiChatMessages.userId, userId), isNull(aiChatMessages.discussionId)));
  }

  // Lire puis incrémenter en une seule tâche : deux demandes simultanées comptent pour deux.
  async incrementAiChatUsage(userId: number, day: string): Promise<number> {
    return serialiserParUser(userId, async () => {
      const existing = await first<AiChatUsage>(
        db.select().from(aiChatUsage).where(and(eq(aiChatUsage.userId, userId), eq(aiChatUsage.day, day))),
      );
      if (existing) {
        await db.update(aiChatUsage).set({ count: sql`${aiChatUsage.count} + 1` }).where(eq(aiChatUsage.id, existing.id));
        return existing.count + 1;
      }
      await dbInsertReturning<AiChatUsage>(aiChatUsage, { userId, day, count: 1 });
      return 1;
    });
  }
  // Rend le crédit d'un appel qui n'a rien produit (erreur OpenRouter, clé absente).
  async decrementAiChatUsage(userId: number, day: string): Promise<void> {
    await db.update(aiChatUsage)
      .set({ count: sql`case when ${aiChatUsage.count} > 0 then ${aiChatUsage.count} - 1 else 0 end` })
      .where(and(eq(aiChatUsage.userId, userId), eq(aiChatUsage.day, day)));
  }

  // ── Lot 5 (NaturoBot N4) — bibliothèque de réponses IA ─────────────────────

  async listAiSavedReplies(userId: number): Promise<AiSavedReply[]> {
    return db.select().from(aiSavedReplies).where(eq(aiSavedReplies.userId, userId)).orderBy(desc(aiSavedReplies.createdAt));
  }

  async createAiSavedReply(data: { userId: number; title: string; content: string }): Promise<AiSavedReply> {
    return dbInsertReturning<AiSavedReply>(aiSavedReplies, { ...data, createdAt: Date.now() });
  }

  async getAiSavedReply(id: number): Promise<AiSavedReply | undefined> {
    return first(db.select().from(aiSavedReplies).where(eq(aiSavedReplies.id, id)));
  }

  async deleteAiSavedReply(id: number): Promise<void> {
    await db.delete(aiSavedReplies).where(eq(aiSavedReplies.id, id));
  }

  // ── Lot 5 (QC Disponibilité) — dates bloquées ──────────────────────────────

  async listBlockedDates(userId: number): Promise<BlockedDate[]> {
    return db.select().from(blockedDates).where(eq(blockedDates.userId, userId)).orderBy(blockedDates.startDate);
  }

  async createBlockedDate(data: {
    userId: number; startDate: string; endDate: string; reason?: string | null;
    startTime?: string | null; endTime?: string | null; weekdays?: string | null;
  }): Promise<BlockedDate> {
    return dbInsertReturning<BlockedDate>(blockedDates, { reason: null, ...data, createdAt: Date.now() });
  }

  async getBlockedDate(id: number): Promise<BlockedDate | undefined> {
    return first(db.select().from(blockedDates).where(eq(blockedDates.id, id)));
  }

  async deleteBlockedDate(id: number): Promise<void> {
    await db.delete(blockedDates).where(eq(blockedDates.id, id));
  }

  /** Demandes de rendez-vous en attente de validation (d'une praticienne, ou de toutes pour le cron). */
  /** Expire une demande encore en attente. Faux si la praticienne vient de l'accepter ou de la refuser. */
  async expirePendingAppointment(id: number): Promise<boolean> {
    const result = await db.update(appointments).set({ status: "cancelled" } as any)
      .where(and(eq(appointments.id, id), eq(appointments.status, "pending")));
    return affectedRows(result) > 0;
  }

  async listPendingAppointments(userId?: number): Promise<Appointment[]> {
    const cond = userId
      ? and(eq(appointments.status, "pending"), eq(appointments.userId, userId))
      : eq(appointments.status, "pending");
    return db.select().from(appointments).where(cond);
  }

  // ── Réforme facturation 2026, lot 1B — compte chez la plateforme agréée ────

  async getEInvoicingConnection(userId: number): Promise<EInvoicingConnection | undefined> {
    return first(db.select().from(einvoicingConnections).where(eq(einvoicingConnections.userId, userId)));
  }

  async listEInvoicingConnections(): Promise<EInvoicingConnection[]> {
    return db.select().from(einvoicingConnections);
  }

  /** Une connexion par praticienne : reconnecter remplace l'ancienne. */
  async saveEInvoicingConnection(userId: number, data: Partial<EInvoicingConnection>): Promise<EInvoicingConnection> {
    const fresh = {
      provider: "superpdp", env: null, companyId: null, companyName: null, companyNumber: null,
      accessToken: null, refreshToken: null, expiresAt: null, lastEventId: null, lastSyncAt: null, lastError: null,
      ...data, userId, connectedAt: Date.now(),
    };
    return serialiserParUser(userId, async () => {
      const current = await this.getEInvoicingConnection(userId);
      if (!current) return dbInsertReturning<EInvoicingConnection>(einvoicingConnections, fresh as any);
      return (await dbUpdateReturning<EInvoicingConnection>(einvoicingConnections, current.id, fresh as any))!;
    });
  }

  async updateEInvoicingConnection(id: number, patch: Partial<EInvoicingConnection>): Promise<EInvoicingConnection | undefined> {
    return dbUpdateReturning<EInvoicingConnection>(einvoicingConnections, id, patch);
  }

  async deleteEInvoicingConnection(userId: number): Promise<void> {
    await db.delete(einvoicingConnections).where(eq(einvoicingConnections.userId, userId));
  }

  /** Facture d'une praticienne retrouvée par son identifiant chez la plateforme. */
  async getInvoiceByEInvoiceId(userId: number, externalId: string): Promise<Invoice | undefined> {
    return first(db.select().from(invoices).where(and(eq(invoices.userId, userId), eq(invoices.einvoiceExternalId, externalId))));
  }

  // ── Lot 2b — lien public des documents (devis à accepter, facture à régler) ──

  async getInvoiceByPublicToken(token: string): Promise<Invoice | undefined> {
    if (!token) return undefined;
    return first(db.select().from(invoices).where(eq(invoices.publicToken, token)));
  }

  /** Jeton du lien public, créé au premier besoin (32 caractères hexadécimaux). */
  async ensureInvoicePublicToken(id: number): Promise<string> {
    const inv = await this.getInvoice(id);
    if (!inv) throw new Error(`Facture ${id} introuvable`);
    if (inv.publicToken) return inv.publicToken;
    const token = randomBytes(16).toString("hex");
    await db.update(invoices).set({ publicToken: token } as any).where(and(eq(invoices.id, id), isNull(invoices.publicToken)));
    // Deux appels simultanés : seul le premier écrit, les deux relisent le même jeton.
    return (await this.getInvoice(id))?.publicToken || token;
  }

  /** Devis envoyés dont la date de validité est dépassée → « expiré ». */
  async expireSentQuotes(before: number): Promise<number> {
    const rows: Invoice[] = await db.select().from(invoices).where(and(
      eq(invoices.docType, "devis"), eq(invoices.status, "sent"), lte(invoices.dueDate, before),
    ));
    for (const r of rows) await db.update(invoices).set({ status: "expired", updatedAt: Date.now() } as any).where(eq(invoices.id, r.id));
    return rows.length;
  }

  // ── Lot 2b — journal de suivi d'une cliente ─────────────────────────────────

  async listClientFollowups(clientId: number): Promise<ClientFollowup[]> {
    return db.select().from(clientFollowups).where(eq(clientFollowups.clientId, clientId))
      .orderBy(desc(clientFollowups.occurredAt), desc(clientFollowups.id));
  }

  async createClientFollowup(data: { userId: number; clientId: number; kind: string; content: string; occurredAt: number; broadcastId?: number }): Promise<ClientFollowup> {
    return dbInsertReturning<ClientFollowup>(clientFollowups, { ...data, createdAt: Date.now() });
  }

  async getClientFollowup(id: number): Promise<ClientFollowup | undefined> {
    return first(db.select().from(clientFollowups).where(eq(clientFollowups.id, id)));
  }

  async deleteClientFollowup(id: number): Promise<void> {
    await db.delete(clientFollowups).where(eq(clientFollowups.id, id));
  }

  // ── Lot 2b — messages groupés et désinscription ─────────────────────────────

  async createBroadcast(data: { userId: number; subject: string; body: string; recipientCount: number }): Promise<ClientBroadcast> {
    return dbInsertReturning<ClientBroadcast>(clientBroadcasts, {
      ...data, status: "sending", sentCount: 0, failedCount: 0, createdAt: Date.now(), finishedAt: null,
    });
  }

  async updateBroadcast(id: number, patch: Partial<ClientBroadcast>): Promise<ClientBroadcast | undefined> {
    return dbUpdateReturning<ClientBroadcast>(clientBroadcasts, id, patch);
  }

  async listBroadcasts(userId: number, limit = 20): Promise<ClientBroadcast[]> {
    return db.select().from(clientBroadcasts).where(eq(clientBroadcasts.userId, userId))
      .orderBy(desc(clientBroadcasts.createdAt)).limit(limit);
  }

  async getBroadcast(id: number): Promise<ClientBroadcast | undefined> {
    return first(db.select().from(clientBroadcasts).where(eq(clientBroadcasts.id, id)));
  }

  /** Clientes déjà servies par un message groupé, d'après leur journal de suivi. */
  async listBroadcastClientIds(b: Pick<ClientBroadcast, "id" | "userId" | "subject" | "createdAt">): Promise<number[]> {
    const rows = await db.select({ clientId: clientFollowups.clientId }).from(clientFollowups).where(and(
      eq(clientFollowups.userId, b.userId),
      or(
        eq(clientFollowups.broadcastId, b.id),
        // Envois d'avant la colonne broadcast_id : reconnus à l'objet et à la date.
        and(isNull(clientFollowups.broadcastId), eq(clientFollowups.content, `Message groupé : ${b.subject}`), gte(clientFollowups.occurredAt, b.createdAt)),
      ),
    ));
    return rows.map((r: { clientId: number }) => r.clientId);
  }

  async getClientByOptOutToken(token: string): Promise<Client | undefined> {
    if (!token) return undefined;
    return first(db.select().from(clients).where(eq(clients.optOutToken, token)));
  }

  /** Jeton du lien de désinscription d'une cliente, créé au premier envoi groupé. */
  async ensureClientOptOutToken(clientId: number): Promise<string> {
    const c = await this.getClient(clientId);
    if (!c) throw new Error(`Cliente ${clientId} introuvable`);
    if (c.optOutToken) return c.optOutToken;
    const token = randomBytes(16).toString("hex");
    await db.update(clients).set({ optOutToken: token } as any).where(and(eq(clients.id, clientId), isNull(clients.optOutToken)));
    return (await this.getClient(clientId))?.optOutToken || token;
  }

  /** Lot 4 — total d'appels IA sur un mois ('YYYY-MM') + aujourd'hui, pour l'indicateur d'usage. */
  async getAiChatUsageSummary(userId: number, monthPrefix: string, day: string): Promise<{ month: number; today: number }> {
    const rows: AiChatUsage[] = await db.select().from(aiChatUsage).where(eq(aiChatUsage.userId, userId));
    let month = 0;
    let today = 0;
    for (const r of rows) {
      if (r.day.startsWith(monthPrefix)) month += r.count;
      if (r.day === day) today = r.count;
    }
    return { month, today };
  }

  // ── Assistant IA — instructions globales + base de connaissances (RAG) ───────
  // Singleton : on opère toujours sur la ligne d'id le plus bas (la canonique),
  // jamais sur un id codé en dur (qui pouvait ne pas exister → chaque save créait
  // une ligne orpheline et getAssistantInstructions renvoyait toujours "").
  async getAssistantInstructions(): Promise<string> {
    const row = await first<AssistantSettings>(db.select().from(assistantSettings).orderBy(assistantSettings.id));
    return row?.customInstructions ?? "";
  }

  async setAssistantInstructions(text: string): Promise<void> {
    const row = await first<AssistantSettings>(db.select().from(assistantSettings).orderBy(assistantSettings.id));
    if (row) await db.update(assistantSettings).set({ customInstructions: text, updatedAt: Date.now() }).where(eq(assistantSettings.id, row.id));
    else await dbInsertReturning<AssistantSettings>(assistantSettings, { customInstructions: text, updatedAt: Date.now() });
  }

  async listKbDocuments(): Promise<KbDocument[]> {
    return db.select().from(kbDocuments).orderBy(desc(kbDocuments.createdAt), desc(kbDocuments.id));
  }

  async createKbDocument(d: { title: string; filename: string | null; mimeType: string | null; charCount: number; status: string; error: string | null; folder?: string | null }): Promise<KbDocument> {
    return dbInsertReturning<KbDocument>(kbDocuments, { ...d, folder: d.folder ?? null, createdAt: Date.now() });
  }

  async updateKbDocument(id: number, patch: { status: string; error: string | null }): Promise<KbDocument | undefined> {
    return dbUpdateReturning<KbDocument>(kbDocuments, id, patch);
  }

  async deleteKbChunks(documentId: number): Promise<void> {
    await db.delete(kbChunks).where(eq(kbChunks.documentId, documentId));
  }

  async deleteKbDocument(id: number): Promise<void> {
    await this.deleteKbChunks(id);
    await db.delete(kbDocuments).where(eq(kbDocuments.id, id));
  }

  async insertKbChunks(rows: { documentId: number; chunkIndex: number; content: string; embedding: string }[]): Promise<void> {
    const createdAt = Date.now();
    for (let i = 0; i < rows.length; i += 100) {
      await db.insert(kbChunks).values(rows.slice(i, i + 100).map((r) => ({ ...r, createdAt })));
    }
  }

  /** Passages des supports prêts : un support en cours d'indexation est encore incomplet. */
  async listAllKbChunks(): Promise<KbChunk[]> {
    return db.select().from(kbChunks)
      .where(inArray(kbChunks.documentId, db.select({ id: kbDocuments.id }).from(kbDocuments).where(eq(kbDocuments.status, "ready"))));
  }

  // ── Lot 1 (action 9) — analytics de conversion ───────────────────────────────
  async createAnalyticsEvent(userId: number, event: string, metadata?: Record<string, unknown>): Promise<void> {
    await dbInsertReturning<AnalyticsEvent>(analyticsEvents, {
      userId,
      event,
      metadata: metadata ? JSON.stringify(metadata) : null,
      createdAt: Date.now(),
    });
  }

  async countAnalyticsByEvent(sinceMs?: number): Promise<Array<{ event: string; count: number }>> {
    const q = db
      .select({ event: analyticsEvents.event, count: sql<number>`count(*)` })
      .from(analyticsEvents);
    const rows = sinceMs
      ? await q.where(gte(analyticsEvents.createdAt, sinceMs)).groupBy(analyticsEvents.event)
      : await q.groupBy(analyticsEvents.event);
    return rows as Array<{ event: string; count: number }>;
  }

  /** Derniers événements, tous comptes confondus. Un avis Naturobot y perd sa question et sa réponse : ce sont des données de santé. */
  async listRecentAnalyticsEvents(limit = 50): Promise<Array<AnalyticsEvent & { userName: string | null }>> {
    const rows: Array<AnalyticsEvent & { userName: string | null }> = await db.select({
      id: analyticsEvents.id, userId: analyticsEvents.userId, event: analyticsEvents.event,
      metadata: analyticsEvents.metadata, createdAt: analyticsEvents.createdAt, userName: users.name,
    }).from(analyticsEvents).leftJoin(users, eq(users.id, analyticsEvents.userId))
      .orderBy(desc(analyticsEvents.createdAt), desc(analyticsEvents.id))
      .limit(limit);
    return rows.map((e) => {
      if (e.event !== NATUROBOT_FEEDBACK_EVENT) return e;
      const { messageId, value } = parseMetadata(e.metadata);
      return { ...e, metadata: JSON.stringify({ messageId, value }) };
    });
  }
  /** Efface les avis d'une discussion ou d'un message, avec la copie des échanges qu'ils portent. */
  async deleteNaturobotFeedback(userId: number, match: { discussionId: number } | { messageId: number }): Promise<void> {
    const [key, id] = Object.entries(match)[0];
    const events = await this.listUserAnalyticsEvents(userId, NATUROBOT_FEEDBACK_EVENT);
    // Le JSON se lit ici plutôt qu'en SQL : même résultat sur les deux moteurs.
    const ids = events.filter((e) => Number(parseMetadata(e.metadata)[key]) === id).map((e) => e.id);
    if (ids.length) await db.delete(analyticsEvents).where(inArray(analyticsEvents.id, ids));
  }
  /** Seuls ces événements s'accumulent sans servir : les autres gardent un envoi ou alimentent les totaux. */
  async purgeBlockedFeatureEvents(beforeMs: number): Promise<void> {
    await db.delete(analyticsEvents)
      .where(and(eq(analyticsEvents.event, "paid_feature_blocked"), lte(analyticsEvents.createdAt, beforeMs)));
  }

  async listUserAnalyticsEvents(userId: number, event: string): Promise<AnalyticsEvent[]> {
    return db.select().from(analyticsEvents)
      .where(and(eq(analyticsEvents.userId, userId), eq(analyticsEvents.event, event)))
      .orderBy(analyticsEvents.createdAt, analyticsEvents.id);
  }
  async listAnalyticsEventsByName(event: string, limit = 100): Promise<AnalyticsEvent[]> {
    return db.select().from(analyticsEvents)
      .where(eq(analyticsEvents.event, event))
      .orderBy(desc(analyticsEvents.createdAt), desc(analyticsEvents.id))
      .limit(limit);
  }

  // ── Lot 1 (action 11) — purge des comptes gratuits inactifs ──────────────────
  // Candidats : aucun accès complet (ni abonné, ni essai en cours) ET aucune
  // connexion depuis cutoffMs (last_login_at, sinon created_at pour les comptes
  // antérieurs à la colonne). Le filtre d'accès complet est rejoué en TypeScript
  // par l'appelant (hasFullAccess) — la requête ne fait que dégrossir.
  async listPurgeCandidates(cutoffMs: number): Promise<LightUser[]> {
    const lastSeen = sql<number>`coalesce(${users.lastLoginAt}, ${users.createdAt})`;
    return userRows(db.select(lightUserColumns()).from(users).where(lte(lastSeen, cutoffMs)));
  }
}

export const storage = new DatabaseStorage();
