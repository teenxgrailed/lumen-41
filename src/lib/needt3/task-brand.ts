/**
 * The brand a task title names, so a long list can be read by its marks.
 *
 * A pure dictionary: no marks and no React here (the marks are in
 * `components/needt3/brand/task-marks.ts`, keyed by the same ids), so the
 * server can use it to store the icon a title implies.
 *
 * The rules, on purpose narrow:
 *  - Brands only. A generic word ("post", "call", "buy", "photo") names no
 *    brand and matches nothing; such a row falls back to its project's mark.
 *  - A whole word, any case ("TikTok", "tiktok", "Instagram's", "тикток").
 *    Russian names take a case ending (тиктоке, ютубе).
 *  - A brand word that is also an everyday word only counts in a phrase that
 *    makes it the brand (X, Threads, Zoom, Stripe).
 *  - The first brand named wins ("Post TikTok to Instagram" is TikTok).
 *  - Grailed and Depop have no usable mark yet, so they are absent.
 */

export type TaskBrandId =
  | "tiktok"
  | "instagram"
  | "youtube"
  | "x"
  | "telegram"
  | "threads"
  | "facebook"
  | "whatsapp"
  | "discord"
  | "reddit"
  | "pinterest"
  | "linkedin"
  | "snapchat"
  | "twitch"
  | "bluesky"
  | "producthunt"
  | "claude"
  | "openai"
  | "grok"
  | "gemini"
  | "perplexity"
  | "github"
  | "figma"
  | "notion"
  | "vercel"
  | "stripe"
  | "cloudflare"
  | "supabase"
  | "docker"
  | "slack"
  | "zoom"
  | "trello"
  | "todoist"
  | "obsidian"
  | "airtable"
  | "zapier"
  | "n8n"
  | "canva"
  | "dropbox"
  | "gmail"
  | "gcal"
  | "gdrive"
  | "gsheets"
  | "gdocs"
  | "gmeet"
  | "vinted"
  | "ebay"
  | "shopify"
  | "etsy"
  | "amazon"
  | "paypal"
  | "revolut"
  | "stockx"
  | "spotify"
  | "substack";

interface BrandRule {
  id: TaskBrandId;
  label: string;
  /** Latin spellings, as regex source. Matched as a whole word, any case. */
  en: readonly string[];
  /** Russian spellings, as regex source; a case ending of up to 3 letters is allowed. */
  ru?: readonly string[];
  /** Russian spellings that must stand as they are (no extra ending): the stem is also a longer word. */
  ruExact?: readonly string[];
}

