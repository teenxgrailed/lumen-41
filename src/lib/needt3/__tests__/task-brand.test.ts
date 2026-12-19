import { TASK_MARKS } from "@/components/needt3/brand/task-marks";

import {
  TASK_BRAND_IDS,
  detectTaskBrand,
  iconOnCreate,
  iconOnTitleEdit,
  isTaskBrandId,
  projectEmoji,
  resolveTaskMark,
  taskBrandLabel,
} from "../task-brand";
import { isTaskIconKey } from "../task-icon";

describe("detectTaskBrand: brands by whole word", () => {
  it.each([
    ["Post a TikTok", "tiktok"],
    ["tiktok", "tiktok"],
    ["Film for Tik Tok", "tiktok"],
    ["tik-tok ads", "tiktok"],
    ["Instagram story", "instagram"],
    ["Instagram's new feed", "instagram"],
    ["Reply on insta", "instagram"],
    ["Upload to YouTube", "youtube"],
    ["watch youtu.be/abc", "youtube"],
    ["Telegram bot", "telegram"],
    ["Ask Claude about the plan", "claude"],
    ["Review ChatGPT answer", "openai"],
    ["gpt-4 prompts", "openai"],
    ["Codex PR review", "openai"],
    ["Grok Bot run", "grok"],
    ["Gemini deep research", "gemini"],
    ["Merge GitHub PR", "github"],
    ["Fix Figma tokens", "figma"],
    ["Notion export", "notion"],
    ["Answer Gmail thread", "gmail"],
    ["Move Google Calendar block", "gcal"],
    ["List on Vinted", "vinted"],
    ["Relist on eBay", "ebay"],
    ["Shopify theme", "shopify"],
    ["Spotify playlist", "spotify"],
    ["WhatsApp Anna", "whatsapp"],
    ["Discord server", "discord"],
    ["Reddit r/streetwear post", "reddit"],
    ["Pinterest board", "pinterest"],
    ["LinkedIn headline", "linkedin"],
    ["Deploy on Vercel", "vercel"],
  ])("%s → %s", (title, id) => {
    expect(detectTaskBrand(title)).toBe(id);
  });

  it("reads Twitter and tweet as X", () => {
    expect(detectTaskBrand("Twitter bio")).toBe("x");
    expect(detectTaskBrand("Write a tweet")).toBe("x");
    expect(detectTaskBrand("check x.com/needt")).toBe("x");
  });

  it("reads the common Russian spellings", () => {
    expect(detectTaskBrand("Снять тикток")).toBe("tiktok");
    expect(detectTaskBrand("залить в тик-ток")).toBe("tiktok");
    expect(detectTaskBrand("Выложить в инсту")).toBe("instagram");
    expect(detectTaskBrand("Пост в инстаграме")).toBe("instagram");
    expect(detectTaskBrand("Загрузить на ютуб")).toBe("youtube");
    expect(detectTaskBrand("Ролик в ютубе")).toBe("youtube");
    expect(detectTaskBrand("Написать в телеграм")).toBe("telegram");
    expect(detectTaskBrand("Спросить клода")).toBe("claude");
    expect(detectTaskBrand("Промпт для чатгпт")).toBe("openai");
    expect(detectTaskBrand("Промпт для чат gpt")).toBe("openai");
    expect(detectTaskBrand("Проверить винтед")).toBe("vinted");
    expect(detectTaskBrand("Ответить в вацапе")).toBe("whatsapp");
  });
});

describe("detectTaskBrand: generic words name no brand", () => {
  it.each([
    "Post office",
    "Call dentist",
    "Buy milk",
    "Photo shoot",
    "Write post",
    "Send the invoice",
    "Reels ideas",
    "Check the story",
    "Order lunch",
    "Instance of the server",
    "Выложить пост",
    "Забрать посылку на почте",
    "Инстанс сервера",
    "Амазонка",
  ])("%s", (title) => {
    expect(detectTaskBrand(title)).toBeNull();
  });

  it("is a whole word, never a part of one", () => {
    expect(detectTaskBrand("Instagrammable spots")).toBeNull();
    expect(detectTaskBrand("Mastiktok")).toBeNull();
    expect(detectTaskBrand("Gitlabs")).toBeNull();
    expect(detectTaskBrand("Redditor interview")).toBeNull();
    expect(detectTaskBrand("Notional value")).toBeNull();
  });

  it("is quiet on empty input", () => {
    expect(detectTaskBrand("")).toBeNull();
    expect(detectTaskBrand(null)).toBeNull();
    expect(detectTaskBrand(undefined)).toBeNull();
  });
});

