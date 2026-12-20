CREATE TABLE IF NOT EXISTS `chat_turns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` integer NOT NULL,
	`prompt` text NOT NULL,
	`answer` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`proposals` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`end_message` text,
	`model` text,
	`cost_usd_estimate` real,
	`new_tokens` integer,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `chat_turns_chat` ON `chat_turns` (`chat_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `chats` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`repo_id` integer NOT NULL,
	`title` text NOT NULL,
	`session_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`repo_id`) REFERENCES `repos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `chats_project` ON `chats` (`project_id`,`updated_at`);