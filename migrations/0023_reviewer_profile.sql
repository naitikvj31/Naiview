ALTER TABLE "identity"."users" ADD COLUMN "profile_handle" text;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD CONSTRAINT "users_profile_handle_unique" UNIQUE("profile_handle");