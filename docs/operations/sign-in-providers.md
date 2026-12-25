# Sign-in providers: owner setup

Owner decision 2026-10-12. The sign-in and sign-up screens (desktop and
phone) show **Google, Apple and GitHub**; a **More ways to sign in** control
reveals **Microsoft, Sign in with ChatGPT, Discord, X and LinkedIn**. A
provider appears only when every value it needs is filled in; an
unconfigured one is not drawn at all. If none of Google, Apple and GitHub is
configured, the others show directly.

Where the values go: **System Settings** (`https://use.needt.app/admin/system`,
admin only), section _Sign-in providers_ (Google and Microsoft: their own
sections above it, shared with the calendar connections). Secrets are stored
encrypted (`enc:v1`) and the page only ever shows them masked. Environment
variables are a fallback (`.env.example`); a value in System Settings wins.
A change reaches sign-in within ten minutes (the auth handler is rebuilt every
ten minutes), no deploy needed.

Every provider's callback URL has the same shape:

```
https://use.needt.app/api/auth/callback/<id>
```

| Provider             | id         | Callback URL                                       |
| -------------------- | ---------- | -------------------------------------------------- |
| Google               | `google`   | `https://use.needt.app/api/auth/callback/google`   |
| Apple                | `apple`    | `https://use.needt.app/api/auth/callback/apple`    |
| GitHub               | `github`   | `https://use.needt.app/api/auth/callback/github`   |
| Microsoft            | `azure-ad` | `https://use.needt.app/api/auth/callback/azure-ad` |
| Sign in with ChatGPT | `openai`   | `https://use.needt.app/api/auth/callback/openai`   |
| Discord              | `discord`  | `https://use.needt.app/api/auth/callback/discord`  |
| X                    | `twitter`  | `https://use.needt.app/api/auth/callback/twitter`  |
| LinkedIn             | `linkedin` | `https://use.needt.app/api/auth/callback/linkedin` |

## How accounts are joined (read once)

- A provider sign-in joins an existing Needt account **only** when the
  provider vouches that the email is verified and it equals the account's
  email (case ignored): Google and Apple `email_verified`, GitHub's primary
  _and_ verified address from `/user/emails`, Discord's `verified` flag,
  LinkedIn and ChatGPT `email_verified`, and Microsoft `xms_edov` (any
  tenant, personal accounts included: Microsoft documents the plain `email`
  claim as not guaranteed correct).
- Anything else that matches an existing email is refused with "This email
  already belongs to a Needt account. Sign in using the method you used
  before." The person signs in the old way.
- **X never joins an existing account.** X shares no verified email, so an X
  sign-in is always its own account.
- An unverified email is never stored on a new account either.
- Closed registration (`signups_open` off) blocks a new account from every
  provider; people who already have an account still sign in.
- Code: `src/lib/auth/account-linking.ts`, `src/lib/auth/sign-in-providers.ts`.

Scopes are sign-in only. Sign-in never asks for calendar, mail or task access;
those stay in Connections.

---

## Google (main)

Already set up for the calendar connection; sign-in reuses the same client.

1. <https://console.cloud.google.com> → the Needt project → **APIs & Services
   → Credentials** → the existing **OAuth 2.0 Client ID** (type _Web
   application_).
2. **Authorized redirect URIs**: make sure
   `https://use.needt.app/api/auth/callback/google` is listed (next to the
   calendar one, `https://use.needt.app/api/calendar/google`, and the Google
   Tasks one, `https://use.needt.app/api/task-sync/google/callback`). The Gmail
   callback is **not** on this client any more; it lives in the Needt Mail
   project below.
3. **OAuth consent screen**: sign-in uses only `openid`, `email`, `profile`
   (non-sensitive). Button: "Continue with Google". Google Tasks has its own
   consent (`https://www.googleapis.com/auth/tasks.readonly`), asked only when a person
   connects Google Tasks in Connections. **Remove `gmail.readonly`** from the
   consent screen's scopes: it is a restricted scope and blocks verification
   (CASA) of the whole app. The main project is verified with Calendar and
   Tasks only.
