# Imports launch (flag `imports`: Todoist, Notion)

Checked against both vendors' docs on 2026-12-24. Nothing here has met a real
account yet: step 4 is the first time.

## 1. Todoist app

1. Open <https://app.todoist.com/app/settings/integrations/app-management>, create an app.
2. Name `Needt`. Description must say: "Not created by, affiliated with, or supported by Todoist."
3. OAuth redirect URL, **exactly one** (a second one breaks the sign-in):
   `https://use.needt.app/api/imports/todoist/callback`
4. Copy Client ID and Client secret. Leave refresh tokens as they are.

## 2. Notion connection

1. Open <https://app.notion.com/developers/connections>, **New connection**.
2. Authentication method **OAuth**. Installable in **Any workspace** (cannot be changed later). The workspace you are in becomes its owner for good.
3. Redirect URI: `https://use.needt.app/api/imports/notion/callback`
4. **Configuration** tab, capabilities: **Read content** and **Read user information without email addresses**. Nothing else.
5. Copy OAuth client ID and secret.

## 3. Coolify

Add to **both** apps, `needt` and `need-worker`, as runtime variables, then redeploy both:

```
TODOIST_CLIENT_ID
TODOIST_CLIENT_SECRET
NOTION_CLIENT_ID
NOTION_CLIENT_SECRET
```

## 4. Check, then the flag

1. `/admin/flags` → `imports`: override **on for your account only**.
2. Settings → Data → Import: both buttons are enabled.
3. Todoist: import your own account. Check one of each: project, section, subtask two levels deep, label, priority, repeating task, task with a time, task comment, project comment.
4. Notion: share a few pages with a database, pictures and a nested page. Check paragraphs, lists, tables, files.
5. Run each import a second time: no duplicates.
6. Read the notes under each row. A failed run or anything odd: fix before step 7.
7. Add a `changelog.d/` fragment (no `chore-` prefix) so What's new announces it, then turn `imports` on for everyone. Off again = the buttons disappear; imported data stays.

## Later

Notion has deprecated the markdown format we read (`markdown_version=v1`) and
promises three months' notice before removing it. Moving to Notion-Version
`2026-12-01` means writing a `v2` reader first.
