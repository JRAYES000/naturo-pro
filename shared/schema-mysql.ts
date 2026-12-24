import { mysqlTable, varchar, text, longtext, int, boolean, bigint, uniqueIndex, index } from "drizzle-orm/mysql-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// ─── Users — naturopathes ─────────────────────────────────────────────────────
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: varchar("password_hash", { length: 255 }),
  googleId: varchar("google_id", { length: 255 }),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),
  bio: text("bio").default(""),
  photoUrl: longtext("photo_url"), // photo en base64 : text (64 Ko) refusait les grandes photos
  phone: varchar("phone", { length: 50 }),
  specialties: text("specialties").default("[]"), // JSON array
  address: text("address"),
  city: varchar("city", { length: 255 }),
  // Unix ms stored as bigint (matches SQLite integer behaviour)
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  googleCalendarToken: text("google_calendar_token"), // JSON
  googleCalendarEmail: varchar("google_calendar_email", { length: 255 }),
  emailRemindersEnabled: boolean("email_reminders_enabled").notNull().default(true),
  publicPageEnabled: boolean("public_page_enabled").notNull().default(true),
  // SEO (audit 15/08/2026, A7) — voir shared/schema.ts pour le détail.
  isDemo: boolean("is_demo").notNull().default(false),
  publicPageUpdatedAt: bigint("public_page_updated_at", { mode: "number" }),
  primaryColor: varchar("primary_color", { length: 20 }).default("#186749"),
  accentColor: varchar("accent_color", { length: 20 }).default("#17EC9B"),
  // Réseaux sociaux affichés sur la page publique (optionnels).
  instagram: varchar("instagram", { length: 255 }),
  facebook: varchar("facebook", { length: 255 }),
  websiteUrl: varchar("website_url", { length: 255 }),
  marketingTone: varchar("marketing_tone", { length: 64 }),
  marketingAudience: varchar("marketing_audience", { length: 255 }),
  studioIntroSeenAt: bigint("studio_intro_seen_at", { mode: "number" }),
  // Dernier envoi du recap quotidien (ms). Seule tache sans garde-fou en base :
  // le cron externe la rejouerait a chaque passage. Cf. sendDailyRecapForUser.
  recapSentAt: bigint("recap_sent_at", { mode: "number" }),
  // Phase 0.7 — Email rappels via Resend
  resendApiKey: varchar("resend_api_key", { length: 255 }),
  emailFromAddress: varchar("email_from_address", { length: 255 }),
  emailFromName: varchar("email_from_name", { length: 255 }),
  dailyRecapEnabled: boolean("daily_recap_enabled").notNull().default(true),
  reminderHourLocal: int("reminder_hour_local").notNull().default(10),
  recapHourLocal: int("recap_hour_local").notNull().default(10),
  // Paiements en ligne (Stripe)
  stripeSecretKey: varchar("stripe_secret_key", { length: 255 }),
  stripeDepositPercent: int("stripe_deposit_percent").default(0),
  // Phase 1 — Facturation
  billingCompanyName: varchar("billing_company_name", { length: 255 }),
  billingSiret: varchar("billing_siret", { length: 32 }),
  billingAddress: text("billing_address"),
  billingPostalCode: varchar("billing_postal_code", { length: 20 }),
  billingCity: varchar("billing_city", { length: 255 }),
  billingCountry: varchar("billing_country", { length: 100 }).default("France"),
  billingIban: varchar("billing_iban", { length: 64 }),
  billingBic: varchar("billing_bic", { length: 32 }),
  billingLogoBase64: longtext("billing_logo_base64"), // image en base64 : 200 Ko acceptés par l'interface, text s'arrête à 64 Ko
  billingVatEnabled: boolean("billing_vat_enabled").notNull().default(false),
  billingVatRate: int("billing_vat_rate").notNull().default(2000), // 2000 = 20.00%, stocké *100
  billingLegalMention: text("billing_legal_mention"), // mention légale custom (sinon défaut)
  billingPaymentTerms: text("billing_payment_terms"), // conditions de paiement
  // Réforme facturation 2026 — identité légale complète de l'émettrice.
  billingLegalForm: varchar("billing_legal_form", { length: 32 }),     // EI | EURL | SASU | SARL | SAS | SELARL | ASSOCIATION | AUTRE
  billingVatNumber: varchar("billing_vat_number", { length: 32 }),     // n° de TVA intracommunautaire
  billingVatRegime: varchar("billing_vat_regime", { length: 32 }),     // franchise | simplifie | normal_mensuel | normal_trimestriel (NULL : déduit de billingVatEnabled)
  billingVatOnDebits: boolean("billing_vat_on_debits").notNull().default(false),
  billingRcs: varchar("billing_rcs", { length: 255 }),                 // « RCS Lyon 123 456 789 » (sociétés)
  billingShareCapital: varchar("billing_share_capital", { length: 64 }), // « 1 000 € » (sociétés)
  billingMediatorName: varchar("billing_mediator_name", { length: 255 }), // médiateur de la consommation (art. L612-1 C. conso)
  billingMediatorUrl: varchar("billing_mediator_url", { length: 255 }),
  autoInvoiceOnCompleted: boolean("auto_invoice_on_completed").notNull().default(false),
  // Règles de réservation en ligne (parité naturooo).
  bookingMinNoticeHours: int("booking_min_notice_hours").default(2),       // délai minimum avant un RDV
  bookingMaxDaysAhead: int("booking_max_days_ahead"),                     // horizon de réservation (NULL : 90 j)
  bookingCancelNoticeHours: int("booking_cancel_notice_hours").default(0), // annulation/report en ligne jusqu'à N h avant
  bookingRequiresApproval: boolean("booking_requires_approval").notNull().default(false), // demandes à valider
  bookingNewClientsAllowed: boolean("booking_new_clients_allowed").notNull().default(true),
  invoiceCounterYear: int("invoice_counter_year").notNull().default(0),
  invoiceCounterValue: int("invoice_counter_value").notNull().default(0),
  // Phase 3 Lot 1 — Multi-tenant SaaS
  plan: varchar("plan", { length: 32 }).notNull().default("trial"),
  trialEndsAt: bigint("trial_ends_at", { mode: "number" }),
  emailVerifiedAt: bigint("email_verified_at", { mode: "number" }),
  emailVerifyToken: varchar("email_verify_token", { length: 128 }),
  emailVerifyExpiresAt: bigint("email_verify_expires_at", { mode: "number" }),
  passwordResetToken: varchar("password_reset_token", { length: 128 }),
  passwordResetExpiresAt: bigint("password_reset_expires_at", { mode: "number" }),
  onboardingCompletedAt: bigint("onboarding_completed_at", { mode: "number" }),
  // Avis Google — lien de dépôt d'avis + activation de l'envoi automatique
  googleReviewUrl: varchar("google_review_url", { length: 512 }),
  reviewRequestEnabled: boolean("review_request_enabled").notNull().default(false),
  // Apparence — préférence de thème de l'interface ("light" par défaut, "dark" sinon).
  themePreference: varchar("theme_preference", { length: 16 }).notNull().default("light"),
  // Lot 1 (actions 8 et 11) — abonnement Naturo Pro + purge des comptes inactifs.
  // lastLoginAt alimente la purge à 12 mois des comptes gratuits (décision 6).
  lastLoginAt: bigint("last_login_at", { mode: "number" }),
  stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
  stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }),
  subscriptionStatus: varchar("subscription_status", { length: 32 }),
  pendingEmail: varchar("pending_email", { length: 255 }),
  // Lot 4 — Reply-To des emails clients + note libre du tableau de bord +
  // masquage de la checklist de démarrage.
  emailReplyTo: varchar("email_reply_to", { length: 255 }),
  dashboardNote: text("dashboard_note"),
  // Relance à 30 jours : null = compte d'avant l'interrupteur, actif si son modèle est enregistré.
  followupEnabled: boolean("followup_enabled"),
  // Dernier échec d'envoi d'un e-mail, effacé au premier envoi réussi.
  lastEmailError: varchar("last_email_error", { length: 500 }),
  lastEmailErrorAt: bigint("last_email_error_at", { mode: "number" }),
  onboardingChecklistHiddenAt: bigint("onboarding_checklist_hidden_at", { mode: "number" }),
  // Lot 5 (NaturoBot N10) — bannière d'intro Discussion vs Studio, vue une fois.
  naturobotIntroSeenAt: bigint("naturobot_intro_seen_at", { mode: "number" }),
  // Lot 2c — double authentification (TOTP) : secret chiffré (en attente tant que
  // totpEnabledAt est vide), dernier pas accepté (anti-rejeu), codes de secours hachés.
  totpSecret: varchar("totp_secret", { length: 255 }),
  totpEnabledAt: bigint("totp_enabled_at", { mode: "number" }),
  totpLastCounter: bigint("totp_last_counter", { mode: "number" }),
  totpBackupCodes: text("totp_backup_codes"),
  // Lot 3b — Brevo de la praticienne (clé chiffrée) : liste de contacts synchronisée
  // et rappels SMS la veille, envoyés avec SES crédits SMS.
  brevoApiKey: text("brevo_api_key"),
  brevoListId: int("brevo_list_id"),
  brevoSmsSender: varchar("brevo_sms_sender", { length: 11 }),
  smsRemindersEnabled: boolean("sms_reminders_enabled").notNull().default(false),
  brevoLastSyncAt: bigint("brevo_last_sync_at", { mode: "number" }),
  brevoLastSyncCount: int("brevo_last_sync_count"),
  // Lot 3c — parrainage : code personnel, marraine, récompense accordée.
  referralCode: varchar("referral_code", { length: 16 }),
  referredByUserId: int("referred_by_user_id"),
  referralRewardedAt: bigint("referral_rewarded_at", { mode: "number" }),
}, (t) => ({
  idx_email_verify_token: index("idx_email_verify_token").on(t.emailVerifyToken),
  idx_password_reset_token: index("idx_password_reset_token").on(t.passwordResetToken),
  uk_users_referral_code: uniqueIndex("uk_users_referral_code").on(t.referralCode),
}));

