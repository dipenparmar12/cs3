'use strict';

/**
 * Tiny headless Electron helper that rasterises one SVG into PNGs at every
 * requested pixel size using Chromium's own SVG engine.
 *
 * Usage:
 *   electron tools/package/icon-rasterizer.cjs <svgPath> <outDir> <sizesCsv>
 *
 * Writes `<outDir>/<size>.png` for each size and exits 0. Never touches the
 * app's userData directory.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const args = process.argv.slice(2).filter((a) => !a.startsWith('--') && !a.endsWith('icon-rasterizer.cjs'));
const [svgPath, outDir, sizesCsv] = args;

if (!svgPath || !outDir || !sizesCsv) {
  console.error('Usage: icon-rasterizer.cjs <svgPath> <outDir> <sizesCsv>');
  process.exit(2);
}

const sizes = sizesCsv
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-icon-raster-'));
app.setPath('userData', tmpUserData);
app.disableHardwareAcceleration();

function cleanup() {
  try {
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of throwaway profile
  }
}

app.whenReady().then(async () => {
  try {
    const svgText = fs.readFileSync(svgPath, 'utf8');
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svgText, 'utf8').toString('base64')}`;

    const win = new BrowserWindow({
      width: 64,
      height: 64,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><body></body></html>'));

    fs.mkdirSync(outDir, { recursive: true });

    const rendered = await win.webContents.executeJavaScript(`
      (async () => {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Failed to decode SVG'));
          img.src = ${JSON.stringify(svgDataUrl)};
        });
        const out = {};
        for (const size of ${JSON.stringify(sizes)}) {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, size, size);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, size, size);
          out[size] = canvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '');
        }
        return out;
      })()
    `);

    for (const size of sizes) {
      const b64 = rendered[size];
      if (!b64) throw new Error(`Missing rendered PNG for size ${size}`);
      fs.writeFileSync(path.join(outDir, `${size}.png`), Buffer.from(b64, 'base64'));
    }

    win.destroy();
    cleanup();
    app.exit(0);
  } catch (err) {
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    cleanup();
    app.exit(1);
  }
});
