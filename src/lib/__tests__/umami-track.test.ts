import { trackAccountEvent } from "../umami";

const track = jest.fn();

beforeEach(() => {
  track.mockReset();
  (global as unknown as { window: unknown }).window = { umami: { track } };
});

afterAll(() => {
  delete (global as unknown as { window?: unknown }).window;
});

describe("trackAccountEvent", () => {
  it("sends by default, once the settings are loaded", () => {
    trackAccountEvent({}, "icon_selected", { id: "a" });
    expect(track).toHaveBeenCalledWith("icon_selected", { id: "a" });
  });

  it("sends nothing when the account turned sharing off", () => {
    trackAccountEvent({ usage: false }, "icon_picker_open");
    expect(track).not.toHaveBeenCalled();
  });

  it("sends nothing while the preference has not been read", () => {
    trackAccountEvent(undefined, "icon_picker_open");
    expect(track).not.toHaveBeenCalled();
  });
});
