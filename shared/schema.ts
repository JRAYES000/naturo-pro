import { sqliteTable, text, integer, uniqueIndex, index } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Users — naturopathes
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  googleId: text("google_id"),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  bio: text("bio").default(""),
  photoUrl: text("photo_url"),
  phone: text("phone"),
  specialties: text("specialties").default("[]"), // JSON array
  address: text("address"),
  city: text("city"),
  createdAt: integer("created_at").notNull(),
  googleCalendarToken: text("google_calendar_token"), // JSON
  googleCalendarEmail: text("google_calendar_email"),
  emailRemindersEnabled: integer("email_reminders_enabled", { mode: "boolean" }).default(true),
  publicPageEnabled: integer("public_page_enabled", { mode: "boolean" }).default(true),
  // SEO (audit 15/08/2026, A7) — comptes de démonstration et de test : exclus du
  // sitemap et servis en noindex. Soumettre à Google un praticien fictif sur un
  // site santé est un signal de qualité négatif.
  isDemo: integer("is_demo", { mode: "boolean" }).default(false),
  // SEO (A7) — dernière modification réelle de la page publique, en ms. Alimente
  // <lastmod> ; createdAt ne bougeait jamais après coup et annonçait donc une
  // fraîcheur fausse. NULL tant que la page n'a pas été rééditée : le sitemap
  // retombe alors sur createdAt.
  publicPageUpdatedAt: integer("public_page_updated_at"),
  primaryColor: text("primary_color").default("#186749"),
  accentColor: text("accent_color").default("#17EC9B"),
  // Apparence — préférence de thème de l'interface ("light" par défaut, "dark" sinon).
  themePreference: text("theme_preference").default("light"),
  // Réseaux sociaux affichés sur la page publique (optionnels).
  instagram: text("instagram"),
  facebook: text("facebook"),
  websiteUrl: text("website_url"),
  marketingTone: text("marketing_tone"),
  marketingAudience: text("marketing_audience"),
  studioIntroSeenAt: integer("studio_intro_seen_at"),
  // Dernier envoi du recap quotidien (ms). Seule tache sans garde-fou en base :
  // le cron externe la rejouerait a chaque passage. Cf. sendDailyRecapForUser.
  recapSentAt: integer("recap_sent_at"),
  // Phase 0.7 — Email rappels via Resend
  resendApiKey: text("resend_api_key"),                       // clé personnelle de la praticienne (chiffrée plus tard)
  emailFromAddress: text("email_from_address"),               // ex "noreply@ecole-naturo.fr"
  emailFromName: text("email_from_name"),                     // ex "Cabinet Naturo Julien Rayes"
  dailyRecapEnabled: integer("daily_recap_enabled", { mode: "boolean" }).default(true),
  reminderHourLocal: integer("reminder_hour_local").default(10), // heure locale Europe/Bucharest
  recapHourLocal: integer("recap_hour_local").default(10),
  // Paiements en ligne (Stripe) — clé secrète perso + acompte (% du tarif, 0 = désactivé)
  stripeSecretKey: text("stripe_secret_key"),
  stripeDepositPercent: integer("stripe_deposit_percent").default(0),
  // Phase 1 — Facturation
  billingCompanyName: text("billing_company_name"),
  billingSiret: text("billing_siret"),
  billingAddress: text("billing_address"),
  billingPostalCode: text("billing_postal_code"),
  billingCity: text("billing_city"),
  billingCountry: text("billing_country").default("France"),
  billingIban: text("billing_iban"),
  billingBic: text("billing_bic"),
  billingLogoBase64: text("billing_logo_base64"),
  billingVatEnabled: integer("billing_vat_enabled", { mode: "boolean" }).default(false),
  billingVatRate: integer("billing_vat_rate").default(2000), // 2000 = 20.00%
  billingLegalMention: text("billing_legal_mention"),
  billingPaymentTerms: text("billing_payment_terms"),
  // Réforme facturation 2026 — identité légale complète de l'émettrice.
  billingLegalForm: text("billing_legal_form"),       // EI | EURL | SASU | SARL | SAS | SELARL | ASSOCIATION | AUTRE
  billingVatNumber: text("billing_vat_number"),       // n° de TVA intracommunautaire
  billingVatRegime: text("billing_vat_regime"),       // franchise | simplifie | normal_mensuel | normal_trimestriel (NULL : déduit de billingVatEnabled)
  billingVatOnDebits: integer("billing_vat_on_debits", { mode: "boolean" }).default(false),
  billingRcs: text("billing_rcs"),                    // « RCS Lyon 123 456 789 » (sociétés)
  billingShareCapital: text("billing_share_capital"), // « 1 000 € » (sociétés)
  billingMediatorName: text("billing_mediator_name"), // médiateur de la consommation (art. L612-1 C. conso)
  billingMediatorUrl: text("billing_mediator_url"),
  autoInvoiceOnCompleted: integer("auto_invoice_on_completed", { mode: "boolean" }).default(false),
  // Règles de réservation en ligne (parité naturooo).
  bookingMinNoticeHours: integer("booking_min_notice_hours").default(2),       // délai minimum avant un RDV
  bookingMaxDaysAhead: integer("booking_max_days_ahead"),                     // horizon de réservation (NULL : 90 j)
  bookingCancelNoticeHours: integer("booking_cancel_notice_hours").default(0), // annulation/report en ligne jusqu'à N h avant
  bookingRequiresApproval: integer("booking_requires_approval", { mode: "boolean" }).default(false), // demandes à valider
  bookingNewClientsAllowed: integer("booking_new_clients_allowed", { mode: "boolean" }).default(true),
  invoiceCounterYear: integer("invoice_counter_year").default(0),
  invoiceCounterValue: integer("invoice_counter_value").default(0),
  // Phase 3 Lot 1 — Multi-tenant SaaS
  plan: text("plan").notNull().default("trial"),
  trialEndsAt: integer("trial_ends_at"),
  emailVerifiedAt: integer("email_verified_at"),
  emailVerifyToken: text("email_verify_token"),
  emailVerifyExpiresAt: integer("email_verify_expires_at"),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiresAt: integer("password_reset_expires_at"),
  onboardingCompletedAt: integer("onboarding_completed_at"),
  // Avis Google — lien de dépôt d'avis + activation de l'envoi automatique
  googleReviewUrl: text("google_review_url"),
  reviewRequestEnabled: integer("review_request_enabled", { mode: "boolean" }).default(false),
  // Lot 1 (actions 8 et 11) — abonnement Naturo Pro + purge des comptes inactifs.
  // lastLoginAt alimente la purge à 12 mois des comptes gratuits (décision 6).
  lastLoginAt: integer("last_login_at"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  // Dernier état connu chez Stripe (active, trialing, past_due, unpaid…) : sert au bandeau
  // « paiement refusé ». L'accès, lui, ne dépend que de `plan`.
  subscriptionStatus: text("subscription_status"),
  // Nouvelle adresse de connexion, en attente du clic sur le lien qu'elle a reçu.
  pendingEmail: text("pending_email"),
  // Lot 4 — Reply-To des emails clients + note libre du tableau de bord +
  // masquage de la checklist de démarrage.
  emailReplyTo: text("email_reply_to"),
  dashboardNote: text("dashboard_note"),
  // Relance à 30 jours : null = compte d'avant l'interrupteur, actif si son modèle est enregistré.
  followupEnabled: integer("followup_enabled", { mode: "boolean" }),
  // Dernier échec d'envoi d'un e-mail, effacé au premier envoi réussi.
  lastEmailError: text("last_email_error"),
  lastEmailErrorAt: integer("last_email_error_at"),
  onboardingChecklistHiddenAt: integer("onboarding_checklist_hidden_at"),
  // Lot 5 (NaturoBot N10) — bannière d'intro Discussion vs Studio, vue une fois.
  naturobotIntroSeenAt: integer("naturobot_intro_seen_at"),
  // Lot 2c — double authentification (TOTP) : secret chiffré (en attente tant que
  // totpEnabledAt est vide), dernier pas accepté (anti-rejeu), codes de secours hachés.
  totpSecret: text("totp_secret"),
  totpEnabledAt: integer("totp_enabled_at"),
  totpLastCounter: integer("totp_last_counter"),
  totpBackupCodes: text("totp_backup_codes"),
  // Lot 3b — Brevo de la praticienne (clé chiffrée) : liste de contacts synchronisée
  // et rappels SMS la veille, envoyés avec SES crédits SMS.
  brevoApiKey: text("brevo_api_key"),
  brevoListId: integer("brevo_list_id"),
  brevoSmsSender: text("brevo_sms_sender"),
  smsRemindersEnabled: integer("sms_reminders_enabled", { mode: "boolean" }).notNull().default(false),
  brevoLastSyncAt: integer("brevo_last_sync_at"),
  brevoLastSyncCount: integer("brevo_last_sync_count"),
  // Lot 3c — parrainage : code personnel, marraine, récompense accordée.
  referralCode: text("referral_code"),
  referredByUserId: integer("referred_by_user_id"),
  referralRewardedAt: integer("referral_rewarded_at"),
}, (t) => ({
  idx_email_verify_token: index("idx_email_verify_token").on(t.emailVerifyToken),
  idx_password_reset_token: index("idx_password_reset_token").on(t.passwordResetToken),
  uk_users_referral_code: uniqueIndex("uk_users_referral_code").on(t.referralCode),
}));

