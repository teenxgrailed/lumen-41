/* Signed in on use.needt.app: the sign-in buttons become a way into the app.
   The header button turns into the person's avatar, every other one reads
   "Open Needt". Signed out, slow, blocked or broken: the page stays as it is. */
(() => {
  "use strict";
  const APP = "https://use.needt.app";
  const ENDPOINT = APP + "/api/public-session";
  const TIMEOUT_MS = 4000;
  const SIGN_IN = 'a[href^="https://use.needt.app/auth/signin"]';
  const CSS =
    ".nav-me{position:relative;display:grid;place-items:center;flex:none;width:46px;height:46px;border-radius:50%;overflow:hidden;" +
    "background:#1a1c1e;color:#fff;font-size:17px;font-weight:600;line-height:1;text-decoration:none}" +
    "body.is-night .nav-me{background:#fff;color:#111214}" +
    ".nav-me img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}" +
    "@media (max-width:860px){.nav-me{width:38px;height:38px;font-size:15px}}";

  function toAvatar(a, me) {
    a.className = "nav-me";
    a.setAttribute("aria-label", "Open Needt");
    a.setAttribute("title", "Open Needt");
    a.textContent = me.initial;
    if (!me.image) return;
    /* The initial stays underneath: a photo that fails to load just leaves. */
    const img = document.createElement("img");
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => img.remove();
    img.src = me.image;
    a.appendChild(img);
  }

  /* Only the words change; an arrow next to them stays. */
  function relabel(a) {
    const words = [...a.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (!words) return;
    words.textContent = a.childNodes.length > 1 ? "Open Needt " : "Open Needt";
  }

  function show(me) {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    document.querySelectorAll(SIGN_IN).forEach((a) => {
      /* No longer a sign-up link: a click must not count as one. */
      a.removeAttribute("data-cta");
      a.classList.remove("js-signup", "js-trial");
      a.setAttribute("href", APP);
      if (a.closest(".nav-right")) toAvatar(a, me);
      else relabel(a);
    });
  }

  async function check() {
    let me;
    try {
      const response = await fetch(ENDPOINT, {
        credentials: "include",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return;
      me = await response.json();
    } catch (_) {
      return;
    }
    if (me && me.signedIn === true) show(me);
  }

  if (document.readyState === "complete") check();
  else window.addEventListener("load", check, { once: true });
})();