4. System Settings → _Google Calendar Integration_: **Google Client ID**,
   **Google Client Secret** (already filled if calendar works).

Env fallback: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

### Needt Mail project (Gmail, beta)

Gmail's `gmail.readonly` is a restricted scope, so Mail has its own Google
Cloud project and OAuth client, apart from the main one above. (Decision
14.11.2026; Mail is labelled Beta in Connections.)

1. <https://console.cloud.google.com> → create a new project, e.g. **Needt
   Mail**. Enable the **Gmail API**.
2. **APIs & Services → OAuth consent screen**: app name Needt, support email,
   scopes `https://www.googleapis.com/auth/gmail.readonly` and
   `https://www.googleapis.com/auth/userinfo.email`. Publishing status:
   **Testing** / unverified (people see an unverified-app warning; that is the
   beta caveat shown in the Gmail card). Add test users while in Testing.
3. **Credentials → Create credentials → OAuth client ID**, type _Web
   application_. **Authorized redirect URI**:
   `https://use.needt.app/api/mail/oauth/google/callback`.
4. In Coolify, production env of the app: set `GOOGLE_MAIL_CLIENT_ID` and
   `GOOGLE_MAIL_CLIENT_SECRET`, then redeploy.

Until both are set, Mail falls back to the main Google client (one
`AuthCredentials` warning in the log). Each connection records which client issued
it (`ConnectedAccount.oauthClient`: `main` or `mail`, null = `main`) and token
refresh uses that same client, so mailboxes connected before the switch keep
working on the main client until the person reconnects. A grant from the mail
client is stored as its own `GOOGLE_MAIL` connection row, so it never
overwrites the same address's calendar tokens.

### Google One Tap

The sign-in and sign-up page also shows Google One Tap (Google Identity
Services) whenever Google is configured; no extra setting or env var. The page
reads the public client id from `GET /api/auth/google-client`, Google returns
an ID token, and the `google-onetap` NextAuth provider verifies it server-side
(`src/lib/auth/google-id-token.ts`: signature against Google's keys, issuer,
audience = our client id, expiry, `email_verified`) before signing in by the
same rules as the button (`src/lib/auth/google-one-tap.ts`).

The token must carry a nonce the server issued (`/api/auth/google-client` sets
it in a signed httpOnly cookie; a success clears it), so a captured token
cannot be replayed. Linking an existing account by email (button and One Tap)
needs the address to be @gmail.com / @googlemail.com or the token to carry `hd`
(Workspace), and is refused when the account already has another Google
identity linked.

In the same OAuth client, under **Authorized JavaScript origins**, add
`https://use.needt.app` (and `http://localhost:3000` for local work). Without
it Google shows no prompt; the "Continue with Google" button keeps working.

## Email code (passwordless, owner decision 14.11.2026)

The main email path on `/auth/signin`, under Google One Tap and the provider
buttons: the person enters an address, we mail a 6-digit code, they type it. A
new address makes the account the same way. "Use password" opens the old
email + password form; `?mode=signup` keeps the sign-up copy and the 16+ box.

- **No setup.** It needs only the Resend sender that already mails the
  confirmation and reset links (`RESEND_API_KEY`, `EMAIL_FROM`). Until the
  Resend webhook secret is fixed, delivery status is not recorded, but the mail
  itself is sent.
- **Code.** 6 digits from `crypto.randomInt`; only an HMAC (under
  `NEXTAUTH_SECRET`, bound to the address) is stored in `EmailLoginCode`. Valid
  10 minutes, single use, dies after 5 wrong tries. A new code ends the older
  ones for that address.
- **Limits.** Send: 1 per 60 s and 5 per hour per address, 10 per hour per IP
  (`/api/auth/email-code/request`). Verify: 20 per 15 minutes per IP, 10 per
  15 minutes per address (`callback/email-code`). Daily: at most 10 codes per
  address per 24 h, and after 20 wrong codes in 24 h the address is locked for
  code sign-in until the day is up (Redis, `email-code-lock.ts`; fails closed;
  same generic answers, password sign-in untouched).