// ─── Invoices ──────────────────────────────────────────────────────────────────
export const invoices = mysqlTable("invoices", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  number: varchar("number", { length: 32 }).notNull(), // FACT-2026-0001
  // Lot 4 — devis : même structure qu'une facture, sans valeur comptable tant
  // qu'il n'est pas converti (numérotation DEVIS-… hors séquence légale FACT-…).
  docType: varchar("doc_type", { length: 16 }).notNull().default("invoice"), // invoice | devis
  status: varchar("status", { length: 20 }).notNull().default("draft"), // draft | sent | paid | cancelled
  issueDate: bigint("issue_date", { mode: "number" }).notNull(),
  dueDate: bigint("due_date", { mode: "number" }),
  // Lien optionnel
  appointmentId: int("appointment_id"),
  clientId: int("client_id"),
  // Snapshot client (toujours rempli, même si client supprimé plus tard)
  clientFirstName: varchar("client_first_name", { length: 255 }),
  clientLastName: varchar("client_last_name", { length: 255 }),
  clientEmail: varchar("client_email", { length: 255 }),
  clientAddress: text("client_address"),
  clientPostalCode: varchar("client_postal_code", { length: 20 }),
  clientCity: varchar("client_city", { length: 255 }),
  // Totaux (en centimes)
  subtotalCents: int("subtotal_cents").notNull().default(0), // HT
  vatCents: int("vat_cents").notNull().default(0),
  totalCents: int("total_cents").notNull().default(0), // TTC
  vatRate: int("vat_rate").notNull().default(0), // *100, ex 2000 = 20%
  vatEnabled: boolean("vat_enabled").notNull().default(false),
  // Déjà reçu avant la facture (acompte du rendez-vous), à déduire du total à régler.
  prepaidCents: int("prepaid_cents"),
  // Paiement
  paymentMethod: varchar("payment_method", { length: 20 }), // cash | check | transfer | card
  paidAt: bigint("paid_at", { mode: "number" }),
  sentAt: bigint("sent_at", { mode: "number" }),
  notes: text("notes"),
  // Snapshot praticienne (au moment de l'émission, figé même si Settings change ensuite)
  practitionerSnapshot: longtext("practitioner_snapshot"), // JSON: nom, SIRET, adresse, IBAN, logo en base64
  // Réforme facturation 2026 — mentions et données structurées (Factur-X).
  serviceDate: bigint("service_date", { mode: "number" }),             // date de la prestation (BT-72)
  operationCategory: varchar("operation_category", { length: 16 }),    // services | goods | mixed (figée à l'émission)
  clientType: varchar("client_type", { length: 20 }),                  // particulier | entreprise | association | public
  clientCompanyName: varchar("client_company_name", { length: 255 }),
  clientSiren: varchar("client_siren", { length: 16 }),
  clientSiret: varchar("client_siret", { length: 20 }),
  clientVatNumber: varchar("client_vat_number", { length: 32 }),
  clientCountry: varchar("client_country", { length: 100 }),
  creditedInvoiceId: int("credited_invoice_id"),                       // avoir → facture d'origine (BT-25)
  issuedAt: bigint("issued_at", { mode: "number" }),                   // émission : numéro définitif attribué
  // Transmission par la plateforme agréée (lot 1B, Super PDP).
  einvoiceExternalId: varchar("einvoice_external_id", { length: 64 }), // id de la facture chez la plateforme
  einvoiceStatus: varchar("einvoice_status", { length: 32 }),          // dernier statut (ex. fr:200, fr:213, api:invalid)
  einvoiceStatusLabel: varchar("einvoice_status_label", { length: 255 }),
  einvoiceSentAt: bigint("einvoice_sent_at", { mode: "number" }),
  einvoiceStatusAt: bigint("einvoice_status_at", { mode: "number" }),
  einvoicePaidReportedAt: bigint("einvoice_paid_reported_at", { mode: "number" }), // statut « Encaissée » (fr:212) transmis
  einvoiceError: text("einvoice_error"),
  // Lot 2b — lien public du document (consultation, acceptation d'un devis,
  // paiement en ligne d'une facture) et session Stripe qui l'a réglée.
  publicToken: varchar("public_token", { length: 64 }),
  onlinePaymentSessionId: varchar("online_payment_session_id", { length: 255 }),
  // Devis : décision de la cliente (en ligne ou saisie par la praticienne) et
  // facture créée à partir du devis accepté.
  quoteDecidedAt: bigint("quote_decided_at", { mode: "number" }),
  quoteSignerName: varchar("quote_signer_name", { length: 255 }),
  quoteDecisionNote: text("quote_decision_note"),
  convertedInvoiceId: int("converted_invoice_id"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  uk_invoices_public_token: uniqueIndex("uk_invoices_public_token").on(t.publicToken),
  // Unicité du numéro de facture par praticien : la numérotation séquentielle
  // sans doublon est une obligation légale (art. 242 nonies A du CGI). C'est cette
  // contrainte — et non le compteur — qui garantit l'unicité en cas de création
  // concurrente ; storage.issueInvoice retente sur rejet.
  idx_invoices_user: index("idx_invoices_user").on(t.userId),
  idx_invoices_status: index("idx_invoices_status").on(t.status),
  idx_invoices_issue_date: index("idx_invoices_issue_date").on(t.issueDate),
  idx_invoices_appointment: index("idx_invoices_appointment").on(t.appointmentId),
  idx_invoices_client: index("idx_invoices_client").on(t.clientId),
  // Contrainte d'origine, posee des migrations/1.0-invoices.sql. L'audit du 28/07
  // affirmait a tort qu'aucune unicite ne protegeait les numeros de facture et a
  // ajoute un uniq_invoice_user_number identique : ce doublon est retire ici et en base.
  uk_invoices_user_number: uniqueIndex("uk_invoices_user_number").on(t.userId, t.number),
}));