describe("detectTaskBrand: words that are also words", () => {
  it("counts X only as a capital X in a posting phrase", () => {
    expect(detectTaskBrand("Post on X")).toBe("x");
    expect(detectTaskBrand("Post to X")).toBe("x");
    expect(detectTaskBrand("Reply on X.")).toBe("x");
    expect(detectTaskBrand("Post on X and Instagram")).toBe("x");
    expect(detectTaskBrand("X thread about Needt")).toBe("x");
    expect(detectTaskBrand("Project X")).toBeNull();
    expect(detectTaskBrand("Malcolm X book")).toBeNull();
    expect(detectTaskBrand("X-ray appointment")).toBeNull();
    expect(detectTaskBrand("Work on X feature")).toBeNull();
    expect(detectTaskBrand("post on x")).toBeNull();
    expect(detectTaskBrand("Box x 3")).toBeNull();
  });

  it("counts Threads only as the app", () => {
    expect(detectTaskBrand("Threads post about drop")).toBe("threads");
    expect(detectTaskBrand("Post on Threads")).toBe("threads");
    expect(detectTaskBrand("Clean up email threads")).toBeNull();
    expect(detectTaskBrand("Thread the needle")).toBeNull();
  });

  it("counts Zoom only as the meeting app", () => {
    expect(detectTaskBrand("Zoom call with Anna")).toBe("zoom");
    expect(detectTaskBrand("Join on Zoom")).toBe("zoom");
    expect(detectTaskBrand("Zoom lens for the shoot")).toBeNull();
    expect(detectTaskBrand("Zoom in on the photo")).toBeNull();
  });

  it("counts Stripe only next to money words", () => {
    expect(detectTaskBrand("Stripe payout")).toBe("stripe");
    expect(detectTaskBrand("Fix stripe webhook")).toBe("stripe");
    expect(detectTaskBrand("Stripe tee sizes")).toBeNull();
    expect(detectTaskBrand("Striped hoodie photos")).toBeNull();
  });
});

describe("detectTaskBrand: priority", () => {
  it("the first brand named wins", () => {
    expect(detectTaskBrand("Post TikTok to Instagram")).toBe("tiktok");
    expect(detectTaskBrand("Instagram, then TikTok")).toBe("instagram");
    expect(detectTaskBrand("Ask Claude to review the Figma file")).toBe(
      "claude"
    );
  });

  it("a brand is found wherever it stands in the title", () => {
    expect(detectTaskBrand("Weekly review of the Spotify playlist")).toBe(
      "spotify"
    );
  });
});

describe("resolveTaskMark: one mark, in order", () => {
  const project = { color: "#3366ff", icon: null };
  const isCategory = isTaskIconKey;

  it("1. the stored icon wins over the title", () => {
    expect(
      resolveTaskMark({
        title: "Post TikTok",
        icon: "youtube",
        project,
        isCategory,
      })
    ).toEqual({ kind: "brand", id: "youtube", label: "YouTube" });
  });

  it("1. a stored category pick wins over the title and the project", () => {
    expect(
      resolveTaskMark({
        title: "Post TikTok",
        icon: "music",
        project,
        isCategory,
      })
    ).toEqual({ kind: "category", key: "music" });
  });

  it("an unknown or generic stored icon is ignored", () => {
    expect(
      resolveTaskMark({ title: "Post TikTok", icon: "nope", isCategory })
    ).toMatchObject({ kind: "brand", id: "tiktok" });
    expect(
      resolveTaskMark({
        title: "Buy milk",
        icon: "generic",
        project,
        isCategory,
      })
    ).toMatchObject({ kind: "project" });
  });

  it("2. the title's brand wins over the project", () => {
    expect(
      resolveTaskMark({ title: "Post TikTok", icon: null, project, isCategory })
    ).toEqual({ kind: "brand", id: "tiktok", label: "TikTok" });
  });

  it("3. a generic title falls back to the project", () => {
    expect(
      resolveTaskMark({ title: "Post office", icon: null, project, isCategory })
    ).toEqual({ kind: "project", emoji: null, color: "#3366ff" });
    expect(
      resolveTaskMark({
        title: "Call dentist",
        project: { color: null, icon: "🎬" },
      })
    ).toEqual({ kind: "project", emoji: "🎬", color: null });
  });

  it("3. a list that sits in its project shows no project mark", () => {
    expect(
      resolveTaskMark({ title: "Call dentist", project, hideProject: true })
    ).toBeNull();
    // …but a brand still shows there.
    expect(
      resolveTaskMark({ title: "TikTok", project, hideProject: true })
    ).toMatchObject({ kind: "brand", id: "tiktok" });
  });

  it("4. no brand and no project is no mark", () => {
    expect(
      resolveTaskMark({ title: "Call dentist", project: null })
    ).toBeNull();
  });
});

