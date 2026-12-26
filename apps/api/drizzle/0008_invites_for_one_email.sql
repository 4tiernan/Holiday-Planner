-- Links made before this worked for anyone, so they are cancelled.
DELETE FROM `platform_invites`;--> statement-breakpoint
DELETE FROM `trip_invites`;--> statement-breakpoint
ALTER TABLE `platform_invites` ADD `email` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `trip_invites` ADD `email` text DEFAULT '' NOT NULL;