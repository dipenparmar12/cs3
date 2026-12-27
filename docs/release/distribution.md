# Distribution, code signing and installation (PRD §126)

How CS3 is packaged, signed and verified, what is still needed from the project owner, and what users should expect on each platform.

**The short version:** every release artifact is currently **unsigned** — measured 2026-10-14 on a local `dist:portable` build: `CS3-1.0.0-windows-x64-portable.exe` and `win-unpacked\CloudStream 3 Desktop.exe` both report Authenticode status `NotSigned` (`tools/package/verify-signatures.mjs`; with `--require` it fails, as intended). That, not a defect in the app, is why Windows shows "Windows protected your PC / Unknown publisher" and macOS refuses to open the app. The pipeline now signs, notarises and verifies automatically once the credentials in §2 exist. Without them, a tag release is still published as the stable **Latest** release, with the first-launch steps for SmartScreen, Gatekeeper and AppImage in its notes; set `REQUIRE_SIGNING=true` (§2) to refuse unsigned releases instead.

Signing establishes **who published** a file. It does not make SmartScreen silent on day one (Windows also scores each file's reputation), and it does not stop an antivirus product from flagging a file. Those are handled separately (§5).

---

## 1. What ships

| Platform | Artifacts | Contents users need nothing else for |
|---|---|---|
| Windows x64 | `CS3-<v>-windows-x64-installer.exe` (NSIS, per-user, no admin) · `…-portable.exe` · `…-portable.zip` | Electron app, jlinked Java 21 runtime + extension sidecar, ffmpeg/ffprobe, mpv |
| macOS x64 / arm64 | `CS3-<v>-macos-<arch>.dmg` · `CS3-<v>-macos-<arch>.zip` | Same, minus mpv (`brew install mpv`, or mpv.app — both are found); arm64 uses Homebrew's ffmpeg (no static arm64 build exists) |
| Linux x64 / arm64 | `CS3-<v>-linux-<arch>.AppImage` · `.deb` · `.tar.gz` | Same, minus mpv (the distribution's, wired to VA-API; the `deb` recommends `mpv`, `aria2`) |
| All | `SHA256SUMS.txt`, `CS3-sbom.cdx.json` (CycloneDX 1.6) | — |

Thirteen packages and two support files per release; `tools/package/package-layout.mjs` is the list the pipeline checks against. The architecture is spelled `x64`/`arm64` in every name — electron-builder's own Linux spelling (`x86_64` for an AppImage, `amd64` for a deb) is overridden by `build-installer.mjs`; the deb's control field still says `amd64`, which is what dpkg reads.

No user installs Node, Bun, Java, Maven or ffmpeg to run a release. Tools the app downloads on first use (aria2c, yt-dlp, mpv on Windows) are verified before use: a publisher's own HTTPS origin, or a pinned SHA-256 for any mirror (audit SEC-03).

Per-platform facts a user can hit:

- **Linux AppImage** is the classic FUSE 2 type (electron-builder's default toolset): it needs `libfuse2` (`libfuse2t64` on Ubuntu 24.04), or run it with `--appimage-extract-and-run`. On Ubuntu 23.10+ the kernel restricts the user namespaces Chromium's sandbox uses; the AppImage's desktop entry passes `--no-sandbox`, but launched by hand from a terminal it may need `--no-sandbox` too. The **deb** installs an AppArmor profile and sets up `chrome-sandbox` in its postinst, so it needs neither. The tarball behaves like the AppImage without FUSE.
- **Linux arm64** has no uTP: `utp-native` publishes no linux-arm64 prebuild, and webtorrent falls back to TCP-only peers (it logs `WebTorrent: uTP not supported`). Torrents work; some swarms are slower.
- **macOS, unsigned builds** are signed ad hoc by `desktop/scripts/after-pack.cjs` — every Mach-O under `Contents/Resources` (JRE, ffmpeg, native modules) first, then the bundle — because `codesign --deep` does not sign binaries in Resources and Apple silicon kills an arm64 binary whose signature does not hold.

## 2. What the owner needs to provide

### Windows — choose one

**A. Microsoft Artifact Signing (Azure Trusted Signing)** — recommended. Microsoft-managed keys (nothing to store or lose), a publisher identity validated by Microsoft, and the cheapest route to a trusted Authenticode signature. Requires an Azure subscription and identity validation of the person or organisation that will appear as publisher.

Repository **secrets**: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` (a service principal with the *Trusted Signing Certificate Profile Signer* role).
Repository **variables**: `AZURE_SIGNING_ENDPOINT` (e.g. `https://eus.codesigning.azure.net`), `AZURE_SIGNING_ACCOUNT`, `AZURE_CERT_PROFILE`, `AZURE_PUBLISHER_NAME` (must equal the certificate's subject CN).

**B. A code-signing certificate (.pfx)** from a public CA. Secrets: `CSC_LINK` (base64 of the .pfx) and `CSC_KEY_PASSWORD`. Since 2023 such keys must live on hardware (HSM/token), which in practice means a cloud HSM or a signing service, not a file. Prefer A.

**C. SignPath Foundation** — free for open-source projects; the certificate is issued to *SignPath Foundation*, which is the publisher users see. Apply at <https://signpath.org/apply> (needs an existing release, the "Code signing policy" section in `README.md` and the release notes, and MFA on GitHub and SignPath). Acceptance is SignPath's decision. Once accepted, in SignPath: install the SignPath GitHub App on this repository, create a project linked to it as a trusted build system, a signing policy with an approver, and this artifact configuration (the uploaded artifact is a zip of the three Windows files; only the app's own exe inside the portable zip is signed, never the bundled ffmpeg, mpv or JRE):

```xml
<?xml version="1.0" encoding="utf-8"?>
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters>
    <parameter name="version" required="true" />
  </parameters>
  <zip-file>
    <pe-file path="CS3-*-windows-x64-installer.exe" product-name="CloudStream 3 Desktop" product-version="${version}">
      <authenticode-sign />
    </pe-file>
    <pe-file path="CS3-*-windows-x64-portable.exe" product-name="CloudStream 3 Desktop" product-version="${version}">
      <authenticode-sign />
    </pe-file>
    <zip-file path="CS3-*-windows-x64-portable.zip">
      <pe-file path="CloudStream 3 Desktop.exe" product-name="CloudStream 3 Desktop" product-version="${version}">
        <authenticode-sign />
      </pe-file>
    </zip-file>
  </zip-file>
</artifact-configuration>
```

Check `product-version` against a built file's properties (Windows may report `0.0.2.0` for `0.0.2`) and adjust in SignPath's editor, which validates the configuration on save.

Repository **secret**: `SIGNPATH_API_TOKEN` (a SignPath user with submitter rights). Repository **variables**: `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`. With `SIGNPATH_ORGANIZATION_ID` unset the workflow skips SignPath. Each release's Windows build then waits (up to an hour) for the approver to approve the request in SignPath. The files users download are signed; the app exe the installer unpacks is not (it carries no download mark, so SmartScreen does not check it), and the signature check skips `win-unpacked` for that reason (`--downloads-only`).

An EV certificate does **not** guarantee that SmartScreen is silent; Microsoft dropped EV's instant-reputation boost. Reputation builds from downloads of consistently signed files.

### macOS

An Apple Developer Program membership (paid), a **Developer ID Application** certificate, and notarisation credentials:

- Secrets: `CSC_LINK`, `CSC_KEY_PASSWORD` (the Developer ID certificate, .p12, base64);
- and either `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`, or an App Store Connect API key (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`).

The build signs with the hardened runtime and `desktop/build/entitlements.mac.plist`. That grants JIT and unsigned executable memory (V8 and the bundled JRE generate code) and disables library validation (the JRE's own dylibs, third-party media binaries), and nothing else. electron-builder notarises and staples when the Apple variables are present.

### Sentry (crash reports with readable stack traces)

Optional. Without it a release builds and ships; crash reports just point into minified code. The organisation (`dipenapps`) is in Sentry's **EU region**, so the CLI talks to `https://de.sentry.io` (`SENTRY_URL`, overridable by a repository variable of that name).

- Repository **variable** `CS3_SENTRY_DSN`: the project's DSN (Project → Settings → Client Keys). Turns Sentry on in the build. A DSN is not a secret; it is compiled into the app.
- Repository **secret** `SENTRY_AUTH_TOKEN`: an **organization token** (Settings → Developer Settings → Organization Tokens → Create New Token). It carries only `org:ci`, which covers source map upload and release creation, and it records its region, so it cannot be sent to the wrong one. A personal token works only with *Project: Read & Write* and *Release: Admin*, and is tied to one person; prefer the organisation token.
- Optional variables `SENTRY_ORG` (default `dipenapps`), `SENTRY_PROJECT` (default `cs3-desktop`).

Set or replace the token without it ever appearing on screen or in shell history (`gh` prompts for the value):

```powershell
gh secret set SENTRY_AUTH_TOKEN --repo dipenparmar12/cs3
```

Where it is used: every platform build uploads its own `dist/` and `dist-electron/` source maps for release `cs3-desktop@<version>`, under dist `<commit>.<platform>-<arch>` (for example `27c94f1….win32-x64`), which is what the app reports (`sentryDist` in `electron/telemetry/diagnostics.ts`). One platform's maps are not trusted for another: a Windows checkout has CRLF line endings and other paths, which can change the bundles and their hashed names. The publish job creates and finalises that release against the commit. Both steps are `continue-on-error`: a bad token, a Sentry outage or a 401 (how v1.0.0's first run stopped, 2026-12-12) leaves a release without source maps, never without packages. Look for the step's warning in the run.

To fill in source maps for a version whose upload failed: fix the token, then re-run that tag's failed jobs (`gh run rerun <run-id> --failed`). The re-run builds the same commit, whose hash starts the dist the shipped app reports, so its maps match. The upload step is `continue-on-error`, so a job whose upload failed still shows as passed: re-run the build jobs of that run, not only the failed ones. Maps from a different commit never match.

### Google Analytics (usage analytics)

Optional, and off in every build until set up. The app never holds the GA4 API secret: it posts batches to a relay that validates every field and forwards them (`tools/telemetry/ga4-relay.mjs`; the Apps Script version is generated from it). Viewers can turn it off: Settings → Privacy, on by default when the build includes the relay (`PRIVACY.md`).

1. Google Analytics → Admin → Data streams → the stream (`G-DKBYRHZX4E` is the default the relay uses) → **Measurement Protocol API secrets** → Create. Copy the secret.
2. Copy the generated relay to the clipboard and paste it over `Code.gs` in a new Apps Script project (script.google.com):
   ```powershell
   node --experimental-strip-types tools/telemetry/apps-script.mjs | Set-Clipboard
   ```
3. In the Apps Script project: Project Settings → **Script properties**: `GA4_API_SECRET` = the secret; optional `GA4_MEASUREMENT_ID` for another stream.
4. Deploy → New deployment → **Web app**, Execute as *Me*, Who has access *Anyone*. Copy the `/exec` URL.
5. Repository **variable** `CS3_ANALYTICS_URL` = that URL (not a secret: it is compiled into the app and only accepts the validated event shape):
   ```powershell
   gh variable set CS3_ANALYTICS_URL --repo dipenparmar12/cs3 --body "https://script.google.com/macros/s/<id>/exec"
   ```

The next tagged build carries it. A build made before the variable existed sends nothing, whatever the viewer chooses. A repository **secret** of the same name is read when the variable is absent (it was set as one on 2026-12-12); the variable wins when both exist.

#### Updating the relay

Needed whenever `relayVersion` in `desktop/src/types/telemetry.ts` goes up, and **before** the build that needs it goes out. An older relay loses what is new to it; the first version (2026-12-12) loses the whole batch around it.

1. Open the relay in Apps Script, run step 2 above again, paste over `Code.gs`, save.
2. Deploy → Manage deployments → **Edit** (pencil) → Version: **New version** → Deploy. Not "New deployment": that makes another address, and the app keeps using the old one.
3. Check it. This sends no usage event:
   ```powershell
   node --experimental-strip-types tools/telemetry/check-relay.mjs "https://script.google.com/macros/s/<id>/exec"
   ```
   It says `The relay is up, set up and current`, or what is wrong and what to do.

Every release runs the same check with `--warn` (job *Analytics relay*): it always ends well, and what is missing is a warning and a note at the foot of the run's page. It never stops a release. A build without a relay sends nothing and works the same; a build whose relay is too old loses its usage figures until the relay is updated, and then starts to count without a new build.

#### Reading the figures

`tools/telemetry/report.gs` fills a private Google Sheet from Google Analytics every morning: which extensions, repositories and providers work, why others fail, features, screens, searches, playback, versions and days. Free, and no key leaves Google. Set it up **before** the first build that sends the new events: Google Analytics splits by a field only from the day the field is registered.

1. Make a new Google Sheet, named `Cloud Stream 3 usage`, with the Google account that owns the Analytics property. Extensions → **Apps Script**.
2. Paste the script over `Code.gs` and save:
   ```powershell
   Get-Content tools/telemetry/report.gs -Raw -Encoding utf8 | Set-Clipboard
   ```
3. **Services** → **+** → *Google Analytics Admin API* → Add. Again for *Google Analytics Data API*. Keep the names `AnalyticsAdmin` and `AnalyticsData`.
4. Choose `setUp` above the code → **Run**. Google asks for permission for your own script, and says it has not verified the app: Advanced → Go to the project. It asks to see and edit Google Analytics (to register the fields), to change this one sheet, and to run each morning.
5. The Summary tab answers the questions; each has a tab with the detail. **CloudStream → Refresh now** in the sheet's menu refreshes it at once.

A source is called *Reliable* or *Failing* only from 20 tries on 3 installs. When the script changes in the repository, paste it again and run `setUp` again: it registers only what is missing.

To see one event arrive now, open Google Analytics → Reports → **Realtime** with the app running. The sheet follows within a day.

### Repository settings the pipeline relies on

Settings that only the owner can change, and what each must be:

| Where | Setting | Why |
|---|---|---|
| Settings → Actions → General → Actions permissions | Allow all actions, or allow `softprops/action-gh-release`, `signpath/*` and the `actions/*` ones | The release uses them |
| Settings → Actions → General → Workflow permissions | Either choice works | Each job asks for what it needs; only the publish job gets `contents: write` |
| Settings → Secrets and variables → Actions | `CS3_SENTRY_DSN`, `CS3_ANALYTICS_URL`, `CS3_COMMUNITY_URL`, `CS3_COMMUNITY_KEY` (variables); `SENTRY_AUTH_TOKEN` (secret); signing ones when ready | Above |
| Settings → General → Releases | Leave *immutable releases* off unless a release never needs re-uploading | The publish job drafts, uploads, then publishes |

**Do not push to `master` while a release or beta run is building.** `GITHUB_TOKEN` may create a tag only at a branch head. A tag push no longer names its commit when creating the release, so it is safe (fixed after v1.0.0 and v1.0.1 both failed publishing with `403 Resource not accessible by integration` on 2026-12-12, each because `master` had moved on during its build). A beta run still names its commit, because its tag does not exist yet: pushing to `master` during a beta build fails it the same way. Re-run it, or wait for it to finish before pushing.

**A Mac job cancelled after 15 minutes without a single step** ("The job was not acquired by Runner") means GitHub had no Mac machine free. Nothing is wrong with the code, and nothing is published, because no release goes out without its Mac packages. Wait a little, then press **Re-run failed jobs** on the run's page. Beta run 13 stopped this way, and so did the trial build after it (2026-12-23).

A run that failed after building can be finished without rebuilding: `gh run rerun <run-id> --failed`. It runs with the workflow file from the tag's own commit, so a workflow fix needs a new tag.

### Turning signing on as a requirement

Once credentials work, set the repository variable **`REQUIRE_SIGNING=true`**. From then on, a Windows or macOS build whose final artifacts are not validly signed **fails**, so a signing failure cannot become a release.

## 3. How the pipeline enforces it

`.github/workflows/release.yml` on a `v*` tag:

1. Checks on Windows, Linux and macOS: `tsc -b`, `bun run test --fast`, and the sidecar's `mvn test` (on all three — archive replacement and class-loader file handles are what differ on Windows).
2. One build job per target — `windows-latest` (x64), `macos-15-intel` (x64; `macos-13` was retired in December 2025), `macos-15` (arm64; `macos-14` was refused as unsupported on 2026-12-09), `ubuntu-22.04` (x64), `ubuntu-22.04-arm` (arm64; 22.04 on both so the packages need glibc 2.35, not 2.39). `tools/package/build-installer.mjs` builds; its report states the signing mode (`Microsoft Artifact Signing (<publisher>)`, `certificate + notarisation`, or `none`). It refuses to package for another architecture than the machine's: the JRE is jlinked from the host JDK and the media tools are verified by running them.
3. `tools/package/verify-package.mjs --arch <a> --version <v>` checks the package carries its runtime — sidecar jar, JRE, the classpath with `library-jvm` and the bridge, ffmpeg/ffprobe (and mpv + `mpv.com` on Windows), `node-datachannel` unpacked from the asar — that **every executable is built for the target CPU** (read from its ELF/PE/Mach-O header) and, off Windows, marked executable (`jspawnhelper` included), that `media/` holds no other platform's binary, and that every artifact exists under its release name.
4. `tools/package/smoke-package.mjs --installed` **installs and launches** the unpacked app and every artifact a user downloads (Windows: silent per-user NSIS install + uninstall, the portable exe, the zip; macOS: the dmg mounted and copied out, the zip; Linux: the AppImage via `APPIMAGE_EXTRACT_AND_RUN`, the deb via `apt-get install` + remove, the tarball), each **twice** against one throwaway profile, under xvfb on Linux. With `CS3_SMOKE_REPORT` set the app checks itself (`desktop/electron/smokeTest.ts`) and quits through its normal shutdown — see §3.1. A failed launch's logs are uploaded as `smoke-logs-<target>`.
5. `tools/package/verify-signatures.mjs` checks the **final** artifacts: Authenticode status *Valid* for the installer, portable exe and app exe; `codesign --verify --deep --strict` and `spctl --assess` for the `.app`, and whether a notarisation ticket is stapled. With `REQUIRE_SIGNING`, anything else fails the job.
6. Publish, only if every build job passed: `tools/package/verify-release.mjs` checks all thirteen packages, the SBOM and one signing record per target are present by name (a build that succeeded but uploaded less fails here), then SHA-256 sums, then the release is created **as a draft**, every file uploaded, and only then published — an upload that fails half-way leaves an invisible draft, never a release missing a platform. A plain `vX.Y.Z` is published as a normal release and marked **Latest**, signed or not (2026-12-09; an unsigned one carries the first-launch steps of `.github/release-notes.md`, and the job warns). Only a version with a prerelease part (a beta from `beta.yml`) is a GitHub prerelease. `REQUIRE_SIGNING=true` is what keeps an unsigned build from being released at all.

Credentials are exposed only to the build steps of tag releases and are never available to pull requests (`release.yml` does not run on `pull_request`). Workflows run with read-only tokens except the publish job. Every job has a `timeout-minutes`, so a hung launch fails the run instead of holding it for six hours.

Run the same checks locally after `bun run dist:win` (or `dist:mac`/`dist:linux` on those machines):

```bash
node tools/package/verify-package.mjs --version 1.0.0
```

```bash
node tools/package/smoke-package.mjs --installed --version 1.0.0
```

```bash
node tools/package/verify-signatures.mjs
```

### 3.1 What a smoke launch proves, and what it cannot

Each launch writes a report; a failed **required** check fails the release.

| Check | Required | Proves |
|---|---|---|
| `renderer` | yes | The window loaded, the preload bridge (`window.cloudstream`) exists, React drew into `#root` |
| `ffmpeg`, `ffprobe` | where bundled (all but macOS arm64) | The tool runs, and it is the **bundled** copy — a runner's own ffmpeg does not count |
| `mpv` | Windows | Same, for the native engine |
| `sidecar` | yes | The runtime provisioned into the profile, the JVM started **on the bundled JRE** (CI machines have their own Java; a fallback to it fails), answered `ping`, and can execute providers (`library-jvm` + bridge loaded) |
| `torrent` | yes | webtorrent and its native modules loaded for this OS/arch and the loopback stream server bound |
| `persistence` | yes | Launch 2 reads the counter launch 1 wrote and flushed — data survives quit + restart |
| `network` | no (`--require-network` makes it so) | One bundled repository's index fetched through the app's own network stack (`net.fetch`, DoH) |

From outside, `smoke-package.mjs` adds: exit code 0 within the deadline, the JVM's pid gone within 10 s of exit (no orphaned sidecar), no `shutdown_timeout` in the profile's log, and the reported version equals the tag.

Not covered by CI — no extension is installed in a CI smoke profile, nothing is searched, played or downloaded, and a CI runner has no GPU. Those depend on third-party sites, so they are the opt-in deep mode below and §3.2, not a release gate.

**Deep mode, on a real machine** — `node tools/package/smoke-package.mjs [--installed] --deep --version <v>`. Launch 1 additionally uses one community extension end to end, every step through `window.cloudstream` (the bridge the UI calls, so all four IPC layers are crossed — `desktop/electron/smokeDeep.ts`); launch 2 checks the extension survived the restart. Each step needs the one before, and the first failure ends the run with its reason.

| Step | Proves |
|---|---|
| `ext-install` | The repository index fetched, the `.cs3` downloaded, SHA-256 checked, DEX-translated and loaded by the sidecar on this OS |
| `ext-load` / `ext-kept` | The extension's providers are registered (launch 2: still registered, without reinstalling) |
| `search` / `search-again` | A search scoped to that provider returns results (launch 2: the archive on disk still loads in a fresh JVM) |
| `details`, `links` | `load()` and `loadLinks()` answer; direct links come back |
| `play` | `media:prepare` classifies a link and it **plays** on the engine chosen: mpv reports ≥ 2 s of playback position, a `<video>` reaches `currentTime` ≥ 2 s, or an HLS manifest leads to segment bytes |
| `play-in-app` | The same link again as the player's own "Play in this window" request (`force` + `avoidNativeEngine`), whichever engine played it first — a forced ffmpeg conversion into the app's `<video>`, the OS-sensitive half of the media pipeline; mpv as the answer fails. On failure the detail adds the element's `readyState`/`networkState`/buffered range and how many bytes the main process could read from the conversion itself |
| `download` | `download:request` with a task built by the app's own `buildDownloadTask` reaches 2 MB, then is removed with its file |

The target defaults to phisher98's `MovieBoxProvider` searching "Interstellar" (picked from this project's own provider analytics) and is set with `CS3_SMOKE_DEEP_REPO`, `CS3_SMOKE_DEEP_PLUGIN`, `CS3_SMOKE_DEEP_QUERY`. A deep failure says whether the provider or the package is at fault only together with its detail line: a provider that is down fails `search` or `links` on every OS alike.

### 3.2 Manual checklist on real hardware

Before the first non-preview release, and after any change to packaging, the sidecar, the media runtime or Electron: on **each** of Windows 11 x64, macOS on Apple silicon, macOS on Intel, Ubuntu 24.04 x64 (Wayland session), and one Linux arm64 machine. Record the date, machine and result for each line here.

1. **Install** the user-facing artifact (installer / dmg / deb; AppImage on one Linux machine), from a browser download so quarantine and SmartScreen apply. Note every warning shown; macOS: right-click → Open, or `xattr -dr com.apple.quarantine "/Applications/CloudStream 3 Desktop.app"`.
2. **Launch** from the Start menu / Launchpad / the desktop entry — not a terminal (a GUI launch has a different PATH: Homebrew's ffmpeg/mpv must still be found).
3. **Settings**: the extension runtime reports ready on the bundled Java (its path is under the app's resources), and the media tools show ffmpeg/ffprobe as included (Homebrew's on Apple silicon) and mpv where installed.
4. **Regions → extensions**: pick a region, let the starter extensions install, confirm the Extensions screen shows their providers loaded, and that no extension fails here that loads on Windows.
5. **Search** a common title; results arrive from several providers and indexers.
6. **Play** one direct HTTP source, one HLS source, one torrent; one HEVC/AC-3 file through the conversion path; one through mpv (its own window, hardware decode — `mpv:status`). Switch audio track and subtitles.
7. **Download** one direct source and one torrent; open the finished file from Downloads.
8. **Persist**: add to library, watch 2 minutes, quit, relaunch — Continue watching resumes the same source at the same position.
9. **Quit** from the menu and from the window close button; confirm no `java`/`mpv`/`aria2c` process survives (Task Manager / Activity Monitor / `ps`).
10. **Open with**: double-click a `.torrent`, click a `magnet:` link in a browser — the running app receives it; a second launch focuses the first window.
11. **Upgrade in place**: install this release over the previous one; library, extensions and settings are kept, and the runtime refreshes (`runtime-stamp.json` generation matches).
12. **Uninstall**: the app is removed; the profile (`%APPDATA%`, `~/Library/Application Support`, `~/.config`) is kept, by design.

## 4. What users see, and how to verify a download

| | Unsigned (today) | Signed |
|---|---|---|
| Windows installer | SmartScreen "Unknown publisher" — *More info → Run anyway* | Publisher shown; SmartScreen may still warn on a brand-new release until it gains reputation |
| Windows portable | Same | Same |
| macOS | "cannot be opened because the developer cannot be verified" | Opens normally once notarised |
| Linux | AppImage needs `chmod +x`; `.deb` installs with `apt install ./file.deb` | — (no OS-level signature; verify checksums) |

The supported install path never asks anyone to disable SmartScreen, Defender or Gatekeeper.

Verifying a download:

- **Checksum, any OS:** compare with `SHA256SUMS.txt` from the same release.
  - Windows: `Get-FileHash .\CS3-…-installer.exe -Algorithm SHA256`
  - macOS/Linux: `shasum -a 256 CS3-…` (or `sha256sum`)
- **Signature, Windows:** `Get-AuthenticodeSignature .\CS3-…-installer.exe` → `Status: Valid`, signer = the published publisher name.
- **Signature, macOS:** `codesign -dv --verbose=2 "/Applications/CloudStream 3 Desktop.app"` and `spctl -a -vv "/Applications/CloudStream 3 Desktop.app"` → `accepted, source=Notarized Developer ID`.

## 5. Antivirus detections and SmartScreen reputation

- **SmartScreen** warnings on a signed file mean low *reputation*, not malware. They fade as a consistently signed publisher accumulates clean downloads. Keep the publisher identity and signing method stable across releases.
- **A Defender or antivirus detection** is investigated before it is called a false positive: rebuild from the tag, compare SHA-256 with the release, scan the unpacked contents (the bundled JRE, ffmpeg and mpv are the usual triggers for heuristic engines), and check the SBOM for an unexpected dependency.
- **A confirmed false positive** is submitted through the vendor's official channel; for Microsoft, the Defender *Submit a file* portal (software developer submission), quoting the release URL and SHA-256.
- Nothing in the build obfuscates code, packs executables or alters publisher metadata to avoid detection, and nothing should.

## 6. Known limitations

- **The macOS and Linux packages have been built and smoke-launched only on GitHub's runners** (first full run 2026-10-19, all 13 packages; AGENTS.md §3) — never on a real Mac or Linux desktop: no Finder/desktop-entry launch, no Gatekeeper on a downloaded file, no GPU, no Wayland. §3.2 is what closes that. The deep mode (§3.1) has been run on Windows only.
- macOS signing and notarisation are configured but untested without a Developer ID; the entitlements are the documented minimum for Electron + a bundled JRE and may need adjusting on first notarisation.
- The Microsoft Store is not a target yet. CS3 downloads and runs third-party extension code and executables at run time; whether that is acceptable under the Store's current policies for desktop apps has to be checked against them before investing in an MSIX build, which would also need the JVM sidecar's process model reviewed.
- `appId` is `com.lagradost.cloudstream3.desktop` (the upstream author's namespace). Changing it changes the Windows install identity (uninstaller entry, user-data folder), so it needs a migration plan before a first signed release, not after.
- Linux packages are not published to a signed apt/rpm repository; integrity is the checksum file.
