import { NextRequest } from "next/server";

import { GET as getDetail } from "@/app/api/pages/[id]/route";
import { GET as getList } from "@/app/api/pages/route";
import {
  getPage,
  listPages,
  markPageViewed,
} from "@/services/pages/page-service";
import { PageAccessRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { resolvePageAccess } from "@/lib/auth/page-auth";
import { PAGE_LIST_SORTS } from "@/lib/pages/list-sort";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/auth/page-auth", () => ({ resolvePageAccess: jest.fn() }));
jest.mock("@/services/pages/page-service", () => ({
  listPages: jest.fn(),
  createPage: jest.fn(),
  getPage: jest.fn(),
  markPageViewed: jest.fn(),
  updatePage: jest.fn(),
  deletePageForever: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

async function list(query = "") {
  const response = await getList(
    new NextRequest(`http://localhost/api/pages${query}`)
  );
  if (!response) throw new Error("no response");
  return response;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(authenticateRequest)
    .mockResolvedValue({ userId: "user-1", workspace: undefined } as never);
  jest.mocked(listPages).mockResolvedValue([] as never);
});

describe("GET /api/pages sort", () => {
  it("passes no sort when the param is absent, so today's order stays", async () => {
    await list();
    expect(listPages).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sort: undefined, dir: undefined })
    );
  });

  it.each(PAGE_LIST_SORTS)("accepts sort=%s", async (sort) => {
    const response = await list(`?sort=${sort}&dir=asc`);
    expect(response.status).toBe(200);
    expect(listPages).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sort, dir: "asc" })
    );
  });

  it("keeps favorites=true as the pinned filter next to a sort", async () => {
    await list("?favorites=true&sort=title");
    expect(listPages).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ favorites: true, sort: "title" })
    );
  });

  it("answers 400 for an unknown sort or dir", async () => {
    expect((await list("?sort=random")).status).toBe(400);
    expect((await list("?dir=sideways")).status).toBe(400);
    expect(listPages).not.toHaveBeenCalled();
  });
});

describe("GET /api/pages/[id] last viewed", () => {
  async function detail() {
    const response = await getDetail(
      new NextRequest("http://localhost/api/pages/page-1"),
      { params: Promise.resolve({ id: "page-1" }) }
    );
    if (!response) throw new Error("no response");
    return response;
  }

  beforeEach(() => {
    jest
      .mocked(resolvePageAccess)
      .mockResolvedValue({ pageId: "page-1", role: PageAccessRole.EDITOR });
    jest.mocked(getPage).mockResolvedValue({ id: "page-1" } as never);
    jest.mocked(markPageViewed).mockResolvedValue(undefined);
  });

  it("records the caller's view and returns the page", async () => {
    const response = await detail();
    expect(response.status).toBe(200);
    expect(markPageViewed).toHaveBeenCalledWith("user-1", "page-1");
  });

  it("records no view for a page the caller cannot open", async () => {
    jest.mocked(resolvePageAccess).mockResolvedValue(null);
    expect((await detail()).status).toBe(403);
    jest.mocked(resolvePageAccess).mockResolvedValue({
      pageId: "page-1",
      role: PageAccessRole.EDITOR,
    });
    jest.mocked(getPage).mockResolvedValue(null);
    expect((await detail()).status).toBe(404);
    expect(markPageViewed).not.toHaveBeenCalled();
  });
});
