/**
 * Column types live on the first row, so they have to stay there when that row
 * changes: a row inserted above it, the row deleted or replaced, cells pasted
 * over it. After a change made in this editor, the types each column had are
 * put back on whatever the first row is now.
 *
 * Changes from a collaborator, from undo and redo, and commands that write the
 * types themselves (`TYPES_META`) are left alone.
 */
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";

import {
  type ColumnAttrs,
  TYPES_META,
  columnAttrs,
  isTable,
  writeColumnAttrs,
} from "./table-model";

/** The meta keys of y-prosemirror's sync and prosemirror-history. */
const NOT_OURS = [TYPES_META, "y-sync$", "history$"];

/** Where `pos..end` lands after the steps, or null when it was replaced. */
function follow(
  transactions: readonly Transaction[],
  pos: number,
  end: number
): number | null {
  let from = pos;
  let to = end;
  for (const transaction of transactions) {
    for (const map of transaction.mapping.maps) {
      let replaced = false;
      map.forEach((oldStart, oldEnd) => {
        if (oldStart <= from && oldEnd >= to) replaced = true;
      });
      if (replaced) return null;
      from = map.map(from, 1);
      to = map.map(to, -1);
    }
  }
  return from;
}

export const keepColumnTypesKey = new PluginKey("needtKeepColumnTypes");

export function keepColumnTypes() {
  return new Plugin({
    key: keepColumnTypesKey,
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      if (transactions.some((tr) => NOT_OURS.some((key) => tr.getMeta(key)))) {
        return null;
      }
      const result = newState.tr;
      let changed = false;
      oldState.doc.descendants((table, pos) => {
        if (!isTable(table)) return !table.isTextblock;
        const before = columnAttrs(table);
        if (!before.some((column) => column.colType)) return true;
        const now = follow(transactions, pos, pos + table.nodeSize);
        if (now === null) return true;
        const next = newState.doc.nodeAt(now);
        if (!next || !isTable(next)) return true;
        const width = TableMap.get(next).width;
        let columns: ColumnAttrs[] = before;
        if (width !== before.length) {
          // Added or removed columns: the cells carry their own types. Only a
          // cell that was written over (a wider paste) needs its type back.
          if (width < before.length) return true;
          const oldMap = TableMap.get(table);
          const newMap = TableMap.get(next);
          columns = columnAttrs(next);
          before.forEach((column, index) => {
            if (!column.colType) return;
            let at = pos + 1 + oldMap.map[index];
            let written = false;
            for (const transaction of transactions) {
              const mapped = transaction.mapping.mapResult(at, 1);
              written ||= mapped.deletedAfter;
              at = mapped.pos;
            }
            if (!written) return;
            for (let c = 0; c < newMap.width; c += 1) {
              if (now + 1 + newMap.map[c] === at && !columns[c].colType) {
                columns[c] = column;
              }
            }
          });
        }
        const target = result.mapping.map(now);
        if (writeColumnAttrs(result, target, columns)) changed = true;
        return true;
      });
      return changed ? result : null;
    },
  });
}