/**
 * Sessions Stripe déjà traitées — marqueur DURABLE, indépendant du rendez-vous.
 *
 * L'idempotence du rattrapage reposait sur `appointments.stripe_session_id`. Or la
 * suppression d'un rendez-vous est PHYSIQUE : si la praticienne supprimait un RDV
 * réglé par acompte (doublon, no-show, client remboursé), la ligne disparaissait, le
 * rattrapage ne « voyait » plus la session comme traitée et recréait le rendez-vous
 * — avec un nouvel événement Google Agenda et un second email de confirmation, toutes
 * les 30 minutes pendant 48 h. Un remboursement Stripe ne repasse pas
 * `payment_status` à autre chose que « paid », donc rien ne l'arrêtait.
 *
 * Cette table n'est jamais purgée avec le rendez-vous : une session traitée le reste.
 */
export const stripeProcessedSessions = mysqlTable("stripe_processed_sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  sessionId: varchar("session_id", { length: 255 }).notNull().unique(),
  appointmentId: int("appointment_id"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_sps_user: index("idx_sps_user").on(t.userId),
}));

export const invoiceItems = mysqlTable("invoice_items", {
  id: int("id").autoincrement().primaryKey(),
  invoiceId: int("invoice_id").notNull(),
  position: int("position").notNull().default(0),
  description: text("description").notNull(),
  quantity: int("quantity").notNull().default(1), // entiers
  unitPriceCents: int("unit_price_cents").notNull().default(0), // HT par unité
  totalCents: int("total_cents").notNull().default(0), // qty * unit_price (HT)
  // Nature de la ligne : prestation de services ou vente de biens (catégorie d'opération).
  kind: varchar("kind", { length: 16 }).notNull().default("service"), // service | goods
}, (t) => ({
  idx_invoice_items_invoice: index("idx_invoice_items_invoice").on(t.invoiceId),
}));

