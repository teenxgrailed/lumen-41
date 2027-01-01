/*
 * Writes src/services/operations/log-kinds.json: the closed lists the log
 * summary may keep. Only text that is written literally in the code can be on
 * them, so nothing built from data (an id, a name, an address) ever is.
 * Run after adding log messages: node scripts/generate-log-kinds.mjs
 * A message that is not listed is summarised as "other".
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src/services/operations/log-kinds.json");

const messages = new Set();
const sources = new Set();
const errorNames = new Set();
const jobNames = new Set();

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : files(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/* A literal, or the literals of a choice between literals. */
function literals(node) {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node)) {
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  }
  return [];
}

function visit(node) {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression)
  ) {
    const target = node.expression.expression.getText();
    const method = node.expression.name.text;
    if (/logger$/i.test(target) && /^(error|warn|info|debug)$/.test(method)) {
      literals(node.arguments[0]).forEach((m) => messages.add(m));
      literals(node.arguments[2]).forEach((s) => sources.add(s));
    }
    if (method === "add" || method === "upsertJobScheduler") {
      literals(node.arguments[0]).forEach((n) => jobNames.add(n));
    }
  }
  if (
    ts.isVariableDeclaration(node) &&
    /LOG_SOURCE$/.test(node.name.getText())
  ) {
    literals(node.initializer).forEach((s) => sources.add(s));
  }
  // The names of the periodic jobs: job(id, queue, repeat, name, data).
  if (ts.isCallExpression(node) && node.expression.getText() === "job") {
    literals(node.arguments[3]).forEach((n) => jobNames.add(n));
  }
  if (
    ts.isClassDeclaration(node) &&
    node.name &&
    /Error$/.test(node.name.text)
  ) {
    errorNames.add(node.name.text);
  }
  ts.forEachChild(node, visit);
}

for (const file of files(path.join(ROOT, "src"))) {
  visit(
    ts.createSourceFile(
      file,
      fs.readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true
    )
  );
}

for (const name of [
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "AbortError",
  "TimeoutError",
  "AggregateError",
  "PrismaClientKnownRequestError",
  "PrismaClientUnknownRequestError",
  "PrismaClientInitializationError",
  "PrismaClientValidationError",
  "PrismaClientRustPanicError",
]) {
  errorNames.add(name);
}

const sorted = (set) => [...set].filter(Boolean).sort();
const lists = {
  messages: sorted(messages),
  sources: sorted(sources),
  errorNames: sorted(errorNames),
  jobNames: sorted(jobNames),
};
fs.writeFileSync(OUT, `${JSON.stringify(lists, null, 2)}\n`);
console.log(
  Object.entries(lists)
    .map(([key, list]) => `${key}: ${list.length}`)
    .join(", ")
);
