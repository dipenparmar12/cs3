# CloudStream 3 Desktop privacy notice

Settings → Privacy controls three optional services for this installation. All start on when the service is configured in the build. Each can be turned off independently. Incognito and enabling adult content pause sharing. Turning off usage analytics discards queued events. Resetting the analytics identifier starts a new history for future events. Previously delivered reports remain subject to the receiving service’s retention rules.

* **Error reports** send Sentry a technical category, application stack locations when available, release, build, OS family, architecture, runtime version, uptime and selected application lifecycle events. CS3 excludes raw exception messages, logs, memory dumps and screenshots.
* **Performance diagnostics** send sampled startup and selected operation durations to Sentry with build and platform information.
* **Usage analytics** send Google Analytics a random installation identifier, session and event times, application version, platform, release channel, known build distribution, screen categories, active intervals and selected operation outcomes. A Google Apps Script relay validates these fields. Advertising personalization and advertising user data are denied.

Reports exclude search words, media names, content links, viewing history, profile details and credentials. Network services receive connection information such as the connecting IP address. The relay uses a short-lived batch digest for duplicate suppression. Desktop queues live in memory and expire after an hour or when the application exits.

CloudStream also connects to the catalogues, extensions, torrent peers, subtitle sites and other sources involved in your actions. GitHub receives release checks and downloads. You can turn off automatic app and extension updates in Settings. Each service applies its own privacy policy.

**Community source ratings** (Settings → Sources, off until you turn it on) send the project's Supabase database a random installation identifier, the application version and platform, and per UTC day: provider, extension and repository names, your thumbs up or down with an optional reason (wrong title, advert, wrong language, poor quality, stopped working), and counts of searches, links, plays and downloads that worked, found nothing or failed. Titles, searches, links and viewing history are never sent; the title a rating is about is kept on this computer only, as a salted hash. Turning sharing off discards unsent counts and replaces the identifier. Using other viewers' ratings downloads one summary a day and sends nothing.

See [Supabase privacy](https://supabase.com/privacy), [Sentry privacy](https://sentry.io/privacy/) and [Google privacy](https://policies.google.com/privacy).
