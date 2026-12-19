/**
 * One-off backfill: store on existing tasks the brand their title names (the
 * same rule a new task gets, `detectTaskBrand`), so the icon reaches the API,
 * the connector and Telegram and not only the screens that read the title.
 *
 *   npx tsx scripts/backfill-task-icons.ts
 *       The default: a DRY RUN. Reads only and prints numbers: tasks scanned,
 *       tasks that would get an icon, and the count per brand. The database
 *       enforces it: every read runs in a transaction that starts with
 *       SET TRANSACTION READ ONLY, so a write fails with an error. Prints no
 *       title, id or email.
 *   npx tsx scripts/backfill-task-icons.ts --apply
 *       Writes `Task.icon` for the tasks that have none. It never overwrites an
 *       icon that is set (`icon IS NULL` is in the statement) and does not
 *       touch `updatedAt`, so no client sees a changed task. Idempotent: a
 *       second run writes 0. Refuses a database that is not on loopback unless
 *       --remote is also given: --apply --remote is the owner's call, and this
 *       change does not run it anywhere.
 *
 * Needs only DATABASE_URL. An error prints its name and Prisma code, nothing
 * that identifies a person or a task.
 */
import { detectTaskBrand } from "@/lib/needt3/task-brand";
import { prisma } from "@/lib/prisma";

const BATCH = 1000;

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const remote = args.has("--remote");

function isLoopback(url: string | undefined) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

async function main() {
  if (apply && !remote && !isLoopback(process.env.DATABASE_URL)) {
    process.stderr.write(
      "Refusing --apply: DATABASE_URL is not on loopback. Add --remote only if that is intended.\n"
    );
    process.exit(2);
  }

  let scanned = 0;
  let written = 0;
  const perBrand: Record<string, number> = {};
  let cursor: string | undefined;

  for (;;) {
    // One transaction per page; a dry run makes it read-only for the database.
    const page = await prisma.$transaction(async (tx) => {
      if (!apply) await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const rows = await tx.task.findMany({
        where: { icon: null },
        select: { id: true, title: true },
        orderBy: { id: "asc" },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const byBrand = new Map<string, string[]>();
      for (const row of rows) {
        const brand = detectTaskBrand(row.title);
        if (!brand) continue;
        const ids = byBrand.get(brand) ?? [];
        ids.push(row.id);
        byBrand.set(brand, ids);
      }
      if (apply) {
        for (const [brand, ids] of byBrand) {
          // Raw, so `updatedAt` is not bumped; `icon IS NULL` never overwrites.
          await tx.$executeRaw`UPDATE "Task" SET "icon" = ${brand} WHERE "id" = ANY(${ids}::text[]) AND "icon" IS NULL`;
        }
      }
      return { rows: rows.length, last: rows.at(-1)?.id, byBrand };
    });

    scanned += page.rows;
    for (const [brand, ids] of page.byBrand) {
      perBrand[brand] = (perBrand[brand] ?? 0) + ids.length;
      if (apply) written += ids.length;
    }
    if (page.rows < BATCH || !page.last) break;
    cursor = page.last;
  }

  const wouldWrite = Object.values(perBrand).reduce((n, c) => n + c, 0);
  process.stdout.write(
    `${JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        scanned,
        withBrand: wouldWrite,
        written: apply ? written : 0,
        perBrand: Object.fromEntries(
          Object.entries(perBrand).sort((a, b) => b[1] - a[1])
        ),
      },
      null,
      2
    )}\n`
  );
}

main()
  .catch((error: unknown) => {
    const e = error as { name?: string; code?: string };
    process.stderr.write(
      `backfill-task-icons failed: ${e.name ?? "Error"}${e.code ? ` ${e.code}` : ""}\n`
    );
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
