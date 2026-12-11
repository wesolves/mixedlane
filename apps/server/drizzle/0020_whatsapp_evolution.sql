CREATE TABLE "whatsapp_evolution_connections" (
  "org_id" uuid PRIMARY KEY REFERENCES "orgs"("id") ON DELETE CASCADE,
  "base_url" text NOT NULL,
  "api_key_enc" text NOT NULL,
  "callback_url" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_sessions" ADD COLUMN "gateway" text NOT NULL DEFAULT 'openwa';
--> statement-breakpoint
ALTER TABLE "whatsapp_sessions" ADD COLUMN "remote_name" text, ADD COLUMN "gateway_host" text, ADD COLUMN "webhook_secret_enc" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_evolution_instance_idx" ON "whatsapp_sessions" ("gateway_host", "remote_name") WHERE "gateway" = 'evolution';
