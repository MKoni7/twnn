ALTER TABLE "pending_uploads" ADD COLUMN "kind" text DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "pending_uploads" ADD COLUMN "scope_ref" text;--> statement-breakpoint
ALTER TABLE "pending_uploads" ADD COLUMN "bytes" integer;--> statement-breakpoint
ALTER TABLE "order_access_tokens" ADD COLUMN "token_ciphertext" "bytea";--> statement-breakpoint
ALTER TABLE "pending_uploads" ADD CONSTRAINT "pending_uploads_kind_chk" CHECK ("pending_uploads"."kind" in ('product', 'request', 'review'));