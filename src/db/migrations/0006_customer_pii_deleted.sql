ALTER TABLE "customers" DROP CONSTRAINT "customers_contact_present_chk";--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "pii_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_contact_present_chk" CHECK ("customers"."email" is not null or "customers"."phone" is not null or "customers"."pii_deleted_at" is not null);