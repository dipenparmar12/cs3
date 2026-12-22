# "Too Many Requests in Short Period of Time" instead of the title

**Status:** fixed in the app 2026-12-22; the extension itself needs an update by its maintainer.
**Seen on:** NetMirror (its "Netflix", "Disney Plus", "Prime Video" and "Hotstar" sources).

## What happens

The site answers a play with a normal playlist whose picture is a 10-minute notice ("Too Many Requests… STOP Abuse… wait a few minutes") while its sound tracks are the title's own.

## Cause

- Not a block on this computer or on the app. Netmirror v47 sends an empty `Usertoken` and gets the notice; CNC Verse v117 gets the real film from the same service, on the same connection.
- The app does not forge that token. Which extension to use is the viewer's choice; the app's part is to recognise the notice and go on.

## What the app did wrong

| Fault | Now |
|---|---|
| Every play asked the site for all links a second time, only for subtitles | The subtitles come from the first answer |
| A playlist with separate sound had no known length, so the notice was played | The picture's length is read (one short request), and the sound's when the picture is under 40 minutes. A picture under half its own sound is a notice: also for an episode, or a title of unknown length |
| A recognised clip was still attached behind the "Trying link 2" screen | It is skipped before it is attached |
| A link the viewer had picked was asked for again at once | Not after a notice |
| Its link counted as "found", so nobody else was asked | After two such plays (fading, 30 days) others are asked together with it |
| The count of wrong plays was lost at every start | Kept |

The measurement of a notice is never kept, so the same link is measured again on the next play.

## Checked

In the app, one film opened from NetMirror: the notice is not shown, the film (2:02:07, 1080p) starts from another source 13.4 s after Play. The rule for other sources being asked together after two notices is checked in tests only.

## Not done

Limits per site instead of per source (one site often has several): the notice is not caused by the number of requests, and many extensions name the same catalogue address as theirs, so they would wait for each other.
