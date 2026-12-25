import { createRequire } from 'node:module';
import type { MpvViewport } from '../../src/types/mpv.ts';

// mpv fills its --wid parent. Give it a dedicated client area so the
// Chromium window, keyboard focus and player controls still belong to Electron.
export function createMpvWindowsSurface(parent: Buffer) {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi');
  const user32 = koffi.load('user32.dll');
  const create = user32.func('uintptr_t CreateWindowExW(uint32_t, str16, str16, uint32_t, int, int, int, int, uintptr_t, uintptr_t, uintptr_t, uintptr_t)');
  const gdi32 = koffi.load('gdi32.dll');
  const region = gdi32.func('uintptr_t CreateRectRgn(int, int, int, int)');
  const combine = gdi32.func('int CombineRgn(uintptr_t, uintptr_t, uintptr_t, int)');
  const deleteObject = gdi32.func('int DeleteObject(uintptr_t)');
  const clip = user32.func('int SetWindowRgn(uintptr_t, uintptr_t, int)');
  const move = user32.func('bool SetWindowPos(uintptr_t, uintptr_t, int, int, int, int, uint32_t)');
  const show = user32.func('int ShowWindow(uintptr_t, int)');
  const destroy = user32.func('int DestroyWindow(uintptr_t)');
  // WS_CHILD | WS_DISABLED | WS_CLIPCHILDREN. Initially hidden until the
  // renderer has the session id and has measured the available picture area.
  const handle = create(0, 'STATIC', '', 0x4a000000, 0, 0, 1, 1, parent.readUInt32LE(), 0, 0, 0);
  if (!handle) throw new Error('Windows could not create the playback surface.');
  let size = { width: 1280, height: 720 };
  return {
    handle: String(handle),
    layout(bounds: MpvViewport | null) {
      if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)
        || bounds.width < 1 || bounds.height < 1) {
        show(handle, 0);
        return;
      }
      const cutouts = Array.isArray(bounds.cutouts) ? bounds.cutouts.slice(0, 64) : [];
      const mask = cutouts.length ? region(0, 0, bounds.width, bounds.height) : 0;
      for (const rect of cutouts) {
        if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)) continue;
        const cutout = region(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height);
        if (!cutout) continue;
        combine(mask, mask, cutout, 4); // RGN_DIFF
        deleteObject(cutout);
      }
      // Windows owns the region after a successful SetWindowRgn.
      if (!clip(handle, mask, 1) && mask) {
        deleteObject(mask);
        show(handle, 0);
        return;
      }
      // HWND_TOP, SWP_NOACTIVATE | SWP_SHOWWINDOW.
      move(handle, 0, bounds.x, bounds.y, bounds.width, bounds.height, 0x50);
      size = { width: bounds.width, height: bounds.height };
    },
    /**
     * Shown to Windows, seen by nobody: outside the owner's client area, at the
     * size the picture will have. The protected player needs this in place of
     * hiding, because Chromium loads no media in a page that was never visible.
     */
    standby() {
      clip(handle, 0, 0);
      move(handle, 0, -20_000, 0, size.width, size.height, 0x50);
    },
    destroy() { destroy(handle); },
  };
}
