import { SafeFetchError, safeDownload } from "@/services/imports/safe-fetch";
import type { Prisma } from "@prisma/client";

/**
 * Project cover image (openspec add-day-focus-project, project-cover). One
 * image per project, JPEG/PNG/WebP up to 1 MB, checked by content. Bytes live
 * in `ProjectCover`; `Project.coverUrl` is a same-origin path with a version so
 * a replaced image busts every cache.
 */

export const COVER_MAX_BYTES = 1024 * 1024;
export const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type CoverType = (typeof COVER_TYPES)[number];

export class CoverError extends Error {
  constructor(
    readonly code: "invalid_image" | "too_large" | "fetch_failed",
    message: string
  ) {
    super(message);
    this.name = "CoverError";
  }
}

/** The image type from its first bytes (not the name or declared type). */
export function sniffCoverType(bytes: Uint8Array): CoverType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

/** The type of a valid cover, or a CoverError (size first, then content). */
export function validateCover(bytes: Uint8Array): CoverType {
  if (bytes.length > COVER_MAX_BYTES) {
    throw new CoverError("too_large", "A cover must be 1 MB or smaller");
  }
  const type = sniffCoverType(bytes);
  if (!type) {
    throw new CoverError(
      "invalid_image",
      "A cover must be a JPEG, PNG or WebP image"
    );
  }
  return type;
}

export const coverPath = (projectId: string, version: number) =>
  `/api/projects/${projectId}/cover?v=${version}`;

type Tx = Prisma.TransactionClient;

/** Stores the bytes (replacing any cover, version + 1) and sets coverUrl. */
export async function writeCover(
  tx: Tx,
  projectId: string,
  bytes: Uint8Array
): Promise<{ coverUrl: string; version: number }> {
  const mimeType = validateCover(bytes);
  const data = Buffer.from(bytes);
  const existing = await tx.projectCover.findUnique({
    where: { projectId },
    select: { version: true },
  });
  const version = (existing?.version ?? 0) + 1;
  await tx.projectCover.upsert({
    where: { projectId },
    create: { projectId, mimeType, size: data.length, bytes: data, version },
    update: { mimeType, size: data.length, bytes: data, version },
  });
  const coverUrl = coverPath(projectId, version);
  await tx.project.update({ where: { id: projectId }, data: { coverUrl } });
  return { coverUrl, version };
}

/** Deletes the bytes and clears coverUrl. */
export async function clearCover(tx: Tx, projectId: string): Promise<void> {
  await tx.projectCover.deleteMany({ where: { projectId } });
  await tx.project.update({
    where: { id: projectId },
    data: { coverUrl: null },
  });
}

/** The current cover bytes as base64 (for undo), or null. */
export async function coverSnapshot(
  tx: Tx,
  projectId: string
): Promise<string | null> {
  const row = await tx.projectCover.findUnique({
    where: { projectId },
    select: { bytes: true },
  });
  return row ? Buffer.from(row.bytes).toString("base64") : null;
}

/**
 * Downloads a cover from a public https URL once (guarded fetch: public hosts
 * only, redirects re-checked, size limit, short timeout). The URL is never
 * stored.
 */
export async function downloadCover(
  url: string,
  download: typeof safeDownload = safeDownload
): Promise<Uint8Array> {
  try {
    const file = await download(url, {
      maxBytes: COVER_MAX_BYTES,
      timeoutMs: 10_000,
    });
    validateCover(file.bytes);
    return file.bytes;
  } catch (error) {
    if (error instanceof CoverError) throw error;
    if (error instanceof SafeFetchError) {
      throw new CoverError(
        error.code === "too_large" ? "too_large" : "fetch_failed",
        error.code === "too_large"
          ? "A cover must be 1 MB or smaller"
          : "The image could not be fetched from that address"
      );
    }
    throw error;
  }
}
