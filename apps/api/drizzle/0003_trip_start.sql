ALTER TABLE `trips` ADD `start` text;--> statement-breakpoint
ALTER TABLE `trips` ADD `return_to_start` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `start_legs` text DEFAULT '[]' NOT NULL;