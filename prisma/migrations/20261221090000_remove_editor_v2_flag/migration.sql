-- editor_v2 was a stub: it only stamped format 2 on pages saved from the page
-- screen, and nothing rendered or parsed differently for 1 vs 2. The code that
-- read it is gone; this removes the orphan row so the admin flag list does not
-- show an unknown flag. Pages keep their stored "documentFormatVersion".
-- Only deletes the row when it is off and has no per-person overrides (an
-- override would cascade away with it); otherwise it is left alone. Idempotent.
DELETE FROM "FeatureFlag"
WHERE "key" = 'editor_v2'
  AND "enabled" = false
  AND NOT EXISTS (
    SELECT 1 FROM "FeatureFlagOverride" WHERE "FeatureFlagOverride"."flagKey" = 'editor_v2'
  );
