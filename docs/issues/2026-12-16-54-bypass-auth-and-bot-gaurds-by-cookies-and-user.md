---
issue: 54
url: https://github.com/dipenparmar12/cs3/issues/54
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, provider, security]
---

# #54 Bypass auth and bot gaurds by cookies and user sessions

- **Issue:** [#54](https://github.com/dipenparmar12/cs3/issues/54)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `provider` `security`

## Update 2026-12-27 (2): signed in, for one source only

**Built**
- A sign-in now works on a site that only has a login page. The source's own requests carry it (`SiteVisits.kt` in the bridge), and so do the hidden pages it opens on that site.
- **Only the source it was opened from uses it.** Opening the site from a source's details is the leave for that source; another one that reads the same site says so and has to be opened itself. There is no extra question. Kept per profile, not in a backup.
- The browser all extensions share is given only the proof of a passed check (`cf_clearance` and the like), never a sign-in.
- Not used in Incognito.
- **Open its site** also stands beside a source that failed, in the source list of a search. When the window closes, the failed sources are asked again.

**Checked:** tests on both sides (the Java one with real requests: not sent to another host after a redirect, not to another source); a made-up site with a sign-in in the app's own browser engine.

**Not checked:** a real source with a real account.

**Limits**
- An extension that builds its web client from nothing, instead of the app's, does not get the sign-in.
- A site that changes its session at every request signs the source out; open the site again.

## Update 2026-12-27: a page the viewer can see

**Built**
- Extensions, a provider's details, **Its site**: opens the source's own site in a window. What the visit earns (a passed check, a sign-in) is used after the window closes and kept until **Forget this visit**.
- The window has its own session with normal certificate checks, because the hidden browser accepts any certificate. Only the cookies of that one site are handed over, and from then on the hidden browser wants a valid certificate for it too.
- Not offered in Incognito, since a visit is kept on disk.

**Checked** in a real browser window against a made-up local site: the cookie arrives, an invalid certificate is refused, forgetting removes it from both. Tests in `siteWindow.test.mts`. Not tried with a real source or a real Cloudflare check.

**Left**
- A source that sends plain requests to a site with only a login wall does not send the sign-in; the cookies are asked for at a Cloudflare check, or when the source opens a page. That needs a change in the Java part (`CloudflareKiller.kt`), which could not be built on this PC.
- The button is in the provider's details only, not beside a failed search.
- An extension can read the session of a site it reads. Whether each extension should be allowed separately is the owner's decision.

## Update 2026-12-22: checked against the code

In the code: a site's check is passed once in a hidden page and its clearance kept (`cs3/clearance.ts`).

Left: a page the viewer can see and sign in on.

## Summary

When a provider hits a bot check or login wall, show the real browser tab so the user can log in or solve it. Save cookies and sessions, and do not skip such providers.

## Details

- Android CloudStream has no login-and-save-cookies flow; desktop should add one.
- Open a visible browser tab on challenge, let the user complete it, then reuse the session.
- Stop filtering out providers that are only blocked by guards.

## Current state in the repo

- Cloudflare clearance is solved in an offscreen window: `cs3/clearance.ts`, `cs3/clearanceRelay.ts`, `cs3/webViewHost.ts`.
- A user-visible tab and per-host session save are not found.

## Open questions / next steps

- Define per-host session storage and what it may read (security review needed).

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
