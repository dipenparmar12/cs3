# CloudStream 3 Desktop privacy notice

Settings → Privacy controls three optional services for this installation. All start on when the service is configured in the build. Each can be turned off independently. Incognito and enabling adult content pause sharing. Turning off usage analytics discards queued events. Resetting the analytics identifier starts a new history for future events. Previously delivered reports remain subject to the receiving service’s retention rules.

* **Error reports** send Sentry a technical category, application stack locations when available, release, build, OS family, architecture, runtime version, uptime and selected application lifecycle events. CS3 excludes raw exception messages, logs, memory dumps and screenshots.
* **Performance diagnostics** send sampled startup and selected operation durations to Sentry with build and platform information.
* **Usage analytics** send Google Analytics a random installation identifier, session and event times, application version, platform, release channel, known build distribution, and:
  * the screens opened and the active time on each, the features used (for example saving a title or adding a repository) and how often, and selected operation outcomes;
  * how searches and playback ended: found or not, played or not, how long it took, how many sources were tried, and whether the player stayed open for under a minute, up to five, or longer;
  * how each source did: the names of the repository, extension and provider, the extension's version, and how many attempts worked, found nothing or failed, with a category such as "timed out". Names are sent only for repositories on a public list (the app's own catalogue or the CloudStream community directory) and for sources built into the app. Anything you added yourself, such as a private repository, an extension file, a media server or a playlist, is counted as "unlisted" without its name.

  A Google Apps Script relay validates these fields and passes on nothing else. Advertising personalization and advertising user data are denied.

Reports exclude search words, media names, content links, viewing history, profile details and credentials. Network services receive connection information such as the connecting IP address. The relay uses a short-lived batch digest for duplicate suppression. Usage that could not be sent before the application closed is kept in its settings file and sent at the next launch, for up to two days. Turning usage analytics off, resetting the identifier, Incognito and enabling adult content each delete what is waiting.

CloudStream also connects to the catalogues, extensions, torrent peers, subtitle sites and other sources involved in your actions. GitHub receives release checks and downloads. You can turn off automatic app and extension updates in Settings. Each service applies its own privacy policy.

**Intro and credits times** (Settings → Player, off until you turn it on) ask three public databases, [SkipDB](https://skipdb.tv), [IntroDB](https://introdb.app) and [TheIntroDB](https://theintrodb.org), where the intro, recap and credits of the film or episode you are playing are. They receive its IMDb number, season, episode and length. Nothing is asked in Incognito.

**A source's own site.** You can open it from the provider's details to pass a check or sign in. The site's cookies stay on this computer until you choose **Forget this visit**. Extensions that read that site can use them. Not available in Incognito.

**Protected streams** (Widevine and PlayReady, Windows only) play in Microsoft Edge WebView2, which is part of Windows. Its module sends the stream's licence server a sealed request that identifies the module on this computer, and may fetch updates of itself. This happens only when you open such a stream. CS3 passes the request on without reading it. See [Microsoft privacy](https://privacy.microsoft.com/privacystatement).

**Community source ratings** (Settings → Sources, off until you turn it on) send the project's Supabase database a random installation identifier, the application version and platform, and per UTC day: provider, extension and repository names, your thumbs up or down with an optional reason (wrong title, advert, wrong language, poor quality, stopped working), and counts of searches, links, plays and downloads that worked, found nothing or failed. Titles, searches, links and viewing history are never sent; the title a rating is about is kept on this computer only, as a salted hash. Turning sharing off discards unsent counts and replaces the identifier. Using other viewers' ratings downloads one summary a day and sends nothing.

See [Supabase privacy](https://supabase.com/privacy), [Sentry privacy](https://sentry.io/privacy/) and [Google privacy](https://policies.google.com/privacy).
