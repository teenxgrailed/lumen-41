import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";

/**
 * Examples, samples and prompts that people read or copy stay neutral. The
 * words that must not come back are kept as hashes of the lower-case word.
 */
const NOT_IN_EXAMPLES = new Set([
  "d769c3588479a05c",
  "32b89260fec1e2d9",
  "5347c714ee012252",
  "91f8ceb6b4189adc",
  "d3fa5b799e2465cb",
  "222546a3f24e4dbd",
  "b4dace378af27cde",
  "681252cd3c311d75",
]);

const ROOT = join(__dirname, "..", "..");
const TEXT = new Set([".ts", ".tsx", ".txt", ".html", ".md", ".json", ".xml"]);
/** Admin-only pages where the design is compared with its sources. */
const INTERNAL = [
  "src/components/needt3/ds/",
  "src/components/needt3/folders-lab/",
];

export function wordsNotAllowed(text: string): string[] {
  const words = new Set(text.toLowerCase().match(/\p{L}{3,}/gu) ?? []);
  return [...words].filter((word) =>
    NOT_IN_EXAMPLES.has(
      createHash("sha256").update(word).digest("hex").slice(0, 16)
    )
  );
}

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return entry.name === "__tests__" || entry.name === "node_modules"
          ? []
          : files(path);
      }
      return TEXT.has(extname(entry.name)) &&
        !/\.(test|spec)\.tsx?$/.test(entry.name) &&
        !INTERNAL.some((skip) => path.startsWith(skip))
        ? [path]
        : [];
    }
  );
}

it("finds such a word wherever it stands", () => {
  // Built from pieces so this file does not hold one either.
  const word = ["ma", "ks", "ym"].join("");
  expect(wordsNotAllowed(`Hello, ${word.toUpperCase()}'s plan`)).toEqual([
    word,
  ]);
  expect(wordsNotAllowed("Call the landlord about the lease")).toEqual([]);
});

it("keeps examples in the app and its public files neutral", () => {
  const found = [...files("src"), ...files("public")].flatMap((path) =>
    wordsNotAllowed(readFileSync(join(ROOT, path), "utf8")).map(
      (word) => `${relative(".", path)}: ${word}`
    )
  );
  expect(found).toEqual([]);
});