- **Same answer for everyone.** The request route never says whether the
  address has an account. Nothing is mailed to a sandbox or deactivated
  account, or to a new address while sign-ups are closed (`signups_open` off or
  public sign-up off), and the answer is still "code sent". The waitlist line on
  the sign-in tab covers the closed case.
- **Sign-in vs sign-up.** Existing, active, non-sandbox account: signed in; a
  right code confirms the address and starts the trial through
  `markEmailVerifiedAndStartTrial` if it was not confirmed (an unproven
  password on that account is wiped and old sessions end). New address: needs
  signups open, the 16+ / Terms box (otherwise `AgeConfirmRequired`, raised
  before the code is spent), then the account is created with the address
  confirmed, the trial starts and `signup_completed` (method `email-code`) fires
  once.
- **Where.** `src/lib/auth/email-code.ts`, `email-code-service.ts`, the
  `email-code` provider in `auth-options.ts`, the UI in
  `EmailCodeBlock.tsx` / `PhoneEmailCode.tsx`.

## Apple (main)

Needs a paid Apple Developer account. Apple does not allow `localhost`; test
on `use.needt.app`.

1. <https://developer.apple.com/account/resources/identifiers/list> →
   **Identifiers → +** → **App IDs** → _App_ → description "Needt", bundle
   ID e.g. `app.needt` → tick **Sign in with Apple** → Continue → Register.
   (Skip if a Needt App ID exists; just make sure Sign in with Apple is on.)
2. **Identifiers → +** → **Services IDs** → description "Needt", identifier
   e.g. `app.needt.signin` → Register. Open it → tick **Sign in with Apple**
   → **Configure**:
   - Primary App ID: the App ID from step 1
   - Domains and Subdomains: `use.needt.app`
   - Return URLs: `https://use.needt.app/api/auth/callback/apple`
   - Next → Done → Continue → **Save**.
3. **Keys → +** → name "Needt Sign in with Apple" → tick **Sign in with
   Apple** → Configure → Primary App ID from step 1 → Save → Continue →
   Register → **Download** the `.p8` file (Apple lets you download it once)
   and note the **Key ID**.
4. **Team ID**: top right of the developer site, or _Membership details_.
5. System Settings → _Sign-in providers → Apple_:
   - **Services ID** = the identifier from step 2 (`app.needt.signin`)
   - **Team ID**
   - **Key ID**
   - **Private key (.p8 contents)** = open the `.p8` in a text editor and
     paste all of it (the BEGIN/END lines may be included or not).
6. Optional but recommended: people who hide their email get a
   `@privaterelay.appleid.com` address. For Needt's mail to reach them,
   register the sending domain under **Services → Sign in with Apple for
   Email Communication → Configure** (the domain and the from-address Resend
   sends from).

Needt signs the client secret Apple requires (an ES256 JWT) from the key
itself, for 30 days at a time, and re-signs it daily, so the six-month limit
never comes up. Nothing to rotate by hand unless the key is revoked.
Button: "Sign in with Apple", black on light / white on dark, per Apple's HIG.
Scopes: `name email`.

Env fallback: `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`,
`APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (newlines may be written as `\n`).

## GitHub (main)

1. <https://github.com/settings/developers> → **OAuth Apps → New OAuth App**
   (or the organisation's _Settings → Developer settings → OAuth Apps_).
   Use an OAuth App, not a GitHub App.
2. Application name "Needt", Homepage URL `https://needt.app`,
   **Authorization callback URL**
   `https://use.needt.app/api/auth/callback/github` → Register application.
3. Copy the **Client ID**; **Generate a new client secret** and copy it.
4. System Settings → _GitHub_: **Client ID**, **Client secret**.

Scopes requested at sign-in: `read:user user:email` (the second one is what
lets Needt read which address is primary and verified). Button: "Continue
with GitHub".

