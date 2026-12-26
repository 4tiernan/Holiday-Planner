ALTER TABLE `packing_items` ADD `shared` integer DEFAULT true NOT NULL;--> statement-breakpoint
-- Until now, giving an item to someone made it their own.
UPDATE `packing_items` SET `shared` = false WHERE `assignee_id` IS NOT NULL;