// Invoices
export const invoices = sqliteTable("invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  number: text("number").notNull(),
  // Lot 4 — devis : même structure qu'une facture, sans valeur comptable tant
  // qu'il n'est pas converti (numérotation DEVIS-… hors séquence légale FACT-…).
  docType: text("doc_type").notNull().default("invoice"), // invoice | devis
  status: text("status").notNull().default("draft"),
  issueDate: integer("issue_date").notNull(),
  dueDate: integer("due_date"),
  appointmentId: integer("appointment_id"),
  clientId: integer("client_id"),
  clientFirstName: text("client_first_name"),
  clientLastName: text("client_last_name"),
  clientEmail: text("client_email"),
  clientAddress: text("client_address"),
  clientPostalCode: text("client_postal_code"),
  clientCity: text("client_city"),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  vatCents: integer("vat_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(0),
  vatEnabled: integer("vat_enabled", { mode: "boolean" }).notNull().default(false),
  // Déjà reçu avant la facture (acompte du rendez-vous), à déduire du total à régler.
  prepaidCents: integer("prepaid_cents"),
  paymentMethod: text("payment_method"),
  paidAt: integer("paid_at"),
  sentAt: integer("sent_at"),
  notes: text("notes"),
  practitionerSnapshot: text("practitioner_snapshot"),
  // Réforme facturation 2026 — mentions et données structurées (Factur-X).
  serviceDate: integer("service_date"),                // date de la prestation (BT-72)
  operationCategory: text("operation_category"),       // services | goods | mixed (figée à l'émission)
  clientType: text("client_type"),                     // particulier | entreprise | association | public
  clientCompanyName: text("client_company_name"),
  clientSiren: text("client_siren"),
  clientSiret: text("client_siret"),
  clientVatNumber: text("client_vat_number"),
  clientCountry: text("client_country"),
  creditedInvoiceId: integer("credited_invoice_id"),   // avoir → facture d'origine (BT-25)
  issuedAt: integer("issued_at"),                      // émission : numéro définitif attribué
  // Transmission par la plateforme agréée (lot 1B, Super PDP).
  einvoiceExternalId: text("einvoice_external_id"),    // id de la facture chez la plateforme
  einvoiceStatus: text("einvoice_status"),             // dernier statut (ex. fr:200, fr:213, api:invalid)
  einvoiceStatusLabel: text("einvoice_status_label"),
  einvoiceSentAt: integer("einvoice_sent_at"),
  einvoiceStatusAt: integer("einvoice_status_at"),
  einvoicePaidReportedAt: integer("einvoice_paid_reported_at"), // statut « Encaissée » (fr:212) transmis
  einvoiceError: text("einvoice_error"),
  // Lot 2b — lien public du document (consultation, acceptation d'un devis,
  // paiement en ligne d'une facture) et session Stripe qui l'a réglée.
  publicToken: text("public_token"),
  onlinePaymentSessionId: text("online_payment_session_id"),
  // Devis : décision de la cliente (en ligne ou saisie par la praticienne) et
  // facture créée à partir du devis accepté.
  quoteDecidedAt: integer("quote_decided_at"),
  quoteSignerName: text("quote_signer_name"),
  quoteDecisionNote: text("quote_decision_note"),
  convertedInvoiceId: integer("converted_invoice_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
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
export const stripeProcessedSessions = sqliteTable("stripe_processed_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  sessionId: text("session_id").notNull().unique(),
  appointmentId: integer("appointment_id"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_sps_user: index("idx_sps_user").on(t.userId),
}));

export const invoiceItems = sqliteTable("invoice_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull(),
  position: integer("position").notNull().default(0),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPriceCents: integer("unit_price_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  // Nature de la ligne : prestation de services ou vente de biens (catégorie d'opération).
  kind: text("kind").notNull().default("service"), // service | goods
}, (t) => ({
  idx_invoice_items_invoice: index("idx_invoice_items_invoice").on(t.invoiceId),
}));

// Anciennes adresses de page : un lien imprimé ou partagé continue de mener à sa praticienne,
// et personne d'autre ne peut reprendre l'adresse.
export const slugHistory = sqliteTable("slug_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_slug_history_user: index("idx_slug_history_user").on(t.userId),
}));

