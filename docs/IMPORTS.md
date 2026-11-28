# IMPORTS — CSV / Excel catalogue import

Handoff §4, §14. V1 requirement (LOCKED): manual one-by-one entry cannot be the only ingestion method. Scraping is **not** foundational. A Yupoo assist exists: album links + the admin's own saved photos (D-D31), or the "Send to twnn" bookmarklet that copies titles, prices and photos from the Yupoo, Taobao, Tmall or Weidian product or store page the admin is viewing (D-D32, D-D39) → one import row per album or product, then the normal review flow below.

## Flow (LOCKED)

```text
Upload → Parse → Import Review → Fix titles/categories/prices/images → Select rows → Publish
```

1. **Upload** (admin): `.csv` or `.xlsx`, ≤ 10 MB, ≤ 5,000 rows. Raw file kept in the private bucket.
2. **Parse** (server): CSV via `papaparse`; XLSX via `exceljs` (cached values only, formulas never evaluated). Header row mapped to fields (case/space-insensitive, aliases allowed). Each row → `import_rows` with raw JSON, normalized JSON, and validation issues.
3. **Import review**: table of rows with status (`valid|warning|error`), inline editing of normalized values, engine preview (acquisition, recommended price, effective price, margin, standalone logistics) computed with the current settings version.
4. **Fix**: edit titles, categories (map unknown category names to existing ones), prices, weights, images; re-validate.
5. **Select rows**: checkboxes; only `valid`/`warning` rows selectable.
6. **Publish**: creates products as `draft` or `active` (admin choice) in one transaction per row, audit-logged. Rows referencing an existing product (by `sku`/slug) update it only if the admin enabled "update existing".

## Columns

| Column | Required | Maps to |
|---|---|---|
| `product_name` | ✓ | products.name |
| `category`, `subcategory` | ✓ / – | categories (by name/slug) |
| `audience` | – (default unisex) | products.audience |
| `brand` | – | products.brand (attestation still required before publishing active) |
| `description` | – | products.description |
| `quality_tier` | – (default single hidden tier) | tier code/display name; multiple rows with the same `product_key` and different tiers form one product |
| `product_key` | – | groups rows into one product (defaults to normalized name) |
| `cny_cost` | ✓ | product_sources.cost_fen |
| `china_domestic_shipping` | – | product_sources.estimated_domestic_fen |
| `public_selling_price` | – | manual override if ≠ recommended (flagged in review) |
| `comparable_retail` | – | product_tier_pricing.comparable_retail_cents |
| `value_tier` | – (default `standard`) | product_tier_pricing.value_tier |
| `size_options`, `colour_options` | – | `|`- or `,`-separated → variants (size × colour) |
| `supplier` | – | suppliers by name (create-new option in review) |
| `platform` | – | supplier/source platform |
| `private_source_url` | – | product_sources.source_url |
| `weight_g` | – (category default) | product_internal.estimated_weight_g |
| `bulk_class` | – | product_internal.bulk_class |
| `verified` | – | products.is_verified_quality |
| `availability` | – (default available) | variants.availability |
| `image_refs` | – | `|`-separated https URLs or filenames from a bulk image upload |

A downloadable template (CSV + XLSX) with these headers is provided in the import screen.

## Validation rules

- Money ≥ 0, parsed tolerant of `¥`, `$`, commas; CNY to fen, CAD to cents.
- Category must resolve (or be mapped) before publish.
- Weight required for publish (row or category default).
- Duplicate `product_key` + tier within a file → error.
- Image refs: URL fetch via SSRF guard ([SECURITY.md § 9](SECURITY.md#9-import-ssrf-guard)) or filename must match an uploaded image; failed images are warnings (product can publish as draft; active requires ≥1 image).
- Text trimmed, length-limited; HTML stripped.
- Brand present → warning "attestation required before activation".

## Data model

### import_batches 🔒
`id`, `file_key`, `file_name`, `file_type` (`csv|xlsx`), `status` (`parsing|review|publishing|completed|failed`), `row_count`, `created_by`, `settings_version_id`, `created_at`, `completed_at`.

### import_rows 🔒
`id`, `batch_id`, `row_number`, `raw jsonb`, `normalized jsonb`, `issues jsonb` (`[{field, severity, message}]`), `status` (`valid|warning|error|published|skipped`), `selected bool`, `product_id` (after publish).

## Performance

500+ products (handoff §4): parse in one request for ≤ 5,000 rows; publish in chunks of 50 rows per action call with progress UI (keeps each Vercel function invocation short). Image fetching processed in chunks with retry per image.
