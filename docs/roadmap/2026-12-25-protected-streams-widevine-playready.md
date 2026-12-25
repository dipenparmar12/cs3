# Protected streams: Widevine and PlayReady

**Status:** built for Windows on `claude/2026-12-protected-streams`, merged into `claude/2026-12-updates-v2` on 2026-12-25. What has and has not been played is in section 8.

## 1. Objective

- A stream protected with Widevine or PlayReady plays in the app's own player when its licence server grants a licence.
- The app stays on the **official Electron build**. Nothing else in it depends on the part that plays protected streams.
- No key is extracted, no module is copied or imitated, no protection is removed. Where the licence server says no, the app says so.

## 2. What was found

Official Electron carries neither module, and cannot be given one: Widevine is compiled out of its builds, and Chromium turns PlayReady on only for Chrome- and Edge-branded builds (`enable_playready = is_win && is_chrome_branded`).

| Route | Widevine | PlayReady | Cost | Verdict |
|---|---|---|---|---|
| Replace Electron with castLabs' build | yes | no | Whole app rests on a third party's build, some patch releases behind. Each Windows and Mac build signed through a castLabs account | Refused: dpn, 2026-12-25 |
| Second player built on castLabs' Electron, fetched on first use | yes | no | About 100 MB more, a second Electron to update, same signing | Kept for Mac and Linux, section 9 |
| **Microsoft Edge WebView2, which Windows already has** | yes | yes, where Windows offers it | 0.9 MB in the installer. Microsoft updates and licenses the modules | **Built** |
| Windows' own Media Foundation player | no | yes | Native code, no Widevine | Not needed |

Corrections to [the media plan](./2026-12-24-universal-media-support-plan.md), sections 3.7, 5.6 and 15:

- A licence agreement with Google is **not** required to sign castLabs' build. castLabs' own signing service (EVS) replaced it.
- castLabs' build does **not** bring PlayReady.

## 3. How it works

```
player controls (unchanged) ── mpv:* calls ── main process ── ProtectedEngine
                                                               │ stdin/stdout, one JSON object a line
                                                 cs3-protected-player.exe (15 KB)
                                                               │ WebView2, in the child window mpv also uses
                                                 protected-player.html (Shaka) ── stream, through the app's proxy
                                                               └── sealed licence request ── app ── licence server
```

- `PlaybackEngine.prepare` gives such a stream the strategy `PROTECTED`. It never reaches FFmpeg, mpv or an external player.
- `ProtectedEngine` answers the same calls as `MpvEngine` and reports the same `MpvSnapshot`, so controls, mini player, menus, resume and progress are the ones people know.
- The licence request passes through the app because a page may not set the headers some servers ask for. The app adds only the headers the source declared for its licence, as Android does, and never reads the request or the answer.
- One process per stream. It ends with the stream, and with the app.

| File | Role |
|---|---|
| `desktop/native/protected-player/Cs3ProtectedPlayer.cs` | Opens one page in WebView2 and passes messages |
| `desktop/src/protected/` | The page and the message types |
| `desktop/electron/media/protectedEngine.ts` | Process, licence passage, snapshots |
| `tools/package/build-protected-player.mjs` | Fetches Microsoft's SDK by checksum and compiles the program with the C# compiler Windows has |

## 4. Requirements

1. Ordinary playback, start-up time and offline use do not change. Nothing here runs before a protected stream is opened.
2. A build without the program works, and says that protected streams need it. A failed build of the program is a warning.
3. The module and its licence are never written to the installer, a log or a backup.
4. The page can go nowhere, open nothing and save nothing. Camera, location and clipboard are refused.
5. Licence headers are never logged.
6. A protected stream is not offered to external players, conversion or download: each would give a file nothing can open.

## 5. States

