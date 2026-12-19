/**
 * Project cover helper: a square centre crop, re-encoded in the browser before
 * the upload (`PUT /api/projects/[id]/cover`, JPEG/PNG/WebP, 1 MB). Redrawing
 * the picture on a canvas drops the camera's metadata (GPS, device) for free.
 */

/** Smallest source side we accept: a cover is drawn up to 96 px on a 2x screen. */
export const COVER_MIN_SIDE = 256;
/** The longest side we send; a 512 px square is sharp at every size we draw. */
export const COVER_OUTPUT_SIDE = 512;
/** The server's limit for one cover. */
export const COVER_MAX_BYTES = 1_000_000;

export interface CoverCrop {
  /** Source rectangle, in source pixels. */
  sx: number;
  sy: number;
  side: number;
  /** Output square, in pixels (never upscaled past the source). */
  out: number;
}

export class CoverTooSmallError extends Error {
  constructor() {
    super(`Pick a picture at least ${COVER_MIN_SIDE} px on each side.`);
    this.name = "CoverTooSmallError";
  }
}

/**
 * The largest centred square of a `width` x `height` picture, and the side to
 * draw it at. Throws `CoverTooSmallError` when either side is under the
 * minimum, so a blurry cover is never saved.
 */
export function coverCrop(
  width: number,
  height: number,
  output: number = COVER_OUTPUT_SIDE
): CoverCrop {
  if (Math.min(width, height) < COVER_MIN_SIDE) throw new CoverTooSmallError();
  const side = Math.floor(Math.min(width, height));
  return {
    sx: Math.floor((width - side) / 2),
    sy: Math.floor((height - side) / 2),
    side,
    out: Math.min(output, side),
  };
}

function toBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  );
}

/**
 * Crops `file` to a square and returns a JPEG of at most `COVER_MAX_BYTES`
 * (lighter quality steps until it fits). Rejects with `CoverTooSmallError`, or
 * with an `Error` when the browser cannot read the picture.
 */
export async function cropCover(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("That file is not a picture we can read.");
  try {
    const { sx, sy, side, out } = coverCrop(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("Could not prepare the picture.");
    // JPEG has no alpha: a transparent PNG sits on white, not on black.
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, out, out);
    g.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
    let blob: Blob | null = null;
    for (const quality of [0.88, 0.78, 0.68, 0.55]) {
      blob = await toBlob(canvas, quality);
      if (blob && blob.size <= COVER_MAX_BYTES) return blob;
    }
    if (!blob) throw new Error("Could not prepare the picture.");
    return blob;
  } finally {
    bitmap.close();
  }
}