// Appointment categories
export const appointmentCategories = sqliteTable("appointment_categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  name: text("name").notNull(),
  durationMinutes: integer("duration_minutes").notNull().default(60),
  priceCents: integer("price_cents").notNull().default(0),
  location: text("location").default("cabinet"), // cabinet | visio | domicile
  color: text("color").default("#186749"),
  description: text("description"),
  isActive: integer("is_active", { mode: "boolean" }).default(true),
}, (t) => ({
  idx_categories_user: index("idx_categories_user").on(t.userId),
}));

// Availability slots — recurring weekly
export const availabilitySlots = sqliteTable("availability_slots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  dayOfWeek: integer("day_of_week").notNull(), // 0=Sun..6=Sat
  startTime: text("start_time").notNull(), // "09:00"
  endTime: text("end_time").notNull(),     // "12:00"
}, (t) => ({
  idx_avail_user: index("idx_avail_user").on(t.userId),
}));

// Clients
export const clients = sqliteTable("clients", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  dateOfBirth: text("date_of_birth"),
  address: text("address"),
  // Lot 5 (QC Facture) — code postal / ville : déjà lus par le pré-remplissage
  // des factures, mais absents de la table jusqu'ici.
  postalCode: text("postal_code"),
  city: text("city"),
  allergies: text("allergies"),
  antecedents: text("antecedents"),
  lifestyleNotes: text("lifestyle_notes"),
  penseBete: text("pense_bete"),
  // Lot 4 — facturation B2B : type de client + coordonnées entreprise.
  clientType: text("client_type").default("particulier"), // particulier | entreprise | association | public
  companyName: text("company_name"),
  companySiret: text("company_siret"),                 // SIREN ou SIRET
  companyVatNumber: text("company_vat_number"),
  // Lot 4 — morphologie (IMC / poids idéal calculés côté client).
  heightCm: integer("height_cm"),
  weightKg: integer("weight_kg"),
  // Lot 2b — archivage (fiche masquée des listes, historique conservé) et
  // désinscription des messages groupés (jeton du lien de désinscription).
  archivedAt: integer("archived_at"),
  emailOptOutAt: integer("email_opt_out_at"),
  optOutToken: text("opt_out_token"),
  // Dernière relance automatique : une seule par rendez-vous, même après un redémarrage.
  lastFollowupSentAt: integer("last_followup_sent_at"),
  // Lot 3a — dernière visite de la cliente dans son espace.
  portalLastSeenAt: integer("portal_last_seen_at"),
  // Traitements médicamenteux en cours (saisie aidée par la BDPM).
  currentTreatments: text("current_treatments"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_clients_user: index("idx_clients_user").on(t.userId),
  uk_clients_opt_out_token: uniqueIndex("uk_clients_opt_out_token").on(t.optOutToken),
}));

