// Browser, visible cursor, typing and CDP screencast recording for
// .github/workflows/socials-shots.yml.
import { encode } from "next-auth/jwt";

import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
  chromium,
  devices,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import type { Person } from "./seed";
import { ZONE } from "./seed";

export const HOST = "http://127.0.0.1:3000";
export const OUT = process.env.OUT_DIR ?? "socials-out";
const DSF = 2.77;

export type Size = "desktop" | "phone";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The browser is not under libfaketime: its Date is shifted by the same offset.
function clockScript(offsetMs: number) {
  return `(() => {
    const Real = Date; const off = ${offsetMs};
    class Shifted extends Real {
      constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
      static now() { return Real.now() + off; }
    }
    globalThis.Date = Shifted;
  })();`;
}

const cursorScript = (touch: boolean) => `(() => {
  const touch = ${touch};
  let el;
  const make = () => {
    el = document.createElement("div");
    el.setAttribute("data-film-cursor", "");
    el.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;will-change:transform;";
    el.innerHTML = touch
      ? '<div style="width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(255,255,255,.28);border:2px solid rgba(255,255,255,.75);box-shadow:0 2px 10px rgba(0,0,0,.35);transition:transform .12s"></div>'
      : '<svg width="26" height="26" viewBox="0 0 24 24" style="display:block;margin:-2px 0 0 -4px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5));transition:transform .12s;transform-origin:4px 2px"><path d="M4 2 L4 19 L8.6 14.8 L11.6 21.4 L14.6 20 L11.7 13.6 L18 13.4 Z" fill="#fff" stroke="#000" stroke-width="1.3"/></svg>';
    document.documentElement.appendChild(el);
  };
  const place = (x, y) => {
    if (!x && !y) return;
    if (!el || !el.isConnected) make();
    el.style.transform = "translate(" + x + "px," + y + "px)";
  };
  addEventListener("mousemove", (e) => place(e.clientX, e.clientY), true);
  addEventListener("mousedown", () => el && (el.firstElementChild.style.transform = "scale(.8)"), true);
  addEventListener("mouseup", () => el && (el.firstElementChild.style.transform = ""), true);
})();`;

export async function launch(size: Size): Promise<Browser> {
  const env = { ...process.env } as Record<string, string>;
  delete env.LD_PRELOAD;
  delete env.FAKETIME;
  return chromium.launch({
    env,
    args: size === "phone" ? [`--force-device-scale-factor=${DSF}`] : [],
  });
}

export interface Stage {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  size: Size;
  errors: string[];
}

export interface StageOptions {
  /** Phone viewport height in CSS px; 844 unless the film is 9:16. */
  height?: number;
  /** Freeze the browser's clock here instead of following the story clock. */
  now?: Date;
}

export async function stage(
  size: Size,
  person: Person,
  options: StageOptions = {}
): Promise<Stage> {
  const browser = await launch(size);
  const phone = size === "phone";
  const context = await browser.newContext({
    ...(phone
      ? {
          ...devices["iPhone 13"],
          viewport: { width: 390, height: options.height ?? 844 },
          deviceScaleFactor: DSF,
        }
      : { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }),
    colorScheme: "dark",
    locale: "en-US",
    timezoneId: ZONE,
  });
  const offset = Number(process.env.OFFSET_SEC ?? 0) * 1000;
  if (options.now) await context.clock.setFixedTime(options.now);
  else await context.addInitScript({ content: clockScript(offset) });
  await context.addInitScript({ content: cursorScript(phone) });
  await context.addInitScript(() => {
    sessionStorage.setItem("needt-ai-companion-intro-seen", "1");
    sessionStorage.setItem("needt:popup-shown", "1");
    localStorage.setItem("needt:agents-onboarded", "1");
  });
  const token = await encode({
    secret: process.env.NEXTAUTH_SECRET!,
    maxAge: 90 * 24 * 60 * 60,
    token: { sub: person.id, email: person.email, role: "user" },
  });
  const cookie = { domain: "127.0.0.1", path: "/", sameSite: "Lax" as const };
  await context.addCookies([
    {
      ...cookie,
      name: "next-auth.session-token",
      value: token,
      httpOnly: true,
    },
    { ...cookie, name: "needt_consent", value: "declined" },
    ...(phone ? [{ ...cookie, name: "needt-ui", value: "phone" }] : []),
  ]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400 && r.url().includes("/api/"))
      errors.push(`${r.status()} ${r.url().replace(HOST, "")}`);
  });
  return { browser, context, page, size, errors };
}

export async function open(s: Stage, route: string) {
  await s.page.goto(HOST + route, { waitUntil: "domcontentloaded" });
  if (s.page.url().includes("/auth/")) throw new Error("signed out: " + route);
  await s.page
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => console.log("WARN networkidle", route));
  await s.page
    .waitForFunction(
      () =>
        !document.querySelector(
          '[data-skeleton],[aria-busy="true"],.animate-pulse'
        ),
      null,
      { timeout: 15_000 }
    )
    .catch(() => console.log("WARN still loading", route));
  await sleep(1500);
}

export async function still(s: Stage, name: string) {
  await sleep(600);
  const file = path.join(OUT, `${name}.png`);
  await s.page.screenshot({
    path: file,
    style: "[data-film-cursor]{display:none!important}",
  });
  console.log("still", file);
}

