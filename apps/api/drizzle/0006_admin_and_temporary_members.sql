CREATE TABLE `platform_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `platform_invites_token_hash_unique` ON `platform_invites` (`token_hash`);--> statement-breakpoint
ALTER TABLE `trip_members` ADD `expires_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `is_admin` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- The first account is whoever set the site up.
UPDATE `users` SET `is_admin` = true WHERE `id` = (SELECT `id` FROM `users` ORDER BY `created_at` LIMIT 1);