// ─── Anciennes adresses de page ───────────────────────────────────────────────
export const slugHistory = mysqlTable("slug_history", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_slug_history_user: index("idx_slug_history_user").on(t.userId),
}));

// ─── Appointment categories ───────────────────────────────────────────────────
export const appointmentCategories = mysqlTable("appointment_categories", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  durationMinutes: int("duration_minutes").notNull().default(60),
  priceCents: int("price_cents").notNull().default(0),
  location: varchar("location", { length: 50 }).default("cabinet"), // cabinet | visio | domicile
  color: varchar("color", { length: 20 }).default("#186749"),
  description: text("description"),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => ({
  idx_categories_user: index("idx_categories_user").on(t.userId),
}));

// ─── Availability slots — recurring weekly ────────────────────────────────────
export const availabilitySlots = mysqlTable("availability_slots", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  dayOfWeek: int("day_of_week").notNull(), // 0=Sun..6=Sat
  startTime: varchar("start_time", { length: 10 }).notNull(), // "09:00"
  endTime: varchar("end_time", { length: 10 }).notNull(),     // "12:00"
}, (t) => ({
  idx_avail_user: index("idx_avail_user").on(t.userId),
}));

// ─── Clients ──────────────────────────────────────────────────────────────────
export const clients = mysqlTable("clients", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  firstName: varchar("first_name", { length: 255 }).notNull(),
  lastName: varchar("last_name", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 50 }),
  dateOfBirth: varchar("date_of_birth", { length: 20 }),
  address: text("address"),
  // Lot 5 (QC Facture) — code postal / ville : déjà lus par le pré-remplissage
  // des factures, mais absents de la table jusqu'ici.
  postalCode: varchar("postal_code", { length: 20 }),
  city: varchar("city", { length: 255 }),
  allergies: text("allergies"),
  antecedents: text("antecedents"),
  lifestyleNotes: text("lifestyle_notes"),
  penseBete: text("pense_bete"),
  // Lot 4 — facturation B2B : type de client + coordonnées entreprise.
  clientType: varchar("client_type", { length: 20 }).default("particulier"), // particulier | entreprise | association | public
  companyName: varchar("company_name", { length: 255 }),
  companySiret: varchar("company_siret", { length: 32 }),          // SIREN ou SIRET
  companyVatNumber: varchar("company_vat_number", { length: 32 }),
  // Lot 4 — morphologie (IMC / poids idéal calculés côté client).
  heightCm: int("height_cm"),
  weightKg: int("weight_kg"),
  // Lot 2b — archivage (fiche masquée des listes, historique conservé) et
  // désinscription des messages groupés (jeton du lien de désinscription).
  archivedAt: bigint("archived_at", { mode: "number" }),
  emailOptOutAt: bigint("email_opt_out_at", { mode: "number" }),
  optOutToken: varchar("opt_out_token", { length: 64 }),
  // Dernière relance automatique : une seule par rendez-vous, même après un redémarrage.
  lastFollowupSentAt: bigint("last_followup_sent_at", { mode: "number" }),
  // Lot 3a — dernière visite de la cliente dans son espace.
  portalLastSeenAt: bigint("portal_last_seen_at", { mode: "number" }),
  // Traitements médicamenteux en cours (saisie aidée par la BDPM).
  currentTreatments: text("current_treatments"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_clients_user: index("idx_clients_user").on(t.userId),
  uk_clients_opt_out_token: uniqueIndex("uk_clients_opt_out_token").on(t.optOutToken),
}));

// Lot 2b — journal de suivi daté d'une cliente (appel, email, message, rencontre, note).
export const clientFollowups = mysqlTable("client_followups", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id").notNull(),
  kind: varchar("kind", { length: 20 }).notNull().default("note"), // appel | email | message | rencontre | note
  content: text("content").notNull(),
  occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
  // Message groupé d'origine : reprendre un envoi interrompu sans réécrire aux mêmes clientes.
  broadcastId: int("broadcast_id"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_followups_user: index("idx_followups_user").on(t.userId),
  idx_followups_client: index("idx_followups_client").on(t.clientId),
}));

export type ClientFollowup = typeof clientFollowups.$inferSelect;

// Lot 2b — message groupé envoyé à toutes les clientes (historique et quota).
export const clientBroadcasts = mysqlTable("client_broadcasts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  subject: varchar("subject", { length: 255 }).notNull(),
  body: text("body").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("sending"), // sending | sent | failed
  recipientCount: int("recipient_count").notNull().default(0),
  sentCount: int("sent_count").notNull().default(0),
  failedCount: int("failed_count").notNull().default(0),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  finishedAt: bigint("finished_at", { mode: "number" }),
}, (t) => ({
  idx_broadcasts_user: index("idx_broadcasts_user").on(t.userId),
}));

export type ClientBroadcast = typeof clientBroadcasts.$inferSelect;

// Lot 3a — espace cliente : lien de connexion à usage unique (« link ») et session
// (« session »). Seule l'empreinte SHA-256 du jeton est conservée.
export const clientPortalTokens = mysqlTable("client_portal_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 10 }).notNull(), // link | session
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  usedAt: bigint("used_at", { mode: "number" }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  uk_portal_token_hash: uniqueIndex("uk_portal_token_hash").on(t.tokenHash),
  idx_portal_tokens_client: index("idx_portal_tokens_client").on(t.clientId),
}));

export type ClientPortalToken = typeof clientPortalTokens.$inferSelect;

