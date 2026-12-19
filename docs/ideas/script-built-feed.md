# Idea: build the feed in the Apps Script

Status: to consider. Not planned or started.

## The idea

The scheduled Apps Script ([ADR 0002](../adr/0002-scheduled-rules-in-own-apps-script.md))
already fetches recent videos for the channels the rules name. It could fetch the whole feed
on its timer, for all subscriptions or only favourites, and hand it to YTailor through the
same web app. The secret would protect it the same way.

## Why

- **Instant load.** YTailor would show the script's feed right away, instead of spending a
  minute or so fetching channel by channel.
- **No sign-in needed to browse.** Reading the feed would only need the secret. Google
  sign-in would only be needed to add to playlists.
- **Quota.** The roughly 2 units per channel per refresh would move to the script's own Cloud
  project and its separate 10,000 units a day.
- **Reuse.** `fetchChannelVideos`, `mergeVideos` and Shorts filtering already run in the script
  bundle.

## Questions to settle

1. **Scope.** All subscriptions, or favourites only? The script needs the subscription list
   too (`Subscriptions.list` with `mine`). `src/script/client.ts` would need `ytAll`, which
   it lacks today.
2. **Where to keep it.** Script Properties allow 9 kB per value and 500 kB in total; a 30-day
   feed for many channels may not fit. Options:
   - CacheService: 100 kB per value, expires after at most 6 hours.
   - Splitting the feed across properties.
   - A file in Drive. That needs a Drive permission in the script. Check first that Google
     allows it alongside YouTube, since YTailor's own sign-in hit "scopes that cannot be
     requested together".
3. **Freshness.** How often should it run? Calls in Apps Script run one after another, not 20
   at a time like the browser. Time a run with real data against the 6-minute limit and the
   90 minutes of triggers a day.
4. **How YTailor uses it.** Probably: the local cache first, then the script's feed, then its
   own fetch only when the script's copy is stale or missing, or on a manual Refresh. When to
   ask the script, and how to show which copy is on screen?
5. **Size of the answer.** Send only videos newer than the copy YTailor already has?
6. **Privacy.** With the address and the secret, someone could read your subscriptions and
   feed, not just change rules. Is that acceptable, or should reading the feed need a second
   secret? Update `public/privacy.html` either way.
7. **One run or two.** Fold rules into the feed run (one fetch serves both), or keep separate
   triggers?

## Starting points in the code

- `src/script/main.ts`: the web app (`handle`), the scheduled run, storage.
- `src/api/feed.ts`: `fetchChannelVideos`, `mergeVideos`, `fetchSubscriptions`.
- `src/app.tsx`: `refresh()` and the start-up effect that loads the cached feed.
- `src/schedule.ts`: the request and reply types shared by YTailor and the script.
