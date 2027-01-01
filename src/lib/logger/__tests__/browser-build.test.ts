/**
 * Every client component logs, so what this module imports is on every page.
 * The server logger brings Prisma: it may only be reached through a branch the
 * browser build drops.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(__dirname, "../index.ts"), "utf8");

it("imports nothing of the server logger but its type", () => {
  const plain = source.match(/^import (?!type).*from "\.\/server";$/gm);
  expect(plain).toBeNull();
  expect(source).not.toMatch(/from "@\/lib\/prisma"/);
});

it("still writes through the server logger on the server", async () => {
  const writeLog = jest.fn(async () => true);
  jest.resetModules();
  jest.doMock("../server", () => ({
    ServerLogger: class {
      writeLog = writeLog;
    },
  }));
  const { logger } = await import("../index");
  await logger.error("Something failed", { code: 1 }, "Test");
  expect(writeLog).toHaveBeenCalledWith(
    expect.objectContaining({
      level: "error",
      message: "Something failed",
      source: "Test",
    })
  );
});
