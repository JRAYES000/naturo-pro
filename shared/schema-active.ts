/**
 * shared/schema-active.ts — Schéma actif selon DB_DRIVER
 *
 * Ce fichier re-exporte dynamiquement le schéma SQLite ou MySQL en fonction
 * de la variable d'environnement DB_DRIVER. C'est utilisé par server/storage.ts
 * et server/routes.ts pour qu'ils utilisent les bonnes définitions de tables
 * (mysqlTable vs sqliteTable) selon l'environnement.
 *
 * Sur Hostinger, DB_DRIVER=mysql → exports depuis schema-mysql.ts
 * Sur pplx.app preview, DB_DRIVER non défini → exports depuis schema.ts (SQLite)
 *
 * Les types et noms d'exports sont identiques entre les deux schémas.
 */

import * as sqliteSchema from "./schema";
import * as mysqlSchema from "./schema-mysql";

const DB_DRIVER = (process.env.DB_DRIVER ?? "sqlite").toLowerCase();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const activeSchema: any = DB_DRIVER === "mysql" ? mysqlSchema : sqliteSchema;

// Tables
export const users = activeSchema.users;
export const appointmentCategories = activeSchema.appointmentCategories;
export const availabilitySlots = activeSchema.availabilitySlots;
export const clients = activeSchema.clients;
export const appointments = activeSchema.appointments;
export const consultationNotes = activeSchema.consultationNotes;
export const sessions = activeSchema.sessions;
export const invoices = activeSchema.invoices;
export const invoiceItems = activeSchema.invoiceItems;
// PHASE 3.5-C — Email templates
export const emailTemplates = activeSchema.emailTemplates;
// Lot métier (Phase 0)
export const anamnesisTemplates = activeSchema.anamnesisTemplates;
export const anamnesisResponses = activeSchema.anamnesisResponses;
export const programs = activeSchema.programs;
export const clientDocuments = activeSchema.clientDocuments;
export const naturalSolutions = activeSchema.naturalSolutions;
export const packages = activeSchema.packages;
export const aiChatMessages = activeSchema.aiChatMessages;
export const aiDiscussions = activeSchema.aiDiscussions;
export const aiChatUsage = activeSchema.aiChatUsage;
export const assistantSettings = activeSchema.assistantSettings;
export const kbDocuments = activeSchema.kbDocuments;
export const kbChunks = activeSchema.kbChunks;
export const contentPosts = activeSchema.contentPosts;
export const stripeProcessedSessions = activeSchema.stripeProcessedSessions;
export const analyticsEvents = activeSchema.analyticsEvents;
// Lot 5 — bibliothèque de réponses IA + dates bloquées
export const aiSavedReplies = activeSchema.aiSavedReplies;
export const blockedDates = activeSchema.blockedDates;
// Réforme facturation 2026, lot 1B — connexion à la plateforme agréée
export const einvoicingConnections = activeSchema.einvoicingConnections;
// Lot 2b — journal de suivi et messages groupés aux clientes
export const clientFollowups = activeSchema.clientFollowups;
// Anciennes adresses de page publique
export const slugHistory = activeSchema.slugHistory;
export const clientBroadcasts = activeSchema.clientBroadcasts;
// Lot 3a — espace cliente et observance des programmes
export const clientPortalTokens = activeSchema.clientPortalTokens;
export const programCheckins = activeSchema.programCheckins;
// Base publique des médicaments (BDPM)
export const medications = activeSchema.medications;

// Zod insert schemas
export const insertUserSchema = activeSchema.insertUserSchema;
export const insertCategorySchema = activeSchema.insertCategorySchema;
export const insertAvailabilitySchema = activeSchema.insertAvailabilitySchema;
export const insertClientSchema = activeSchema.insertClientSchema;
export const clientEmailSchema = activeSchema.clientEmailSchema;
export const insertAppointmentSchema = activeSchema.insertAppointmentSchema;
export const insertNoteSchema = activeSchema.insertNoteSchema;
export const insertInvoiceSchema = activeSchema.insertInvoiceSchema;
export const insertInvoiceItemSchema = activeSchema.insertInvoiceItemSchema;
export const insertEmailTemplateSchema = activeSchema.insertEmailTemplateSchema;
export const insertAnamnesisTemplateSchema = activeSchema.insertAnamnesisTemplateSchema;
export const insertAnamnesisResponseSchema = activeSchema.insertAnamnesisResponseSchema;
export const insertProgramSchema = activeSchema.insertProgramSchema;
export const insertClientDocumentSchema = activeSchema.insertClientDocumentSchema;
export const insertNaturalSolutionSchema = activeSchema.insertNaturalSolutionSchema;
export const insertPackageSchema = activeSchema.insertPackageSchema;
export const insertAiChatMessageSchema = activeSchema.insertAiChatMessageSchema;
export const insertAiChatUsageSchema = activeSchema.insertAiChatUsageSchema;
export const insertAssistantSettingsSchema = activeSchema.insertAssistantSettingsSchema;
export const insertKbDocumentSchema = activeSchema.insertKbDocumentSchema;
export const insertKbChunkSchema = activeSchema.insertKbChunkSchema;
export const insertContentPostSchema = activeSchema.insertContentPostSchema;
export const insertAnalyticsEventSchema = activeSchema.insertAnalyticsEventSchema;
export const insertAiSavedReplySchema = activeSchema.insertAiSavedReplySchema;
export const insertBlockedDateSchema = activeSchema.insertBlockedDateSchema;

// Re-exports types : on importe toujours depuis le schéma SQLite pour les types
// (ils sont identiques entre les deux schémas, et TypeScript a besoin d'imports
// statiques pour résoudre les types).
export type {
  User, InsertUser, PublicUser, AppointmentCategory, InsertCategory, AvailabilitySlot,
  InsertAvailability, Client, InsertClient, Appointment, InsertAppointment,
  ConsultationNote, InsertNote, Session,
  Invoice, InsertInvoice, InvoiceItem, InsertInvoiceItem,
  EmailTemplate, InsertEmailTemplate,
  AnamnesisTemplate, InsertAnamnesisTemplate,
  AnamnesisResponse, InsertAnamnesisResponse,
  Program, InsertProgram,
  ClientDocument, InsertClientDocument,
  NaturalSolution, InsertNaturalSolution,
  Package, InsertPackage,
  AiChatMessage, InsertAiChatMessage,
  AiChatUsage, InsertAiChatUsage,
  AssistantSettings, InsertAssistantSettings,
  KbDocument, InsertKbDocument,
  KbChunk, InsertKbChunk,
  ContentPost, InsertContentPost,
  AnalyticsEvent, InsertAnalyticsEvent,
  AiSavedReply, InsertAiSavedReply,
  BlockedDate, InsertBlockedDate,
  EInvoicingConnection,
  ClientFollowup, ClientBroadcast, ClientPortalToken, ProgramCheckin, Medication,
} from "./schema";
