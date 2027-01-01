"use client";

/* ADD YOUR EMAIL, the one step for an account that signed in without an
   address (X returns none). It wears the check-inbox card (`LinkShell`, the
   sign-in `Field`, `LinkButton`): no new visual language. After "Send link"
   the check-inbox screen takes over with the typed address, "Send again" and a
   way back to retype it. The server answers the same for every address, new or
   already taken, so this screen cannot tell which it was and does not try. */
import * as React from "react";

import { LuArrowRight } from "react-icons/lu";

import type { PhoneUi } from "@/lib/needt3/phone-ui";
import { useOnline } from "@/lib/needt3/use-online";

import { useResolvedPhoneUi } from "../root/phone-ui-context";
import { AuthScope } from "./AuthScope";
import { Field } from "./AuthScreen";
import { CheckInboxScreen } from "./CheckInboxScreen";
import { LinkButton, LinkNote, LinkShell } from "./LinkFaces";
import {
  ADD_EMAIL_COPY,
  ADD_EMAIL_NOTES,
  type AddEmailOutcome,
  addEmailFieldProblem,
  addEmailOutcome,
  addEmailSentLine,
} from "./add-email-logic";
import { validMail } from "./auth-logic";
import { signInReturningTo } from "./link-logic";

/** Seconds before "Send again" works again; the server enforces the same. */
const RESEND_SECONDS = 60;

export function AddEmailScreen({
  linksFor,
  onSignOut,
  signOutNote,
  initialUi = "desktop",
  uiForced = false,
}: {
  linksFor: (email: string) => { label: string; href: string }[];
  onSignOut: () => void;
  /** Why the last "Sign out" did nothing. */
  signOutNote?: string | null;
  initialUi?: PhoneUi;
  uiForced?: boolean;
}) {
  const face = useResolvedPhoneUi(initialUi, uiForced);
  const offline = !useOnline();
  const [mail, setMail] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<Exclude<
    AddEmailOutcome,
    "sent" | "set"
  > | null>(null);
  const [cooldown, setCooldown] = React.useState(0);

  React.useEffect(() => {
    if (cooldown <= 0) return undefined;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  async function send(address: string) {
    if (busy || offline) return;
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch("/api/auth/email-verification/add-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      const outcome = addEmailOutcome(response.status);
      if (outcome === "sent") {
        setSentTo(address);
        setCooldown(RESEND_SECONDS);
      } else if (outcome === "set") {
        /* The account has an address now: the gate lets it through. */
        window.location.reload();
      } else {
        /* A sign-in that is too old is fixed on the form, which has the
           button for it, not behind the check-inbox card. */
        if (outcome === "recent") setSentTo(null);
        setFailure(outcome);
      }
    } catch {
      setFailure("error");
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    setTouched(true);
    const address = mail.trim();
    if (!validMail(address)) return;
    void send(address);
  }

  if (sentTo) {
    return (
      <CheckInboxScreen
        email={sentTo}
        links={linksFor(sentTo)}
        sending={busy}
        cooldown={cooldown}
        onResend={() => void send(sentTo)}
        line={addEmailSentLine(sentTo)}
        note={failure ? ADD_EMAIL_NOTES[failure] : null}
        onUseAnother={() => {
          setSentTo(null);
          setFailure(null);
        }}
        initialUi={initialUi}
        uiForced={uiForced}
      />
    );
  }

  const problem = addEmailFieldProblem(mail, touched);
  return (
    <AuthScope>
      <LinkShell
        face={face}
        screen="add-email"
        a={ADD_EMAIL_COPY.a}
        b={ADD_EMAIL_COPY.b}
        line={ADD_EMAIL_COPY.line}
        foot={
          <p className="axs-switch" data-px-calm data-face={face}>
            Not now?{" "}
            <button
              type="button"
              className="ax-link auth-signin-text-4"
              onClick={onSignOut}
              data-auth-sign-out
            >
              Sign out
            </button>
          </p>
        }
        offline={offline}
        offlineText="You’re offline — sending needs a connection."
      >
        <Field
          value={mail}
          type="email"
          label="Email"
          placeholder="you@example.com"
          autoComplete="email"
          inputMode="email"
          name="email"
          autoFocus
          invalid={problem !== null || failure === "invalid"}
          onEnter={submit}
          onChange={setMail}
        />
        {problem ? (
          <LinkNote face={face} tone="attention">
            {problem}
          </LinkNote>
        ) : failure ? (
          <LinkNote face={face} tone="attention">
            {ADD_EMAIL_NOTES[failure]}
          </LinkNote>
        ) : null}
        {signOutNote ? (
          <LinkNote face={face} tone="attention">
            {signOutNote}
          </LinkNote>
        ) : null}
        {failure === "recent" ? (
          <LinkButton
            face={face}
            primary
            icon={LuArrowRight}
            onClick={() =>
              /* Sign in again, and come back to this very screen. */
              window.location.assign(
                signInReturningTo(
                  `${window.location.pathname}${window.location.search}`
                )
              )
            }
            data-auth-add-email-reauth
          >
            Sign in again
          </LinkButton>
        ) : null}
        <LinkButton
          face={face}
          primary={failure !== "recent"}
          icon={LuArrowRight}
          onClick={submit}
          disabled={offline || busy}
          data-auth-add-email-send
        >
          {busy ? ADD_EMAIL_COPY.sending : ADD_EMAIL_COPY.cta}
        </LinkButton>
      </LinkShell>
    </AuthScope>
  );
}