// Lot 3a — observance d'un programme : un relevé par jour (suivi oui / en partie /
// non, énergie de 1 à 5, note libre), saisi par la cliente dans son espace.
export const programCheckins = mysqlTable("program_checkins", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  programId: int("program_id").notNull(),
  clientId: int("client_id").notNull(),
  day: varchar("day", { length: 10 }).notNull(), // AAAA-MM-JJ (heure de Paris)
  adherence: int("adherence").notNull(), // 0 non | 1 en partie | 2 oui
  energy: int("energy"),
  note: text("note"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  uk_checkin_program_day: uniqueIndex("uk_checkin_program_day").on(t.programId, t.day),
  idx_checkins_user: index("idx_checkins_user").on(t.userId),
  idx_checkins_client: index("idx_checkins_client").on(t.clientId),
}));

export type ProgramCheckin = typeof programCheckins.$inferSelect;

// Base de données publique des médicaments (BDPM, ANSM, Licence ouverte) : copie
// locale du fichier des spécialités, rafraîchie chaque mois. Donnée de référence
// commune, sans user_id. `search` : nom en minuscules sans accents.
export const medications = mysqlTable("medications", {
  cis: varchar("cis", { length: 16 }).primaryKey(),
  name: varchar("name", { length: 300 }).notNull(),
  search: varchar("search", { length: 300 }).notNull(),
  form: varchar("form", { length: 255 }),
  routes: varchar("routes", { length: 255 }),
  holder: varchar("holder", { length: 255 }),
  commercialized: boolean("commercialized").notNull().default(true),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export type Medication = typeof medications.$inferSelect;

// ─── Appointments ─────────────────────────────────────────────────────────────
export const appointments = mysqlTable("appointments", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id"),
  categoryId: int("category_id"),
  startAt: bigint("start_at", { mode: "number" }).notNull(), // unix ms
  endAt: bigint("end_at", { mode: "number" }).notNull(),
  status: varchar("status", { length: 20 }).default("confirmed"), // confirmed/cancelled/completed/blocked
  clientFirstName: varchar("client_first_name", { length: 255 }),
  clientLastName: varchar("client_last_name", { length: 255 }),
  clientEmail: varchar("client_email", { length: 255 }),
  clientPhone: varchar("client_phone", { length: 50 }),
  notesBefore: text("notes_before"),
  location: varchar("location", { length: 512 }), // adresse ou lien visio venu de Google Agenda
  googleEventId: varchar("google_event_id", { length: 255 }),
  googleMeetLink: varchar("google_meet_link", { length: 512 }),
  stripeSessionId: varchar("stripe_session_id", { length: 255 }),
  depositAmountCents: int("deposit_amount_cents"),
  reminderSent: boolean("reminder_sent").notNull().default(false),
  reminderSentAt: bigint("reminder_sent_at", { mode: "number" }),
  // Lot 3b — rappel SMS de la veille envoyé (idempotence du cron).
  smsReminderSentAt: bigint("sms_reminder_sent_at", { mode: "number" }),
  // Phase 0.7 — Tokens publics pour confirmer/annuler depuis l'email
  confirmToken: varchar("confirm_token", { length: 64 }),
  cancelToken: varchar("cancel_token", { length: 64 }),
  clientConfirmedAt: bigint("client_confirmed_at", { mode: "number" }),
  clientCancelledAt: bigint("client_cancelled_at", { mode: "number" }),
  paymentStatus: varchar("payment_status", { length: 20 }).default("unpaid"), // unpaid | paid | partial
  paymentAmountCents: int("payment_amount_cents").default(0),
  source: varchar("source", { length: 20 }).default("manual"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  // Avis Google — timestamp d'envoi de la demande (idempotence)
  reviewEmailSentAt: bigint("review_email_sent_at", { mode: "number" }),
  // Dernière demande à valider (report) : le délai de 48 h court d'ici, pas de la création.
  pendingSince: bigint("pending_since", { mode: "number" }),
  // Déplacé ici pendant que Google ne répondait pas : son événement est resté à l'ancien horaire.
  googleOutdated: boolean("google_outdated"),
}, (t) => ({
  idx_appt_user_start: index("idx_appt_user_start").on(t.userId, t.startAt),
  idx_appt_user_google_event: index("idx_appt_user_google_event").on(t.userId, t.googleEventId),
  idx_appt_confirm_token: index("idx_appt_confirm_token").on(t.confirmToken),
  idx_appt_cancel_token: index("idx_appt_cancel_token").on(t.cancelToken),
  idx_appt_reminder_pending: index("idx_appt_reminder_pending").on(t.startAt, t.reminderSent),
  idx_appt_client: index("idx_appt_client").on(t.clientId),
  idx_appt_status: index("idx_appt_status").on(t.status),
  idx_appt_stripe_session: index("idx_appt_stripe_session").on(t.stripeSessionId),
}));

// ─── Consultation notes ───────────────────────────────────────────────────────
export const consultationNotes = mysqlTable("consultation_notes", {
  id: int("id").autoincrement().primaryKey(),
  appointmentId: int("appointment_id"),
  // Nullable : une note peut concerner un RDV "walk-in" sans fiche client liée.
  clientId: int("client_id"),
  userId: int("user_id").notNull(),
  motif: text("motif"),
  anamnese: text("anamnese"),
  bilan: text("bilan"),
  conseilsAlimentaires: text("conseils_alimentaires"),
  hygieneDeVie: text("hygiene_de_vie"),
  suivi: text("suivi"),
  notesLibres: text("notes_libres"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_notes_user: index("idx_notes_user").on(t.userId),
  idx_notes_client: index("idx_notes_client").on(t.clientId),
  idx_notes_appointment: index("idx_notes_appointment").on(t.appointmentId),
}));

// ─── Sessions for auth ────────────────────────────────────────────────────────
export const sessions = mysqlTable("sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_sessions_expires: index("idx_sessions_expires").on(t.expiresAt),
  idx_sessions_user: index("idx_sessions_user").on(t.userId),
}));

