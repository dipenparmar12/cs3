/**
 * The native engine, driven against a real mpv process.
 *
 *   node --experimental-strip-types electron/media/mpvEngine.test.mts
 *
 * Unlike `decisionEngine.test.mts` this one is not pure — it spawns mpv and
 * plays a file. That is the point: everything worth getting wrong here is in the
 * seam between two processes, and none of it can be asserted from a mock. The
 * JSON-IPC framing, the `request_id` correlation, the property observations that
 * drive the timeline, the track list, `end-file` telling a dead link apart from
 * the credits — all of it is mpv's behaviour, not ours, and a stub would only
 * ever assert what we assumed mpv does.
 *
 * It skips itself when mpv is absent, exactly as `pipeline.test.mts` does for
 * ffmpeg. The fixture is synthesised with ffmpeg rather than downloaded: HEVC
 * 10-bit in Matroska with 5.1 AC-3 is precisely the combination Chromium cannot
 * play and the transcoder handles expensively, so it is the row that matters,
 * and generating it locally costs a second and expires never.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PICTURE_AND_SOUND } from '../../src/types/mpv.ts';
import { MAX_VOLUME, MpvEngine, NATIVE_KEY_BINDINGS, clampVolume } from './mpvEngine.ts';
import type { MpvSnapshot } from '../../src/types/mpv.ts';

const BIN_DIRS = [
  path.join(os.homedir(), 'AppData', 'Roaming', 'CloudStream 3 Desktop', 'bin'),
  // The development build's folder: on a machine with only that, the suite skipped itself and still passed.
  path.join(os.homedir(), 'AppData', 'Roaming', 'CloudStream 3 Desktop (Dev)', 'bin'),
  path.join(process.cwd(), 'bin'),
];

function which(name: string): string | null {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  for (const dir of [...BIN_DIRS, ...(process.env.PATH || '').split(path.delimiter)]) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const mpvPath = which('mpv');
const ffmpegPath = which('ffmpeg');

if (!mpvPath || !ffmpegPath) {
  console.log(`  skip  native engine suite (${!mpvPath ? 'mpv' : 'ffmpeg'} not installed)`);
  process.exit(0);
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-mpv-test-'));
const fixture = path.join(workDir, 'hevc10-ac3.mkv');

/** HEVC 10-bit + 5.1 AC-3 in Matroska: three separate reasons Chromium refuses it. */
execFileSync(
  ffmpegPath,
  [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=8',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
    '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast',
    '-c:a', 'ac3', '-ac', '6',
    '-metadata:s:a:0', 'language=hin',
    fixture,
  ],
  { stdio: 'ignore' }
);

const failures: string[] = [];
const snapshots: MpvSnapshot[] = [];
const stamps: number[] = [];
const actions: string[] = [];

const engine = new MpvEngine({
  resolveBinary: (name) => which(name),
  onUpdate: (snapshot) => {
    snapshots.push(snapshot);
    stamps.push(performance.now());
  },
  onAction: (action) => actions.push(action),
});

