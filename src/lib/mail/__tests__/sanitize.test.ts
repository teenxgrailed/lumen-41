import { JSDOM } from "jsdom";

import { sanitizeMailHtml } from "@/lib/mail/sanitize";

/** The body as the browser builds it from the returned markup. */
const rendered = (html: string) =>
  new JSDOM(`<main>${html}</main>`).window.document.querySelector("main")!;

/** Sanitized before it is stored and again on read, as the route does. */
const shown = (input: string) =>
  sanitizeMailHtml(sanitizeMailHtml(input).html).html;

describe("mail HTML sanitization", () => {
  test("removes active content and blocks remote images", () => {
    const result = sanitizeMailHtml(
      '<script>alert(1)</script><p onclick="alert(2)">Hello</p><img src="https://tracker.example/pixel.png">'
    );
    expect(result.html).not.toContain("<script");
    expect(result.html).not.toContain("onclick");
    expect(result.html).not.toMatch(/<img[^>]+\ssrc=/);
    expect(result.html).toContain(
      'data-remote-src="https://tracker.example/pixel.png"'
    );
    expect(result.hasRemoteImages).toBe(true);
  });

  test.each([
    ["a > b"],
    ["<b>bold</b>"],
    ["it's <img src=https://two.example/b.png alt='c > d'> text"],
  ])("keeps the image description %j as text", (alt) => {
    const image = new JSDOM("").window.document.createElement("img");
    image.src = "https://one.example/a.png";
    image.alt = alt;

    const body = rendered(shown(`<p>Hi</p>${image.outerHTML}<p>Bye</p>`));

    expect(body.querySelectorAll("*")).toHaveLength(3);
    expect(body.textContent).toBe("HiBye");
    const kept = body.querySelector("img")!;
    expect(kept.getAttribute("alt")).toBe(alt);
    expect(kept.hasAttribute("src")).toBe(false);
    expect(kept.dataset.remoteSrc).toBe("https://one.example/a.png");
  });

  test("describes a blocked image that has no description", () => {
    const image = rendered(shown('<img src="https://one.example/a.png">'));
    expect(image.querySelector("img")!.alt).toBe("Remote image blocked");
  });

  test("blocks every image that is not in the message itself", () => {
    const inline = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    const body = rendered(
      shown(
        `<img src=https://one.example/a.png><img src="//two.example/b.png"><img src="/c.png"><table background="https://three.example/d.png"><tr><td>x</td></tr></table><img src="${inline}">`
      )
    );
    expect(
      [...body.querySelectorAll("img[src]")].map((i) => i.getAttribute("src"))
    ).toEqual([inline]);
    expect(body.querySelector("[background]")).toBeNull();
  });

  test("blocks an image whatever its other attributes say", () => {
    const image = rendered(
      shown(
        `<img title="src='https://one.example/a'" src="https://two.example/b">`
      )
    ).querySelector("img")!;
    expect(image.hasAttribute("src")).toBe(false);
    expect(image.dataset.remoteSrc).toBe("https://two.example/b");
  });

  test.each(["", "<frameset></frameset>"])(
    "shows nothing for a message without a body: %j",
    (input) => {
      expect(sanitizeMailHtml(input)).toEqual({
        html: "",
        hasRemoteImages: false,
      });
    }
  );

  test("says when nothing was blocked", () => {
    expect(sanitizeMailHtml("<p>Hello</p>")).toEqual({
      html: "<p>Hello</p>",
      hasRemoteImages: false,
    });
  });
});
