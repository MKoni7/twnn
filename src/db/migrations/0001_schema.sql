CREATE SEQUENCE "public"."order_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1001 CACHE 1;--> statement-breakpoint
CREATE TABLE "admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admins_auth_user_id_unique" UNIQUE("auth_user_id")
);
--> statement-breakpoint
ALTER TABLE "admins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rate_limit_hits" (
	"bucket" text NOT NULL,
	"key_hash" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "rate_limit_hits_bucket_key_hash_window_start_pk" PRIMARY KEY("bucket","key_hash","window_start")
);
--> statement-breakpoint
ALTER TABLE "rate_limit_hits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "settings_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "settings_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"default_weight_g" integer,
	"default_bulk_class" text DEFAULT 'normal' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug"),
	CONSTRAINT "categories_default_bulk_class_chk" CHECK ("categories"."default_bulk_class" in ('compact', 'normal', 'bulky')),
	CONSTRAINT "categories_default_weight_g_chk" CHECK ("categories"."default_weight_g" is null or "categories"."default_weight_g" > 0)
);
--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"alt" text DEFAULT '' NOT NULL,
	"width" integer,
	"height" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"tier_id" uuid,
	"colour" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_internal" (
	"product_id" uuid PRIMARY KEY NOT NULL,
	"estimated_weight_g" integer,
	"actual_warehouse_weight_g" integer,
	"bulk_class" text DEFAULT 'normal' NOT NULL,
	"shipping_class" text DEFAULT 'standard' NOT NULL,
	"box_removal" boolean DEFAULT false NOT NULL,
	"last_price_checked_at" timestamp with time zone,
	"brand_attested_at" timestamp with time zone,
	"brand_attested_by" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_internal_bulk_class_chk" CHECK ("product_internal"."bulk_class" in ('compact', 'normal', 'bulky')),
	CONSTRAINT "product_internal_shipping_class_chk" CHECK ("product_internal"."shipping_class" in ('standard', 'priority_only')),
	CONSTRAINT "product_internal_est_weight_chk" CHECK ("product_internal"."estimated_weight_g" is null or "product_internal"."estimated_weight_g" > 0),
	CONSTRAINT "product_internal_actual_weight_chk" CHECK ("product_internal"."actual_warehouse_weight_g" is null or "product_internal"."actual_warehouse_weight_g" > 0)
);
--> statement-breakpoint
ALTER TABLE "product_internal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_quality_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"code" text NOT NULL,
	"display_name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_customer_facing" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"current_price_cents" bigint,
	"priced_settings_version_id" bigint,
	"priced_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_quality_tiers_price_chk" CHECK ("product_quality_tiers"."current_price_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_quality_tiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tier_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"source_url" text,
	"platform" text,
	"cost_fen" bigint NOT NULL,
	"estimated_domestic_fen" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"last_checked_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_sources_role_chk" CHECK ("product_sources"."role" in ('primary', 'backup')),
	CONSTRAINT "product_sources_platform_chk" CHECK ("product_sources"."platform" in ('yupoo', 'taobao', 'weidian', '1688', 'direct', 'other')),
	CONSTRAINT "product_sources_cost_chk" CHECK ("product_sources"."cost_fen" >= 0),
	CONSTRAINT "product_sources_domestic_chk" CHECK ("product_sources"."estimated_domestic_fen" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_tier_pricing" (
	"tier_id" uuid PRIMARY KEY NOT NULL,
	"value_tier" text DEFAULT 'standard' NOT NULL,
	"comparable_retail_cents" bigint,
	"recommended_price_cents" bigint,
	"manual_override_price_cents" bigint,
	"override_reason" text,
	"expected_margin_cents" bigint,
	"pricing_inputs" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_tier_pricing_value_tier_chk" CHECK ("product_tier_pricing"."value_tier" in ('basic', 'standard', 'strong_value', 'premium_opportunity')),
	CONSTRAINT "product_tier_pricing_comparable_chk" CHECK ("product_tier_pricing"."comparable_retail_cents" >= 0),
	CONSTRAINT "product_tier_pricing_recommended_chk" CHECK ("product_tier_pricing"."recommended_price_cents" >= 0),
	CONSTRAINT "product_tier_pricing_override_chk" CHECK ("product_tier_pricing"."manual_override_price_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_tier_pricing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"size" text,
	"colour" text,
	"availability" text DEFAULT 'available' NOT NULL,
	"weight_override_g" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_availability_chk" CHECK ("product_variants"."availability" in ('available', 'check_availability', 'unavailable')),
	CONSTRAINT "product_variants_weight_chk" CHECK ("product_variants"."weight_override_g" is null or "product_variants"."weight_override_g" > 0)
);
--> statement-breakpoint
ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category_id" uuid NOT NULL,
	"audience" text DEFAULT 'unisex' NOT NULL,
	"brand" text,
	"is_verified_quality" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"best_value_combined" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"search_vector" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_slug_unique" UNIQUE("slug"),
	CONSTRAINT "products_audience_chk" CHECK ("products"."audience" in ('men', 'women', 'unisex')),
	CONSTRAINT "products_status_chk" CHECK ("products"."status" in ('draft', 'active', 'inactive', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"platform" text DEFAULT 'other' NOT NULL,
	"contact" text,
	"url" text,
	"specialization" text,
	"reliability" smallint,
	"processing_speed_days" integer,
	"domestic_shipping_notes" text,
	"quality_notes" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_platform_chk" CHECK ("suppliers"."platform" in ('yupoo', 'taobao', 'weidian', '1688', 'direct', 'other')),
	CONSTRAINT "suppliers_reliability_chk" CHECK ("suppliers"."reliability" is null or "suppliers"."reliability" between 1 and 5),
	CONSTRAINT "suppliers_speed_chk" CHECK ("suppliers"."processing_speed_days" is null or "suppliers"."processing_speed_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "custom_request_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"custom_request_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_request_images_bytes_chk" CHECK ("custom_request_images"."bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "custom_request_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "custom_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"item_name" text NOT NULL,
	"link" text,
	"category_id" uuid,
	"size" text,
	"colour" text,
	"quality_preference" text,
	"budget_bucket" text,
	"notes" text,
	"status" text DEFAULT 'new' NOT NULL,
	"converted_product_id" uuid,
	"admin_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_requests_reference_unique" UNIQUE("reference"),
	CONSTRAINT "custom_requests_budget_bucket_chk" CHECK ("custom_requests"."budget_bucket" in ('under_50', '50_100', '100_150', '150_250', '250_plus', 'no_strict')),
	CONSTRAINT "custom_requests_status_chk" CHECK ("custom_requests"."status" in ('new', 'reviewing', 'need_more_info', 'found_option', 'accepted', 'cannot_source', 'converted', 'closed'))
);
--> statement-breakpoint
ALTER TABLE "custom_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text,
	"email_normalized" text,
	"phone" text,
	"phone_e164" text,
	"preferred_contact" text DEFAULT 'email' NOT NULL,
	"instagram" text,
	"notes" text,
	"merged_into_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_preferred_contact_chk" CHECK ("customers"."preferred_contact" in ('sms', 'whatsapp', 'email')),
	CONSTRAINT "customers_contact_present_chk" CHECK ("customers"."email" is not null or "customers"."phone" is not null)
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text DEFAULT 'system' NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "order_access_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "order_access_tokens_created_by_chk" CHECK ("order_access_tokens"."created_by" in ('system', 'admin')),
	CONSTRAINT "order_access_tokens_hash_len_chk" CHECK (octet_length("order_access_tokens"."token_hash") = 32)
);
--> statement-breakpoint
ALTER TABLE "order_access_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"kind" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reason" text NOT NULL,
	"customer_visible" boolean DEFAULT false NOT NULL,
	"quote_revision" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_adjustments_kind_chk" CHECK ("order_adjustments"."kind" in ('discount', 'fee', 'refund', 'other'))
);
--> statement-breakpoint
ALTER TABLE "order_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"message" text,
	"customer_visible" boolean DEFAULT false NOT NULL,
	"actor" text DEFAULT 'system' NOT NULL,
	"admin_id" uuid,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_type_chk" CHECK ("order_events"."type" in ('status_change', 'item_status_change', 'quote_confirmed', 'quote_accepted', 'payment_recorded', 'note', 'token_regenerated', 'email_sent', 'adjustment')),
	CONSTRAINT "order_events_actor_chk" CHECK ("order_events"."actor" in ('system', 'admin', 'customer'))
);
--> statement-breakpoint
ALTER TABLE "order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"tier_id" uuid NOT NULL,
	"variant_id" uuid,
	"quantity" integer NOT NULL,
	"product_name" text NOT NULL,
	"tier_display_name" text NOT NULL,
	"size" text,
	"colour" text,
	"image_key" text,
	"unit_price_cents" bigint NOT NULL,
	"line_total_cents" bigint NOT NULL,
	"recommended_unit_price_cents" bigint,
	"est_unit_cost_fen" bigint,
	"est_unit_domestic_fen" bigint,
	"pricing_fx_rate" numeric(12, 6),
	"est_unit_acquisition_cents" bigint,
	"value_tier" text,
	"markup_rate" numeric(8, 6),
	"min_profit_cents" bigint,
	"est_unit_weight_g" integer,
	"weight_source" text,
	"primary_source_id" uuid,
	"settings_version_id" bigint NOT NULL,
	"fulfillment_status" text DEFAULT 'pending' NOT NULL,
	"fulfillment_updated_at" timestamp with time zone,
	"cancelled_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_quantity_chk" CHECK ("order_items"."quantity" between 1 and 20),
	CONSTRAINT "order_items_value_tier_chk" CHECK ("order_items"."value_tier" in ('basic', 'standard', 'strong_value', 'premium_opportunity')),
	CONSTRAINT "order_items_weight_source_chk" CHECK ("order_items"."weight_source" in ('actual', 'variant', 'product', 'category')),
	CONSTRAINT "order_items_fulfillment_status_chk" CHECK ("order_items"."fulfillment_status" in ('pending', 'queued', 'purchased', 'seller_processing', 'at_warehouse', 'awaiting_consolidation', 'in_transit', 'arrived', 'cancelled', 'refunded')),
	CONSTRAINT "order_items_unit_price_chk" CHECK ("order_items"."unit_price_cents" >= 0),
	CONSTRAINT "order_items_line_total_chk" CHECK ("order_items"."line_total_cents" >= 0),
	CONSTRAINT "order_items_recommended_chk" CHECK ("order_items"."recommended_unit_price_cents" >= 0),
	CONSTRAINT "order_items_est_cost_chk" CHECK ("order_items"."est_unit_cost_fen" >= 0),
	CONSTRAINT "order_items_est_domestic_chk" CHECK ("order_items"."est_unit_domestic_fen" >= 0),
	CONSTRAINT "order_items_est_acquisition_chk" CHECK ("order_items"."est_unit_acquisition_cents" >= 0),
	CONSTRAINT "order_items_min_profit_chk" CHECK ("order_items"."min_profit_cents" >= 0),
	CONSTRAINT "order_items_est_weight_chk" CHECK ("order_items"."est_unit_weight_g" >= 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" bigint DEFAULT nextval('order_number_seq') NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" text DEFAULT 'request_submitted' NOT NULL,
	"shipping_class" text DEFAULT 'standard' NOT NULL,
	"quote_revision" integer DEFAULT 0 NOT NULL,
	"quote_confirmed_at" timestamp with time zone,
	"quote_expires_at" timestamp with time zone,
	"quote_accepted_at" timestamp with time zone,
	"quote_accepted_revision" integer,
	"quote_accepted_via" text,
	"paid_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"est_subtotal_cents" bigint NOT NULL,
	"est_logistics_cents" bigint NOT NULL,
	"est_total_cents" bigint NOT NULL,
	"est_weight_g" integer NOT NULL,
	"settings_version_id" bigint NOT NULL,
	"quoted_subtotal_cents" bigint,
	"quoted_logistics_cents" bigint,
	"adjustments_total_cents" bigint DEFAULT 0 NOT NULL,
	"quoted_total_cents" bigint,
	"est_freight_cost_cents" bigint,
	"expected_product_profit_cents" bigint,
	"expected_shipping_profit_cents" bigint,
	"expected_gross_profit_cents" bigint,
	"actual_revenue_cents" bigint,
	"actual_acquisition_cents" bigint,
	"actual_freight_cents" bigint,
	"actual_services_cents" bigint,
	"actual_other_costs_cents" bigint,
	"actual_gross_profit_cents" bigint,
	"customer_note" text,
	"admin_notes" text,
	"delivery_method" text DEFAULT 'undecided' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_number_unique" UNIQUE("number"),
	CONSTRAINT "orders_status_chk" CHECK ("orders"."status" in ('request_submitted', 'quote_confirmed', 'awaiting_payment', 'paid', 'ready', 'completed', 'cancelled', 'quote_expired')),
	CONSTRAINT "orders_shipping_class_chk" CHECK ("orders"."shipping_class" in ('standard', 'priority')),
	CONSTRAINT "orders_quote_accepted_via_chk" CHECK ("orders"."quote_accepted_via" in ('tracking_link', 'admin_recorded')),
	CONSTRAINT "orders_delivery_method_chk" CHECK ("orders"."delivery_method" in ('pickup', 'delivery', 'undecided')),
	CONSTRAINT "orders_quote_revision_chk" CHECK ("orders"."quote_revision" >= 0),
	CONSTRAINT "orders_est_subtotal_chk" CHECK ("orders"."est_subtotal_cents" >= 0),
	CONSTRAINT "orders_est_logistics_chk" CHECK ("orders"."est_logistics_cents" >= 0),
	CONSTRAINT "orders_est_total_chk" CHECK ("orders"."est_total_cents" >= 0),
	CONSTRAINT "orders_est_weight_chk" CHECK ("orders"."est_weight_g" >= 0),
	CONSTRAINT "orders_quoted_subtotal_chk" CHECK ("orders"."quoted_subtotal_cents" >= 0),
	CONSTRAINT "orders_quoted_logistics_chk" CHECK ("orders"."quoted_logistics_cents" >= 0),
	CONSTRAINT "orders_quoted_total_chk" CHECK ("orders"."quoted_total_cents" >= 0),
	CONSTRAINT "orders_est_freight_cost_chk" CHECK ("orders"."est_freight_cost_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_method_chk" CHECK ("payments"."method" in ('etransfer', 'cash', 'other')),
	CONSTRAINT "payments_amount_chk" CHECK ("payments"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "haul_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"haul_id" uuid NOT NULL,
	"warehouse_item_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haul_items_warehouse_item_id_unique" UNIQUE("warehouse_item_id")
);
--> statement-breakpoint
ALTER TABLE "haul_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "haul_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"haul_id" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "haul_services_currency_chk" CHECK ("haul_services"."currency" in ('CNY', 'USD')),
	CONSTRAINT "haul_services_amount_chk" CHECK ("haul_services"."amount_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "haul_services" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "hauls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"route_id" uuid NOT NULL,
	"route_name" text NOT NULL,
	"route_class" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"cost_currency" text DEFAULT 'CNY' NOT NULL,
	"initial_freight_minor" bigint DEFAULT 0 NOT NULL,
	"refund_minor" bigint DEFAULT 0 NOT NULL,
	"final_freight_minor" bigint GENERATED ALWAYS AS (initial_freight_minor - refund_minor) STORED,
	"actual_fx_to_cad_rate" numeric(12, 6),
	"final_freight_cad_cents" bigint,
	"length_cm" numeric(6, 1),
	"width_cm" numeric(6, 1),
	"height_cm" numeric(6, 1),
	"actual_weight_g" integer,
	"chargeable_weight_g" integer,
	"volumetric_weight_g" integer,
	"warehouse_weight_g" integer,
	"tracking_number" text,
	"carrier_tracking_url" text,
	"shipped_at" timestamp with time zone,
	"arrived_at" timestamp with time zone,
	"other_direct_costs_cents" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hauls_code_unique" UNIQUE("code"),
	CONSTRAINT "hauls_route_class_chk" CHECK ("hauls"."route_class" in ('economy', 'standard_air', 'priority')),
	CONSTRAINT "hauls_status_chk" CHECK ("hauls"."status" in ('draft', 'packing', 'shipped', 'in_transit', 'arrived', 'closed')),
	CONSTRAINT "hauls_cost_currency_chk" CHECK ("hauls"."cost_currency" in ('CNY', 'USD')),
	CONSTRAINT "hauls_initial_freight_chk" CHECK ("hauls"."initial_freight_minor" >= 0),
	CONSTRAINT "hauls_refund_chk" CHECK ("hauls"."refund_minor" >= 0),
	CONSTRAINT "hauls_final_freight_cad_chk" CHECK ("hauls"."final_freight_cad_cents" >= 0),
	CONSTRAINT "hauls_other_costs_chk" CHECK ("hauls"."other_direct_costs_cents" >= 0),
	CONSTRAINT "hauls_actual_weight_chk" CHECK ("hauls"."actual_weight_g" >= 0),
	CONSTRAINT "hauls_chargeable_weight_chk" CHECK ("hauls"."chargeable_weight_g" >= 0),
	CONSTRAINT "hauls_fx_rate_chk" CHECK ("hauls"."actual_fx_to_cad_rate" is null or "hauls"."actual_fx_to_cad_rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "hauls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchasing_batch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"supplier_order_id" uuid,
	"order_item_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"actual_unit_cost_fen" bigint,
	"allocated_domestic_fen" bigint,
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchasing_batch_items_quantity_chk" CHECK ("purchasing_batch_items"."quantity" > 0),
	CONSTRAINT "purchasing_batch_items_status_chk" CHECK ("purchasing_batch_items"."status" in ('queued', 'ordered', 'seller_processing', 'received', 'cancelled')),
	CONSTRAINT "purchasing_batch_items_cost_chk" CHECK ("purchasing_batch_items"."actual_unit_cost_fen" >= 0),
	CONSTRAINT "purchasing_batch_items_domestic_chk" CHECK ("purchasing_batch_items"."allocated_domestic_fen" >= 0)
);
--> statement-breakpoint
ALTER TABLE "purchasing_batch_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchasing_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purchased_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"actual_cny_to_cad_rate" numeric(12, 6),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchasing_batches_code_unique" UNIQUE("code"),
	CONSTRAINT "purchasing_batches_status_chk" CHECK ("purchasing_batches"."status" in ('open', 'purchasing', 'purchased', 'closed')),
	CONSTRAINT "purchasing_batches_rate_chk" CHECK ("purchasing_batches"."actual_cny_to_cad_rate" is null or "purchasing_batches"."actual_cny_to_cad_rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "purchasing_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shipping_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"route_class" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipping_routes_class_chk" CHECK ("shipping_routes"."route_class" in ('economy', 'standard_air', 'priority'))
);
--> statement-breakpoint
ALTER TABLE "shipping_routes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "supplier_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"platform_order_ref" text,
	"actual_goods_fen" bigint,
	"actual_domestic_freight_fen" bigint,
	"domestic_allocation_method" text DEFAULT 'proportional' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"ordered_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_orders_allocation_chk" CHECK ("supplier_orders"."domestic_allocation_method" in ('proportional', 'equal')),
	CONSTRAINT "supplier_orders_status_chk" CHECK ("supplier_orders"."status" in ('pending', 'ordered', 'shipped_domestic', 'received')),
	CONSTRAINT "supplier_orders_goods_chk" CHECK ("supplier_orders"."actual_goods_fen" >= 0),
	CONSTRAINT "supplier_orders_domestic_chk" CHECK ("supplier_orders"."actual_domestic_freight_fen" >= 0)
);
--> statement-breakpoint
ALTER TABLE "supplier_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "warehouse_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_item_id" uuid NOT NULL,
	"unit_index" integer NOT NULL,
	"purchasing_batch_item_id" uuid,
	"status" text DEFAULT 'awaiting_arrival' NOT NULL,
	"arrived_at" timestamp with time zone,
	"weight_g" integer,
	"qc_notes" text,
	"photo_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"box_removed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warehouse_items_unit_index_chk" CHECK ("warehouse_items"."unit_index" >= 1),
	CONSTRAINT "warehouse_items_status_chk" CHECK ("warehouse_items"."status" in ('awaiting_arrival', 'arrived', 'qc_issue', 'ready', 'in_haul', 'shipped', 'returned')),
	CONSTRAINT "warehouse_items_weight_chk" CHECK ("warehouse_items"."weight_g" is null or "warehouse_items"."weight_g" > 0)
);
--> statement-breakpoint
ALTER TABLE "warehouse_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template" text NOT NULL,
	"order_id" uuid,
	"custom_request_id" uuid,
	"to_email_hash" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"resend_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_log_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "email_log_template_chk" CHECK ("email_log"."template" in ('order_request_received', 'quote_confirmed', 'payment_received', 'status_update', 'haul_shipped', 'order_ready', 'review_request', 'tracking_link', 'custom_request_received')),
	CONSTRAINT "email_log_status_chk" CHECK ("email_log"."status" in ('queued', 'sent', 'failed', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "email_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"file_type" text NOT NULL,
	"status" text DEFAULT 'parsing' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"settings_version_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "import_batches_file_type_chk" CHECK ("import_batches"."file_type" in ('csv', 'xlsx')),
	CONSTRAINT "import_batches_status_chk" CHECK ("import_batches"."status" in ('parsing', 'review', 'publishing', 'completed', 'failed')),
	CONSTRAINT "import_batches_row_count_chk" CHECK ("import_batches"."row_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"normalized" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'valid' NOT NULL,
	"selected" boolean DEFAULT false NOT NULL,
	"product_id" uuid,
	CONSTRAINT "import_rows_status_chk" CHECK ("import_rows"."status" in ('valid', 'warning', 'error', 'published', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "import_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "review_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"public_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "review_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_item_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"stars" integer NOT NULL,
	"quality_rating" integer NOT NULL,
	"value_rating" integer NOT NULL,
	"fit_feedback" text DEFAULT 'not_applicable' NOT NULL,
	"text" text,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"moderated_by" uuid,
	"moderated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_order_item_id_unique" UNIQUE("order_item_id"),
	CONSTRAINT "reviews_stars_chk" CHECK ("reviews"."stars" between 1 and 5),
	CONSTRAINT "reviews_quality_rating_chk" CHECK ("reviews"."quality_rating" between 1 and 5),
	CONSTRAINT "reviews_value_rating_chk" CHECK ("reviews"."value_rating" between 1 and 5),
	CONSTRAINT "reviews_fit_feedback_chk" CHECK ("reviews"."fit_feedback" in ('runs_small', 'true_to_size', 'runs_large', 'not_applicable')),
	CONSTRAINT "reviews_status_chk" CHECK ("reviews"."status" in ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings_versions" ADD CONSTRAINT "settings_versions_created_by_admins_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_tier_id_product_quality_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."product_quality_tiers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_internal" ADD CONSTRAINT "product_internal_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_internal" ADD CONSTRAINT "product_internal_brand_attested_by_admins_id_fk" FOREIGN KEY ("brand_attested_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_quality_tiers" ADD CONSTRAINT "product_quality_tiers_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_quality_tiers" ADD CONSTRAINT "product_quality_tiers_priced_settings_version_id_settings_versions_id_fk" FOREIGN KEY ("priced_settings_version_id") REFERENCES "public"."settings_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_sources" ADD CONSTRAINT "product_sources_tier_id_product_quality_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."product_quality_tiers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_sources" ADD CONSTRAINT "product_sources_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_tier_pricing" ADD CONSTRAINT "product_tier_pricing_tier_id_product_quality_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."product_quality_tiers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_request_images" ADD CONSTRAINT "custom_request_images_custom_request_id_custom_requests_id_fk" FOREIGN KEY ("custom_request_id") REFERENCES "public"."custom_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD CONSTRAINT "custom_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD CONSTRAINT "custom_requests_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_requests" ADD CONSTRAINT "custom_requests_converted_product_id_products_id_fk" FOREIGN KEY ("converted_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_merged_into_id_customers_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_access_tokens" ADD CONSTRAINT "order_access_tokens_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_adjustments" ADD CONSTRAINT "order_adjustments_created_by_admins_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tier_id_product_quality_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."product_quality_tiers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_primary_source_id_product_sources_id_fk" FOREIGN KEY ("primary_source_id") REFERENCES "public"."product_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_settings_version_id_settings_versions_id_fk" FOREIGN KEY ("settings_version_id") REFERENCES "public"."settings_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_settings_version_id_settings_versions_id_fk" FOREIGN KEY ("settings_version_id") REFERENCES "public"."settings_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_admins_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haul_items" ADD CONSTRAINT "haul_items_haul_id_hauls_id_fk" FOREIGN KEY ("haul_id") REFERENCES "public"."hauls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haul_items" ADD CONSTRAINT "haul_items_warehouse_item_id_warehouse_items_id_fk" FOREIGN KEY ("warehouse_item_id") REFERENCES "public"."warehouse_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "haul_services" ADD CONSTRAINT "haul_services_haul_id_hauls_id_fk" FOREIGN KEY ("haul_id") REFERENCES "public"."hauls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hauls" ADD CONSTRAINT "hauls_route_id_shipping_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."shipping_routes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchasing_batch_items" ADD CONSTRAINT "purchasing_batch_items_batch_id_purchasing_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."purchasing_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchasing_batch_items" ADD CONSTRAINT "purchasing_batch_items_supplier_order_id_supplier_orders_id_fk" FOREIGN KEY ("supplier_order_id") REFERENCES "public"."supplier_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchasing_batch_items" ADD CONSTRAINT "purchasing_batch_items_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_orders" ADD CONSTRAINT "supplier_orders_batch_id_purchasing_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."purchasing_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_orders" ADD CONSTRAINT "supplier_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_items" ADD CONSTRAINT "warehouse_items_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_items" ADD CONSTRAINT "warehouse_items_purchasing_batch_item_id_purchasing_batch_items_id_fk" FOREIGN KEY ("purchasing_batch_item_id") REFERENCES "public"."purchasing_batch_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_custom_request_id_custom_requests_id_fk" FOREIGN KEY ("custom_request_id") REFERENCES "public"."custom_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_created_by_admins_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_settings_version_id_settings_versions_id_fk" FOREIGN KEY ("settings_version_id") REFERENCES "public"."settings_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_images" ADD CONSTRAINT "review_images_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_moderated_by_admins_id_fk" FOREIGN KEY ("moderated_by") REFERENCES "public"."admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "rate_limit_hits_window_idx" ON "rate_limit_hits" USING btree ("window_start");--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "product_images_product_idx" ON "product_images" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_quality_tiers_product_code_uq" ON "product_quality_tiers" USING btree ("product_id","code");--> statement-breakpoint
CREATE INDEX "product_quality_tiers_product_idx" ON "product_quality_tiers" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_sources_one_active_primary_uq" ON "product_sources" USING btree ("tier_id") WHERE "product_sources"."role" = 'primary' and "product_sources"."active";--> statement-breakpoint
CREATE INDEX "product_sources_supplier_idx" ON "product_sources" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_product_size_colour_uq" ON "product_variants" USING btree ("product_id",coalesce("size", ''),coalesce("colour", ''));--> statement-breakpoint
CREATE INDEX "products_status_category_idx" ON "products" USING btree ("status","category_id");--> statement-breakpoint
CREATE INDEX "products_search_vector_idx" ON "products" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "products_name_trgm_idx" ON "products" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "custom_request_images_request_idx" ON "custom_request_images" USING btree ("custom_request_id");--> statement-breakpoint
CREATE INDEX "custom_requests_status_idx" ON "custom_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "custom_requests_customer_idx" ON "custom_requests" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_email_normalized_uq" ON "customers" USING btree ("email_normalized") WHERE "customers"."email_normalized" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_phone_e164_uq" ON "customers" USING btree ("phone_e164") WHERE "customers"."phone_e164" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "order_access_tokens_one_active_uq" ON "order_access_tokens" USING btree ("order_id") WHERE "order_access_tokens"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "order_adjustments_order_idx" ON "order_adjustments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_events_order_idx" ON "order_events" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "order_items_order_line_uq" ON "order_items" USING btree ("order_id","line_no");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_fulfillment_status_idx" ON "order_items" USING btree ("fulfillment_status");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "haul_items_haul_idx" ON "haul_items" USING btree ("haul_id");--> statement-breakpoint
CREATE INDEX "haul_services_haul_idx" ON "haul_services" USING btree ("haul_id");--> statement-breakpoint
CREATE INDEX "hauls_status_idx" ON "hauls" USING btree ("status");--> statement-breakpoint
CREATE INDEX "purchasing_batch_items_batch_idx" ON "purchasing_batch_items" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "purchasing_batch_items_order_item_idx" ON "purchasing_batch_items" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "purchasing_batch_items_supplier_order_idx" ON "purchasing_batch_items" USING btree ("supplier_order_id");--> statement-breakpoint
CREATE INDEX "supplier_orders_batch_idx" ON "supplier_orders" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "warehouse_items_order_item_unit_uq" ON "warehouse_items" USING btree ("order_item_id","unit_index");--> statement-breakpoint
CREATE INDEX "warehouse_items_status_idx" ON "warehouse_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "email_log_order_idx" ON "email_log" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_rows_batch_row_uq" ON "import_rows" USING btree ("batch_id","row_number");--> statement-breakpoint
CREATE INDEX "review_images_review_idx" ON "review_images" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "reviews_product_status_idx" ON "reviews" USING btree ("product_id","status");