// Lot 2b — journal de suivi daté d'une cliente (appel, email, message, rencontre, note).
export const clientFollowups = sqliteTable("client_followups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id").notNull(),
  kind: text("kind").notNull().default("note"), // appel | email | message | rencontre | note
  content: text("content").notNull(),
  occurredAt: integer("occurred_at").notNull(),
  // Message groupé d'origine : reprendre un envoi interrompu sans réécrire aux mêmes clientes.
  broadcastId: integer("broadcast_id"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_followups_user: index("idx_followups_user").on(t.userId),
  idx_followups_client: index("idx_followups_client").on(t.clientId),
}));

export type ClientFollowup = typeof clientFollowups.$inferSelect;

// Lot 2b — message groupé envoyé à toutes les clientes (historique et quota).
export const clientBroadcasts = sqliteTable("client_broadcasts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("sending"), // sending | sent | failed
  recipientCount: integer("recipient_count").notNull().default(0),
  sentCount: integer("sent_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  finishedAt: integer("finished_at"),
}, (t) => ({
  idx_broadcasts_user: index("idx_broadcasts_user").on(t.userId),
}));

export type ClientBroadcast = typeof clientBroadcasts.$inferSelect;

// Lot 3a — espace cliente : lien de connexion à usage unique (« link ») et session
// (« session »). Seule l'empreinte SHA-256 du jeton est conservée.
export const clientPortalTokens = sqliteTable("client_portal_tokens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  kind: text("kind").notNull(), // link | session
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  uk_portal_token_hash: uniqueIndex("uk_portal_token_hash").on(t.tokenHash),
  idx_portal_tokens_client: index("idx_portal_tokens_client").on(t.clientId),
}));