/* ---------- pointer and keys ---------- */

const pointer = new WeakMap<Page, { x: number; y: number }>();

export async function moveTo(page: Page, x: number, y: number) {
  const from = pointer.get(page) ?? {
    x: page.viewportSize()!.width * 0.62,
    y: page.viewportSize()!.height * 0.78,
  };
  const dist = Math.hypot(x - from.x, y - from.y);
  // At least 30 steps, paced by the clock so a slow runner does not drag.
  const steps = 30;
  const ms = Math.max(420, Math.min(750, dist * 0.8));
  const started = performance.now();
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    await page.mouse.move(from.x + (x - from.x) * k, from.y + (y - from.y) * k);
    const wait = started + ms * t - performance.now();
    if (wait > 0) await sleep(wait);
  }
  pointer.set(page, { x, y });
}

/** Bring into view with a smooth scroll, only when it is not already there. */
export async function reveal(target: Locator) {
  await target.waitFor({ state: "visible", timeout: 15_000 });
  const moved = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.top > 90 && r.bottom < window.innerHeight - 110) return false;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  });
  if (moved) await sleep(900);
}

export async function hover(page: Page, target: Locator, scroll = true) {
  if (scroll) await reveal(target);
  const box = await target.boundingBox();
  if (!box) throw new Error("no box: " + target.toString());
  await moveTo(page, box.x + box.width / 2, box.y + box.height / 2);
}

export async function click(page: Page, target: Locator, scroll = true) {
  await hover(page, target, scroll);
  await sleep(160);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
}

export async function type(page: Page, text: string) {
  await page.keyboard.type(text, { delay: 40 });
}

export const beat = () => sleep(800);

/* ---------- recording ---------- */

export interface Recorder {
  /** Run something off camera: its time is left out of the film. */
  cut<T>(work: () => Promise<T>): Promise<T>;
  stop(): Promise<void>;
}

export async function record(s: Stage, name: string): Promise<Recorder> {
  const dir = path.join(OUT, "frames", name);
  fs.mkdirSync(dir, { recursive: true });
  const cdp: CDPSession = await s.context.newCDPSession(s.page);
  const parts: { file: string; duration: number }[] = [];
  let last: { file: string; at: number } | null = null;
  let n = 0;
  let live = false;
  const now = () => performance.now();
  const close = () => {
    if (last)
      parts.push({ file: last.file, duration: (now() - last.at) / 1000 });
    last = null;
  };
  cdp.on("Page.screencastFrame", (f) => {
    cdp
      .send("Page.screencastFrameAck", { sessionId: f.sessionId })
      .catch(() => {});
    if (!live) return;
    const file = `f${String(++n).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, "base64"));
    close();
    last = { file, at: now() };
  });
  const start = async () => {
    live = true;
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 94,
      maxWidth: 4000,
      maxHeight: 4000,
      everyNthFrame: 1,
    });
  };
  const pause = async () => {
    close();
    live = false;
    await cdp.send("Page.stopScreencast");
  };
  await start();
  await sleep(300);
  return {
    async cut(work) {
      await pause();
      const value = await work();
      await start();
      await sleep(100);
      return value;
    },
    async stop() {
      await pause();
      const list = parts
        .map((p) => `file '${p.file}'\nduration ${p.duration.toFixed(4)}`)
        .concat(`file '${parts.at(-1)!.file}'`)
        .join("\n");
      fs.writeFileSync(path.join(dir, "list.txt"), list);
      const seconds = parts.reduce((a, p) => a + p.duration, 0);
      const out = path.join(OUT, `${name}.mp4`);
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-loglevel",
          "error",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          path.join(dir, "list.txt"),
          "-vf",
          (name.endsWith("-9x16") ? "crop=1080:1920:0:0," : "") +
            "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=pc:out_range=tv,format=yuv420p",
          "-c:v",
          "libx264",
          "-preset",
          "slow",
          "-crf",
          "17",
          "-movflags",
          "+faststart",
          // The repeated last entry of the list would add its length twice.
          "-t",
          seconds.toFixed(3),
          out,
        ],
        { env: { ...process.env, LD_PRELOAD: "", FAKETIME: "" } }
      );
      const probe = execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,r_frame_rate:format=duration",
          "-of",
          "csv=p=0",
          out,
        ],
        { env: { ...process.env, LD_PRELOAD: "", FAKETIME: "" } }
      )
        .toString()
        .replace(/\n/g, " ");
      console.log(
        "video",
        out,
        `${parts.length} frames, ${seconds.toFixed(1)}s,`,
        probe
      );
      // Three frames to look at: early, middle, late.
      for (const [i, f] of [0.12, 0.5, 0.95].entries()) {
        execFileSync(
          "ffmpeg",
          [
            "-y",
            "-loglevel",
            "error",
            "-ss",
            (seconds * f).toFixed(2),
            "-i",
            out,
            "-frames:v",
            "1",
            path.join(OUT, "check", `${name}-${i + 1}.png`),
          ],
          { env: { ...process.env, LD_PRELOAD: "", FAKETIME: "" } }
        );
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