// The leading `[ -]?` of a split name ("tik tok", "tik-tok") is one place.
const RULES: readonly BrandRule[] = [
  {
    id: "tiktok",
    label: "TikTok",
    en: ["tik[ -]?tok"],
    ru: ["тик[ -]?ток"],
  },
  {
    id: "instagram",
    label: "Instagram",
    en: ["instagram", "insta"],
    ru: ["инстаграм"],
    // "инстанс" (an instance) is not the app.
    ruExact: ["инст[аеуыо]", "инстой"],
  },
  {
    id: "youtube",
    label: "YouTube",
    en: ["you[ -]?tube", "youtu\\.be"],
    ru: ["ютуб", "ютьюб", "ютюб"],
  },
  {
    id: "telegram",
    label: "Telegram",
    en: ["telegram"],
    ru: ["телеграм", "телеграмм"],
  },
  {
    id: "threads",
    label: "Threads",
    // "threads" is an everyday word; it is the app only in these phrases.
    en: [
      "threads\\.(?:net|com)",
      "threads[ -](?:post|posts|app|account|profile|bio|reply|replies)",
      "(?:on|to|for|via) threads",
    ],
  },
  {
    id: "facebook",
    label: "Facebook",
    en: ["face[ -]?book"],
    ru: ["фейсбук", "фэйсбук"],
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    en: ["whats[ -]?app"],
    ru: ["ватс[ао]п", "вотс[ао]п", "вацап"],
  },
  { id: "discord", label: "Discord", en: ["discord"], ru: ["дискорд"] },
  { id: "reddit", label: "Reddit", en: ["reddit"], ru: ["реддит"] },
  {
    id: "pinterest",
    label: "Pinterest",
    en: ["pinterest"],
    ru: ["пинтерест"],
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    en: ["linked[ -]?in"],
    ru: ["линкедин", "линкдин"],
  },
  { id: "snapchat", label: "Snapchat", en: ["snapchat"], ru: ["снапчат"] },
  { id: "twitch", label: "Twitch", en: ["twitch"], ru: ["твич"] },
  { id: "bluesky", label: "Bluesky", en: ["bluesky", "bsky"] },
  {
    id: "producthunt",
    label: "Product Hunt",
    en: ["product[ -]?hunt"],
  },
  { id: "claude", label: "Claude", en: ["claude"], ru: ["клод"] },
  {
    id: "openai",
    label: "ChatGPT",
    en: ["chat[ -]?gpt", "gpt", "open[ -]?ai", "codex"],
    ru: ["чат[ -]?gpt", "чат[ -]?гпт", "опенаи", "опен[ -]?аи"],
  },
  { id: "grok", label: "Grok", en: ["grok"], ru: ["грок"] },
  {
    id: "gemini",
    label: "Gemini",
    en: ["gemini"],
    ru: ["джемини", "гемини"],
  },
  { id: "perplexity", label: "Perplexity", en: ["perplexity"] },
  {
    id: "github",
    label: "GitHub",
    en: ["git[ -]?hub"],
    ru: ["гитхаб"],
  },
  { id: "figma", label: "Figma", en: ["figma"], ru: ["фигма", "фигме"] },
  {
    id: "notion",
    label: "Notion",
    en: ["notion"],
    ru: ["ноушен", "нотион"],
  },
  { id: "vercel", label: "Vercel", en: ["vercel"], ru: ["версел"] },
  {
    id: "stripe",
    label: "Stripe",
    // "stripe" is also a pattern on a shirt; it is the app next to money words.
    en: [
      "stripe\\.com",
      "stripe[ -](?:account|payout|payouts|payment|payments|webhook|webhooks|dashboard|checkout|fees|invoice|invoices|connect|api|keys?|integration|setup)",
      "(?:on|via|with|from|to|in|check|set up|setup|fix) stripe",
    ],
  },
  { id: "cloudflare", label: "Cloudflare", en: ["cloudflare"] },
  { id: "supabase", label: "Supabase", en: ["supabase"] },
  { id: "docker", label: "Docker", en: ["docker"], ru: ["докер"] },
  { id: "slack", label: "Slack", en: ["slack"], ru: ["слак"] },
  {
    id: "zoom",
    label: "Zoom",
    // "zoom" is also a lens and a verb.
    en: [
      "zoom\\.us",
      "zoom[ -](?:call|calls|meeting|meetings|link|invite|webinar|interview|session|room)",
      "(?:on|via|join|open|in) zoom",
    ],
  },
  { id: "trello", label: "Trello", en: ["trello"], ru: ["трелло"] },
  { id: "todoist", label: "Todoist", en: ["todoist"], ru: ["тудуист"] },
  { id: "obsidian", label: "Obsidian", en: ["obsidian"], ru: ["обсидиан"] },
  { id: "airtable", label: "Airtable", en: ["airtable"] },
  { id: "zapier", label: "Zapier", en: ["zapier"] },
  { id: "n8n", label: "n8n", en: ["n8n"] },
  { id: "canva", label: "Canva", en: ["canva"] },
  { id: "dropbox", label: "Dropbox", en: ["dropbox"], ru: ["дропбокс"] },
  {
    id: "gmail",
    label: "Gmail",
    en: ["gmail"],
    ru: ["гмейл", "джимейл", "гмеил"],
  },
  {
    id: "gcal",
    label: "Google Calendar",
    en: ["google[ -]?calendar", "g[ -]?cal"],
    ru: ["гугл[ -]?календар"],
  },
  {
    id: "gdrive",
    label: "Google Drive",
    en: ["google[ -]?drive", "g[ -]?drive"],
    ru: ["гугл[ -]?диск"],
  },
  {
    id: "gsheets",
    label: "Google Sheets",
    en: ["google[ -]?sheets?", "g[ -]?sheets?"],
    ru: ["гугл[ -]?таблиц"],
  },
  {
    id: "gdocs",
    label: "Google Docs",
    en: ["google[ -]?docs?", "g[ -]?docs?"],
    ru: ["гугл[ -]?док"],
  },
  {
    id: "gmeet",
    label: "Google Meet",
    en: ["google[ -]?meet", "g[ -]?meet"],
    ru: ["гугл[ -]?мит"],
  },
  { id: "vinted", label: "Vinted", en: ["vinted"], ru: ["винтед"] },
  { id: "ebay", label: "eBay", en: ["e[ -]?bay"], ru: ["ибей"] },
  {
    id: "shopify",
    label: "Shopify",
    en: ["shopify"],
    ru: ["шопифай", "шопифи"],
  },
  { id: "etsy", label: "Etsy", en: ["etsy"], ru: ["этси"] },
  {
    id: "amazon",
    label: "Amazon",
    en: ["amazon"],
    // "амазонка" is a river and a woman.
    ruExact: ["амазон(?:а|е|у|ом)?"],
  },
  { id: "paypal", label: "PayPal", en: ["pay[ -]?pal"], ru: ["пейпал"] },
  { id: "revolut", label: "Revolut", en: ["revolut"], ru: ["револют"] },
  { id: "stockx", label: "StockX", en: ["stockx"] },
  { id: "spotify", label: "Spotify", en: ["spotify"], ru: ["спотифай"] },
  { id: "substack", label: "Substack", en: ["substack"] },
];

