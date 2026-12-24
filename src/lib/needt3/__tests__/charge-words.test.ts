import { priceStrings } from "@/lib/needt3/pricing";

import {
  cardLead,
  paidSubFor,
  plansChargeLine,
  renewalFor,
  whenCharged,
} from "../charge-words";

const terms = priceStrings().renewalYearly;

describe("charge words", () => {
  it("promises $0 today only when Creem has free days on the product", () => {
    expect(cardLead(14, "Thu, Jan 7")).toBe(
      "Nothing is charged today. Your first payment is on Thu, Jan 7."
    );
    expect(cardLead(0, "")).toBe("Your card is charged today.");
    expect(cardLead(null, "")).not.toMatch(/nothing is charged|first payment/i);
  });

  it("says when the chosen Pro interval is charged, or nothing if unknown", () => {
    expect(plansChargeLine("pro", 14, "Thu, Jan 7")).toBe(
      "14 free days from checkout, first charge on Thu, Jan 7."
    );
    expect(plansChargeLine("pro", 0, "")).toBe("Pro is charged at checkout.");
    expect(plansChargeLine("pro", null, "")).toBe(
      "Checkout shows what you pay today."
    );
  });

  it("never promises free days or no charge for Lifetime", () => {
    for (const days of [14, 0, null]) {
      expect(plansChargeLine("life", days, "Thu, Jan 7")).toBe(
        "Lifetime is charged at checkout."
      );
    }
  });

  it("says the gift days are not added when the card is charged at once", () => {
    expect(plansChargeLine("pro", 0, "", true)).toBe(
      "Pro is charged today. Your gift days are not added on top."
    );
    expect(cardLead(0, "", true)).toBe(
      "Your card is charged today. Your gift days are not added on top."
    );
    expect(cardLead(14, "Thu, Jan 7", true)).not.toContain("gift");
  });

  it("names free days under a checkout button only when Creem has them", () => {
    expect(paidSubFor(7)).toBe("7 free days, then paid by card");
    expect(paidSubFor(0)).toBe("Paid by card at checkout");
    expect(paidSubFor(null)).not.toMatch(/free|paid/i);
  });

  it("tells Settings when each interval is charged, or nothing", () => {
    expect(whenCharged({ month: 0, year: 0 })).toBe(
      "Pro is charged at checkout."
    );
    expect(whenCharged({ month: 0, year: 14 })).toBe(
      "Monthly is charged at checkout. Yearly has 14 free days before the first charge."
    );
    expect(whenCharged({ month: null, year: 14 })).toBe("");
  });

  it("makes the renewal terms match the product", () => {
    expect(renewalFor(terms, 0, "")).toContain("charged at checkout");
    expect(renewalFor(terms, 14, "Thu, Jan 7")).toContain(
      "first charged on Thu, Jan 7"
    );
    const unknown = renewalFor(terms, null, "");
    expect(unknown).not.toContain("charged at checkout");
    expect(unknown).toContain("Renews automatically every year");
  });
});
