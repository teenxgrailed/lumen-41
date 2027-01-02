import {
  OPERATOR_COUNTRY,
  PRIVACY_EMAIL,
  SUPPORT_EMAIL,
  formatLegalDate,
  operatorName,
} from "../operator";
import { APPLE_LINKS } from "./terms";

/** The Privacy Notice, as Markdown. Rendered by `src/app/privacy/page.tsx`. */
export function privacyMarkdown(): string {
  /* Last changed 1 January 2027: AI apps you connect to Needt (Sections 2, 3.5, 5, 7.3, 7.4, 8), what the setup and sign-in keep on your device (Section 11); Google's one-tap prompt removed, and the cookie banner shows only after a link with campaign tags (Sections 3 and 11); mail is read-only at every provider, and disconnecting a mailbox deletes its tokens or password (Section 3.3). The Terms and
     the subprocessor list keep the shared LEGAL_EFFECTIVE_DATE. */
  const date = formatLegalDate("2027-01-01");
  return `# Needt Privacy Notice

Last updated and effective: ${date}

This notice explains what personal data Needt collects, why, who else handles it, how long it is kept, and what rights you have. It covers the Needt app at **use.needt.app**, the website and waitlist at **needt.app**, and the Needt personal API and webhooks.

If anything here is unclear, write to **${PRIVACY_EMAIL}**.

---

## 1. Who we are

Needt is run by an individual entrepreneur (FOP) registered in Ukraine, not a company:

- **Controller:** ${operatorName()}
- **Country:** ${OPERATOR_COUNTRY}
- **Privacy and legal requests:** ${PRIVACY_EMAIL}
- **Support:** ${SUPPORT_EMAIL}
- **Postal address:** available on request to ${PRIVACY_EMAIL}

"Needt", "we" and "us" mean the operator above. "You" means anyone who uses Needt or joins the waitlist.

---

## 2. The short version

- Needt keeps the things you put in it, and copies of the calendars, task lists and mailboxes you choose to connect, in **our own database on a server in Helsinki, Finland (EU)**.
- We do not sell your data, we show no ads, and we use no advertising or tracking cookies. The only analytics is a cookieless, self-hosted Umami on needt.app and in the app, plus a few product events about your account (Section 3).
- When you use the AI assistant, the text needed to answer your request is sent to an AI model through OpenRouter, restricted to hosts in the United States and the EU that do not keep or train on it (Section 6).
- If you connect an outside AI app such as Claude or ChatGPT to Needt, that app can read your Needt data, and its provider receives what it reads (Section 7.4).
- Payments are handled by **Creem** (on the website) or by **Apple** (App Store purchases in the iOS app), each as the seller. We never see your card number.
- You can export your data and delete your account from Settings. Deletion takes effect after a 7-day grace period.

---

## 3. What we collect

### 3.1 Your account

- Name, email address, profile picture if your sign-in provider gives us one, and the colour and initials you choose.
- If you sign up with email and password: your password, stored only as a bcrypt hash.
- If you sign in with Google or Microsoft: your account identifier there and the sign-in tokens it issues, encrypted.
- When you confirmed your email, when you last signed in, and short-lived records used to re-check your identity before sensitive actions such as deleting your account.
- Your plan (Free, Pro trial, Pro or Lifetime), its status and dates.
- If you answer or skip the optional question "Where did you find Needt?", we store your answer (with the short text, if you write one) or the skip, and when it was shown and answered, to learn where people hear about Needt; it is deleted with your account.

### 3.2 What you create in Needt

Everything you put in, so we can show it back to you: tasks and subtasks, projects, boards, saved views, tags, events you create, documents and databases (Pages), comments, page revisions, uploaded files and images, forms and their responses, moodboards, habits and their completions, focus sessions and time entries, work hours, scheduling and energy preferences, reminders, booking pages, and your settings. Uploaded files are stored in our database, not with a separate storage provider.

In a **shared workspace**, the other members can see and edit what you put there and see your name and avatar. If you **publish** a page, anyone with its link can read it.

### 3.3 Accounts you connect

Needt connects to another service only when you ask it to.

| You connect | What Needt stores | What Needt does there |
| --- | --- | --- |
| Google Calendar | Your Google email, OAuth tokens (encrypted), your calendars and their events (title, time, location, description, attendees, as Google provides them) | Reads your calendars; creates, changes and deletes events you manage through Needt |
| Outlook / Microsoft 365 calendar, To Do | Your Microsoft email, OAuth tokens (encrypted), calendars, events, task lists and tasks | Reads them; creates, changes and deletes events and tasks you manage through Needt |
| CalDAV or iCloud calendar | Server address, username, the app-specific password you give us (encrypted), calendars and events | Reads and writes events |
| Gmail | Your address, OAuth tokens (encrypted), and for each synced message: sender, recipients, subject, preview, date, labels, read and archive state, and the message body | Reads messages. Never sends, changes or deletes anything in your mailbox; read and archived marks are kept in Needt only |
| Outlook mail | The same fields as Gmail | The same as Gmail |
| IMAP mail | Server settings, your credentials (encrypted), and the same message fields | Reads messages. Never changes or sends anything; read and archived marks are kept in Needt only |
| An import from another app, such as Todoist | The items you import, and the import's access token (encrypted) only while the import runs | Reads your projects and tasks once, to copy them into Needt |

**Disconnecting.** You can disconnect each account in Settings, and syncing stops.

- For a **calendar**, Needt deletes the stored tokens or password. The events already copied stay in Needt as a disabled calendar, so your history is not lost, until you delete them or your account.
- For a **mailbox**, Needt marks it disconnected. Needt deletes the stored tokens or password, unless a calendar or task list you still have connected uses the same sign-in. The messages already copied stay stored until you delete your account. To have them removed sooner, write to ${PRIVACY_EMAIL}.

### 3.4 AI assistant

- Your conversations with the assistant, including its replies and the actions it proposed or took.
- A log of the changes the assistant made for you, so you can undo them. Each entry can be undone for 7 days and is deleted 30 days after that.
- **Memories**: short notes the assistant keeps about your preferences. You can see and delete them in Settings.
- A monthly count of AI actions and tokens used, to keep the service affordable.
- If you add your own AI provider key (Anthropic, OpenAI, xAI, Z.ai or a custom endpoint) or connect an AI account by OAuth, we store the key or token encrypted.

### 3.5 Personal API and webhooks

- If you create a personal API token, we store only a hash of it and a short preview so you can recognise it.
- If you set a webhook URL, we store it and send the events you chose to it.
- If you connect an AI app or another client by signing in to Needt, we store its name and web address, what you allowed it to do, and when it was last used. We store its access and refresh tokens only as hashes. We do not receive your conversation with that app, only the requests it sends to Needt.

### 3.6 Payments

Creem collects your payment details, billing name, address and tax information under its own privacy policy. From Creem we receive a customer ID, a subscription ID, the product, amount, billing interval, status, period end, and payment, refund and dispute events. We never receive your card number.

If you buy in the iOS app, Apple collects your payment details under its own [Privacy Policy](${APPLE_LINKS.privacy}). When the app starts the purchase it passes Apple an account token: a random identifier we create for your Needt account, which contains no personal data. From Apple we receive, as signed records, the transaction identifier and the original transaction identifier (one for the whole subscription), the product, the purchase, renewal and expiry dates, the status (renewed, cancelled, refunded), whether it was a real or a test (Sandbox) purchase, and that account token, so we can match the purchase to your account. Apple also sends us a notification each time the subscription changes; we keep each one with those identifiers. We never receive your card number, your Apple ID or your billing address.

### 3.7 Trial

To give each person one 14-day Pro trial, we store a keyed hash of a normalised form of the email address that started it (lower case; for Gmail, without dots and "+" suffixes), the trial dates, and whether the day-11 and day-14 emails were sent. The hash cannot be turned back into your address. **We keep this record after you delete your account**, so the same address cannot start a second trial, and delete it two years after the trial ended.

### 3.8 Waitlist

If you join the waitlist on needt.app, we store your email address, a referral code we generate, the referral code you arrived with, your place in the queue, and when you joined. We do not send a confirmation email.

### 3.9 Bookings and forms

If you book time with a Needt user through their booking page, we store your name, email, the time you chose and your time zone, and email you a confirmation. If you fill in a form a Needt user published, we store your answers for them. The Needt user decides how to use your booking or answers; we process them on that user's behalf.

### 3.10 Bug reports and support

If you send a bug report from inside Needt, we store what you wrote, any file you attach, and diagnostics (page, app version, screen size, theme, browser) in our database. If you email us, the conversation stays in our mailbox.

### 3.11 Technical data

- **Abuse protection.** We count requests per IP address and per account to limit abuse such as password guessing. These identifiers are stored only as keyed hashes, and the counters expire within minutes to hours.
- **Application logs.** Our servers log errors and events. Logs are kept for 3 to 30 days depending on severity.
- **Server access logs** kept by our reverse proxy contain your IP address and browser user-agent, and are kept for up to 30 days.
- **Error monitoring.** When something breaks, an error report goes to Sentry. Reports are reduced before they leave to the error type and code, the place in our code and the app version: request data, messages, local variables, breadcrumbs and user details are removed, and Sentry's collection of personal data is turned off. Reports from your browser go to Sentry directly, so Sentry sees your IP address when it receives them; the report itself does not contain it.
- **Browser notifications.** If you allow notifications, we store your browser's push subscription (an endpoint address and keys) and its user-agent string.
- **Notifications in the iOS app.** If you allow notifications in the app, we store the device token Apple gives that install of the app, the app it belongs to, and whether it is a test build. The token identifies that install of the app, is linked to your account so notifications reach you, and changes when the app is reinstalled.

Our analytics is cookieless and aggregate: self-hosted Umami, no cookies, no personal identifiers, and your IP address is not stored.

The only analytics script is **Umami**, self-hosted on our own server at stats.needt.app. It sets no cookies, keeps no personal profile, and counts aggregate page views (page address, referrer, browser, operating system, device type and country, derived from the request). The page-view counter does not collect your name, email or account, does not follow you across sites, and honours your browser's Do Not Track setting; Do Not Track applies to this counter only, because the product events below are recorded on our server and are not affected by it. It runs on needt.app and in the app without asking, because it stores nothing on your device. To switch it off on needt.app, choose No under "Cookie settings" at the bottom of any page; whoever chose Decline there before stays uncounted. Fonts are served from our own server.

**Product events.** In the app we also record a few events about how your account uses Needt: account created, calendar connected, task created, a suggested replan shown, kept or undone, and a Fill it placement applied, with the time. They are stored in our database with your account and sent to our own Umami under a pseudonymous ID, never your name or email. We use them only to see whether Needt works for new people. Legal basis: legitimate interest (Art. 6(1)(f) GDPR). No cookies, nothing read from your device. The database copy is deleted with your account; the pseudonymous copy in our Umami carries no name or email and is not deleted automatically with your account.

---

## 4. Why we use your data, and on what legal basis

| Purpose | Legal basis (GDPR) |
| --- | --- |
| Create and run your account; sign you in and keep you signed in | Contract (Art. 6(1)(b)) |
| Store, sync and show your content and connected accounts; run auto-scheduling, reminders and focus features | Contract |
| Answer your requests to the AI assistant; keep Memories | Contract |
| Sell and manage paid plans; run trials; handle refunds and chargebacks | Contract; legal obligation for accounting records |
| Allow one trial per person | Legitimate interest in keeping the trial available to everyone |
| Service email: confirmation, password reset, export ready, trial ending, reminders, booking confirmations | Contract |
| Push notifications | Consent, which you give in your browser or in iOS and can withdraw in Settings |
| Security: rate limits, re-authentication, logs, error monitoring | Legitimate interest in a secure and working service |
| Fix bugs you report | Legitimate interest; contract |
| Product events: a few events about how your account uses Needt, to see whether Needt works for new people | Legitimate interest (Art. 6(1)(f)) |
| Run the waitlist and invite you | Consent; you can withdraw it at any time |
| Comply with the law and defend legal claims | Legal obligation; legitimate interest |

Under Ukraine's Law "On Personal Data Protection" the corresponding grounds are performance of a contract, legitimate interest, consent and legal obligation.

We make no automated decisions that have legal or similarly significant effects on you (GDPR Art. 22). Auto-scheduling and AI suggestions only arrange your own calendar and tasks, and you can change or undo them.

---

## 5. Google user data (Limited Use)

Needt's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

**What Needt asks Google for.** Each set is requested only when you start that connection:

| When you | Scopes requested | Why |
| --- | --- | --- |
| Sign in with Google | \`openid\`, \`email\`, \`profile\` | To create and sign in to your account |
| Connect Google Calendar | \`https://www.googleapis.com/auth/calendar\`, \`https://www.googleapis.com/auth/calendar.events\`, \`https://www.googleapis.com/auth/userinfo.email\` | To list your calendars, sync their events, and create or change the events you manage in Needt |
| Connect Gmail | \`https://www.googleapis.com/auth/gmail.readonly\`, \`https://www.googleapis.com/auth/userinfo.email\` | To show your mail in Needt. Needt never sends, changes or deletes anything in your mailbox; read and archived marks are kept in Needt only |
| Connect Google Tasks | \`https://www.googleapis.com/auth/tasks.readonly\` | To import the task lists you choose from Google Tasks into Needt. The import is one way: Needt only reads, and never changes, adds or deletes anything in Google Tasks |

**Gmail availability.** Google requires an app that reads Gmail to pass its verification and an annual security assessment before anyone can connect a mailbox. Until Needt has completed both, connecting Gmail is limited to accounts we have added as testers.

**How we use it.**

- Only to provide the features you can see in Needt: showing and syncing your calendar, tasks and mail, scheduling around your events, turning an email into a task, and letting the AI assistant answer questions about them when you ask.
- We transfer it only as needed to provide those features (for example to the AI model handling your request, Section 6), to comply with the law, for security, or in a merger or acquisition with notice to you.
- If you connect an outside AI app to Needt (Section 7.4), it can read the calendar events Needt has synced from Google, and your mail's senders, subjects and previews only if you allow mail separately. This happens only after you approve that app.
- We do not use it for advertising, and we do not sell it.
- We do not use it to train or improve general AI or machine-learning models, and the AI routing we use excludes hosts that would.
- No person at Needt reads it unless you ask us to for a specific item, it is needed for security or to comply with the law, or it has been aggregated and anonymised for internal operations.

---

## 6. AI features

### 6.1 What is sent

When you use the assistant or another AI feature (daily briefing, brain-dump parsing, page suggestions), Needt sends the AI model:

- your message and the conversation so far;
- a summary of today's tasks (titles, scheduled times, durations, deadlines), your work hours and scheduling preferences, and your saved Memories;
- and, only when the request needs it, what the assistant looks up for you through its tools: matching tasks and projects, pages, focus statistics, your settings, and **email messages** (sender, subject and text) when you ask it about your mail.

The assistant can create, change or delete tasks and other items for you. Destructive or bulk actions ask for your confirmation first.

Auto-scheduling, which decides where tasks fit in your calendar, runs on our own servers and does not use an AI model.

### 6.2 Who processes it

- **Needt's included AI.** Requests go through **OpenRouter** (United States), an AI gateway, to the model we choose. Every request tells OpenRouter to use only named model hosts based in the United States or the European Union, to refuse hosts elsewhere, and to use only hosts that **do not retain or train on prompts**.
- **Your own AI key.** If you add your own key for Anthropic, OpenAI, xAI, Z.ai or a custom endpoint, your requests go to that provider under **your** agreement with them, and their terms decide how they handle the data.

### 6.3 Accuracy

AI output can be wrong, incomplete or out of date. Check anything important before you rely on it. See the [Terms of Service](/terms).

---

## 7. Who receives your data

We share personal data only with the service providers we need to run Needt, and only what each one needs. We do not sell personal data or share it for advertising.

### 7.1 Our service providers (processors)

The full list, with links to each provider's terms, is on the [subprocessors page](/subprocessors).

| Provider | What for | What they receive | Where |
| --- | --- | --- | --- |
| Hetzner Online GmbH | Server running the app, background worker, collaboration server, database and Redis | Everything stored in Needt | Helsinki, Finland (EU) |
| Cloudflare, Inc. | DNS for our domains; R2 storage for database backups | Database backups | Backups stored in Eastern Europe; company in the United States |
| Plus Five Five, Inc. (Resend) | Sending service email | Your email address and the email content (may include task titles or booking details) | Sent from the EU (Ireland); company in the United States |
| Functional Software, Inc. (Sentry) | Error monitoring | Reduced error reports (Section 3.11) | United States |
| OpenRouter, Inc. | Gateway for the included AI | What Section 6.1 lists | United States |
| AI model hosts reached through OpenRouter | Running the model | The same, processed transiently | United States or EU (Section 6.2) |
| Zoho Corporation (Zoho Mail) | Our support and privacy mailboxes | Whatever you write to us | EU data centre |
| Apple Inc. (Apple Push Notification service) | Delivering notifications to the iOS app, if you turn them on there | The device token, and each notification's title, text and the Needt address it opens (which can contain a task or item id); not end-to-end encrypted | United States |

**Creem** (Armitage Labs OÜ, Estonia) sells paid plans as merchant of record. It is the seller in your purchase and handles your payment data as a controller under its own [privacy notice](https://www.creem.io/privacy), not as our processor (Section 3.6).

**Apple** (Apple Inc., United States, and the Apple company that runs the App Store in your country) sells Needt Pro and Lifetime in the iOS app through In-App Purchase. It is the seller in your purchase and handles your payment data as a controller under its own [privacy policy](${APPLE_LINKS.privacy}), not as our processor (Section 3.6). Apple shares with us a transaction identifier, the product, the purchase, renewal and expiry dates, the status and the account token the app passed to it; no card data.

### 7.2 Services you connect yourself

Google, Microsoft, Apple iCloud, your CalDAV server, your mail provider and any app you import from are not our processors. When you connect them, Needt exchanges data with them on your instruction, and you have your own agreement with each. The same applies to an AI provider whose key you add, and to the push service your browser uses (Google, Mozilla or Apple) to deliver notifications if you turn them on; notification content is encrypted for your browser. Notifications in the iOS app go through Apple Push Notification service, which we use as a processor (Section 7.1).

### 7.3 Others

- **People you choose:** workspace members, people you share a page or moodboard with, anyone you give a published-page link to, and the webhook URLs and API clients you configure.
- **AI apps you connect to Needt** and their providers, as Section 7.4 describes.
- **When the law requires it**, after we check that the request is lawful, or to protect someone's safety or the security of Needt.
- **In a sale or reorganisation** of Needt, in which case the new operator must honour this notice and we will tell you in advance.

### 7.4 AI apps you connect to Needt

You can let an outside AI app, such as Claude (Anthropic) or ChatGPT (OpenAI), work with your Needt account. Nothing is shared until you sign in to Needt and approve that app.

- **What it can read:** your tasks, projects, calendar events (including those synced from calendars you connected), pages, habits, goals, reminders and Memories. If you allow mail separately: senders, subjects and previews, not the full text of a message.
- **What it can change:** if you allow changes, it can create, edit and delete these items in Needt. It cannot send email.
- **Who receives the data:** the provider of that app receives what the app reads. It handles it under your own agreement and settings with that provider, including whether it is kept or used for training. That provider is not our processor.
- **How to stop it:** remove the app in Needt under Connections, and it loses access to Needt. Data the provider already received stays with it under its terms.

---

## 8. How long we keep data

| Data | How long |
| --- | --- |
| Your account and content | Until you delete it or your account |
| Copies of connected calendars, tasks and mail | While the connection exists, and as Section 3.3 describes after you disconnect; deleted with your account |
| AI conversations and Memories | Until you delete them or your account |
| Log of changes the assistant made | 30 days after the 7-day undo window ends |
| Connected AI apps and clients | Access lasts one hour at a time and is renewed while the app is in use; it ends after 30 days without use, or when you remove the app. Records of ended access are deleted 30 days later |
| Data export archive | 24 hours after it is ready |
| Database backups | Up to 30 days. Deleted data leaves the backups when they expire |
| Application logs | 3 to 30 days depending on severity |
| Server access logs | Up to 30 days |
| Rate-limit counters | Minutes to hours |
| Trial record | As a hash only (Section 3.7), until two years after the trial ended |
| Billing records | Creem and Apple keep invoices and tax records as the law requires them to. We keep your plan history while your account exists |
| App Store notifications | While your account exists. A notification that arrives after you delete your account is linked to no account; it holds only Apple's identifiers and dates, and we keep it as a billing record |
| Waitlist entry | Until you create an account, ask us to remove it, or we close the waitlist |
| Bug reports | Until you delete your account, or sooner if you ask us |
| Support email | Two years after the conversation ends |

**What account deletion does.** You request deletion in Settings after signing in again. For 7 days you can cancel. When the 7 days end, we cancel any active Pro subscription bought on the website (an App Store subscription is cancelled only in the App Store, and keeps billing until you do), revoke Needt's access at Google, stop calendar notifications we set up with Google and Microsoft, disconnect any apps you connected through Composio, and then delete your personal workspace and everything in it, your connected accounts and their synced data, mail, AI conversations and Memories, tokens, settings, push subscriptions and device tokens, any waitlist entry for your email, and log lines that mention you. Content you wrote in a **shared** workspace that others still use is anonymised: it is renamed, emptied and unlinked from you, so the workspace keeps its structure. Published links to your pages stop working.

---

## 9. International transfers

Our server and database are in the **EU (Finland)**. Some providers in Section 7 are in the **United States**. Where data goes to a country without an EU adequacy decision, we rely on the provider's certification under the EU-US Data Privacy Framework where it has one, or on the European Commission's Standard Contractual Clauses in the provider's data-processing terms.

Needt is operated from **Ukraine**, for which the European Commission has not adopted an adequacy decision. When we access the EU-hosted data from Ukraine, we do so as the controller, directly subject to the GDPR and with the same safeguards described in this notice.

You can ask ${PRIVACY_EMAIL} for a copy of the safeguards that apply to a transfer.

---

## 10. Security

- All traffic to Needt uses HTTPS.
- Passwords are stored only as bcrypt hashes.
- OAuth tokens for Google and Microsoft, CalDAV and iCloud passwords, IMAP credentials, your AI provider keys and AI OAuth tokens are encrypted in the database with AES-256-GCM.
- Personal API tokens, email-verification, password-reset and re-authentication tokens are stored only as hashes.
- IP addresses used for rate limiting are stored only as keyed hashes.
- Each account's data is scoped to that account and its workspaces. Deleting your account requires signing in again.
- Sessions last 30 days and are extended each time you use Needt; after 30 days without use you are signed out.
- **Sign out everywhere** in Settings, and resetting your password, end every session and revoke your personal API tokens.
- Signing out clears Needt's data from your browser's storage and offline cache, after sending any changes still waiting to sync.
- Error reports are reduced before they leave (Section 3.11).
- Database backups are taken daily, stored encrypted at rest by Cloudflare, and restored in a test environment every quarter.

No system is perfectly secure. If a personal-data breach is likely to put you at risk, we will tell you and the relevant authority as the law requires.

---

## 11. Cookies and storage on your device

We use only what is needed to run Needt: no advertising or cross-site tracking cookies, no cookies for analytics. A cookie banner appears only if you arrive through a link with campaign tags (utm_source and similar), and asks only about those optional tags in the table below. Until you accept, they are not stored on your device. Our self-hosted Umami counter (stats.needt.app, Section 2) sets no cookie and stores nothing on your device, and the product events (Section 3) are recorded on our server and set no cookie either.

| Name | Type | Purpose | Lifetime |
| --- | --- | --- | --- |
| \`__Secure-next-auth.session-token\` | Cookie, essential | Keeps you signed in | 30 days from your last use, or until you sign out |
| \`__Host-next-auth.csrf-token\` | Cookie, essential | Protects forms against cross-site request forgery | Browser session |
| \`__Secure-next-auth.callback-url\` | Cookie, essential | Returns you to the right page after sign-in | Browser session |
| \`__Secure-next-auth.state\`, \`__Secure-next-auth.pkce.code_verifier\`, \`__Secure-next-auth.nonce\` | Cookie, essential | Protects sign-in with Google, Apple and other providers while you are on their page | 15 minutes; the last one until you close the browser |
| \`needt_age_ok\` | Cookie, essential | Remembers that you confirmed your age and accepted the terms while you sign up with a provider | 30 minutes, or until you are signed in |
| \`needt-post-auth\` | Cookie, essential | Remembers the page to open once you have signed up | 1 hour, or until that page opens |
| \`needt-calendar-oauth-state-google\`, \`needt-calendar-oauth-state-outlook\` | Cookie, essential | Protects the calendar connection flow | 10 minutes |
| \`needt-mail-oauth-state-…\`, \`needt-mail-oauth-verifier-…\` | Cookie, essential | Protects the mailbox connection flow | 10 minutes |
| \`needt-tasks-oauth-state-google\`, \`needt-tasks-oauth-verifier-google\` | Cookie, essential | Protects the Google Tasks connection flow | 10 minutes |
| \`needt_pinterest_oauth\` | Cookie, essential | Protects the Pinterest connection flow | 10 minutes |
| \`needt_import_oauth\` | Cookie, essential | Protects the connection flow when you import from another app | 10 minutes |
| \`needt-account-reauth\` | Cookie, essential | Confirms it is you before account deletion and similar actions | 15 minutes |
| \`needt_consent\` | Cookie, essential | Stores your choice in the cookie banner (accepted or declined), shared by needt.app and use.needt.app | 180 days |
| \`needt_utm\` | Cookie, optional | Remembers the campaign tags (utm_source and similar) you arrived with, so we know which campaign led to your sign-up; set only after you accept the banner, and removed if you decline | 30 days |
| \`needt_utm\` | Tab storage on needt.app, optional | Carries the same campaign tags from one page of needt.app to the next; written only after you accept the banner | Until you close the tab |
| \`umami.disabled\` | Local storage on needt.app | Keeps the page-view counter off after you said No | Until you accept or clear site data |
| \`needt-ui\` | Cookie, preference | Remembers whether you chose the phone or desktop layout, if you choose one | Until you change it or clear site data |
| \`needt-look\` | Cookie, preference | Remembers your theme and accent, so pages open in the right colours | 365 days |
| \`needt-ob-resumed\` | Cookie, essential | Remembers that Home already sent you back to an unfinished setup, so it happens once | 30 days |
| \`needt-ob-banner-dismissed\` | Cookie, preference | Remembers that you closed the "finish your setup" banner | 30 days |
| \`theme\` and interface settings (calendar, task list, focus timer and similar) | Local storage | Remembers your interface preferences | Until you sign out or clear site data |
| Setup answers (names that start with \`ob3-\`) | Session storage, local storage, essential | Keeps the answers you give while setting up Needt (such as your first name, tasks and work hours), and your email address once you create an account, so a reload or a closed tab does not lose them | Used for at most 24 hours; deleted when the setup is finished, or the next time you open Needt after that. The session copy is deleted when you close the tab |
| \`needt-code-sent\` | Session storage, essential | Remembers the email address we sent a sign-in code to, so you can still enter the code if the page reloads; the code itself is not stored | 10 minutes, or until you close the tab |
| \`needt.push.wanted\` | Local storage, essential | Remembers that you allowed reminders during the setup, so this browser can start receiving them once you have an account | Until Needt first opens with your account, or you clear site data |
| \`needt.dl.boost\` | Local storage, needt.app only | Keeps a decorative counter on the download page; it stays on your device | Until you clear site data |
| \`task-data-storage\`, \`project-store\`, and the service worker's offline cache | Local storage, cache, IndexedDB | Lets Needt open quickly and work offline; holds copies of your tasks, projects and pages | Until you sign out or clear site data |

---

## 12. Your rights

If you are in the EU or EEA, you have the right to:

- **access** the personal data we hold about you and get a copy;
- **rectify** data that is wrong;
- **erase** your data;
- **restrict** processing in certain cases;
- **portability**: receive your data in a machine-readable format;
- **object** to processing based on our legitimate interests;
- **withdraw consent** where we rely on it, without affecting what we did before;
- **complain** to a data protection authority, in particular in the EU country where you live or work or where you think the problem happened. The [European Data Protection Board](https://www.edpb.europa.eu/about-edpb/about-edpb/members_en) lists them.

If you are in Ukraine, the Law of Ukraine "On Personal Data Protection" (No. 2297-VI) gives you, among others, the right to know where your data is and who processes it, to access it, to object to its processing, to have unlawful or inaccurate data changed or destroyed, to withdraw consent, and to complain to the Ukrainian Parliament Commissioner for Human Rights ([ombudsman.gov.ua](https://ombudsman.gov.ua)) or a court.

**How to use them.** Most you can use yourself in Settings:

- **Export:** in Settings, under Export. You get an email with a one-use download link to a compressed JSON archive of your data, valid for 24 hours.
- **Delete:** in Settings, Delete account. You sign in again to confirm; deletion happens after 7 days unless you cancel.
- **Correct, disconnect, forget:** edit your profile, disconnect accounts, and delete AI conversations and Memories in Settings.

For anything else, including leaving the waitlist, write to **${PRIVACY_EMAIL}** from the address on your account. We answer within one month, extendable by two more months for complex requests, in which case we tell you. We may ask you to confirm your identity. It is free unless a request is clearly unfounded or excessive.

---

## 13. Children

Needt is not for anyone under **16**. We do not knowingly collect data from children under 16. If you believe a child has given us data, write to ${PRIVACY_EMAIL} and we will delete it.

---

## 14. Changes to this notice

We post any change here and update the date at the top. If a change materially affects how we use your data, we tell you by email or in the app at least 14 days before it takes effect.

---

## 15. Contact

- Privacy and legal: **${PRIVACY_EMAIL}**
- Support: **${SUPPORT_EMAIL}**
- Postal address: available on request
`;
}