// PHASE 3.5-C — Email templates
export const emailTemplates = mysqlTable("email_templates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  kind: varchar("kind", { length: 50 }).notNull(),
  subject: varchar("subject", { length: 500 }).notNull(),
  bodyHtml: text("body_html").notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  unique_user_kind: uniqueIndex("unique_user_kind").on(t.userId, t.kind),
}));

// ─── Lot métier (Phase 0) — Anamnèse, Programmes, Documents ───────────────────
export const anamnesisTemplates = mysqlTable("anamnesis_templates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  questions: text("questions").notNull(), // JSON
  isActive: boolean("is_active").default(true),
  // Lot 3a — bilan noté : JSON { higherIsBetter, bands: [{ upTo, label }] } ; null = questionnaire simple.
  scoring: text("scoring"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_anamnesis_tpl_user: index("idx_anamnesis_tpl_user").on(t.userId),
}));

export const anamnesisResponses = mysqlTable("anamnesis_responses", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  templateId: int("template_id"),
  clientId: int("client_id"),
  appointmentId: int("appointment_id"),
  token: varchar("token", { length: 64 }).notNull(),
  answers: text("answers"), // JSON
  submittedAt: bigint("submitted_at", { mode: "number" }),
  // Lot 3a — score d'un bilan noté (0-100) et son interprétation, figés à la soumission.
  score: int("score"),
  scoreLabel: varchar("score_label", { length: 120 }),
  // Questions telles que la cliente les a lues, copiées à l'envoi : le modèle peut changer ensuite.
  questionsSnapshot: longtext("questions_snapshot"),
  // Réponses en cours de saisie (lien personnel seulement), vidées à l'envoi. Jamais montrées à la praticienne.
  draftAnswers: longtext("draft_answers"),
  // Nom donné par la personne quand le lien n'est rattaché à aucune fiche.
  respondentName: varchar("respondent_name", { length: 160 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_anamnesis_resp_user: index("idx_anamnesis_resp_user").on(t.userId),
  idx_anamnesis_resp_token: index("idx_anamnesis_resp_token").on(t.token),
  idx_anamnesis_resp_client: index("idx_anamnesis_resp_client").on(t.clientId),
}));

export const programs = mysqlTable("programs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id"),
  appointmentId: int("appointment_id"),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(), // JSON
  status: varchar("status", { length: 20 }).default("draft"),
  // Lot 3a — programme par étapes : date de début (AAAA-MM-JJ), chaque section
  // pouvant durer N jours ; la cliente suit son étape dans son espace.
  startDate: varchar("start_date", { length: 10 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_programs_user: index("idx_programs_user").on(t.userId),
  idx_programs_client: index("idx_programs_client").on(t.clientId),
}));

export const clientDocuments = mysqlTable("client_documents", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id").notNull(),
  filename: varchar("filename", { length: 255 }).notNull(),
  mimeType: varchar("mime_type", { length: 128 }),
  sizeBytes: int("size_bytes"),
  dataBase64: longtext("data_base64").notNull(),
  // Lot 4 — nature du document (null = document libre, "formulaire_externe" =
  // questionnaire rempli hors Naturo Pro et importé dans le dossier).
  kind: varchar("kind", { length: 32 }),
  // Lot 3a — document visible et téléchargeable dans l'espace cliente.
  sharedWithClient: boolean("shared_with_client").notNull().default(false),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_client_docs_user_client: index("idx_client_docs_user_client").on(t.userId, t.clientId),
}));

// ─── Forfaits / carnets de séances prépayées ─────────────────────────────────
export const packages = mysqlTable("packages", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  totalSessions: int("total_sessions").notNull(),
  usedSessions: int("used_sessions").notNull().default(0),
  priceCents: int("price_cents").default(0),
  notes: text("notes"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_packages_user_client: index("idx_packages_user_client").on(t.userId, t.clientId),
}));

export const naturalSolutions = mysqlTable("natural_solutions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id"),
  name: varchar("name", { length: 255 }).notNull(),
  category: varchar("category", { length: 80 }).notNull().default("Plante"),
  properties: text("properties"),
  contraindications: text("contraindications"),
  usageNotes: text("usage_notes"),
  // Précautions structurées : JSON { critère: "ci" | "prudence" } (cf. shared/solutions.ts).
  safety: text("safety"),
  form: text("form"),
  cureDuration: text("cure_duration"),
  // JSON : noms d'autres fiches.
  synergies: text("synergies"),
  sources: text("sources"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_natural_solutions_user: index("idx_natural_solutions_user").on(t.userId),
}));

// Assistant IA (Mistral) — conversation continue unique par utilisatrice.
export const aiChatMessages = mysqlTable("ai_chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  role: varchar("role", { length: 16 }).notNull(), // 'user' | 'assistant'
  content: text("content").notNull(),
  discussionId: int("discussion_id"), // null = legacy (backfillé en « Discussion générale »)
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_ai_chat_user_created: index("idx_ai_chat_user_created").on(t.userId, t.createdAt),
  idx_ai_chat_discussion: index("idx_ai_chat_discussion").on(t.discussionId, t.createdAt, t.id),
}));

// Assistant IA — discussions (fil par sujet) rattachées à une cliente OU à une thématique.
export const aiDiscussions = mysqlTable("ai_discussions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  clientId: int("client_id"),
  theme: varchar("theme", { length: 120 }),
  title: varchar("title", { length: 255 }).notNull().default("Nouvelle discussion"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_ai_discussions_user: index("idx_ai_discussions_user").on(t.userId),
  idx_ai_discussions_client: index("idx_ai_discussions_client").on(t.clientId),
}));

