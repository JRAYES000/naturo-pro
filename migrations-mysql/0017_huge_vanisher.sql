CREATE TABLE `slug_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`slug` varchar(255) NOT NULL,
	`created_at` bigint NOT NULL,
	CONSTRAINT `slug_history_id` PRIMARY KEY(`id`),
	CONSTRAINT `slug_history_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `anamnesis_responses` ADD `questions_snapshot` longtext;--> statement-breakpoint
ALTER TABLE `anamnesis_responses` ADD `draft_answers` longtext;--> statement-breakpoint
ALTER TABLE `anamnesis_responses` ADD `respondent_name` varchar(160);--> statement-breakpoint
ALTER TABLE `client_followups` ADD `broadcast_id` int;--> statement-breakpoint
ALTER TABLE `clients` ADD `last_followup_sent_at` bigint;--> statement-breakpoint
ALTER TABLE `invoices` ADD `prepaid_cents` int;--> statement-breakpoint
ALTER TABLE `users` ADD `subscription_status` varchar(32);--> statement-breakpoint
ALTER TABLE `users` ADD `pending_email` varchar(255);--> statement-breakpoint
ALTER TABLE `users` ADD `followup_enabled` boolean;--> statement-breakpoint
ALTER TABLE `users` ADD `last_email_error` varchar(500);--> statement-breakpoint
ALTER TABLE `users` ADD `last_email_error_at` bigint;--> statement-breakpoint
CREATE INDEX `idx_slug_history_user` ON `slug_history` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_ai_chat_discussion` ON `ai_chat_messages` (`discussion_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_ai_discussions_client` ON `ai_discussions` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_anamnesis_resp_client` ON `anamnesis_responses` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_appt_client` ON `appointments` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_appt_status` ON `appointments` (`status`);--> statement-breakpoint
CREATE INDEX `idx_appt_stripe_session` ON `appointments` (`stripe_session_id`);--> statement-breakpoint
CREATE INDEX `idx_checkins_client` ON `program_checkins` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_user` ON `sessions` (`user_id`);