import type { MpvViewport } from '../../types/mpv';

/** CSS pixels include browser zoom. The Win32 child uses physical client pixels. */
export function trackMpvViewport(stage: HTMLElement, session: string, covered: boolean) {
  const player = stage.parentElement!;
  const picture = stage.querySelector<HTMLElement>('.native-stage__picture')!;
  let last = '';
  let frame = 0;
  const update = () => {
    frame = 0;
    const mini = player.classList.contains('player--mini');
    const top = player.querySelector(mini ? '.player-mini__top' : '.player__top');
    const bottom = player.querySelector(mini ? '.player-mini__bar' : '.player__controls');
    stage.style.top = Math.ceil(top?.getBoundingClientRect().height ?? 0) + 'px';
    stage.style.bottom = Math.ceil(bottom?.getBoundingClientRect().height ?? 0) + 'px';
    const rect = picture.getBoundingClientRect();
    let bounds: MpvViewport | null = null;
    if (!covered && !document.hidden && rect.width > 0 && rect.height > 0 &&
        !document.querySelector('[aria-modal="true"], dialog[open]')) {
      const scale = window.devicePixelRatio;
      bounds = { x: Math.round(rect.left * scale), y: Math.round(rect.top * scale),
        width: Math.round(rect.width * scale), height: Math.round(rect.height * scale) };
    }
    const key = JSON.stringify(bounds);
    if (key !== last) {
      last = key;
      void window.cloudstream?.setMpvViewport(session, bounds);
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  for (const element of [picture, player, ...player.querySelectorAll('.player__top, .player__controls')]) resize.observe(element);
  const layout = new MutationObserver(schedule);
  layout.observe(player, { attributes: true, attributeFilter: ['style', 'class'] });
  const dialogs = new MutationObserver((changes) => {
    const selector = '[aria-modal="true"], dialog';
    if (changes.some(change => change.type === 'attributes' ||
      [...change.addedNodes, ...change.removedNodes].some(node =>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector)))) ) schedule();
  });
  dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal', 'open'] });
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', schedule, true);
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
    resize.disconnect();
    layout.disconnect();
    dialogs.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('scroll', schedule, true);
    document.removeEventListener('visibilitychange', update);
    void window.cloudstream?.setMpvViewport(session, null);
  };
}