// Studio Contenu — posts générés pour les réseaux sociaux.
export const contentPosts = mysqlTable("content_posts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  channel: varchar("channel", { length: 32 }).notNull(),
  format: varchar("format", { length: 32 }).notNull(),
  theme: varchar("theme", { length: 200 }),
  title: varchar("title", { length: 255 }).notNull(),
  body: text("body").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("brouillon"),
  slidesJson: text("slides_json"),                // carrousel en images : JSON CarouselDeck (slides/caption/hashtags)
  backgroundImage: longtext("background_image"),  // carrousel en images : data-URL base64 de l'unique fond (peut dépasser 64 Ko)
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  publishedAt: bigint("published_at", { mode: "number" }),
}, (t) => ({
  idx_content_posts_user: index("idx_content_posts_user").on(t.userId, t.status),
}));

// Lot 5 (NaturoBot N4) — réponses IA archivées dans la bibliothèque personnelle.
export const aiSavedReplies = mysqlTable("ai_saved_replies", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  content: longtext("content").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_ai_saved_replies_user: index("idx_ai_saved_replies_user").on(t.userId),
}));

// Lot 5 (QC Disponibilité) — dates bloquées (congés, fermetures ponctuelles),
// distinctes du planning hebdomadaire récurrent. Bornes en "YYYY-MM-DD" inclusives.
export const blockedDates = mysqlTable("blocked_dates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  startDate: varchar("start_date", { length: 10 }).notNull(),
  endDate: varchar("end_date", { length: 10 }).notNull(),
  reason: varchar("reason", { length: 255 }),
  // Plage horaire (NULL : journée entière) et répétition hebdomadaire (jours « 1,3 »,
  // 0 = dimanche ; NULL : tous les jours de la période).
  startTime: varchar("start_time", { length: 5 }),
  endTime: varchar("end_time", { length: 5 }),
  weekdays: varchar("weekdays", { length: 20 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_blocked_dates_user: index("idx_blocked_dates_user").on(t.userId),
}));

// Assistant IA — quota d'usage quotidien par utilisatrice.
export const aiChatUsage = mysqlTable("ai_chat_usage", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  day: varchar("day", { length: 10 }).notNull(),
  count: int("count").notNull().default(0),
}, (t) => ({
  idx_ai_usage_user_day: index("idx_ai_usage_user_day").on(t.userId, t.day),
}));

// Assistant IA — réglages globaux (1 ligne).
// ⚠️ MySQL : TEXT n'accepte pas de DEFAULT non-null → pas de .default("") sur custom_instructions.
export const assistantSettings = mysqlTable("assistant_settings", {
  id: int("id").autoincrement().primaryKey(),
  customInstructions: text("custom_instructions").notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

// Base de connaissances (RAG) — documents sources.
export const kbDocuments = mysqlTable("kb_documents", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  filename: varchar("filename", { length: 255 }),
  mimeType: varchar("mime_type", { length: 127 }),
  charCount: int("char_count").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("ready"), // 'ready' | 'error'
  error: text("error"),
  folder: varchar("folder", { length: 255 }), // dossier d'origine (arborescence Google Drive) ; null = non classé
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

// Base de connaissances (RAG) — chunks vectorisés.
// ⚠️ MySQL : embedding est un TEXT (pas de DEFAULT). 1024 floats ≈ 12 Ko < 64 Ko.
export const kbChunks = mysqlTable("kb_chunks", {
  id: int("id").autoincrement().primaryKey(),
  documentId: int("document_id").notNull(),
  chunkIndex: int("chunk_index").notNull(),
  content: text("content").notNull(),
  embedding: text("embedding").notNull(), // JSON array de floats
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_kb_chunks_document_id: index("idx_kb_chunks_document_id").on(t.documentId),
}));

// Lot 1 (action 9) — analytics de conversion. 5 événements posés AVANT l'ouverture :
// signup · paid_feature_blocked · subscribe_click · subscription_started ·
// subscription_canceled. Une ligne par occurrence, métadonnées JSON libres.
export const analyticsEvents = mysqlTable("analytics_events", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  event: varchar("event", { length: 64 }).notNull(),
  metadata: text("metadata"), // JSON
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (t) => ({
  idx_analytics_user: index("idx_analytics_user").on(t.userId),
  idx_analytics_event: index("idx_analytics_event").on(t.event),
}));

// ─── Insert schemas (same names as schema.ts so imports are swappable) ────────
export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });
export const insertCategorySchema = createInsertSchema(appointmentCategories).omit({ id: true });
export const insertAvailabilitySchema = createInsertSchema(availabilitySlots).omit({ id: true });
// Règle unique pour le champ email client, réutilisée par insertClientSchema ci-dessous
// et par patchClientSchema (server/routes/clients.ts) — évite la divergence qui rendait
// une fiche irrécupérable : un email invalide accepté à la création puis refusé à la
// moindre modification ultérieure, avec la fiche bloquée entre les deux.
export const clientEmailSchema = z.string().email().nullable().optional().or(z.literal(""));
export const insertClientSchema = createInsertSchema(clients).omit({ id: true, createdAt: true, userId: true }).extend({ email: clientEmailSchema });
export const insertAppointmentSchema = createInsertSchema(appointments).omit({ id: true, createdAt: true });
export const insertNoteSchema = createInsertSchema(consultationNotes).omit({ id: true, createdAt: true, updatedAt: true });
export const insertInvoiceSchema = createInsertSchema(invoices).omit({ id: true, createdAt: true, updatedAt: true });
export const insertInvoiceItemSchema = createInsertSchema(invoiceItems).omit({ id: true });
export const insertEmailTemplateSchema = createInsertSchema(emailTemplates).omit({ id: true });
export const insertAnamnesisTemplateSchema = createInsertSchema(anamnesisTemplates).omit({ id: true, createdAt: true, updatedAt: true });
export const insertAnamnesisResponseSchema = createInsertSchema(anamnesisResponses).omit({ id: true, createdAt: true });
export const insertProgramSchema = createInsertSchema(programs).omit({ id: true, createdAt: true, updatedAt: true });
export const insertClientDocumentSchema = createInsertSchema(clientDocuments).omit({ id: true, createdAt: true });
export const insertNaturalSolutionSchema = createInsertSchema(naturalSolutions).omit({ id: true, createdAt: true, updatedAt: true });
export const insertPackageSchema = createInsertSchema(packages).omit({ id: true, createdAt: true, updatedAt: true });
export const insertAiChatMessageSchema = createInsertSchema(aiChatMessages).omit({ id: true, createdAt: true });
export const insertAiChatUsageSchema = createInsertSchema(aiChatUsage).omit({ id: true });
export const insertAssistantSettingsSchema = createInsertSchema(assistantSettings).omit({ id: true, updatedAt: true });
export const insertKbDocumentSchema = createInsertSchema(kbDocuments).omit({ id: true, createdAt: true });
export const insertKbChunkSchema = createInsertSchema(kbChunks).omit({ id: true, createdAt: true });
export const insertContentPostSchema = createInsertSchema(contentPosts).omit({ id: true, createdAt: true, updatedAt: true });
export const insertAnalyticsEventSchema = createInsertSchema(analyticsEvents).omit({ id: true, createdAt: true });
export const insertAiSavedReplySchema = createInsertSchema(aiSavedReplies).omit({ id: true, createdAt: true });
export const insertBlockedDateSchema = createInsertSchema(blockedDates).omit({ id: true, createdAt: true });

