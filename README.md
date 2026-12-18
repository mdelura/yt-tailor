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

1. Go to <https://console.cloud.google.com/> and create a project.
2. **APIs & Services → Library**: enable **YouTube Data API v3** and **Google Drive API** (Drive is only used to sync your settings).
3. **APIs & Services → OAuth consent screen** (Google Auth Platform): user type **External**, fill in the app name and your email. Under **Audience → Test users**, add your own Google account. Leave the app in *Testing*; no verification is needed for personal use.
4. **Data access → Add scopes**: add `https://www.googleapis.com/auth/youtube` and `https://www.googleapis.com/auth/drive.appdata` (the app also asks for `openid` and `email`, which need no setup).
5. **Clients → Create client**: type **Web application**. Under **Authorised JavaScript origins** add:
   - `http://localhost:5180`
   - your hosted origin, e.g. `https://<user>.github.io` (origin only, no path)

   Under **Authorised redirect URIs** add the full app addresses, with the trailing slash. They let an expired sign-in renew itself when you open the app, without a click:
   - `http://localhost:5180/`
   - your hosted app, e.g. `https://<user>.github.io/yt-tailor/`
6. Copy the client ID into `.env`:

   ```
   VITE_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   ```

   The client ID is not a secret. There is no client secret in this app.

The first sign-in shows a "Google hasn't verified this app" warning; choose *Continue*. That is expected for a personal, unverified app.

## Use on your phone (GitHub Pages)

1. Push this repo to GitHub (branch `main`).
2. **Settings → Pages → Source**: *GitHub Actions*.
3. **Settings → Secrets and variables → Actions → Variables**: add `GOOGLE_CLIENT_ID` with your client ID.
4. The included workflow builds and deploys on every push. Add the Pages origin to the OAuth client (step 5 above).

Favourites and rules sync between devices automatically (see *Settings sync* below).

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

Favourites, rules, the per-channel count and the Favourites layout are saved to a hidden app-data folder in your Google Drive, so PC and phone share them. The app cannot see any of your other Drive files, and the file does not appear in your Drive.

- Sync runs at start-up, after sign-in, a couple of seconds after any change, and when you return to an open tab. **Settings** shows the status and a *Sync now* link.
- The most recently changed copy wins as a whole. Videos a rule already handled are merged from both sides, so nothing is added twice.
- If you set the app up before sync existed: enable the Drive API and add the scope (steps 2 and 4 above), then sign out and sign in again and leave the Drive box ticked.
- Unticking the Drive box at sign-in simply turns sync off; everything else keeps working, and export/import still exists.

## Limits worth knowing

- **YouTube's own Watch Later cannot be used.** YouTube blocks it for all third-party apps. The clock icons therefore add to a normal playlist of your choice: it asks which one on first use, and **Settings → Favourites** changes it. The button you used stays highlighted; tapping the other one moves the video there (a move costs 100 quota units). A video already in that playlist is moved, never added twice. **Settings → Favourites → Second playlist** adds a second column of one-tap buttons (list icons), to the left of the clocks, which work the same way for another playlist.
- **Quota:** 10,000 units a day. A full refresh costs about 2 units per subscribed channel; each playlist add costs 50. The footer shows today's estimate. The feed is cached and auto-refreshes at most every 30 minutes.
- **Adding to the top** only works on playlists with manual ordering (the default).
- **Sign-in lasts about an hour**: a browser-only app gets no refresh token from Google. When it runs out, a banner offers *Continue*, and adding a video or opening playlists renews it on the spot. The app remembers your account's email as a login hint, so the Google popup skips the account chooser and usually closes by itself. The cached feed stays visible meanwhile.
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