describe("what is stored", () => {
  it("a new task stores the brand its title names", () => {
    expect(iconOnCreate("Post TikTok")).toBe("tiktok");
    expect(iconOnCreate("Post TikTok", null)).toBe("tiktok");
    expect(iconOnCreate("Post TikTok", "")).toBe("tiktok");
  });

  it("a new task keeps the icon it was given", () => {
    expect(iconOnCreate("Post TikTok", "music")).toBe("music");
  });

  it("a new task with no brand stores nothing", () => {
    expect(iconOnCreate("Post office")).toBeNull();
  });

  it("an edit fills an empty icon", () => {
    expect(iconOnTitleEdit({ title: "Post", icon: null }, "Post TikTok")).toBe(
      "tiktok"
    );
  });

  it("an edit follows an icon the title put there", () => {
    const prev = { title: "Post TikTok", icon: "tiktok" };
    expect(iconOnTitleEdit(prev, "Post Instagram")).toBe("instagram");
    expect(iconOnTitleEdit(prev, "Post video")).toBeNull();
    expect(iconOnTitleEdit(prev, "Post TikTok today")).toBeUndefined();
  });

  it("an edit leaves an icon the person set", () => {
    expect(
      iconOnTitleEdit({ title: "Post TikTok", icon: "music" }, "Post Instagram")
    ).toBeUndefined();
    expect(
      iconOnTitleEdit({ title: "Post video", icon: "youtube" }, "Post TikTok")
    ).toBeUndefined();
  });

  it("an edit that writes its own icon is left to the caller", () => {
    const prev = { title: "Post TikTok", icon: "tiktok" };
    expect(iconOnTitleEdit(prev, "Post Instagram", "music")).toBeUndefined();
    // a client echoing the stored icon back is not a choice
    expect(iconOnTitleEdit(prev, "Post Instagram", "tiktok")).toBe("instagram");
  });
});

describe("the dictionary and its marks", () => {
  it("every brand has a mark, and every mark a brand", () => {
    expect([...TASK_BRAND_IDS].sort()).toEqual(Object.keys(TASK_MARKS).sort());
  });

  it("every mark is one path in a box", () => {
    for (const [id, art] of Object.entries(TASK_MARKS)) {
      expect(art.d.length).toBeGreaterThan(20);
      expect(art.box[2]).toBeGreaterThan(0);
      expect(art.box[3]).toBeGreaterThan(0);
      expect(id).toMatch(/^[a-z0-9]+$/);
    }
  });

  it("every brand id fits the column and is not a category key", () => {
    for (const id of TASK_BRAND_IDS) {
      expect(id.length).toBeLessThanOrEqual(32);
      expect(isTaskIconKey(id)).toBe(false);
      expect(isTaskBrandId(id)).toBe(true);
      expect(taskBrandLabel(id).length).toBeGreaterThan(0);
    }
  });

  it("has no brand for Grailed or Depop until there is a real mark", () => {
    expect(detectTaskBrand("List on Grailed")).toBeNull();
    expect(detectTaskBrand("Depop restock")).toBeNull();
  });

  it("a project icon is an emoji or nothing", () => {
    expect(projectEmoji("🎬")).toBe("🎬");
    expect(projectEmoji("list-checks")).toBeNull();
    expect(projectEmoji(null)).toBeNull();
  });
});
