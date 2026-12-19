import {
  COVER_MIN_SIDE,
  COVER_OUTPUT_SIDE,
  CoverTooSmallError,
  coverCrop,
} from "../crop-cover";

describe("coverCrop", () => {
  it("takes the centred square of a landscape picture", () => {
    expect(coverCrop(2000, 1000)).toEqual({
      sx: 500,
      sy: 0,
      side: 1000,
      out: COVER_OUTPUT_SIDE,
    });
  });

  it("takes the centred square of a portrait picture", () => {
    expect(coverCrop(600, 900)).toEqual({
      sx: 0,
      sy: 150,
      side: 600,
      out: COVER_OUTPUT_SIDE,
    });
  });

  it("never draws bigger than the source", () => {
    expect(coverCrop(300, 400).out).toBe(300);
    expect(coverCrop(COVER_MIN_SIDE, COVER_MIN_SIDE).out).toBe(COVER_MIN_SIDE);
  });

  it("refuses a picture under the minimum on either side", () => {
    expect(() => coverCrop(COVER_MIN_SIDE - 1, 2000)).toThrow(
      CoverTooSmallError
    );
    expect(() => coverCrop(2000, 100)).toThrow(/at least 256/);
  });
});
