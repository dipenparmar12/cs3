import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';

export function mpvOverlayOptions(owner: BrowserWindow): BrowserWindowConstructorOptions {
  return {
    ...owner.getContentBounds(),
    parent: owner,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    resizable: false,
    skipTaskbar: true,
    fullscreenable: false,
    autoHideMenuBar: true,
  };
}

/** The owned window composites above the Win32 video child. The owner still
 * controls the title bar, screen mode and taskbar entry. */
export function attachMpvOverlay(owner: BrowserWindow, overlay: BrowserWindow) {
  overlay.removeMenu();
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', event => event.preventDefault());

  let pending: NodeJS.Immediate | undefined;
  const align = () => {
    pending = undefined;
    if (owner.isDestroyed() || overlay.isDestroyed()) return;
    const bounds = owner.getContentBounds();
    const current = overlay.getBounds();
    if (current.x !== bounds.x || current.y !== bounds.y || current.width !== bounds.width || current.height !== bounds.height) {
      overlay.setBounds(bounds);
    }
    const zoom = owner.webContents.getZoomFactor();
    if (overlay.webContents.getZoomFactor() !== zoom) overlay.webContents.setZoomFactor(zoom);
  };
  // Fullscreen events can arrive before Windows removes the non-client frame.
  const schedule = () => { pending ??= setImmediate(align); };
  const close = () => overlay.destroy();
  owner.on('move', schedule).on('resize', schedule).on('enter-full-screen', schedule).on('leave-full-screen', schedule).on('focus', schedule);
  owner.on('close', close);
  owner.webContents.on('zoom-changed', schedule);
  overlay.on('closed', () => {
    clearImmediate(pending);
    owner.removeListener('move', schedule).removeListener('resize', schedule)
      .removeListener('enter-full-screen', schedule).removeListener('leave-full-screen', schedule)
      .removeListener('focus', schedule);
    owner.removeListener('close', close);
    if (!owner.isDestroyed()) owner.webContents.removeListener('zoom-changed', schedule);
  });

  align();
  // The opener installs the controls into about:blank before its first useful paint.
  overlay.once('ready-to-show', () => {
    align();
    overlay.showInactive();
  });
}
