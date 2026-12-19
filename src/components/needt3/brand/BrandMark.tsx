import { TASK_MARKS, type TaskMarkId } from "./task-marks";

/**
 * A brand's mark in ONE colour, the colour of the text around it
 * (`currentColor`): no tile, no brand colour, nothing that can shift a layout.
 * For a row that must be read at a glance; Connections' coloured tiles are
 * `BrandIcon`. Decorative: the name is beside it, or in `title`.
 */
export function BrandMark({
  id,
  size = 16,
  title,
}: {
  id: TaskMarkId;
  size?: number;
  title?: string;
}) {
  const art = TASK_MARKS[id];
  return (
    <svg
      width={size}
      height={size}
      viewBox={art.box.join(" ")}
      fill="currentColor"
      focusable="false"
      {...(title
        ? { role: "img", "aria-label": title }
        : { "aria-hidden": true })}
      style={{ display: "block" }}
    >
      <path d={art.d} />
    </svg>
  );
}
