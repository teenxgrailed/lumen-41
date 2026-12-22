#!/usr/bin/env node
// Loads the REAL isomorphic-dompurify with plain `node` from CommonJS, the way
// the production web server does (next.config.js keeps it and jsdom external,
// so Next require()s them at runtime). Jest maps the package to a shim because
// parse5 8 is ESM only, so nothing in the unit tests covers this. A runtime
// without unflagged require(esm) (Node < 22.12) or a broken jsdom tree fails
// here instead of at the first mail or task description after a deploy.
import { spawnSync } from "node:child_process";

const code = `
const assert = require("node:assert");
const DOMPurify = require("isomorphic-dompurify");

const cleaned = DOMPurify.sanitize(
  '<p onclick="x()">hi</p><script>alert(1)</script><img src="a.png" onerror="alert(2)">'
);
assert.ok(!/<script/i.test(cleaned), "script tag survived: " + cleaned);
assert.ok(!/onerror|onclick/i.test(cleaned), "event handler survived: " + cleaned);
assert.ok(cleaned.includes("hi"), "text was dropped: " + cleaned);

// GHSA-wp8c-jm64-5g84: two consecutive low surrogates crashed parse5 < 8.1.1.
const surrogates = DOMPurify.sanitize("<p>a\\uDC00\\uDC00b</p>");
assert.equal(typeof surrogates, "string");

console.log("sanitizer runtime ok on node " + process.version);
`;

const run = spawnSync(process.execPath, ["--eval", code], {
  encoding: "utf8",
  cwd: process.cwd(),
});
process.stdout.write(run.stdout ?? "");
if (run.status !== 0) {
  process.stderr.write(run.stderr ?? "");
  console.error(
    "isomorphic-dompurify failed to load or sanitize under plain node (CommonJS require)."
  );
  process.exit(1);
}
