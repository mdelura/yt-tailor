# 0001. No hosted backend; YTailor stays browser-only

- Status: Accepted
- Date: 2026-12-18

## Context

Two backend plans were drafted to get past the one-hour browser sign-in and to run rules while
the page is closed: Vercel + Neon with a daily cron, and Cloudflare Workers + D1 with WebSub
push. Both keep a Google refresh token with full YouTube access on a server we would run.

A big reason for a backend was the brand-account picker, which blocked silent sign-in renewal.
The YouTube channel has since moved off the brand account, so renewal works without it.

## Decision

Build no hosted backend. YTailor stays a static page on GitHub Pages that talks to Google
directly. The one need left, running rules on a schedule, is met by
[0002](0002-scheduled-rules-in-own-apps-script.md).

## Consequences

- No server holds YouTube access, and there is nothing to host, pay for or patch.
- Sign-in still lasts about an hour in the browser; renewal is quick without the account picker.
- The backend plans (`docs/backend.md`, `docs/backend-plan.md` on their branches) are not pursued.
