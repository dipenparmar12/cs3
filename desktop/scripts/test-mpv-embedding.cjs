// From desktop: node_modules/electron/dist/electron.exe scripts/test-mpv-embedding.cjs
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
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
    surface.layout({ x: 15, y: 25, width: 460, height: 260 });
    const bounds = new Int32Array(4);
    for (let i = 0; i < 50; i++) {
      rect(video, bounds);
      if (bounds[2] === 460 && bounds[3] === 260) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.deepEqual([...bounds], [0, 0, 460, 260]);
    surface.layout(null);
    assert.equal(visible(video), 0);
    assert.ok(engine.snapshot().paused);
    console.log('Embedded child, advancing video, pause, resize and hide passed.');
  } finally {
    await engine.shutdown();
    surface.destroy();
    win.destroy();
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
