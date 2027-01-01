import { getBookingConfirmationTemplate } from "../notifications";

const mail = (timeZone?: string) =>
  getBookingConfirmationTemplate({
    title: "Intro call",
    startIso: "2027-01-04T09:00:00.000Z",
    cancelUrl: "https://use.needt.app/book/cancel/x",
    timeZone,
  }).text;

describe("booking confirmation time", () => {
  it("is on the guest's clock, with the zone named", () => {
    expect(mail("Asia/Tokyo")).toContain("18:00");
    expect(mail("Asia/Tokyo")).toContain("(Asia/Tokyo)");
  });

  it("stays UTC without a zone, or with one nobody knows", () => {
    expect(mail()).toContain("09:00 UTC");
    expect(mail("Nowhere/City")).toContain("09:00 UTC");
  });
});
