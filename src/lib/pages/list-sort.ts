/** The orders `GET /api/pages?sort=` and needt_list (pages) accept. */
export const PAGE_LIST_SORTS = [
  "updated",
  "created",
  "title",
  "viewed",
  "manual",
] as const;
export type PageListSort = (typeof PAGE_LIST_SORTS)[number];

/** The direction each sort uses when `dir` is not given. */
export const DEFAULT_PAGE_SORT_DIR: Record<PageListSort, "asc" | "desc"> = {
  updated: "desc",
  created: "desc",
  viewed: "desc",
  title: "asc",
  manual: "asc",
};
