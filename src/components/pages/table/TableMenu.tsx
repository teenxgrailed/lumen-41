"use client";

import { type CSSProperties, type ComponentType, Fragment } from "react";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  CalendarDays,
  Check,
  CheckSquare,
  CircleDot,
  Copy,
  Hash,
  Link2,
  Trash2,
  Type,
} from "lucide-react";

import {
  TABLE_COLUMN_TYPES,
  type TableColumnType,
} from "@/lib/pages/table-columns";

import { type TableLimits, canMoveColumn, canMoveRow } from "./table-ops";

export const COLUMN_TYPE_LABELS: Record<TableColumnType, string> = {
  text: "Text",
  number: "Number",
  select: "Label",
  checkbox: "Checkbox",
  date: "Date",
  url: "Link",
};

const TYPE_ICONS: Record<
  TableColumnType,
  ComponentType<{ className?: string }>
> = {
  text: Type,
  number: Hash,
  select: CircleDot,
  checkbox: CheckSquare,
  date: CalendarDays,
  url: Link2,
};

export type MenuCommand =
  | "insertBefore"
  | "insertAfter"
  | "duplicate"
  | "moveBefore"
  | "moveAfter"
  | "delete";

interface Entry {
  command: MenuCommand;
  label: string;
  icon: ComponentType<{ className?: string }>;
  disabled: boolean;
}

/** The commands of a row's or a column's menu, with what is possible now. */
export function menuEntries(
  axis: "row" | "column",
  limits: TableLimits,
  index: number
): Entry[] {
  const row = axis === "row";
  const canMove = row ? canMoveRow : canMoveColumn;
  const first = (row ? limits.headerRow : limits.headerColumn) ? 1 : 0;
  return [
    {
      command: "insertBefore",
      label: row ? "Insert row above" : "Insert column left",
      icon: row ? BetweenHorizontalStart : BetweenVerticalStart,
      disabled: index < first,
    },
    {
      command: "insertAfter",
      label: row ? "Insert row below" : "Insert column right",
      icon: row ? BetweenHorizontalEnd : BetweenVerticalEnd,
      disabled: false,
    },
    {
      command: "duplicate",
      label: row ? "Duplicate row" : "Duplicate column",
      icon: Copy,
      disabled: limits.merged,
    },
    {
      command: "moveBefore",
      label: row ? "Move up" : "Move left",
      icon: row ? ArrowUp : ArrowLeft,
      disabled: !canMove(limits, index, index - 1),
    },
    {
      command: "moveAfter",
      label: row ? "Move down" : "Move right",
      icon: row ? ArrowDown : ArrowRight,
      disabled: !canMove(limits, index, index + 1),
    },
    {
      command: "delete",
      label: row ? "Delete row" : "Delete column",
      icon: Trash2,
      disabled: false,
    },
  ];
}

export function TableMenu({
  axis,
  limits,
  index,
  type,
  anchor,
  container,
  onCommand,
  onType,
  onClose,
  onReturnFocus,
}: {
  axis: "row" | "column";
  limits: TableLimits;
  index: number;
  type: TableColumnType;
  anchor: CSSProperties;
  container?: HTMLElement | null;
  onCommand: (command: MenuCommand) => void;
  onType: (type: TableColumnType) => void;
  onClose: () => void;
  onReturnFocus: () => void;
}) {
  const label = axis === "row" ? "Row options" : "Column options";
  return (
    <DropdownMenu.Root open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenu.Trigger asChild>
        <span
          className="needt-table-anchor"
          style={anchor}
          aria-hidden="true"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container ?? undefined}>
        <DropdownMenu.Content
          className="needt-table-menu needt-overlay-depth needt-overlay-shadow needt-motion-popover"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onReturnFocus();
          }}
        >
          {axis === "column" && (
            <>
              <DropdownMenu.Label className="needt-table-menu-label">
                Column type
              </DropdownMenu.Label>
              <DropdownMenu.RadioGroup
                value={type}
                onValueChange={(value) => onType(value as TableColumnType)}
              >
                {TABLE_COLUMN_TYPES.map((id) => {
                  const Icon = TYPE_ICONS[id];
                  return (
                    <DropdownMenu.RadioItem
                      key={id}
                      value={id}
                      className="needt-table-menu-item"
                    >
                      <Icon className="h-4 w-4" />
                      <span>{COLUMN_TYPE_LABELS[id]}</span>
                      <DropdownMenu.ItemIndicator className="ml-auto">
                        <Check className="h-4 w-4" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  );
                })}
              </DropdownMenu.RadioGroup>
              <DropdownMenu.Separator className="needt-table-menu-line" />
            </>
          )}
          {menuEntries(axis, limits, index).map((entry) => (
            <Fragment key={entry.command}>
              {entry.command === "delete" && (
                <DropdownMenu.Separator className="needt-table-menu-line" />
              )}
              <DropdownMenu.Item
                className="needt-table-menu-item"
                disabled={entry.disabled}
                data-danger={entry.command === "delete" ? "" : undefined}
                onSelect={() => onCommand(entry.command)}
              >
                <entry.icon className="h-4 w-4" />
                <span>{entry.label}</span>
              </DropdownMenu.Item>
            </Fragment>
          ))}
          {limits.merged && (
            <p className="needt-table-menu-note">
              Split merged cells to move or duplicate.
            </p>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