/** Not a letter or digit: where a word may begin. */
const BEFORE = "(^|[^\\p{L}\\p{N}])";
/** Not a letter or digit: where a word must end. */
const AFTER = "(?![\\p{L}\\p{N}])";

interface Compiled {
  id: TaskBrandId;
  re: RegExp;
}

const COMPILED: readonly Compiled[] = RULES.map((rule) => {
  const parts: string[] = [];
  // A Latin name may be possessive or plural: "Instagram's", "TikToks".
  if (rule.en.length) parts.push(`(?:${rule.en.join("|")})(?:['’]?s)?${AFTER}`);
  // A Russian name takes a case ending.
  if (rule.ru?.length)
    parts.push(`(?:${rule.ru.join("|")})[а-яё]{0,3}${AFTER}`);
  if (rule.ruExact?.length) parts.push(`(?:${rule.ruExact.join("|")})${AFTER}`);
  return {
    id: rule.id,
    re: new RegExp(`${BEFORE}(?:${parts.join("|")})`, "iu"),
  };
});

/**
 * X is one letter, so it counts only as a capital X, only as a word, and only
 * as a place to post: "post on X", "post to X", "X thread". "Project X",
 * "Malcolm X", "work on X feature", "X-ray" and a lower-case "x" name no
 * brand. Twitter's own names are below.
 */
const X_PHRASE = new RegExp(
  `${BEFORE}(?:` +
    // "on X" / "via X" / "post to X" / "share to X", then the end of the thought
    `(?:[Oo]n|[Vv]ia|[Pp]ost(?:ing)? to|[Ss]hare (?:on|to)) X` +
    `(?=\\s*(?:$|[.,;:!?)\\]–—-]|\\s(?:and|or|&)(?![\\p{L}\\p{N}])))` +
    // "X post", "X thread" …
    `|X (?:posts?|threads?|account|profile|bio|repl(?:y|ies)|dms?|ads|spaces|algorithm|analytics|premium)(?![\\p{L}\\p{N}])` +
    `)`,
  "u"
);
/** Twitter's own names (any case): the app is now X. */
const X_NAMES = new RegExp(
  `${BEFORE}(?:(?:twitter|tweets?|x\\.com)(?:['’]?s)?${AFTER}|(?:твиттер|твитер|твит)[а-яё]{0,3}${AFTER})`,
  "iu"
);

const LABELS: Readonly<Record<string, string>> = Object.fromEntries([
  ...RULES.map((r) => [r.id, r.label] as const),
  ["x", "X"],
]);

/** Every brand a title can name, in dictionary order. */
export const TASK_BRAND_IDS: readonly TaskBrandId[] = [
  ...RULES.map((r) => r.id),
  "x",
];

