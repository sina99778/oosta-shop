-- Raise the supplier markup from the old 30% default to 40% (owner decision 2026-12-06,
-- to keep margin after the 15% welcome discount). A custom value set by an admin is kept.
UPDATE "site_settings"
SET "value" = jsonb_set("value"::jsonb, '{markupPercent}', '"40"')::text,
    "updatedAt" = NOW()
WHERE "key" = 'suppliers.pricing'
  AND "value" ~ '^\s*\{'
  AND ("value"::jsonb ->> 'markupPercent') = '30';
