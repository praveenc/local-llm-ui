---
paths:
  - docs/CHANGELOG.md
---

Do not read `docs/CHANGELOG.md` whole. Read only the `## [Unreleased]` block:
`sed -n '1,/^## \[[0-9]/p' docs/CHANGELOG.md`.

Add the entry under `## [Unreleased]`, then the month (`### 2026-11`), then `#### Added`, `Changed`, `Removed`, or `Fixed`. Say what changed for the user, and what was wrong before for a fix. End with the PR link, for example `([#165])`, and add the link line at the bottom of the file.