// ─── Types (same names as schema.ts so imports are swappable) ─────────────────
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type AppointmentCategory = typeof appointmentCategories.$inferSelect;
export type InsertCategory = z.infer<typeof insertCategorySchema>;
export type AvailabilitySlot = typeof availabilitySlots.$inferSelect;
export type InsertAvailability = z.infer<typeof insertAvailabilitySchema>;
export type Client = typeof clients.$inferSelect;
export type InsertClient = z.infer<typeof insertClientSchema>;
export type Appointment = typeof appointments.$inferSelect;
export type InsertAppointment = z.infer<typeof insertAppointmentSchema>;
export type ConsultationNote = typeof consultationNotes.$inferSelect;
export type InsertNote = z.infer<typeof insertNoteSchema>;
export type Session = typeof sessions.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type InsertInvoice = z.infer<typeof insertInvoiceSchema>;
export type InvoiceItem = typeof invoiceItems.$inferSelect;
export type InsertInvoiceItem = z.infer<typeof insertInvoiceItemSchema>;
export type EmailTemplate = typeof emailTemplates.$inferSelect;
export type InsertEmailTemplate = z.infer<typeof insertEmailTemplateSchema>;
export type AnamnesisTemplate = typeof anamnesisTemplates.$inferSelect;
export type InsertAnamnesisTemplate = z.infer<typeof insertAnamnesisTemplateSchema>;
export type AnamnesisResponse = typeof anamnesisResponses.$inferSelect;
export type InsertAnamnesisResponse = z.infer<typeof insertAnamnesisResponseSchema>;
export type Program = typeof programs.$inferSelect;
export type InsertProgram = z.infer<typeof insertProgramSchema>;
export type ClientDocument = typeof clientDocuments.$inferSelect;
export type InsertClientDocument = z.infer<typeof insertClientDocumentSchema>;
export type NaturalSolution = typeof naturalSolutions.$inferSelect;
export type InsertNaturalSolution = z.infer<typeof insertNaturalSolutionSchema>;
export type Package = typeof packages.$inferSelect;
export type InsertPackage = z.infer<typeof insertPackageSchema>;
export type AiChatMessage = typeof aiChatMessages.$inferSelect;
export type InsertAiChatMessage = z.infer<typeof insertAiChatMessageSchema>;
export type AiDiscussion = typeof aiDiscussions.$inferSelect;
export type AiChatUsage = typeof aiChatUsage.$inferSelect;
export type InsertAiChatUsage = z.infer<typeof insertAiChatUsageSchema>;
export type AssistantSettings = typeof assistantSettings.$inferSelect;
export type InsertAssistantSettings = z.infer<typeof insertAssistantSettingsSchema>;
export type KbDocument = typeof kbDocuments.$inferSelect;
export type InsertKbDocument = z.infer<typeof insertKbDocumentSchema>;
export type KbChunk = typeof kbChunks.$inferSelect;
export type InsertKbChunk = z.infer<typeof insertKbChunkSchema>;
export type ContentPost = typeof contentPosts.$inferSelect;
export type InsertContentPost = z.infer<typeof insertContentPostSchema>;
export type AnalyticsEvent = typeof analyticsEvents.$inferSelect;
export type InsertAnalyticsEvent = z.infer<typeof insertAnalyticsEventSchema>;

// Public-facing user shape (no secrets)
export type PublicUser = Omit<User, "passwordHash" | "googleCalendarToken" | "googleId">;

// Réforme facturation 2026, lot 1B — compte de la praticienne chez la plateforme
// agréée (Super PDP), connecté par OAuth 2.1. Jetons chiffrés (AES-256-GCM).
export const einvoicingConnections = mysqlTable("einvoicing_connections", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  provider: varchar("provider", { length: 32 }).notNull().default("superpdp"),
  env: varchar("env", { length: 16 }),                         // sandbox | production
  companyId: int("company_id"),
  companyName: varchar("company_name", { length: 255 }),
  companyNumber: varchar("company_number", { length: 32 }),    // SIREN
  accessToken: text("access_token"),                           // chiffré
  refreshToken: text("refresh_token"),                         // chiffré
  expiresAt: bigint("expires_at", { mode: "number" }),
  lastEventId: bigint("last_event_id", { mode: "number" }),    // curseur de synchronisation des statuts
  lastSyncAt: bigint("last_sync_at", { mode: "number" }),
  lastError: text("last_error"),
  connectedAt: bigint("connected_at", { mode: "number" }).notNull(),
}, (t) => ({
  uk_einvoicing_conn_user: uniqueIndex("uk_einvoicing_conn_user").on(t.userId),
}));
