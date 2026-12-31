import DOMPurify from "isomorphic-dompurify";

export interface SanitizedMailBody {
  html: string;
  hasRemoteImages: boolean;
}

/** An image the message carries itself; everything else would be loaded. */
const INLINE_IMAGE = /^\s*(?:data|cid|blob):/i;

/**
 * A mail body that is safe to put in the page: no active content, and no
 * image loaded from outside the message (`data-remote-src` keeps the address).
 *
 * Images are blocked on the parsed tree, not in the text: what this returns is
 * serialized once, by the DOM, and nothing may edit the string after that.
 */
export function sanitizeMailHtml(input: string): SanitizedMailBody {
  const body = DOMPurify.sanitize(input, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "video", "audio"],
    FORBID_ATTR: ["style", "srcset", "background"],
    RETURN_DOM: true,
    // The <body> it built; the types only say Node. Null when the message has
    // none, as with a <frameset>.
  }) as HTMLElement | null;
  if (!body) return { html: "", hasRemoteImages: false };
  for (const image of body.querySelectorAll("img[src]")) {
    const source = image.getAttribute("src") ?? "";
    if (INLINE_IMAGE.test(source)) continue;
    image.removeAttribute("src");
    image.setAttribute("data-remote-src", source);
    if (!image.hasAttribute("alt")) {
      image.setAttribute("alt", "Remote image blocked");
    }
  }
  return {
    html: body.innerHTML,
    hasRemoteImages: body.querySelector("img[data-remote-src]") !== null,
  };
}
