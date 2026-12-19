# Needt bot voice

Every string the Needt Telegram bot sends follows this page. Change the page
first, then the strings.

## The model: Monzo, cut down to Linear length

We looked at three products whose tone people quote with affection rather than
tolerate:

| Product                                   | What people like                                                                                  | Why we did not copy it whole                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **Monzo** (tone-of-voice guide, app copy) | Talks like a person, plain words, says what happened and what happens next, never "Dear customer" | Some lines are chatty for a chat that pings every morning                  |
| **Linear** (product copy, changelog)      | Short, exact, no exclamation marks, confident                                                     | Built for a screen, not a conversation; reads cold in a chat               |
| **Duolingo** (owl pushes)                 | Has a character, people screenshot it                                                             | Guilt and mascot jokes wear thin daily and would turn a planner into a nag |

We take **Monzo's stance** (a friend who is good with money talks to you in
plain words) at **Linear's length** (one or two lines, nothing decorative).

## Rules

1. **Say what changed, then stop.** "Done. 2 left today." not
   "✅ Task successfully marked as completed!"
2. **No exclamation marks.** Not one. Calm reads as competent.
3. **No bot-speak.** Never: "successfully", "Oops", "Sorry for the
   inconvenience", "Hello, user", "Please note", "Feel free".
4. **One emoji at most, and only as a mark.** It labels a row (🌅 morning,
   🌙 evening), it never decorates a sentence.
5. **Lowercase is not a style.** Normal sentence case, normal punctuation.
6. **Short lines.** A message fits a phone screen without scrolling; a list
   shows at most 8 rows and says how many more.
7. **Errors say what to do next.** Never blame the person, never show a code
   or a stack.
8. **No guilt.** Overdue is a fact with a way out, not a reproach.
9. **Plain verbs on buttons.** Done, Later, Open Needt. A button is one or two
   words plus the task title.
10. **English, second person, present tense.**

## The 10 samples

**1. Morning plan**

```
🌅 Today, Friday
1. Send invoice to Lena
2. Edit lookbook photos
3. Gym

Tap Done as you go. /tasks for the rest.
```

Buttons: `Done: Send invoice to…` `Later` (one row per task)

**2. Empty day**

```
Nothing planned for today.
Send me a task, or /add one, and I'll put it in.
```

**3. Done**

```
Done. 2 left today.
```

(last one: `Done. That's the day.`)

**4. Later**

```
Moved to Later. It's off today and waits in Someday.
```

**5. Overdue**

```
3 tasks are past their date.
Do them today, or tap Later to clear them off.
```

**6. Error**

```
That didn't go through on my side. Try again in a minute.
```

**7. Linked**

```
Linked to Maksym's Needt.
Your plan comes here at 08:00. /settings to change that.
```

**8. /add**

```
Added: Call the landlord.
It's in your tasks; I'll fit it into a day.
```

**9. Evening review**

```
🌙 Today: 4 of 5 done.
Left open: Edit lookbook photos.
Reply with tomorrow's tasks, one per line, or a voice note.
```

**10. /settings**

```
Morning plan: 08:00
Evening review: on (21:00)
```

Buttons: `Morning time` `Evening: off` `Pause` `Unlink`

## Fixed phrases

| Situation       | Text                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------- |
| Not linked      | `This chat isn't linked yet. In Needt open Settings → Connections and send me the 6 digits.` |
| Bad code        | `That code didn't work. Codes last 10 minutes and work once. Get a new one in Needt.`        |
| Too many tries  | `Too many tries. Wait 10 minutes and send the code again.`                                   |
| Too fast        | `Give me a minute, that was a lot at once.`                                                  |
| Unlinked        | `Unlinked. I won't message you here any more.`                                               |
| Unknown command | `I know /today, /tasks, /add, /settings and /stop.`                                          |
| Paused          | `Paused. No morning plan or evening review until you resume.`                                |
