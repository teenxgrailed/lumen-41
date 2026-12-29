import { expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { createV3User, signInAs } from "./helpers/v3-user";

// TEMPORARY, copied into a checkout of main by the temporary workflow: does a
// page that ends in a table open with the table bar there, before PR 919?
test.use({ viewport: { width: 1440, height: 900 } });

test("main: the table bar on a freshly opened page", async ({ page }) => {
  const user = await createV3User("bar-main");
  await signInAs(page, user);
  const doc = await prisma.page.create({
    data: {
      userId: user.id,
      workspaceId: user.workspaceId,
      title: "Ends in a table",
      isPrivate: false,
    },
  });
  const cell = (type: string, text: string) => ({
    type,
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const nodes = [
    { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
    {
      type: "table",
      content: [
        { type: "tableRow", content: [cell("tableHeader", "Item")] },
        { type: "tableRow", content: [cell("tableCell", "Jacket")] },
      ],
    },
  ];
  for (const [index, node] of nodes.entries()) {
    const id = `${doc.id}-b${index}`;
    await prisma.pageBlock.create({
      data: {
        id,
        pageId: doc.id,
        type: node.type === "table" ? "TABLE" : "PARAGRAPH",
        position: (index + 1) * 1024,
        content: { json: { ...node, attrs: { blockId: id } } },
      },
    });
  }
  await page.goto(`/pages/${doc.id}`);
  await expect(page.locator(".needt-page-editor")).toContainText("Intro", {
    timeout: 60_000,
  });
  await page.waitForTimeout(2_000);
  const bar = await page
    .getByRole("toolbar", { name: "Table actions" })
    .isVisible();
  console.log(`MAIN bar visible on open: ${bar}`);
  await page.screenshot({ path: "main-bar-on-open.png" });
});
