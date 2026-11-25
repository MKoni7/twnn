-- D-D38 colourway products. Written to be safe to run twice (it may be applied by hand in the Supabase SQL editor first).
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "option_axis" text DEFAULT 'quality' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "products" ADD CONSTRAINT "products_option_axis_chk" CHECK ("products"."option_axis" in ('quality', 'colour'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