export type ClientPortalToken = typeof clientPortalTokens.$inferSelect;

// Lot 3a — observance d'un programme : un relevé par jour (suivi oui / en partie /
// non, énergie de 1 à 5, note libre), saisi par la cliente dans son espace.
export const programCheckins = sqliteTable("program_checkins", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  programId: integer("program_id").notNull(),
  clientId: integer("client_id").notNull(),
  day: text("day").notNull(), // AAAA-MM-JJ (heure de Paris)
  adherence: integer("adherence").notNull(), // 0 non | 1 en partie | 2 oui
  energy: integer("energy"),
  note: text("note"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  uk_checkin_program_day: uniqueIndex("uk_checkin_program_day").on(t.programId, t.day),
  idx_checkins_user: index("idx_checkins_user").on(t.userId),
  idx_checkins_client: index("idx_checkins_client").on(t.clientId),
}));

export type ProgramCheckin = typeof programCheckins.$inferSelect;

// Base de données publique des médicaments (BDPM, ANSM, Licence ouverte) : copie
// locale du fichier des spécialités, rafraîchie chaque mois. Donnée de référence
// commune, sans user_id. `search` : nom en minuscules sans accents.
export const medications = sqliteTable("medications", {
  cis: text("cis").primaryKey(),
  name: text("name").notNull(),
  search: text("search").notNull(),
  form: text("form"),
  routes: text("routes"),
  holder: text("holder"),
  commercialized: integer("commercialized", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at").notNull(),
});

export type Medication = typeof medications.$inferSelect;

// Appointments
export const appointments = sqliteTable("appointments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id"),
  categoryId: integer("category_id"),
  startAt: integer("start_at").notNull(), // unix ms
  endAt: integer("end_at").notNull(),
  status: text("status").default("confirmed"), // confirmed/cancelled/completed/blocked
  clientFirstName: text("client_first_name"),
  clientLastName: text("client_last_name"),
  clientEmail: text("client_email"),
  clientPhone: text("client_phone"),
  notesBefore: text("notes_before"),
  location: text("location"),
  googleEventId: text("google_event_id"),
  googleMeetLink: text("google_meet_link"),
  stripeSessionId: text("stripe_session_id"),
  depositAmountCents: integer("deposit_amount_cents"),
  reminderSent: integer("reminder_sent", { mode: "boolean" }).default(false),
  reminderSentAt: integer("reminder_sent_at"),
  // Lot 3b — rappel SMS de la veille envoyé (idempotence du cron).
  smsReminderSentAt: integer("sms_reminder_sent_at"),
  // Phase 0.7 — Tokens publics pour confirmer/annuler depuis l'email
  confirmToken: text("confirm_token"),
  // PHASE 3.5-B — Manage token : 32 hex chars (16 bytes randomBytes), nullable, sans default
  cancelToken: text("cancel_token"),
  clientConfirmedAt: integer("client_confirmed_at"),
  clientCancelledAt: integer("client_cancelled_at"),
  // Paiement (Phase 0.6 BIS, en attendant Phase 1 facturation)
  paymentStatus: text("payment_status").default("unpaid"), // unpaid | paid | partial
  paymentAmountCents: integer("payment_amount_cents").default(0),
  // Origine du RDV : manual (saisi dans Naturo) | google (importé de Google Calendar) | public (book public)
  source: text("source").default("manual"),
  createdAt: integer("created_at").notNull(),
  // Avis Google — timestamp d'envoi de la demande (idempotence)
  reviewEmailSentAt: integer("review_email_sent_at"),
  // Dernière demande à valider (report) : le délai de 48 h court d'ici, pas de la création.
  pendingSince: integer("pending_since"),
  // Déplacé ici pendant que Google ne répondait pas : son événement est resté à l'ancien horaire.
  googleOutdated: integer("google_outdated", { mode: "boolean" }),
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

// Consultation notes
export const consultationNotes = sqliteTable("consultation_notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appointmentId: integer("appointment_id"),
  // Nullable : une note peut concerner un RDV "walk-in" sans fiche client liée.
  clientId: integer("client_id"),
  userId: integer("user_id").notNull(),
  motif: text("motif"),
  anamnese: text("anamnese"),
  bilan: text("bilan"),
  conseilsAlimentaires: text("conseils_alimentaires"),
  hygieneDeVie: text("hygiene_de_vie"),
  suivi: text("suivi"),
  notesLibres: text("notes_libres"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_notes_user: index("idx_notes_user").on(t.userId),
  idx_notes_client: index("idx_notes_client").on(t.clientId),
  idx_notes_appointment: index("idx_notes_appointment").on(t.appointmentId),
}));

