CREATE TABLE "sprints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "goal" text NOT NULL,
  "start_date" text NOT NULL,
  "end_date" text NOT NULL,
  "state" text NOT NULL DEFAULT 'planned'
);
--> statement-breakpoint
CREATE INDEX "sprints_project_idx" ON "sprints" ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "sprints_one_active_idx" ON "sprints" ("project_id") WHERE "state" = 'active';
--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "sprint_id" uuid REFERENCES "sprints"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX "work_items_sprint_idx" ON "work_items" ("sprint_id");
