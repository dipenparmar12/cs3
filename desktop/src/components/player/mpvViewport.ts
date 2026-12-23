import type { MpvViewport } from '../../types/mpv';

/** CSS pixels include browser zoom. The Win32 child uses physical client pixels. */
export function trackMpvViewport(stage: HTMLElement, session: string, covered: boolean, composited: boolean) {
  const player = stage.parentElement!;
  const controls = '.player__top, .player__controls, .player-mini__top, .player-mini__bar, .player-mini__progress';
  const chromeItems = '.player__top > button, .player__titles, .player__top-right > *, .player__seek, ' +
    '.player__buttons button, .player__buttons input, .player__buffer-ahead, .player__media-status';
  const overlays = '.player-panel, .hover-menu__list, .player-copy__menu, .player__osd, .player-mini__pill, ' +
    '.player__preview--image, .player__preview:not(.player__preview--image) .player__preview-time';
  let last = '';
  let frame = 0;
  const update = () => {
    frame = 0;
    const rect = stage.getBoundingClientRect();
    let bounds: MpvViewport | null = null;
    // Chromium can mark the owner occluded by its own overlay. Windows hides
    // the native child with the owner when the app is minimized.
    if (!covered && (composited || !document.hidden) && rect.width > 0 && rect.height > 0 &&
        !document.querySelector('[aria-modal="true"], dialog[open]')) {
      const scale = window.devicePixelRatio;
      // Chromium cannot composite over a child HWND. Cut out just the space
      // occupied by visible chrome, keeping the picture's size and position.
      const chrome = player.classList.contains('player--overlay') ? chromeItems
        : player.classList.contains('player--mini') ? controls : '';
      const cutouts = composited ? [] : [...player.querySelectorAll(chrome ? chrome + ', ' + overlays : overlays)].flatMap(element => {
        if (element.matches('button, input') && element.closest(overlays)) return [];
        const style = getComputedStyle(element);
        const bar = element.closest('.player__top, .player__controls');
        if (bar?.classList.contains('hidden') || style.visibility !== 'visible' || style.opacity === '0') return [];
        const box = element.getBoundingClientRect();
        const left = Math.floor(Math.max(0, box.left - rect.left) * scale);
        const top = Math.floor(Math.max(0, box.top - rect.top) * scale);
        const right = Math.ceil(Math.min(rect.width, box.right - rect.left) * scale);
        const bottom = Math.ceil(Math.min(rect.height, box.bottom - rect.top) * scale);
        return right > left && bottom > top ? [{ x: left, y: top, width: right - left, height: bottom - top }] : [];
      });
      bounds = { x: Math.round(rect.left * scale), y: Math.round(rect.top * scale),
        width: Math.round(rect.width * scale), height: Math.round(rect.height * scale), cutouts };
    }
    const key = JSON.stringify(bounds);
    if (key !== last) {
      last = key;
      void window.cloudstream?.setMpvViewport(session, bounds);
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  for (const element of [stage, player, ...player.querySelectorAll(controls)]) resize.observe(element);
  const layout = new MutationObserver(schedule);
  layout.observe(player, { attributes: true, attributeFilter: ['style', 'class'] });
  // A CSS position change moves the preview without inserting or resizing it.
  const previewMoved = new MutationObserver(changes => {
    if (changes.some(change => (change.target as Element).matches('.player__preview'))) schedule();
  });
  if (!composited) previewMoved.observe(player, { subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  const overlaysChanged = new MutationObserver((changes) => {
    const selector = '[aria-modal="true"], dialog, ' + overlays;
    if (changes.some(change => change.type === 'attributes' ||
      [...change.addedNodes, ...change.removedNodes].some(node =>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector)))) ) schedule();
  });
  overlaysChanged.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal', 'open'] });
  player.addEventListener('transitionend', schedule);
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', schedule, true);
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
    resize.disconnect();
    layout.disconnect();
    previewMoved.disconnect();
    overlaysChanged.disconnect();
    cancelAnimationFrame(frame);
    player.removeEventListener('transitionend', schedule);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('scroll', schedule, true);
    document.removeEventListener('visibilitychange', update);
    void window.cloudstream?.setMpvViewport(session, null);
  };
}