| State | What the viewer sees |
|---|---|
| Opening | The usual loading screen |
| Playing | The usual controls. Quality, sound and subtitle menus from the stream |
| Licence allows less than the source has | "This stream's licence allows up to 540p on this computer. The source also has 1080p." once |
| Licence refused | "The Widevine licence server refused this request (HTTP 403)…", then the next source |
| No licence address | Says that the source gave none |
| Licence server or stream unreachable, offline | Says that it could not be reached |
| PlayReady not offered by Windows | Says so and names the graphics driver |
| WebView2 missing | Says to install Microsoft Edge WebView2 |
| Mac, Linux | "…which the app can open on Windows only", before anything loads |

The exact words are in `protectedFailureMessage` (`src/protected/protocol.ts`) and `unavailableMessage` (`protectedEngine.ts`).

## 6. Limits that are not ours

- **Resolution.** This is software Widevine (level 3). Large services limit it, often to 480p or 540p. Many also refuse any app they do not know.
- **PlayReady needs Windows and a graphics chip to agree.** It was not offered on any test machine without one.
- **Extensions must supply the licence address.** One that sends none cannot play.
- **Screenshots and picture-in-picture of a protected film may be black.** That is Windows.

## 7. Performance

| | Budget | Measured |
|---|---|---|
| Added to app start | 0 | 0: nothing is started or asked |
| Added to the installer | under 2 MB | 0.9 MB |
| First protected stream after a start | under 8 s | 10 to 15 s on a slow test machine |
| Later protected streams | under 5 s | 2.6 to 4.3 s |

## 8. Checks

Run on GitHub's Windows Server 2025 machines, in the real app, 6 s of each stream, no graphics chip.

| Stream | Built app | `bun run dev` |
|---|---|---|
| Widevine, DASH (Google, Shaka) | plays, 0 dropped | plays, 1 dropped |
| Widevine, HLS (Google, Shaka) | plays, 0 dropped | plays, 0 dropped |
| Widevine, 1080p, licence with a token (Axinom) | plays, 0 dropped | plays, 0 dropped |
| PlayReady, 1080p, licence with a token (Axinom) | Windows does not offer PlayReady there; the app says so | same |

- First protected stream after a fresh start: 10 to 15 s to the picture on those machines, because WebView2 sets up its folder. Later ones: 2.6 to 4.3 s.
- The same three Widevine streams also played on Windows 11 in the player alone, outside the app.
- Ordinary formats on Windows, 10 samples: 9 play as before. `clearkey hevc` fails, and fails the same way without this work (`134eba1`). It plays on Linux. Not looked into.
- Type check and all 351 test files pass on Windows and Linux.
- Also played from a packaged build (`win-unpacked`), all three.
- Checked while playing: pause, seek, speed, volume, mute, quality, sound track, the stream's own subtitles, a subtitle file of your own, 16:9, and the controls over the picture.

**PlayReady has not been played anywhere yet.** To test it on a PC with a graphics chip, from `desktop/`:

```
bun run build:media
node_modules/.bin/vite build
node ../tools/e2e/format-matrix.mjs --protected
```

Or open `tools/e2e/protected-streams.m3u` in the app.

Also not tested: a stream from a real extension, a long film, a second screen, and Widevine at the hardware level.

## 9. Mac and Linux

There Widevine can come only from castLabs' Electron, and PlayReady not at all. If it is wanted, the same page would run in a **separate, optional** player on that build, fetched on first use, so that the app still stays on official Electron. For Mac it needs an EVS account, which is free and dpn's to open:

```
python3 -m pip install castlabs-evs
python3 -m castlabs_evs.account signup
python3 -m castlabs_evs.vmp sign-pkg <folder that holds the player>.app
```

Signing goes before Apple's own code signing. Windows needs none of this: the modules belong to WebView2, which Microsoft signs.

## 10. Acceptance

- [x] The three Widevine test streams play in the real app on Windows.
- [ ] The PlayReady test stream plays on a PC with a graphics chip.
- [x] Clear streams, mpv, conversion and ClearKey behave as before.
- [ ] Builds on Mac and Linux are unchanged. (Linux: type check and tests only. Mac: not run.)
- [x] Every state in section 5 has its own words.
