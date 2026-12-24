import { priceStrings } from "@/lib/needt3/pricing";

import { cardLead, plansChargeLine, renewalFor } from "../ob3-money";

const terms = priceStrings().renewalYearly;

describe("onboarding money words", () => {
  it("promises $0 today only when Creem has free days on the product", () => {
    expect(cardLead(14, "Thu, Jan 7")).toBe(
      "Nothing is charged today. Your first payment is on Thu, Jan 7."
    );
    expect(cardLead(0, "")).toBe("Your card is charged today.");
    expect(cardLead(null, "")).not.toMatch(/nothing is charged|first payment/i);
  });

  it("never says nothing is charged when a product charges at checkout", () => {
    expect(plansChargeLine({ month: 0, year: 14 })).toContain(
      "charged at checkout"
    );
    expect(plansChargeLine({ month: null, year: 14 })).toContain(
      "Checkout shows what you pay today"
    );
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
