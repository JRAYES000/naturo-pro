ALTER TABLE `appointments` MODIFY COLUMN `location` varchar(512);--> statement-breakpoint
ALTER TABLE `invoices` MODIFY COLUMN `practitioner_snapshot` longtext;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `photo_url` longtext;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `billing_logo_base64` longtext;