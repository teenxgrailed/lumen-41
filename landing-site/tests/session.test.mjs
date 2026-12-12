// The signed-in state of the sign-in buttons (session.js). No network, no DOM library.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "session.js"), "utf8");

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "_archive" || e.name === "tests" ? [] : htmlFiles(path);
    return e.name.endsWith(".html") ? [path] : [];
  });
}

function link(text, { header = false, arrow = false } = {}) {
  const words = { nodeType: 3, textContent: text };
  const a = {
    attrs: { href: "https://use.needt.app/auth/signin?mode=signup", "data-cta": "signup" },
    classes: new Set(["btn", "js-signup"]),
    childNodes: arrow ? [words, { nodeType: 1, textContent: "→" }] : [words],
    className: "btn js-signup",
    setAttribute(n, v) { this.attrs[n] = v; },
    removeAttribute(n) { delete this.attrs[n]; },
    closest: (sel) => (sel === ".nav-right" && header ? {} : null),
    appendChild(child) { this.childNodes.push(child); },
    set textContent(v) { this.childNodes = [{ nodeType: 3, textContent: v }]; },
    get textContent() { return this.childNodes.map((n) => n.textContent || "").join(""); },
  };
  a.classList = { remove: (...c) => c.forEach((x) => a.classes.delete(x)) };
  return a;
}

async function run(fetch) {
  const links = [link("Log in", { header: true }), link("Log in ", { arrow: true })];
  const styles = [];
  const requests = [];
  const ctx = {
    AbortSignal,
    document: {
      readyState: "complete",
      head: { appendChild: (el) => styles.push(el) },
      createElement: (tag) => ({ tag }),
      querySelectorAll: () => links,
    },
    fetch: (url, init) => (requests.push({ url, init }), fetch()),
  };
  ctx.window = ctx;
  vm.runInNewContext(source, ctx);
  await new Promise((r) => setTimeout(r, 0));
  return { header: links[0], cta: links[1], styles, requests };
}

const reply = (body, ok = true) => () => Promise.resolve({ ok, json: () => Promise.resolve(body) });

test("asks the app with the session cookie", async () => {
  const { requests } = await run(reply({ signedIn: false }));
  assert.equal(requests[0].url, "https://use.needt.app/api/public-session");
  assert.equal(requests[0].init.credentials, "include");
});

test("signed out, refused, failed or garbage: nothing changes", async () => {
  for (const fetch of [
    reply({ signedIn: false }),
    reply({ signedIn: true, initial: "M", image: null }, false),
    reply(null),
    () => Promise.reject(new Error("offline")),
  ]) {
    const { header, cta, styles } = await run(fetch);
    assert.equal(styles.length, 0);
    for (const a of [header, cta]) {
      assert.equal(a.attrs["data-cta"], "signup");
      assert.ok(a.classes.has("js-signup"));
      assert.match(a.attrs.href, /auth\/signin/);
    }
  }
});

test("signed in: avatar in the header, 'Open Needt' elsewhere, no sign-up tracking", async () => {
  const { header, cta } = await run(reply({ signedIn: true, initial: "M", image: "https://lh3.googleusercontent.com/a" }));
  assert.equal(header.className, "nav-me");
  assert.equal(header.childNodes[0].textContent, "M");
  assert.equal(header.childNodes[1].src, "https://lh3.googleusercontent.com/a");
  assert.equal(cta.textContent, "Open Needt →");
  for (const a of [header, cta]) {
    assert.equal(a.attrs.href, "https://use.needt.app");
    assert.equal(a.attrs["data-cta"], undefined);
    assert.ok(!a.classes.has("js-signup"));
  }
});

test("every page with a sign-in link loads session.js after its page script", () => {
  for (const page of htmlFiles(root)) {
    const html = readFileSync(page, "utf8");
    if (!html.includes('href="https://use.needt.app/auth/signin"')) continue;
    const name = relative(root, page).split(sep).join("/");
    assert.match(html, /(?:site|app)\.js\?v=\d+" defer><\/script>\s*<script src="[^"]*session\.js\?v=\d+" defer><\/script>/, name);
  }
});
