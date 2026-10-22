-- pg_trgm for fuzzy product name search. Supabase keeps extensions in the `extensions` schema
-- (already on the default search_path of the postgres role).
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