export const isTaskBrandId = (v: unknown): v is TaskBrandId =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(LABELS, v);

/** The brand's display name ("TikTok"), for a title attribute or a picker. */
export const taskBrandLabel = (id: TaskBrandId): string => LABELS[id];

/** Where in `title` a pattern's word starts, or -1. */
function wordAt(re: RegExp, title: string): number {
  const m = re.exec(title);
  return m ? m.index + m[1].length : -1;
}

/**
 * The brand a title names, or null. The first brand named wins, so "Post
 * TikTok to Instagram" is TikTok. Generic words ("post", "call", "buy",
 * "post office") name no brand.
 */
export function detectTaskBrand(
  title: string | null | undefined
): TaskBrandId | null {
  if (!title) return null;
  let best: TaskBrandId | null = null;
  let at = Infinity;
  const consider = (id: TaskBrandId, i: number) => {
    if (i >= 0 && i < at) {
      best = id;
      at = i;
    }
  };
  for (const { id, re } of COMPILED) consider(id, wordAt(re, title));
  consider("x", wordAt(X_NAMES, title));
  consider("x", wordAt(X_PHRASE, title));
  return best;
}

/* ---------- what a row shows ---------- */

/** The emoji of a project icon, or null when it holds a glyph name. */
export function projectEmoji(icon: string | null | undefined): string | null {
  const s = icon?.trim();
  return s && s.length <= 12 && /\p{Extended_Pictographic}/u.test(s) ? s : null;
}

/** The one mark a task row wears. */
export type TaskMark =
  | { kind: "brand"; id: TaskBrandId; label: string }
  /** An icon the person picked from the category list (`task-icon.ts`). */
  | { kind: "category"; key: string }
  | { kind: "project"; emoji: string | null; color: string | null };

/**
 * The one icon at the start of a task row, in this order:
 *   1. the icon stored on the task (`Task.icon`): a brand or a category pick;
 *   2. the first brand the title names;
 *   3. the project's own mark (its emoji, else a dot in its colour);
 *   4. nothing.
 * Never more than one. `hideProject` is a list that already sits in one
 * project, or a person who turned the project off: the third step is skipped.
 */
export function resolveTaskMark(input: {
  title: string;
  icon?: string | null;
  project?: { color: string | null; icon: string | null } | null;
  hideProject?: boolean;
  /** Category keys this build knows (`isTaskIconKey`), so this file stays free of the phone's list. */
  isCategory?: (v: string) => boolean;
}): TaskMark | null {
  const { icon } = input;
  if (isTaskBrandId(icon))
    return { kind: "brand", id: icon, label: taskBrandLabel(icon) };
  if (icon && icon !== "generic" && input.isCategory?.(icon))
    return { kind: "category", key: icon };
  const named = detectTaskBrand(input.title);
  if (named) return { kind: "brand", id: named, label: taskBrandLabel(named) };
  if (input.project && !input.hideProject)
    return {
      kind: "project",
      emoji: projectEmoji(input.project.icon),
      color: input.project.color,
    };
  return null;
}

/* ---------- what is stored ---------- */

/**
 * The icon to store on a NEW task: the one the caller gave, else the brand
 * its title names, else null (the row then reads the title and the project).
 */
export function iconOnCreate(
  title: string,
  given?: string | null
): string | null {
  return given || detectTaskBrand(title);
}

/**
 * What to write to `Task.icon` when a title is edited, or `undefined` to leave
 * it. An icon the title put there (it equals the brand the old title named)
 * follows the new title; an icon the person set is theirs and stays. A caller
 * that writes a different icon in the same edit is honoured by the caller.
 */
export function iconOnTitleEdit(
  prev: { title: string; icon: string | null },
  nextTitle: string,
  given?: string | null
): string | null | undefined {
  if (given !== undefined && given !== prev.icon) return undefined;
  const next = detectTaskBrand(nextTitle);
  if (prev.icon == null || prev.icon === "") return next ?? undefined;
  if (prev.icon === detectTaskBrand(prev.title))
    return next === prev.icon ? undefined : next;
  return undefined;
}
