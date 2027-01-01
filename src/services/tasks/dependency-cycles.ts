/*
 * Tasks that wait on each other, round a circle of `dependsOnId`. New ones are
 * refused where a link is set (`checkBlocker`); the ones already stored must
 * not leave every task of the circle without a time.
 */
export interface Link {
  id: string;
  dependsOnId: string | null;
}

/** The ids that stand on a circle. One that only leads into a circle does not. */
export function tasksInCycles(links: readonly Link[]): Set<string> {
  const next = new Map(
    links.flatMap((link) =>
      link.dependsOnId ? [[link.id, link.dependsOnId] as const] : []
    )
  );
  const found = new Set<string>();
  const settled = new Set<string>();
  for (const start of next.keys()) {
    const path: string[] = [];
    const seen = new Map<string, number>();
    let id: string | undefined = start;
    while (id && !settled.has(id) && !seen.has(id)) {
      seen.set(id, path.length);
      path.push(id);
      id = next.get(id);
    }
    // Came back to a step of this walk: everything from there is the circle.
    const from = id ? seen.get(id) : undefined;
    if (from !== undefined) path.slice(from).forEach((x) => found.add(x));
    path.forEach((x) => settled.add(x));
  }
  return found;
}
