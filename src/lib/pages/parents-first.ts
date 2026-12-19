/**
 * `ids` with every page after its ancestors that are in the same batch;
 * otherwise in the order given. `rows` are the pages' parent links.
 */
export function parentsFirst(
  rows: readonly { id: string; parentId: string | null }[],
  ids: readonly string[]
): string[] {
  const parent = new Map(rows.map((r) => [r.id, r.parentId] as const));
  const inBatch = new Set(ids);
  const depth = (id: string) => {
    let d = 0;
    const seen = new Set<string>([id]);
    let cursor = parent.get(id) ?? null;
    while (cursor && !seen.has(cursor)) {
      if (inBatch.has(cursor)) d += 1;
      seen.add(cursor);
      cursor = parent.get(cursor) ?? null;
    }
    return d;
  };
  return ids
    .map((id, i) => ({ id, i, d: depth(id) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.id);
}
