import { createRequire } from 'node:module';
import type { MpvViewport } from '../../src/types/mpv.ts';

// mpv fills its --wid parent. Give it a dedicated client area so the
// Chromium window, keyboard focus and player controls still belong to Electron.
export function createMpvWindowsSurface(parent: Buffer) {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi');
  const user32 = koffi.load('user32.dll');
  const create = user32.func('uintptr_t CreateWindowExW(uint32_t, str16, str16, uint32_t, int, int, int, int, uintptr_t, uintptr_t, uintptr_t, uintptr_t)');
  const move = user32.func('bool SetWindowPos(uintptr_t, uintptr_t, int, int, int, int, uint32_t)');
  const show = user32.func('int ShowWindow(uintptr_t, int)');
  const destroy = user32.func('int DestroyWindow(uintptr_t)');
  // WS_CHILD | WS_DISABLED | WS_CLIPCHILDREN. Initially hidden until the
  // renderer has the session id and has measured the available picture area.
  const handle = create(0, 'STATIC', '', 0x4a000000, 0, 0, 1, 1, parent.readUInt32LE(), 0, 0, 0);
  if (!handle) throw new Error('Windows could not create the playback surface.');
  return {
    handle: String(handle),
    layout(bounds: MpvViewport | null) {
      if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)
        || bounds.width < 1 || bounds.height < 1) {
        show(handle, 0);
        return;
      }
      // HWND_TOP, SWP_NOACTIVATE | SWP_SHOWWINDOW.
      move(handle, 0, bounds.x, bounds.y, bounds.width, bounds.height, 0x50);
    },
    destroy() { destroy(handle); },
  };
}
