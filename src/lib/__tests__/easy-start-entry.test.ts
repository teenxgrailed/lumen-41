import {
  FALLBACK_ENTRY_MAX,
  LEGACY_FALLBACK_ENTRY,
  displayEntry,
  fallbackEntryFor,
} from "@/lib/easy-start-entry";

describe("fallbackEntryFor", () => {
  it.each([
    ["Send the invoice to Anna", "Write the first line"],
    ["Write the launch post", "Write the first line"],
    ["Reply to the landlord", "Write the first line"],
    ["Post the update", "Write the first line"],
    ["Fix the leaking tap", "List what is broken"],
    ["Repair the bike", "List what is broken"],
    ["Order new shoes", "Open the shop page and pick it"],
    ["Buy a charger", "Open the shop page and pick it"],
    ["Decide on the venue", "Write the two options down"],
    ["Choose a font", "Write the two options down"],
    ["Call the bank", "Find the number and dial"],
    ["Ask Tom about the key", "Find the number and dial"],
    ["Apply for the permit", "Open the first application"],
    ["Request a refund", "Open the form"],
    ["Book the dentist", "Open the form"],
    ["Learn the German cases", "Open it and read one page"],
    ["Read the contract", "Open it and read one page"],
    ["Study for B1", "Open it and read one page"],
    ["Clean the desk", "Clear one surface"],
    ["Tidy the studio", "Clear one surface"],
  ])("%s -> %s", (title, step) => {
    expect(fallbackEntryFor(title)).toBe(step);
  });

  it("the verb is matched case-insensitively and past punctuation", () => {
    expect(fallbackEntryFor("  CALL: the bank")).toBe(
      "Find the number and dial"
    );
  });

  it("otherwise quotes the title, shortened at a word", () => {
    expect(fallbackEntryFor("Plan the offsite")).toBe(
      "Open Plan the offsite and do 10 minutes"
    );
    const long = fallbackEntryFor(
      "Prepare the quarterly numbers for the accountant"
    );
    expect(long).toBe("Open Prepare the quarterly…" + " and do 10 minutes");
    expect(long.length).toBeLessThanOrEqual(FALLBACK_ENTRY_MAX);
  });

  it("is never empty and never longer than 60 characters", () => {
    expect(fallbackEntryFor("")).toBe("Open it and do 10 minutes");
    expect(fallbackEntryFor(null)).toBe("Open it and do 10 minutes");
    const noSpaces = fallbackEntryFor("x".repeat(200));
    expect(noSpaces.length).toBeLessThanOrEqual(FALLBACK_ENTRY_MAX);
    expect(
      fallbackEntryFor("Подготовить отчёт для бухгалтера").length
    ).toBeLessThanOrEqual(FALLBACK_ENTRY_MAX);
  });
});

describe("displayEntry", () => {
  it("keeps a real entry and says none for empty", () => {
    expect(displayEntry(" Open the tax site ", "Prepare tax return")).toBe(
      "Open the tax site"
    );
    expect(displayEntry("", "x")).toBeNull();
    expect(displayEntry(null, "x")).toBeNull();
  });

  it("shows the generated line for the old generic sentence, never the sentence", () => {
    expect(displayEntry(LEGACY_FALLBACK_ENTRY, "Call the bank")).toBe(
      "Find the number and dial"
    );
    expect(displayEntry(`${LEGACY_FALLBACK_ENTRY} `, "Plan the offsite")).toBe(
      "Open Plan the offsite and do 10 minutes"
    );
  });
});
