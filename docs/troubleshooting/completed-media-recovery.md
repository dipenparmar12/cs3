# A movie downloads but streaming fails

Audio-only recovery also recognizes FLAC, Ogg Opus or Vorbis, PCM or float WAV, and MP3 with two matching frame headers. A large embedded cover or tag can push the first frame outside the 64 KiB check. Open the file from Downloads to play it directly. For audio that needs conversion, the player uses a timed AAC stream and its regular playback controls.

The developer preview is off by default. Start the desktop app with `CS3_MEDIA_COMPATIBILITY=1` **before** downloading. After a progressive MP4, Matroska or WebM download finishes, try playing the same source in the same profile. A successful normal stream needs no extra inspection. If the stream loses seek support or the host returns HTTP 416, 408, 500, 502, 503 or 504, playback can inspect the completed file and select the usual player or conversion route.

| What you see | What to check |
|---|---|
| The file opens in Downloads but the player still tries other sources | Automatic reuse needs a fresh completion in this launch, within 30 minutes, with the same provider, signed URL and request headers. You can still open an older file from Downloads. |
| Access refused, expired link, rate limit or sign-in page | Use the existing refresh or provider flow. Recovery does not replace authorization. |
| Playback stops on a later seek | Confirm that the file is unchanged, the download remains listed and the same profile is active outside Incognito. |
| No recovery for a completed file | Check for a partial transfer marker, an unknown size, encryption, a fragmented MP4, linked or encoded Matroska tracks, a large index or missing ffprobe. Other container types remain on their existing paths. |

The diagnostic field `recovery` records `download-range` or `download-transport` when a local file was selected. Check actual playback progress separately. For a reproducible local check, run `node --experimental-strip-types electron/media/pipeline.test.mts` from `desktop/` with FFmpeg and ffprobe available. To disable the preview, unset the variable and restart. No file migration or deletion is needed.
