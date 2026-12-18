# 0002. Scheduled rules run in your own Apps Script, reached with a secret

- Status: Accepted
- Date: 2026-12-18

## Context

Rules should run once or twice a day with YTailor closed. Options weighed: an Android app with
a background job (a whole second app to build and keep signed in), and a Google Apps Script,
which runs on Google's servers under your own account with no token for us to keep.

The first Apps Script version read the rules from a settings file in Drive. That moved sync
from the hidden app-data folder to a visible file, which needs the `drive.file` scope. Google
refuses `youtube` and `drive.file` in one sign-in request ("scopes that cannot be requested
together"), so nobody could sign in once it was deployed. It was reverted the same day.

## Decision

The script is published as a web app (runs as you, open to anyone) and keeps its own copy of
the rules in Script Properties. YTailor sends it the rules a few seconds after any change; the
script answers with the videos it handled and how its last run went. Settings sync stays in the
Drive app-data folder, unchanged, so YTailor asks for no new scopes.

Every request must carry a secret that the script's `setup` function generates. Without it the
script does nothing. It asks for the YouTube scope only.

Rejected: verifying a Google sign-in token in the script instead of a secret. The script would
need permission to call other services, beyond YouTube-only access.

## Consequences

- Rules run with every device off; failures show in **Settings → Schedule** and Google's
  trigger failure emails.
- Someone with both the address and the secret can only change which rules run. The script
  adds only videos it finds on the channels the rules name, at most 20 per run.
- The secret syncs between devices with the settings, and is left out of exported files.
- A device that has not synced cannot overwrite newer rules: the script keeps the copy with the
  later `updatedAt`, and merges handled videos from both.
- The script uses its own Cloud project's quota, separate from YTailor's.
- Lesson: a change to sign-in scopes is tried with the real account from `npm run dev` before
  it goes to `main`.
