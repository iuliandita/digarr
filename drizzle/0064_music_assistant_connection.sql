ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "music_assistant_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "music_assistant_token" text;
