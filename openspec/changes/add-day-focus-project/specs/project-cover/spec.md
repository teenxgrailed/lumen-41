## ADDED Requirements

### Requirement: A project can have a cover image

A project SHALL be able to carry one cover image, in addition to its colour and icon. `Project.coverUrl` SHALL be a same-origin path to the image or null. The image SHALL be JPEG, PNG or WebP of at most 1 MB, checked by content (magic bytes), not by file name or declared type. Anyone who can see the project SHALL be able to read the cover; only people who can edit the project SHALL change or clear it. Deleting the project SHALL delete the image.

#### Scenario: Upload
- **WHEN** a person who can edit the project uploads a 400 KB PNG
- **THEN** `coverUrl` is set and a GET of that path returns the image with the right content type

#### Scenario: Too large or wrong type
- **WHEN** the file is 2 MB, or is a GIF, or an HTML file named `cover.png`
- **THEN** the upload is refused with a validation error and the old cover stays

#### Scenario: Replace
- **WHEN** a new image is uploaded
- **THEN** `coverUrl` changes (new version) so caches show the new image

#### Scenario: Clear
- **WHEN** the person clears the cover
- **THEN** `coverUrl` is null, the bytes are deleted and the project shows its colour and icon again

#### Scenario: No edit rights
- **WHEN** a member who cannot edit the project uploads a cover
- **THEN** the call is refused and nothing changes

### Requirement: The cover is reachable from outside

`needt_update_project` SHALL accept `coverUrl`: an `https` image URL, or null to clear. The server SHALL download the image once through a guarded fetch (public hosts only, redirects re-checked, the same size and type limits, a short timeout), store the bytes, and never keep the remote URL. `needt_get`, `needt_list`, the project REST responses and `needt_day_focus_get` SHALL include `coverUrl`. `docs/connector-api.md` SHALL describe the upload, the clear and the URL form.

#### Scenario: Set from a URL
- **WHEN** a connection with `needt.write` sets `coverUrl` to a public https JPEG under 1 MB
- **THEN** the project's `coverUrl` becomes a same-origin path and the remote URL is not stored

#### Scenario: Private address
- **WHEN** the URL resolves to a private or loopback address, or redirects to one
- **THEN** the call is refused and nothing is fetched or stored

#### Scenario: Not an image
- **WHEN** the URL returns HTML
- **THEN** the call is refused with a validation error

#### Scenario: Undo
- **WHEN** a cover change is undone through `needt_undo` with its `actionId`
- **THEN** the previous cover (or none) is back

### Requirement: Marks fall back when there is no cover

Anywhere a project is shown as a mark (the day focus widget first), a project without a cover, or whose cover fails to load, SHALL show its colour with its icon, or with its first letter when it has no icon. A project with no colour SHALL use the neutral mark colour.

#### Scenario: No cover, has icon
- **WHEN** a project has colour and icon but no cover
- **THEN** its mark is the colour with the icon

#### Scenario: No cover, no icon
- **WHEN** a project has a colour only
- **THEN** its mark is the colour with the first letter of its name

#### Scenario: Image fails
- **WHEN** the cover request fails or returns 404
- **THEN** the mark shows the fallback and no broken-image glyph is visible