// Sessions for auth
export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
}, (t) => ({
  idx_sessions_expires: index("idx_sessions_expires").on(t.expiresAt),
  idx_sessions_user: index("idx_sessions_user").on(t.userId),
}));

// ─── Lot métier (Phase 0) — Anamnèse, Programmes, Documents ───────────────────
// Anamnèse : modèles de questionnaires d'intake (questions = JSON).
export const anamnesisTemplates = sqliteTable("anamnesis_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  questions: text("questions").notNull().default("[]"), // JSON: [{id,label,type,options?,required?}]
  isActive: integer("is_active", { mode: "boolean" }).default(true),
  // Lot 3a — bilan noté : JSON { higherIsBetter, bands: [{ upTo, label }] } ; null = questionnaire simple.
  scoring: text("scoring"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_anamnesis_tpl_user: index("idx_anamnesis_tpl_user").on(t.userId),
}));

// Anamnèse : réponses d'une cliente (saisie via lien public par token).
export const anamnesisResponses = sqliteTable("anamnesis_responses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  templateId: integer("template_id"),
  clientId: integer("client_id"),
  appointmentId: integer("appointment_id"),
  token: text("token").notNull(), // lien public de saisie
  answers: text("answers"), // JSON: { [questionId]: value }
  submittedAt: integer("submitted_at"),
  // Lot 3a — score d'un bilan noté (0-100) et son interprétation, figés à la soumission.
  score: integer("score"),
  scoreLabel: text("score_label"),
  // Questions telles que la cliente les a lues, copiées à l'envoi : le modèle peut changer ensuite.
  questionsSnapshot: text("questions_snapshot"),
  // Réponses en cours de saisie (lien personnel seulement), vidées à l'envoi. Jamais montrées à la praticienne.
  draftAnswers: text("draft_answers"),
  // Nom donné par la personne quand le lien n'est rattaché à aucune fiche.
  respondentName: text("respondent_name"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_anamnesis_resp_user: index("idx_anamnesis_resp_user").on(t.userId),
  idx_anamnesis_resp_token: index("idx_anamnesis_resp_token").on(t.token),
  idx_anamnesis_resp_client: index("idx_anamnesis_resp_client").on(t.clientId),
}));

// Programmes d'hygiène de vie (protocole construit pour une cliente).
export const programs = sqliteTable("programs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id"),
  appointmentId: integer("appointment_id"),
  title: text("title").notNull(),
  content: text("content").notNull().default("[]"), // JSON: [{section,items[],durationDays?}]
  status: text("status").default("draft"), // draft | sent
  // Lot 3a — programme par étapes : date de début (AAAA-MM-JJ), chaque section
  // pouvant durer N jours ; la cliente suit son étape dans son espace.
  startDate: text("start_date"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_programs_user: index("idx_programs_user").on(t.userId),
  idx_programs_client: index("idx_programs_client").on(t.clientId),
}));

