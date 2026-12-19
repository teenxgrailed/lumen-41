"use client";

/* The page the Telegram bot's menu button opens. Telegram puts the signed
   initData in the address fragment (#tgWebAppData=…); the page trades it for a
   session of the Needt account that chat is linked to and moves on to Today.
   Not linked, or anything else wrong: the normal sign-in. */
import * as React from "react";

import {
  TELEGRAM_WEBAPP_HEADER,
  initDataFromFragment,
} from "@/lib/auth/telegram-webapp-shape";

const SIGN_IN = "/auth/signin";

export function TelegramSignIn() {
  const started = React.useRef(false);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    const initData = initDataFromFragment(window.location.hash);
    // Telegram reads the fragment once at load; it can go.
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname
    );
    if (!initData) {
      window.location.replace(SIGN_IN);
      return;
    }
    void fetch("/api/auth/telegram-webapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [TELEGRAM_WEBAPP_HEADER]: "1",
      },
      cache: "no-store",
      credentials: "same-origin",
      body: JSON.stringify({ initData }),
    })
      .then((response) =>
        // Always Today: no destination from outside is ever followed here.
        window.location.replace(response.ok ? "/today" : SIGN_IN)
      )
      .catch(() => window.location.replace(SIGN_IN));
  }, []);

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        fontSize: 13,
        opacity: 0.6,
      }}
    >
      Opening Needt…
    </main>
  );
}
