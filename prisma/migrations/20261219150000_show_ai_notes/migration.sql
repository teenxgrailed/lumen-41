-- "Show AI notes and memory" (owner, 19.12.26): pages an assistant created and
-- the memory list stay out of people's lists unless they turn this on in
-- Settings. Additive: one column, default off for everybody. Nothing is
-- deleted and agents and the API still read and write every page.
ALTER TABLE "UserSettings" ADD COLUMN "showAiNotes" BOOLEAN NOT NULL DEFAULT false;

-- Backfill of the "created by AI" mark. Page.createdBy is the source of truth
-- (set to AI by MCP, the connect API and the in-app assistant). A page an
-- assistant created that a person has since written to (a HUMAN revision or a
-- HUMAN block) is the person's own now, so it must not disappear. Idempotent.
UPDATE "Page" p
SET "createdBy" = 'HUMAN'
WHERE p."createdBy" = 'AI'
  AND (
    EXISTS (
      SELECT 1 FROM "PageRevision" r
      WHERE r."pageId" = p."id" AND r."createdBy" = 'HUMAN'
    )
    OR EXISTS (
      SELECT 1 FROM "PageBlock" b
      WHERE b."pageId" = p."id" AND b."createdBy" = 'HUMAN'
    )
  );

-- Pages an assistant created through the ops layer before createdBy was set
-- from the actor: mark them AI when no person has written to them. Idempotent.
UPDATE "Page" p
SET "createdBy" = 'AI'
WHERE p."createdBy" = 'HUMAN'
  AND p."id" IN (
    SELECT a."inverse" -> 'input' ->> 'pageId'
    FROM "AgentAction" a
    WHERE a."op" = 'page.create' AND a."actor" <> 'user' AND a."inverse" IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM "PageRevision" r WHERE r."pageId" = p."id" AND r."createdBy" = 'HUMAN'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "PageBlock" b WHERE b."pageId" = p."id" AND b."createdBy" = 'HUMAN'
  );