// Documents attachés à une fiche cliente (stockés en base64).
export const clientDocuments = sqliteTable("client_documents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  dataBase64: text("data_base64").notNull(),
  // Lot 4 — nature du document (null = document libre, "formulaire_externe" =
  // questionnaire rempli hors Naturo Pro et importé dans le dossier).
  kind: text("kind"),
  // Lot 3a — document visible et téléchargeable dans l'espace cliente.
  sharedWithClient: integer("shared_with_client", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_client_docs_user_client: index("idx_client_docs_user_client").on(t.userId, t.clientId),
}));

// Forfaits / carnets de séances prépayées
export const packages = sqliteTable("packages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id").notNull(),
  name: text("name").notNull(),
  totalSessions: integer("total_sessions").notNull(),
  usedSessions: integer("used_sessions").notNull().default(0),
  priceCents: integer("price_cents").default(0),
  notes: text("notes"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_packages_user_client: index("idx_packages_user_client").on(t.userId, t.clientId),
}));

// Base de solutions naturelles (catalogue de référence : plantes, HE, compléments…)
// userId null = entrée globale fournie par l'app ; non-null = entrée perso du praticien.
export const naturalSolutions = sqliteTable("natural_solutions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id"),
  name: text("name").notNull(),
  category: text("category").notNull().default("Plante"),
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
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_natural_solutions_user: index("idx_natural_solutions_user").on(t.userId),
}));

// Assistant IA (Mistral) — conversation continue unique par utilisatrice.
// Une ligne = un message ; "la conversation" = tous les messages d'un userId triés par createdAt.
export const aiChatMessages = sqliteTable("ai_chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  role: text("role").notNull(), // 'user' | 'assistant'
  content: text("content").notNull(),
  discussionId: integer("discussion_id"), // null = legacy (backfillé en « Discussion générale »)
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_ai_chat_user_created: index("idx_ai_chat_user_created").on(t.userId, t.createdAt),
  idx_ai_chat_discussion: index("idx_ai_chat_discussion").on(t.discussionId, t.createdAt, t.id),
}));

// Assistant IA — discussions (fil par sujet) rattachées à une cliente OU à une thématique.
export const aiDiscussions = sqliteTable("ai_discussions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientId: integer("client_id"),         // non-null = discussion-cliente
  theme: text("theme"),                    // thématique (prédéfinie ou libre) si clientId null
  title: text("title").notNull().default("Nouvelle discussion"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  idx_ai_discussions_user: index("idx_ai_discussions_user").on(t.userId),
  idx_ai_discussions_client: index("idx_ai_discussions_client").on(t.clientId),
}));

// Studio Contenu — posts générés pour les réseaux sociaux.
export const contentPosts = sqliteTable("content_posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  channel: text("channel").notNull(),       // 'instagram' | 'facebook'
  format: text("format").notNull(),         // 'carrousel' | 'reel' | 'story' | 'post_groupe' | 'legende'
  theme: text("theme"),                      // thème ou sujet libre
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("brouillon"), // 'brouillon' | 'a_publier' | 'publie'
  slidesJson: text("slides_json"),           // carrousel en images : JSON CarouselDeck (slides/caption/hashtags)
  backgroundImage: text("background_image"), // carrousel en images : data-URL base64 de l'unique fond
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  publishedAt: integer("published_at"),
}, (t) => ({
  idx_content_posts_user: index("idx_content_posts_user").on(t.userId, t.status),
}));

// Lot 5 (NaturoBot N4) — réponses IA archivées dans la bibliothèque personnelle.
export const aiSavedReplies = sqliteTable("ai_saved_replies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_ai_saved_replies_user: index("idx_ai_saved_replies_user").on(t.userId),
}));

// Lot 5 (QC Disponibilité) — dates bloquées (congés, fermetures ponctuelles),
// distinctes du planning hebdomadaire récurrent. Bornes en "YYYY-MM-DD" inclusives.
export const blockedDates = sqliteTable("blocked_dates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  reason: text("reason"),
  // Plage horaire (NULL : journée entière) et répétition hebdomadaire (jours « 1,3 »,
  // 0 = dimanche ; NULL : tous les jours de la période).
  startTime: text("start_time"),
  endTime: text("end_time"),
  weekdays: text("weekdays"),
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_blocked_dates_user: index("idx_blocked_dates_user").on(t.userId),
}));

