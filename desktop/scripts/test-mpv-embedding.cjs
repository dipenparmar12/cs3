// From desktop: node_modules/electron/dist/electron.exe scripts/test-mpv-embedding.cjs
const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-embedded-'));
app.setPath('userData', dir);
app.whenReady().then(async () => {
  const { createMpvWindowsSurface } = await import('../electron/media/mpvWindowsSurface.ts');
  const { MpvEngine } = await import('../electron/media/mpvEngine.ts');
  const binary = name => path.resolve(__dirname, '../media-runtime', name + '.exe');
  const file = path.join(dir, 'sample.mkv');
  execFileSync(binary('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-t', '12', '-c:v', 'libx264', file], { windowsHide: true });
  const win = new BrowserWindow({ width: 800, height: 600, show: false });
  const surface = createMpvWindowsSurface(win.getNativeWindowHandle());
  const engine = new MpvEngine({ resolveBinary: () => binary('mpv'), onUpdate() {} });
  const native = require('koffi').load('user32.dll');
  const childOf = native.func('int IsChild(uintptr_t, uintptr_t)');
  const firstChild = native.func('uintptr_t GetWindow(uintptr_t, uint32_t)');
  const rect = native.func('int GetClientRect(uintptr_t, _Out_ int32_t *)');
  const visible = native.func('int IsWindowVisible(uintptr_t)');
  const readRegion = native.func('int GetWindowRgn(uintptr_t, uintptr_t)');
  const gdi = require('koffi').load('gdi32.dll');
  const makeRegion = gdi.func('uintptr_t CreateRectRgn(int, int, int, int)');
  const contains = gdi.func('int PtInRegion(uintptr_t, int, int)');
  const deleteRegion = gdi.func('int DeleteObject(uintptr_t)');
  const handle = Number(surface.handle);
  try {
    await win.loadURL('data:text/html,<body style="background:black;color:white">CloudStream video surface test</body>');
    win.showInactive();
    surface.layout({ x: 10, y: 20, width: 380, height: 220 });
    assert.ok((await engine.open({ url: file }, surface.handle)).embedded);
    for (let i = 0; i < 100 && engine.snapshot().positionSeconds <= 0; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(engine.snapshot().positionSeconds > 0, JSON.stringify(engine.snapshot()));
    const video = firstChild(handle, 5); // GW_CHILD
    assert.ok(video && childOf(win.getNativeWindowHandle().readUInt32LE(), video), 'mpv draws into the Electron window');
    await engine.setPaused(true);
    await engine.seek(5);
    await engine.setVolume(35);
    await engine.setSpeed(1.25);
    surface.layout({ x: 15, y: 25, width: 460, height: 260 });
    const bounds = new Int32Array(4);
    for (let i = 0; i < 50; i++) {
      rect(video, bounds);
      if (bounds[2] === 460 && bounds[3] === 260) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.deepEqual([...bounds], [0, 0, 460, 260]);
    for (let i = 0; i < 50; i++) {
      const { paused, positionSeconds, volume, speed } = engine.snapshot();
      if (paused && Math.abs(positionSeconds - 5) <= 0.5 && volume === 35 && speed === 1.25) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const snapshot = engine.snapshot();
    assert.ok(snapshot.paused);
    assert.ok(Math.abs(snapshot.positionSeconds - 5) <= 0.5, 'the seek reached mpv');
    assert.equal(snapshot.volume, 35);
    assert.equal(snapshot.speed, 1.25);
    const subtitlePath = path.join(dir, 'sample.vtt');
    fs.writeFileSync(subtitlePath, 'WEBVTT\n\n00:00:04.000 --> 00:00:10.000\nFullscreen test\n');
    assert.ok((await engine.addSubtitle(subtitlePath, 'Test subtitle')).ok);
    for (let i = 0; i < 50 && engine.snapshot().selectedSubtitleId === null; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const subtitleId = engine.snapshot().selectedSubtitleId;
    assert.ok(subtitleId);
    const setFullscreen = async (value) => {
      const changed = once(win, value ? 'enter-full-screen' : 'leave-full-screen', { signal: AbortSignal.timeout(5000) });
      win.setFullScreen(value);
      await changed;
      assert.equal(win.isFullScreen(), value);
    };
    const normal = win.getBounds();
    for (const mode of ['Crop', 'Stretch', '16:9', '4:3', 'Fit']) {
      const applied = await engine.setVideoScaling(mode);
      assert.ok(applied.ok, mode + ': ' + applied.error);
      assert.deepEqual(win.getBounds(), normal);
    }
    await engine.setVideoScaling('4:3');
    for (let turn = 0; turn < 2; turn++) {
      await setFullscreen(true);
      assert.deepEqual(win.getBounds(), screen.getDisplayMatching(normal).bounds);
      await setFullscreen(false);
      assert.deepEqual(win.getBounds(), normal);
    }
    const maximized = once(win, 'maximize', { signal: AbortSignal.timeout(5000) });
    win.maximize();
    await maximized;
    await setFullscreen(true);
    await setFullscreen(false);
    assert.equal(win.isMaximized(), true);
    assert.equal(engine.snapshot().sessionId, snapshot.sessionId);
    assert.equal(engine.snapshot().selectedSubtitleId, subtitleId);
    assert.ok(Math.abs(engine.snapshot().positionSeconds - 5) <= 0.5);
    const ratio = (await engine.command(['get_property', 'video-aspect-override'])).data;
    assert.ok(Math.abs(ratio - 4 / 3) < 0.000001);
    win.unmaximize();
    surface.layout({ x: 15, y: 25, width: 460, height: 260, cutouts: [
      { x: 0, y: 220, width: 460, height: 40 },
      { x: 320, y: 20, width: 140, height: 180 },
    ] });
    const mask = makeRegion(0, 0, 0, 0);
    try {
      assert.equal(readRegion(handle, mask), 3, 'Chrome and panel are cut out without resizing the picture');
      assert.equal(contains(mask, 230, 180), 1);
      assert.equal(contains(mask, 230, 230), 0);
      assert.equal(contains(mask, 330, 180), 0);
      rect(video, bounds);
      assert.deepEqual([...bounds], [0, 0, 460, 260]);
      surface.layout({ x: 15, y: 25, width: 460, height: 260 });
      assert.equal(readRegion(handle, mask), 0, 'Idle playback gets the full picture');
    } finally {
      deleteRegion(mask);
    }
    surface.layout(null);
    assert.equal(visible(video), 0);
    const handoff = { url: file, startSeconds: 5, paused: true, volume: 35, muted: true, speed: 1.25 };
    for (const parent of [undefined, surface.handle]) {
      const opened = await engine.open(handoff, parent);
      assert.ok(opened.ok, opened.error);
      assert.equal(opened.embedded, Boolean(parent));
      for (let i = 0; i < 100 && engine.snapshot().state !== 'paused'; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const state = engine.snapshot();
      assert.equal(state.paused, true);
      assert.ok(Math.abs(state.positionSeconds - 5) <= 0.5);
      assert.equal(state.muted, true);
      assert.equal(state.speed, 1.25);
      assert.equal(Boolean(firstChild(handle, 5)), Boolean(parent));
    }
    console.log('Embedded playback, fullscreen restore, scaling, control cutouts, and standalone handoff passed.');
  } finally {
    await engine.shutdown();
    surface.destroy();
    win.destroy();
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
