# 0003. Apps Script code lives in this repo and is deployed locally with clasp

- Status: Accepted
- Date: 2026-12-18

## Context

Apps Script keeps its own version history, apart from git. The script reuses YTailor's feed
and rule code, so a copy pasted into the editor would drift from the app.

## Decision

The script's source is `src/script/`. Vite bundles it with the shared code into
`dist-script/Code.js`, with `appsscript.json` generated from `src/script/manifest.ts`. Tests run
the built bundle against fake Google services. `npm run deploy:script` uploads it with Google's
`clasp` CLI and updates one web app deployment, so its address never changes.

Deploys run from your own computer, not GitHub Actions: CI would have to store clasp's login,
which can rewrite a script that manages your YouTube account.

## Consequences

- One-time setup per computer: turn on the Apps Script API, `npx clasp login`, and a
  `.clasp.json` with the script ID. `.clasp.json` is not committed; the deployment ID is saved
  in it.
- A change to `src/script/` needs `npm run deploy:script` after merging; the page deploy does
  not cover it.
- Automatic deploys from CI can be added later if the trade-off changes.