// Assistant IA — quota d'usage quotidien par utilisatrice.
export const aiChatUsage = sqliteTable("ai_chat_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  day: text("day").notNull(), // 'YYYY-MM-DD'
  count: integer("count").notNull().default(0),
}, (t) => ({
  idx_ai_usage_user_day: index("idx_ai_usage_user_day").on(t.userId, t.day),
}));

// Assistant IA — réglages globaux (1 ligne) : instructions personnalisées du formateur.
export const assistantSettings = sqliteTable("assistant_settings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customInstructions: text("custom_instructions").notNull().default(""),
  updatedAt: integer("updated_at").notNull(),
});

// Base de connaissances (RAG) — documents sources curatés par l'admin.
export const kbDocuments = sqliteTable("kb_documents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  filename: text("filename"),
  mimeType: text("mime_type"),
  charCount: integer("char_count").notNull().default(0),
  status: text("status").notNull().default("ready"), // 'ready' | 'error'
  error: text("error"),
  folder: text("folder"), // dossier d'origine (arborescence Google Drive) ; null = non classé
  createdAt: integer("created_at").notNull(),
});

// Base de connaissances (RAG) — chunks vectorisés d'un document.
export const kbChunks = sqliteTable("kb_chunks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  documentId: integer("document_id").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
  embedding: text("embedding").notNull(), // JSON array de floats
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_kb_chunks_document_id: index("idx_kb_chunks_document_id").on(t.documentId),
}));

// Lot 1 (action 9) — analytics de conversion. 5 événements posés AVANT l'ouverture :
// signup · paid_feature_blocked · subscribe_click · subscription_started ·
// subscription_canceled. Une ligne par occurrence, métadonnées JSON libres.
export const analyticsEvents = sqliteTable("analytics_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  event: text("event").notNull(),
  metadata: text("metadata"), // JSON
  createdAt: integer("created_at").notNull(),
}, (t) => ({
  idx_analytics_user: index("idx_analytics_user").on(t.userId),
  idx_analytics_event: index("idx_analytics_event").on(t.event),
}));

// Insert schemas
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

// Types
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
export type AiSavedReply = typeof aiSavedReplies.$inferSelect;
export type InsertAiSavedReply = z.infer<typeof insertAiSavedReplySchema>;
export type BlockedDate = typeof blockedDates.$inferSelect;
export type InsertBlockedDate = z.infer<typeof insertBlockedDateSchema>;

// Public-facing user shape (no secrets)
export type PublicUser = Omit<User, "passwordHash" | "googleCalendarToken" | "googleId">;

// PHASE 3.5-C — Email templates
// Trois templates éditables par praticienne : confirmation RDV, rappel J-1, annulation.
// Si aucune entrée n'existe en DB pour {userId, kind}, le serveur retourne le template par défaut.
export const emailTemplates = sqliteTable("email_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  kind: text("kind").notNull(), // 'confirmation' | 'reminder_d1' | 'cancellation'
  subject: text("subject").notNull(),
  bodyHtml: text("body_html").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => ({
  unique_user_kind: uniqueIndex("unique_user_kind").on(t.userId, t.kind),
}));

export const insertEmailTemplateSchema = createInsertSchema(emailTemplates).omit({ id: true });

export type EmailTemplate = typeof emailTemplates.$inferSelect;
export type InsertEmailTemplate = z.infer<typeof insertEmailTemplateSchema>;

// Réforme facturation 2026, lot 1B — compte de la praticienne chez la plateforme
// agréée (Super PDP), connecté par OAuth 2.1. Jetons chiffrés (AES-256-GCM).
export const einvoicingConnections = sqliteTable("einvoicing_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  provider: text("provider").notNull().default("superpdp"),
  env: text("env"),                        // sandbox | production
  companyId: integer("company_id"),
  companyName: text("company_name"),
  companyNumber: text("company_number"),   // SIREN
  accessToken: text("access_token"),       // chiffré
  refreshToken: text("refresh_token"),     // chiffré
  expiresAt: integer("expires_at"),
  lastEventId: integer("last_event_id"),   // curseur de synchronisation des statuts
  lastSyncAt: integer("last_sync_at"),
  lastError: text("last_error"),
  connectedAt: integer("connected_at").notNull(),
}, (t) => ({
  uk_einvoicing_conn_user: uniqueIndex("uk_einvoicing_conn_user").on(t.userId),
}));

export type EInvoicingConnection = typeof einvoicingConnections.$inferSelect;
