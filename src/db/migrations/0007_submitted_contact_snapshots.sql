ALTER TABLE "custom_requests" ADD COLUMN "contact_first_name" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_last_name" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_email_normalized" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_phone_e164" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_preferred" text;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD COLUMN "contact_instagram" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_first_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_last_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_email_normalized" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_phone_e164" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_preferred" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_instagram" text;--> statement-breakpoint
-- Backfill existing rows from the customer record (the best information available for legacy data).
UPDATE "orders" o SET contact_first_name = c.first_name, contact_last_name = c.last_name, contact_email = c.email, contact_email_normalized = c.email_normalized, contact_phone = c.phone, contact_phone_e164 = c.phone_e164, contact_preferred = c.preferred_contact, contact_instagram = c.instagram FROM "customers" c WHERE c.id = o.customer_id;--> statement-breakpoint
UPDATE "custom_requests" r SET contact_first_name = c.first_name, contact_last_name = c.last_name, contact_email = c.email, contact_email_normalized = c.email_normalized, contact_phone = c.phone, contact_phone_e164 = c.phone_e164, contact_preferred = c.preferred_contact, contact_instagram = c.instagram FROM "customers" c WHERE c.id = r.customer_id;--> statement-breakpoint
CREATE INDEX "orders_contact_email_idx" ON "orders" USING btree ("contact_email_normalized");
