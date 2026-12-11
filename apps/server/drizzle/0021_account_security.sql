ALTER TABLE "users"
  ADD COLUMN "totp_secret_enc" text,
  ADD COLUMN "totp_last_step" integer,
  ADD COLUMN "recovery_code_hashes" jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN "mfa_failures" integer NOT NULL DEFAULT 0,
  ADD COLUMN "mfa_locked_until" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "mfa_verified_at" timestamp with time zone, ADD COLUMN "reauthenticated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "require_two_factor" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE "mfa_challenges" (
  "token_hash" text PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "purpose" text NOT NULL,
  "family_id" uuid,
  "pending_secret_enc" text,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "mfa_challenges_user_idx" ON "mfa_challenges" ("user_id", "purpose");
--> statement-breakpoint
CREATE INDEX "mfa_challenges_expiry_idx" ON "mfa_challenges" ("expires_at");
