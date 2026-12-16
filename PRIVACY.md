# CloudStream 3 Desktop privacy notice

Settings → Privacy controls three optional services for this installation. All start on when the service is configured in the build. Each can be turned off independently. Incognito and enabling adult content pause sharing. Turning off usage analytics discards queued events. Resetting the analytics identifier starts a new history for future events. Previously delivered reports remain subject to the receiving service’s retention rules.

* **Error reports** send Sentry a technical category, application stack locations when available, release, build, OS family, architecture, runtime version, uptime and selected application lifecycle events. CS3 excludes raw exception messages, logs, memory dumps and screenshots.
* **Performance diagnostics** send sampled startup and selected operation durations to Sentry with build and platform information.
* **Usage analytics** send Google Analytics a random installation identifier, session and event times, application version, platform, release channel, known build distribution, screen categories, active intervals and selected operation outcomes. A Google Apps Script relay validates these fields. Advertising personalization and advertising user data are denied.

Reports exclude search words, media names, content links, viewing history, profile details and credentials. Network services receive connection information such as the connecting IP address. The relay uses a short-lived batch digest for duplicate suppression. Desktop queues live in memory and expire after an hour or when the application exits.

CloudStream also connects to the catalogues, extensions, torrent peers, subtitle sites and other sources involved in your actions. GitHub receives release checks and downloads. You can turn off automatic app and extension updates in Settings. Each service applies its own privacy policy.

See [Sentry privacy](https://sentry.io/privacy/) and [Google privacy](https://policies.google.com/privacy).