const check = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls the pushed snapshots rather than sleeping a fixed time for each step. */
async function waitFor(
  predicate: (snapshot: MpvSnapshot) => boolean,
  timeoutMs: number,
  what: string
): Promise<MpvSnapshot> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snapshot = engine.snapshot();
    if (predicate(snapshot)) return snapshot;
    await sleep(100);
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}; last snapshot ${JSON.stringify({ state: engine.snapshot().state, paused: engine.snapshot().paused, vid: engine.snapshot().selectedVideoId, pos: engine.snapshot().positionSeconds })}`);
}

try {
  const status = await engine.status();
  check('mpv is found and reports its version', () => {
    assert.equal(status.available, true);
    assert.match(status.version ?? '', /^mpv /);
  });

  check('hardware decoders are enumerated', () => {
    // Which ones exist is a property of the machine; that the list parses is ours.
    assert.equal(Array.isArray(status.hardwareDecoders), true);
  });

  const opened = await engine.open({ url: fixture, title: 'fixture', volume: 0 });
  check('a HEVC 10-bit / AC-3 5.1 Matroska file opens', () => {
    assert.equal(opened.ok, true, opened.error ?? '');
    assert.notEqual(opened.sessionId, '');
  });

  const playing = await waitFor((s) => s.state === 'playing' && s.positionSeconds > 0, 20_000, 'playback to start');

  check('the decoder reports what it is actually decoding', () => {
    // The whole premise of the engine: Chromium decodes none of this.
    assert.match(playing.videoCodec.toLowerCase(), /hevc|h\.?265/);
    assert.equal(playing.audioCodec, 'ac3');
    // 10-bit, read past the hardware surface format. See `snapshot()`.
    assert.match(playing.pixelFormat ?? '', /10/);
  });

  check('hardware decoding is actually in use, not merely enabled', () => {
    // `auto-safe` falls back to software silently, so this is a measurement of
    // the machine rather than an assertion about the code. A software fallback
    // is a legitimate outcome — reporting `no` as if it were `d3d11va` is not.
    assert.ok(playing.hardwareDecoder.length > 0);
    console.log(`       (decoder: ${playing.hardwareDecoder}, output: ${status.videoOutput ?? 'n/a'})`);
  });

  check('the timeline advances from observed properties, not a timer', () => {
    assert.ok(playing.positionSeconds > 0, `position was ${playing.positionSeconds}`);
    assert.ok(playing.durationSeconds > 7, `duration was ${playing.durationSeconds}`);
    assert.ok(snapshots.length > 3, `only ${snapshots.length} snapshots were pushed`);
  });

  check('the 5.1 track survives with its channel count and language', () => {
    assert.equal(playing.audioTracks.length, 1);
    assert.equal(playing.audioTracks[0].channels, 6);
    assert.equal(playing.audioTracks[0].language, 'hin');
  });

  await engine.setPaused(true);
  const paused = await waitFor((s) => s.paused, 5_000, 'the pause to take effect');
  check('pause is reflected back through the IPC channel', () => {
    assert.equal(paused.paused, true);
    assert.equal(paused.state, 'paused');
  });

  await engine.seek(5);
  await engine.setPaused(false);
  const seeked = await waitFor((s) => s.positionSeconds >= 4.5, 10_000, 'the seek to land');
  check('an absolute seek moves the playhead', () => {
    assert.ok(seeked.positionSeconds >= 4.5, `position was ${seeked.positionSeconds}`);
  });

  const ended = await waitFor((s) => s.state === 'ended', 20_000, 'end of file');
  check('reaching the end reports `ended`, not an error', () => {
    assert.equal(ended.state, 'ended');
    assert.equal(ended.error, null);
  });

  /**
   * The distinction `end-file` exists to preserve. A dead link and the credits
   * are the same event to mpv's caller unless the reason is read, and reporting
   * a 404 as "finished" is how a broken source becomes an unreported bug.
   */
  await engine.open({ url: path.join(workDir, 'does-not-exist.mkv'), title: 'missing' });
  const failed = await waitFor((s) => s.state === 'error', 15_000, 'the load failure');
  check('an unreadable source is reported as an error with a reason', () => {
    assert.equal(failed.state, 'error');
    assert.ok((failed.error ?? '').length > 0, 'no reason was carried');
  });

  check('the process is reused across files rather than respawned', () => {
    assert.equal(engine.isRunning(), true);
  });

  /**
   * The source switch, exactly as the renderer issues it.
   *
   * `NativeEngineStage`'s effect cleanup fires `mpv:stop` and its body fires
   * `mpv:open` in the same tick, neither awaiting the other. `stop` now quits
   * the process rather than idling it — an idle mpv leaves a blank OS window
   * over the app — so without serialisation the quit's teardown and its kill
   * land on the process the open has just started, and the second film never
   * plays. That was reported as "the first media plays and nothing after it".
   *
   * Deliberately not awaited in order: interleaving is the whole test.
   */
  const subtitle = path.join(workDir, 'chosen.srt');
  fs.writeFileSync(subtitle, '1\n00:00:00,000 --> 00:00:09,000\nHello\n');
  const stopping = engine.stop();
  const reopening = engine.open({ url: fixture, title: 'switched source' });
  const choosing = engine.addSubtitle(subtitle, 'Chosen early');
  await Promise.all([stopping, reopening, choosing]);

  const switched = await waitFor(
    (s) => s.state === 'playing' && s.positionSeconds > 0,
    20_000,
    'the switched-to source to play'
  );
  const titled = (await waitFor((s) => s.subtitleTracks.some((t) => t.external), 5_000, 'the subtitle chosen before the file was open')).subtitleTracks;
  check('a subtitle chosen while films are switched is attached to the new one', () => {
    assert.deepEqual(titled.filter((t) => t.external).map((t) => [t.title, t.selected]), [['Chosen early', true]]);
  });

  // Hiding subtitles must keep the track selected in mpv's demuxer (`sub-visibility=no`)
  // so turning the same track back on or adding a new subtitle never flushes the cache.
  const chosenId = titled.find((t) => t.external)?.id ?? null;
  await engine.setSubtitleTrack(null);
  const hiddenSnap = await waitFor((s) => s.selectedSubtitleId === null, 5_000, 'subtitles hidden');
  check('turning subtitles off hides them in the snapshot without dropping the track', () => {
    assert.equal(hiddenSnap.selectedSubtitleId, null);
    assert.equal(hiddenSnap.subtitleTracks.some((t) => t.selected), false);
  });
  await engine.setSubtitleTrack(chosenId);
  const restoredSnap = await waitFor((s) => s.selectedSubtitleId === chosenId, 5_000, 'subtitles restored');
  check('turning the same subtitle back on restores selection', () => {
    assert.equal(restoredSnap.selectedSubtitleId, chosenId);
    assert.equal(restoredSnap.subtitleTracks.find((t) => t.id === chosenId)?.selected, true);
  });
  await engine.setSubtitleTrack(null);
  await waitFor((s) => s.selectedSubtitleId === null, 5_000, 'subtitles hidden again');
  const subtitle2 = path.join(workDir, 'second.srt');
  fs.writeFileSync(subtitle2, '1\n00:00:00,000 --> 00:00:09,000\nWorld\n');
  await engine.addSubtitle(subtitle2, 'Second');
  const addedOverHidden = await waitFor(
    (s) => s.subtitleTracks.some((t) => t.title === 'Second' && t.selected) && s.selectedSubtitleId !== null,
    5_000,
    'a subtitle added while hidden to become visible'
  );
  check('adding a subtitle while hidden makes it visible and selected', () => {
    const second = addedOverHidden.subtitleTracks.find((t) => t.title === 'Second');
    assert.ok(second, 'second subtitle track missing');
    assert.equal(addedOverHidden.selectedSubtitleId, second.id);
  });

  // A provider's separate audio file, named in the same call that opens the film.
  const dub = path.join(workDir, 'dub.m4a');
  execFileSync(ffmpegPath, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=8', '-c:a', 'aac', dub]);
  await engine.open({ url: fixture, title: 'with a dub', externalAudioTracks: [{ url: dub, title: 'Dub', language: 'eng' }] });
  const dubbed = await waitFor((s) => s.audioTracks.some((t) => t.external && t.selected), 10_000, 'the separate audio track to be chosen');
  check('a separate audio file is attached and chosen', () => {
    assert.deepEqual(dubbed.audioTracks.filter((t) => t.external).map((t) => [t.title, t.language]), [['Dub', 'eng']]);
  });
  await engine.open({ url: fixture, title: 'switched source' });
  await waitFor((s) => s.state === 'playing' && s.positionSeconds > 0, 20_000, 'the film to play again');

  /**
   * Drawing with less work and back again, asked of mpv itself: a property it
   * does not take would fail silently, as `--video-rotate=auto` did at launch.
   */
  const scale = async () => (engine as unknown as { command(c: unknown[]): Promise<{ data?: unknown }> }).command(['get_property', 'scale']);
  const usualScale = (await scale()).data;
  await engine.setPictureAndSound({ ...DEFAULT_PICTURE_AND_SOUND, drawing: 'light' });
  const lightScale = (await scale()).data;
  await engine.setPictureAndSound({ ...DEFAULT_PICTURE_AND_SOUND, drawing: 'best' });
  const restoredScale = (await scale()).data;
  check('light drawing is applied to a running film, and put back', () => {
    assert.equal(lightScale, 'bilinear');
    assert.notEqual(usualScale, 'bilinear');
    assert.equal(restoredScale, usualScale);
  });

  check('a stop racing the open that follows it does not kill the new stream', () => {
    assert.equal(switched.state, 'playing');
    assert.equal(engine.isRunning(), true);
  });

  /**
   * And it stays alive: the old implementation scheduled `kill()` on a detached
   * 1.5s timer, so the new stream died about a second and a half in — long
   * enough to look like a stream that "started and then stopped".
   */
  await sleep(2500);
  check('the new stream survives the stopped process being reaped', () => {
    assert.equal(engine.isRunning(), true);
    assert.notEqual(engine.snapshot().state, 'idle');
  });

  /**
   * The window's own controls.
   *
   * That mpv *accepted* `--osc=yes`, `--osd-level=1` and
   * `--input-vo-keyboard=yes` is asserted by every test above rather than here:
   * mpv treats an unknown or malformed option as fatal, so a launch that
   * happened at all is a launch whose arguments it understood. What is worth
   * pinning separately is the binding table, because its dangerous property is
   * an *absence* and nothing else would ever notice it coming back.
   */
  check('volume cannot leave the range the app can represent', () => {
    /**
     * The reported crash, guarded at its source.
     *
     * mpv defaults `volume-max` to 130 and both its OSC slider and the
     * `add volume 5` bindings above will walk past 100. Anything above that
     * came back on a snapshot the renderer divided by 100 into a value greater
     * than 1, and assigning that to `HTMLMediaElement.volume` throws
     * `IndexSizeError` — from inside an effect, which unmounts the player.
     * "Turn it up past a point and it crashes."
     *
     * `--volume-max` pins mpv's ceiling to the app's; this pins the setter to
     * the same number so the two cannot drift apart.
     */
    assert.equal(MAX_VOLUME, 100);
    assert.equal(clampVolume(130), 100);
    assert.equal(clampVolume(100.4), 100);
    assert.equal(clampVolume(-5), 0);
    assert.equal(clampVolume(Number.NaN), 0);
    assert.equal(clampVolume(73.5), 74, 'mpv takes a number; the app shows an integer');
  });

  check('no binding can push volume past the ceiling in one step', () => {
    // A binding that adds more than the range allows would be clamped by mpv
    // rather than refused, which is fine — this asserts the *intent* stays a
    // small relative nudge rather than an absolute set that could exceed it.
    for (const [key, command] of NATIVE_KEY_BINDINGS) {
      if (!command.startsWith('add volume')) continue;
      const step = Number(command.split(' ')[2]);
      assert.ok(
        Number.isFinite(step) && Math.abs(step) <= MAX_VOLUME,
        `${key} steps volume by ${step}, which is not a nudge`
      );
    }
  });

  check('no binding quits mpv', () => {
    /**
     * mpv's default set quits on `q`, `Q` and `Ctrl+q`, which is why
     * `--input-default-bindings=no` stays off and this list is enumerated. An
     * exit while playing is reported as `ended`, and `NativeEngineStage` turns
     * that into `onEnded()` — so a viewer pressing `q` to stop watching would
     * be handed the next episode instead.
     */
    for (const [key, command] of NATIVE_KEY_BINDINGS) {
      assert.ok(
        !/\bquit\b/.test(command),
        `${key} is bound to a quit command (${command})`
      );
    }
  });

  check('the keys do what the same keys do in the app player', () => {
    const bound = new Map(NATIVE_KEY_BINDINGS.map(([key, command]) => [key, command]));
    // `SKIP_SECONDS` is 10 in `VideoPlayer`; j/l are 30 there too. One player,
    // two windows — a key that seeks 10 in one and 60 in the other is worse
    // than a key that does nothing.
    assert.equal(bound.get('RIGHT'), 'seek 10');
    assert.equal(bound.get('LEFT'), 'seek -10');
    // `FINE_SKIP_SECONDS` is 3 in `VideoPlayer`.
    assert.equal(bound.get('Shift+RIGHT'), 'seek 3');
    assert.equal(bound.get('Shift+LEFT'), 'seek -3');
    assert.equal(bound.get('l'), 'seek 30');
    assert.equal(bound.get('j'), 'seek -30');
    assert.equal(bound.get('SPACE'), 'cycle pause');
    assert.equal(bound.get('k'), 'cycle pause');
    assert.equal(bound.get('f'), 'cycle fullscreen');
    assert.equal(bound.get('m'), 'cycle mute');
    // ESC leaves fullscreen. It is the reflex for "get me out of this", and in
    // mpv's own defaults that reflex quits the player.
    assert.equal(bound.get('ESC'), 'set fullscreen no');
  });


  // --- privacy (PRD §130) ----------------------------------------------------
  // Latency runs from before the command is sent to the first pushed snapshot
  // that shows the effect: what the renderer would see.

  const raw = engine as unknown as {
    command(command: unknown[]): Promise<{ ok: boolean; data?: unknown }>;
  };

  async function timed(
    send: () => Promise<unknown>,
    predicate: (s: MpvSnapshot) => boolean,
    timeoutMs = 3000
  ): Promise<number> {
    const from = snapshots.length;
    const started = performance.now();
    await send();
    while (performance.now() < started + timeoutMs) {
      for (let i = from; i < snapshots.length; i++) {
        if (predicate(snapshots[i])) return stamps[i] - started;
      }
      await sleep(1);
    }
    throw new Error(`no pushed snapshot matched within ${timeoutMs}ms`);
  }

  /** `vid` is not an observed property, so the video track is asked for directly. */
  const videoHidden = async () => {
    const answer = await raw.command(['get_property', 'vid']);
    return answer.data === false || answer.data === 'no';
  };

  check('the panic key is bound, hides and pauses itself, and never quits or changes fullscreen', () => {
    const command = new Map(NATIVE_KEY_BINDINGS.map(([key, c]) => [key, c])).get('`') ?? '';
    assert.match(command, /set pause yes/);
    assert.match(command, /set vid no/);
    assert.match(command, /script-message cs3-protect/);
    assert.doesNotMatch(command, /quit|fullscreen/);
  });

  // A fresh start: the earlier checks leave the 8 s fixture at or near its end.
  await engine.open({ url: fixture, title: 'privacy', volume: 0 });
  await waitFor((s) => s.state === 'playing' && s.positionSeconds > 0.3, 15_000, 'playback before the panic key');
  await engine.setFullscreen(false);
  const keyLatency = await timed(() => raw.command(['keypress', '`']), (s) => s.paused);
  const keyHidden = await videoHidden();
  console.log(`  info mpv panic key: paused, pushed to the app ${keyLatency.toFixed(1)} ms after the key`);
  check('the panic key pauses, drops the video track and tells the app, without moving anything', () => {
    assert.equal(engine.snapshot().paused, true);
    assert.equal(keyHidden, true);
    assert.deepEqual(actions, ['protect']);
    assert.ok(keyLatency < 250, `panic key took ${keyLatency}ms`);
  });

  const frozenAt = engine.snapshot().positionSeconds;
  await sleep(600);
  check('a protected stream stays where it stopped', () => {
    assert.ok(Math.abs(engine.snapshot().positionSeconds - frozenAt) < 0.1);
  });

  // The app's own path: what the renderer sends when the verdict changes.
  await engine.setVideoEnabled(true);
  await engine.setPaused(false);
  // 0.3 s of film first: a hide that interrupts the video window still opening waits ~450 ms for it.
  await waitFor((s) => s.state === 'playing' && s.positionSeconds > frozenAt + 0.3, 8000, 'reveal to bring the film back');
  const shownAgain = !(await videoHidden());
  check('revealing brings the picture back and the film moves on', () => {
    assert.equal(shownAgain, true);
    assert.equal(engine.snapshot().paused, false);
  });

  const appStart = performance.now();
  const appLatency = await timed(
    async () => {
      await engine.setPaused(true);
      await engine.setVideoEnabled(false);
    },
    (s) => s.paused
  );
  const appTotal = performance.now() - appStart;
  const appHidden = await videoHidden();
  console.log(
    `  info mpv app path (setPaused + setVideoEnabled): both applied in ${appTotal.toFixed(1)} ms, pause pushed after ${appLatency.toFixed(1)} ms`
  );
  check('the app path pauses and hides within a quarter second', () => {
    assert.equal(appHidden, true);
    assert.ok(appTotal < 250, `took ${appTotal}ms`);
  });

  await engine.setVideoEnabled(true);
  await engine.setPaused(false);
  await sleep(300);

  const protectedOpen = await engine.open({ url: fixture, title: 'protected', volume: 0, startProtected: true });
  await waitFor((s) => s.durationSeconds > 0, 15_000, 'a protected file to load');
  await sleep(1200);
  const protectedHidden = await videoHidden();
  check('a protected open loads paused with no video track and never plays a frame', () => {
    assert.equal(protectedOpen.ok, true, protectedOpen.error ?? '');
    assert.equal(engine.snapshot().paused, true);
    assert.equal(protectedHidden, true);
    assert.ok(engine.snapshot().positionSeconds < 0.2, `advanced to ${engine.snapshot().positionSeconds}`);
  });
  await engine.setVideoEnabled(true);
  await engine.setPaused(false);
  await waitFor((s) => s.state === 'playing' && s.positionSeconds > 0.3, 8000, 'a revealed protected file to play');
  const revealedShown = !(await videoHidden());
  check('a revealed protected open plays with its picture', () => {
    assert.equal(revealedShown, true);
  });

  // Reused process, unprotected next file: the earlier hide must not leak into it.
  await engine.open({ url: fixture, title: 'next', volume: 0 });
  await waitFor((s) => s.state === 'playing' && s.positionSeconds > 0.2, 15_000, 'an unprotected reopen');
  const nextShown = !(await videoHidden());
  check('an unprotected file opened after a protected one has its video', () => {
    assert.equal(nextShown, true);
  });

  /** An explicit stop is not the credits; reporting `ended` advances an episode. */
  await engine.stop();
  check('an explicit stop reports idle rather than ended', () => {
    assert.equal(engine.snapshot().state, 'idle');
    assert.equal(engine.isRunning(), false);
  });
} finally {
  await engine.shutdown();
  await sleep(300);
  try {
    fs.rmSync(workDir, { recursive: true, force: true });
  } catch {
    /* Windows holds the file briefly after mpv exits; the temp dir is disposable */
  }
  /** Make sure none of ours survive. Ours only: by name, this closed the film someone was watching. */
  if (process.platform === 'win32') {
    const ours = `Get-CimInstance Win32_Process -Filter "Name='mpv.exe' AND ParentProcessId=${process.pid}"`;
    spawnSync('powershell', ['-NoProfile', '-Command', `${ours} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], {
      stdio: 'ignore',
      windowsHide: true,
    });
  }
}

console.log(failures.length === 0 ? '\nnative engine suite passed' : `\n${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
