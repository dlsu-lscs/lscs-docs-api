CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"type" text NOT NULL,
	"description" text NOT NULL,
	"owner" text,
	"link" text,
	"repos" text[] DEFAULT '{}' NOT NULL,
	"private_repos" text[] DEFAULT '{}' NOT NULL,
	"notes" text,
	"changed_by" text,
	"changed_at" timestamp with time zone,
	CONSTRAINT "projects_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "projects_name" ON "projects" USING btree (lower("name"));