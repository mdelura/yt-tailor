# YTailor

A distraction-free YouTube subscriptions page: the last *N* videos from your favourite channels on top (a row per channel, or mixed into one list newest first: **Settings → Favourites → Favourites layout**), then every recent video from your subscriptions. Shorts are hidden, live streams are kept. Each video has a **+** button to add it to the top or bottom of one of your playlists, and two clock icons on its thumbnail that save it to the top or bottom of your Watch Later playlist in one tap.

Static site, no backend. It uses the official YouTube Data API with your own Google sign-in.

## Try it without any setup

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5180/?demo> for sample data.

## One-time Google setup (about 15 minutes)

Everything below lives in one Google Cloud project of your own. The Console works on one project at a time, chosen in the **project picker** at the top left; check it before each step. The links below open the right project if you replace `PROJECT_ID` with your project's ID (shown next to its name in the picker; it can differ from the name).

1. **Create the project**: <https://console.cloud.google.com/projectcreate>. Any name, e.g. `ytailor`; location *No organization*. No billing is needed.
2. **Enable two APIs**, each with **Enable**:
   - YouTube Data API v3: `https://console.cloud.google.com/apis/library/youtube.googleapis.com?project=PROJECT_ID`
   - Google Drive API, used only to sync your settings: `https://console.cloud.google.com/apis/library/drive.googleapis.com?project=PROJECT_ID`

   Both then show under **APIs & Services → Enabled APIs & services**.
