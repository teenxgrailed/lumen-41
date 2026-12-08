import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("task entry done migration", () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      "prisma/migrations/20261208000000_task_entry_done/migration.sql"
    ),
    "utf8"
  );

  it("adds the column and nothing destructive", () => {
    expect(sql).toContain('ADD COLUMN "entryDoneAt" TIMESTAMP(3)');
    expect(sql).not.toMatch(/DROP|DELETE\s+FROM|TRUNCATE/i);
  });

  it("backfills only tasks with a first step and a done subtask, once", () => {
    expect(sql).toMatch(/UPDATE "Task"/);
    expect(sql).toContain('t."entryDoneAt" IS NULL');
    expect(sql).toContain("btrim(t.\"entry\") <> ''");
    expect(sql).toContain('FROM "TaskPart" p');
    expect(sql).toContain('p."done" = true');
  });
});