Env fallback: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`.

## Microsoft (More ways)

Already set up for the Outlook connection; sign-in reuses the same app
registration.

1. <https://portal.azure.com> → **Microsoft Entra ID → App registrations** →
   the Needt app.
2. **Authentication → Web → Redirect URIs**: add
   `https://use.needt.app/api/auth/callback/azure-ad` (next to the calendar
   one, `https://use.needt.app/api/calendar/outlook`). Supported account
   types: _any organizational directory and personal Microsoft accounts_;
   tenant `common`.
3. **Token configuration → Add optional claim → ID** → tick `email` and
   `xms_edov` → Add. **Required for an email at all**: Needt reads the
   Microsoft profile from the ID token and keeps the email only when
   `xms_edov` is true. Without it every Microsoft account still signs in,
   but as a new account with no email address (no trial, no mail), and never
   joins an existing Needt account.
4. **API permissions**: sign-in needs only `openid`, `profile`, `email`,
   `User.Read` (delegated). The calendar permissions stay for Connections.
5. System Settings → _Outlook Calendar Integration_: **Outlook Client ID**,
   **Outlook Client Secret**, Tenant ID (empty = `common`).

Sign-in now asks for `openid profile email User.Read` only. It used to ask for
the calendar and task scopes too; those belong to the Outlook connection.
Button: "Continue with Microsoft". Click-by-click setup: `docs/release/MICROSOFT-SIGNIN.md`.

Env fallback: `AZURE_AD_CLIENT_ID`, `AZURE_AD_CLIENT_SECRET`,
`AZURE_AD_TENANT_ID`.

## Sign in with ChatGPT (More ways)

