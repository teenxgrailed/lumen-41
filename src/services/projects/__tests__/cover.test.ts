import { SafeFetchError } from "@/services/imports/safe-fetch";

import {
  COVER_MAX_BYTES,
  CoverError,
  coverPath,
  downloadCover,
  sniffCoverType,
  validateCover,
} from "../cover";

jest.mock("@/services/imports/safe-fetch", () => {
  class SafeFetchError extends Error {
    constructor(
      readonly code: string,
      message: string
    ) {
      super(message);
    }
  }
  return { SafeFetchError, safeDownload: jest.fn() };
});

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,
]);
const webp = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50,
]);
const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]);
const svg = new TextEncoder().encode(
  "<svg xmlns='http://www.w3.org/2000/svg'/>"
);

describe("cover validation", () => {
  it("reads JPEG, PNG and WebP by their first bytes", () => {
    expect(sniffCoverType(jpeg)).toBe("image/jpeg");
    expect(sniffCoverType(png)).toBe("image/png");
    expect(sniffCoverType(webp)).toBe("image/webp");
  });

  it("refuses GIF, SVG, text and empty bytes whatever they are called", () => {
    for (const bytes of [
      gif,
      svg,
      new Uint8Array(),
      Uint8Array.from([1, 2, 3]),
    ]) {
      expect(sniffCoverType(bytes)).toBeNull();
      expect(() => validateCover(bytes)).toThrow(CoverError);
    }
  });

  it("refuses more than 1 MB, first by size", () => {
    const big = new Uint8Array(COVER_MAX_BYTES + 1);
    big.set(jpeg);
    try {
      validateCover(big);
      throw new Error("expected a refusal");
    } catch (error) {
      expect((error as CoverError).code).toBe("too_large");
    }
    const edge = new Uint8Array(COVER_MAX_BYTES);
    edge.set(jpeg);
    expect(validateCover(edge)).toBe("image/jpeg");
  });

  it("versions the path so a replaced cover busts the cache", () => {
    expect(coverPath("p1", 3)).toBe("/api/projects/p1/cover?v=3");
  });
});

describe("downloadCover", () => {
  it("returns checked bytes", async () => {
    const download = jest.fn().mockResolvedValue({ bytes: Buffer.from(png) });
    const bytes = await downloadCover("https://example.com/a.png", download);
    expect(Buffer.from(bytes)).toEqual(Buffer.from(png));
    expect(download).toHaveBeenCalledWith("https://example.com/a.png", {
      maxBytes: COVER_MAX_BYTES,
      timeoutMs: 10_000,
    });
  });

  it("refuses a download that is not an image, even when the server says so", async () => {
    const download = jest.fn().mockResolvedValue({ bytes: Buffer.from(svg) });
    await expect(
      downloadCover("https://example.com/a.png", download)
    ).rejects.toMatchObject({
      code: "invalid_image",
    });
  });

  it("turns a blocked host or an oversize body into a cover error", async () => {
    const blocked = jest
      .fn()
      .mockRejectedValue(
        new (SafeFetchError as never as new (c: string, m: string) => Error)(
          "blocked_url",
          "no"
        )
      );
    await expect(
      downloadCover("https://10.0.0.1/a.png", blocked)
    ).rejects.toMatchObject({
      code: "fetch_failed",
    });
    const large = jest
      .fn()
      .mockRejectedValue(
        new (SafeFetchError as never as new (c: string, m: string) => Error)(
          "too_large",
          "big"
        )
      );
    await expect(
      downloadCover("https://example.com/a.png", large)
    ).rejects.toMatchObject({
      code: "too_large",
    });
  });
});