3. **Google Auth Platform** (`https://console.cloud.google.com/auth/overview?project=PROJECT_ID`) → **Get started**: app name (e.g. `YTailor`), your email as support email, audience **External**, your email as contact. Then:
   - **Audience**: leave the status on *Testing* (don't publish; no verification is needed for personal use). Under **Test users**, add the Google account you use YouTube with.
   - **Data access → Add or remove scopes**: add `https://www.googleapis.com/auth/youtube` and `https://www.googleapis.com/auth/drive.appdata` (paste them under *Manually add scopes* if the list doesn't show them), then **Save**. The app also asks for `openid` and `email`, which need no setup.
   - **Branding** (optional): app home page `https://<user>.github.io/yt-tailor/` and privacy policy `https://<user>.github.io/yt-tailor/privacy.html`.
4. **Clients → Create client**: type **Web application**. Under **Authorised JavaScript origins** add (origin only, no path, no trailing slash):
   - `http://localhost:5180`
   - your hosted origin, e.g. `https://<user>.github.io`

   Under **Authorised redirect URIs** add the full app addresses, with the trailing slash. They let an expired sign-in renew itself when you open the app, without a click:
   - `http://localhost:5180/`
   - your hosted app, e.g. `https://<user>.github.io/yt-tailor/`

   Changes can take a few minutes to apply; an `origin_mismatch` or `redirect_uri_mismatch` error right after saving usually just means waiting.
5. Copy the client ID into `.env` (restart `npm run dev` afterwards; Vite reads it at start-up):

   ```
   VITE_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   ```

   The client ID is not a secret. The client secret Google shows is not used; there is no API key either.

The first sign-in shows a "Google hasn't verified this app" warning; choose *Continue*. That is expected for a personal, unverified app.

## Use on your phone (GitHub Pages)

1. Push this repo to GitHub (branch `main`).
2. **Settings → Pages → Source**: *GitHub Actions*.
3. **Settings → Secrets and variables → Actions → Variables**: add `GOOGLE_CLIENT_ID` with your client ID.
4. The included workflow builds and deploys on every push. Add the Pages origin and address to the OAuth client (step 4 above).

The client ID is built into the page, so after changing the variable run the workflow again (**Actions → Deploy to GitHub Pages → Run workflow**).

Favourites and rules sync between devices automatically (see *Settings sync* below).

## Moving to another Google Cloud project

To replace the Cloud project, e.g. a temporary one, with a new one:

1. **Settings → Export settings** as a backup.
2. Do the whole *One-time Google setup* in the new project.
3. Put the new client ID in `.env` and in the `GOOGLE_CLIENT_ID` repository variable, then run the deploy workflow again.
4. On each device: **Sign out**, reload, and sign in again with the Drive box ticked.

Settings stay in the browser when you sign out. The Drive app-data folder belongs to the Cloud project, so the new project starts with an empty one, and the first sync fills it from the device you sign in on. When several devices sync, the most recently changed copy wins, as usual. If a device shows empty settings, use **Import settings** with the backup; the schedule connection is kept, as it is never part of an export.

The scheduled Apps Script is not affected: it uses its own Cloud project. To check, open its **Project Settings → Google Cloud Platform (GCP) Project**; it should be the default project, not the one you are leaving.

Once everything works, delete the OAuth client in the old project or shut the project down (**IAM & Admin → Settings → Shut down**). The new project also gets its own 10,000 units of daily quota.

## Playlist rules

**Settings → Rules** lets you say "new videos from this channel whose title starts with X go to the top (or bottom) of that playlist". Rules run in the browser after every feed refresh while you are signed in, or on demand with **Run rules now**. To run them while the page is closed, see *Rules on a schedule* below.

- A new rule starts with videos from the last 24 hours, then picks up everything new since its last run.
- Catch-up is limited to what the feed holds: the latest 10 videos per channel, up to 30 days back.
- A video is never added twice: each rule remembers what it handled and checks the playlist first.
- Each add costs 50 quota units; one run adds at most 20 videos and leaves the rest for the next run.
- Rules sync between devices together with favourites.

## Rules on a schedule (optional)

Your own [Google Apps Script](https://script.google.com) can run the rules once or twice a day on Google's servers, with YTailor closed and your devices off. The code is in `src/script/` and is uploaded with Google's `clasp` tool. YTailor sends the script your rules whenever you change them; the script sends back what it added.

One-time setup, signed in with the account you use in YTailor:

1. On <https://script.google.com>, open or create a project for it. Its existing code will be replaced. Leave it on its default Google Cloud project: linked to a project in *Testing*, its access may expire after 7 days.
2. Turn on **Google Apps Script API** in your [Apps Script settings](https://script.google.com/home/usersettings), so `clasp` can upload.
3. In this repo, run `npx clasp login` and allow access. This lets `clasp` on this computer manage your Apps Script projects; `npx clasp logout` removes that again.
4. Create `.clasp.json` in the repo root with the project's ID (**Project Settings → IDs → Script ID**). The file is not committed.

   ```json
   { "scriptId": "<script ID>", "rootDir": "dist-script" }
   ```

5. Run `npm run deploy:script`. It builds the script, uploads it, publishes it as a web app and prints its address. The deployment ID is saved to `.clasp.json`, so later deploys keep the same address.
6. Reload the Apps Script editor, choose `setup` in the toolbar and click **Run**. Grant access when asked: the script asks for YouTube only. The log shows the **Address** and a new **Secret**.
7. In YTailor, **Settings → Schedule**: paste both and click **Connect**.
8. In Apps Script, **Triggers** (clock icon) → **Add trigger**: `runYTailorRules`, *Head*, *Time-driven*, *Day timer*, and an hour (in the script's time zone, set by `timeZone` in `src/script/manifest.ts`). Set failure notifications to *Notify me immediately*. Add a second trigger for a second run a day.

How it behaves:

- Each request from YTailor carries the secret; without it the script does nothing. Even with it, a request can only change which rules run. The script adds only videos it finds itself on the channels the rules name, at most 20 per run.
- The secret syncs between your devices with the other settings but is left out of **Export settings**. To replace it, run `setup` again, then **Disconnect** and **Connect** with the new one.
- The script keeps its own copy of the rules. YTailor updates it a few seconds after any rule change, whenever it is open; no Google sign-in is needed for that. Videos either side added are merged, so nothing is added twice.
- **Settings → Schedule** shows the last run, any error, and recent additions.
- **Disconnect** clears the script's rules. Delete the trigger to stop the script altogether.
- The script uses its own Cloud project's quota, separate from YTailor's: about 2 units per channel with an enabled rule, plus 1 per new match and 50 per add.
- After a change to `src/script/`, run `npm run deploy:script` again. Triggers and the web app both pick up the new code.

## Settings sync

Favourites, rules, the per-channel count, the Favourites layout, the Watch Later and second playlists, and the schedule connection are saved to a hidden app-data folder in your Google Drive, so PC and phone share them. The app cannot see any of your other Drive files, and the file does not appear in your Drive.

- Sync runs at start-up, after sign-in, a couple of seconds after any change, and when you return to an open tab. **Settings** shows the status and a *Sync now* link.
- The most recently changed copy wins as a whole. Videos a rule already handled are merged from both sides, so nothing is added twice.
- If you set the app up before sync existed: enable the Drive API and add the scope (steps 2 and 3 above), then sign out and sign in again and leave the Drive box ticked.
- Unticking the Drive box at sign-in simply turns sync off; everything else keeps working, and export/import still exists.

## Limits worth knowing

- **YouTube's own Watch Later cannot be used.** YouTube blocks it for all third-party apps. The clock icons therefore add to a normal playlist of your choice: it asks which one on first use, and **Settings → Favourites** changes it. The button you used stays highlighted; tapping the other one moves the video there (a move costs 100 quota units). A video already in that playlist is moved, never added twice. **Settings → Favourites → Second playlist** adds a second column of one-tap buttons (list icons), to the left of the clocks, which work the same way for another playlist.
- **Quota:** 10,000 units a day. A full refresh costs about 2 units per subscribed channel; each playlist add costs 50. The footer shows today's estimate. The feed is cached and auto-refreshes at most every 30 minutes.
- **Adding to the top** only works on playlists with manual ordering (the default).
- **Sign-in lasts about an hour**: a browser-only app gets no refresh token from Google. When you open the app after that, it renews the sign-in by a quick redirect to Google, without a click. If that fails, a banner offers *Continue*, and adding a video or opening playlists renews it on the spot. The app remembers your Google account ID as a login hint, so the Google popup skips the account chooser and usually closes by itself. The cached feed stays visible meanwhile.
- **Shorts filtering** relies on YouTube's per-channel `UULF…` (videos) and `UULV…` (live) playlists. They work reliably but are not officially documented.

## Terms

This app only uses the official API, links to youtube.com for playback, and keeps cached data for at most 30 days, in line with the YouTube API Services Terms. If you ever share it publicly, avoid "YouTube"/"YT" in its name and get the OAuth app verified.

## Scripts

- `npm run dev` – local dev server
- `npm test` – unit tests
- `npm run build` – type-check and build to `dist/`
- `npm run build:script` – bundle the scheduled Apps Script to `dist-script/`
- `npm run deploy:script` – build and upload it (see *Rules on a schedule*)

Design decisions and why they were made: [docs/adr](docs/adr/README.md).