OpenAI offers it to selected partners in a limited trial
(<https://developers.openai.com/siwc/request-client-id>).

1. Fill in the interest form:
   <https://openai.com/form/sign-in-with-chatgpt-interest/>.
2. When OpenAI provisions the client, give them:
   - redirect URI, exact: `https://use.needt.app/api/auth/callback/openai`
   - scopes: `openid profile email` (identity only)
   - client type: **confidential** with `client_secret_basic` preferred; a
     public client (no secret) also works.
3. You receive a **client ID** (starts with `oaiapp_`) and, for a
   confidential client, a **client secret**.
4. System Settings → _Sign in with ChatGPT_: **Client ID**, and **Client
   secret** only if you got one.

Needt uses OpenAI's discovery document
(`https://auth.openai.com/.well-known/openid-configuration`), authorization
code with PKCE, state and nonce, and verifies the ID token. Button: "Sign in
with ChatGPT" (one of OpenAI's four approved labels).
Later option, not requested now: the ChatGPT plan-usage scopes, which would
let a person's AI requests in Needt run on their own ChatGPT plan
(<https://developers.openai.com/siwc/token-sharing-open-source>).

Env fallback: `OPENAI_SIWC_CLIENT_ID`, `OPENAI_SIWC_CLIENT_SECRET`.

## Discord (More ways)

1. <https://discord.com/developers/applications> → **New Application** →
   name "Needt".
2. **OAuth2** → copy **Client ID**; **Reset Secret** → copy **Client
   Secret**.
3. **OAuth2 → Redirects → Add Redirect**:
   `https://use.needt.app/api/auth/callback/discord` → Save Changes.
4. System Settings → _Discord_: **Client ID**, **Client secret**.

Scopes: `identify email`. Button: "Continue with Discord".

Env fallback: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`.

## X (More ways)

1. <https://developer.x.com/en/portal/dashboard> → create a Project and an
   App in it (the Free tier is enough for sign-in; unverified).
2. App → **User authentication settings → Set up**:
   - App permissions: **Read**
   - Type of App: **Web App, Automated App or Bot** (confidential client)
   - Callback URI / Redirect URL:
     `https://use.needt.app/api/auth/callback/twitter`
   - Website URL: `https://needt.app`
   - Save.
3. Copy the **OAuth 2.0 Client ID** and **Client Secret** shown after saving
   (Keys and tokens → OAuth 2.0 Client ID and Client Secret; regenerate if
   lost). Not the API Key / API Secret (that is OAuth 1.0a).
4. System Settings → _X_: **OAuth 2.0 Client ID**, **OAuth 2.0 Client
   secret**.

Scopes: `users.read tweet.read` (X's minimum for `/2/users/me`). X gives no
verified email, so an X sign-in always makes its own account, and that account
has no address. It sees one step, "Add your email" (any provider that returns
no email does): the typed address gets the normal confirmation mail, and only
the confirmed address joins the account, starts the trial and sends the person
on to onboarding. The request form needs a current session (not revoked, active) and a sign-in
within the last 30 minutes (`src/lib/auth/add-email-request-auth.ts`), the same
recent-authentication idea as account deletion. Confirming the link does not
ask for a recent sign-in (the link already proves a request made from one, is
single-use and lasts 24 hours); it keeps every other check, and answers
`signin_required` (signed out, revoked, deactivated) or `other_account`. Their
buttons go to `/auth/signin?callbackUrl=<link>&reauth=1`; `reauth=1` makes the
sign-in page show its form even when the browser still holds a session, which
would otherwise bounce the person straight back (a loop). An earlier request stops
working once a new mail went out, whether the new address was free or taken;
a failed send keeps the earlier link. The address limits are keyed on the
normalised address per asking account, with a ceiling per address in their
own namespace. An account with no address can still be deleted. Code:
`src/lib/email/add-email.ts`,
`src/components/needt3/auth/AddEmailScreen.tsx`. Asking X for the email itself
(`users.email` scope, "Request email from users" in the app's User
authentication settings, needs Terms and Privacy URLs; checked 2026-12-22) is
not switched on. Button: "Sign in with X".

Env fallback: `TWITTER_CLIENT_ID`, `TWITTER_CLIENT_SECRET`.

## LinkedIn (More ways)

1. <https://www.linkedin.com/developers/apps> → **Create app**: name "Needt",
   LinkedIn Page = the Needt company page (required; a page admin verifies
   the app), logo, privacy policy URL `https://needt.app/privacy`.
2. **Products** → **Sign In with LinkedIn using OpenID Connect** → Request
   access (granted at once).
3. **Auth** → **Authorized redirect URLs for your app** → add
   `https://use.needt.app/api/auth/callback/linkedin`. Copy **Client ID** and
   **Primary Client Secret**.
4. System Settings → _LinkedIn_: **Client ID**, **Client secret**.

Scopes: `openid profile email`. Button: "Sign in with LinkedIn".

Env fallback: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.

---

## Checking a provider

1. Fill the values, wait up to ten minutes.
2. Open `https://use.needt.app/auth/signin` in a private window: the button
   is there (Google/Apple/GitHub directly, the rest under _More ways to sign
   in_).
3. Sign in with a provider account whose verified email matches an existing
   Needt account: it lands in that account. With a different email and
   registration closed: "Needt isn't open for new accounts yet".
4. `redirect_uri_mismatch` or similar from the provider means the callback URL
   in its console differs from the table above (check `https`, the host
   `use.needt.app`, and no trailing slash).

## The iOS app (apps/ios)

The app does not sign in inside its WebView (Google refuses embedded
WebViews, and Sign in with Apple needs the system sheet). Its own screen shows
**Sign in with Apple → Continue with Google → Continue with email**. Apple and
Google open `/auth/signin?provider=<id>` in an `ASWebAuthenticationSession`
(the `NeedtAuth` plugin), the person signs in the normal way, the confirmation
page `/auth/desktop?client=ios` hands a one-time code back as
`needt://auth?code=…`, and the app trades code + PKCE verifier for the session
cookie at `/auth/desktop-complete`. It is the same handoff, endpoints and
guarantees as the desktop app (`src/lib/auth/desktop-handoff.ts`: 60 s, single
use, bound to the user and the challenge). Email stays the web form inside the
app.

Nothing extra to configure for Google. For Apple, the web Services ID above is
the one used: the sheet runs the web flow, so the iOS app id does not need its
own Sign in with Apple credentials. Until the provider is configured the app
still shows the Apple button; pressing it shows "Apple sign-in is not set up
yet. Use Google or email." instead of leaving the app.
