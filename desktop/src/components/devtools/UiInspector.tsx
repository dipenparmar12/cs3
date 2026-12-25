import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  Pin,
  PinOff,
  X,
} from 'lucide-react';
import {
  DEFAULT_COPY_SECTIONS,
  classifyState,
  findImmediateChildren,
  findRepeatedItemPosition,
  firstHostNode,
  formatForAgent,
  groupChildComponents,
  inspect,
  isAppSourcePath,
  isElementNode,
  parseLocation,
  preview,
  shortLocation,
  type ClassifiedState,
  type ComponentInfo,
  type CopySections,
  type Inspection,
  type SourceNodeDetails,
} from './inspectorModel';
import './uiInspector.css';
import { Button } from '../ui';
import { getOverlayWindows, subscribeOverlayWindows } from '../player/useMpvOverlay';

/**
 * The Developer mode UI inspector: point at anything, learn which component
 * draws it and which file to change, and copy that as a reference an AI agent
 * can act on without a screenshot.
 *
 * Mounted only in Developer mode (and loaded as its own chunk), so standard
 * mode carries no listeners, no overlay and no shortcut. Inside Developer mode
 * it is idle until asked: Ctrl+Shift+C (the browser's own "inspect element"
 * chord) starts picking, Alt+click inspects in one gesture, Escape steps back
 * — picking, then the panel — and is consumed only when it closed something.
 *
 * Picking swallows the click it ends on, in the capture phase, so selecting a
 * Play button inspects it rather than starting a film.
 */

const EDITOR_KEY = 'cs3.uiInspector.editor';
const WIDTH_KEY = 'cs3.uiInspector.width';
const SECTIONS_KEY = 'cs3.uiInspector.sections';
const COPY_SECTIONS_KEY = 'cs3.uiInspector.copySections';
const PINNED_KEY = 'cs3.uiInspector.pinned';
export const UI_INSPECTOR_EVENT = 'cs3:ui-inspector';

export type InspectorEditor = 'vscode' | 'vscode-insiders' | 'cursor' | 'windsurf' | 'system';

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const isInspectorUi = (node: EventTarget | null) =>
  isElementNode(node) && Boolean(node.closest('[data-cs3-inspector]'));

/** Ensure the inspector's highlight styles exist in an overlay window's document. */
function syncInspectorStyles(targetDoc: Document) {
  if (targetDoc === document || targetDoc.getElementById('cs3-ui-inspector-styles')) return;
  const rules: string[] = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.cssText.includes('ui-inspector')) rules.push(rule.cssText);
      }
    } catch {
      // Cross-origin sheets cannot be read.
    }
  }
  if (rules.length === 0) return;
  const style = targetDoc.createElement('style');
  style.id = 'cs3-ui-inspector-styles';
  style.textContent = rules.join('\n');
  targetDoc.head.append(style);
}

interface Selection {
  element: Element;
  inspection: Inspection;
  /** Index into `inspection.hierarchy` of the component being shown. */
  focus: number;
}

function initialFocus(inspection: Inspection): number {
  const target = inspection.responsible ?? inspection.owner;
  const index = target ? inspection.hierarchy.findIndex((entry) => entry.fiber === target.fiber) : -1;
  return index >= 0 ? index : inspection.hierarchy.length - 1;
}

/** A box that follows an element through scrolls, resizes and re-renders. */
function useTrackedRect(element: Element | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!element) {
      setRect(null);
      return;
    }
    /*
     * Event-driven rather than a requestAnimationFrame loop: a loop that never
     * stops keeps the renderer busy for as long as the inspector is open, for
     * a box that moves only when something scrolls, resizes or re-lays out.
     * The slow interval catches layout shifts no event announces.
     */
    let last = '';
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = element.isConnected ? element.getBoundingClientRect() : null;
        const key = next ? `${next.x}|${next.y}|${next.width}|${next.height}` : '';
        if (key !== last) {
          last = key;
          setRect(next);
        }
      });
    };
    const view = element.ownerDocument?.defaultView ?? window;
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    view.addEventListener('scroll', measure, true);
    view.addEventListener('resize', measure);
    const interval = window.setInterval(measure, 400);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      view.removeEventListener('scroll', measure, true);
      view.removeEventListener('resize', measure);
      window.clearInterval(interval);
    };
  }, [element]);
  return rect;
}

const Box: React.FC<{ rect: DOMRect | null; variant: 'hover' | 'selected'; label?: string }> = ({
  rect,
  variant,
  label,
}) => {
  if (!rect) return null;
  const labelAbove = rect.top > 24;
  return (
    <div
      className={`ui-inspector__box ui-inspector__box--${variant}`}
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
      aria-hidden
    >
      {label && (
        <span className={`ui-inspector__tag${labelAbove ? '' : ' ui-inspector__tag--below'}`}>{label}</span>
      )}
    </div>
  );
};

function hoverLabel(element: Element): string {
  const inspection = inspect(element);
  const owner = inspection.responsible?.name;
  const tag = element.tagName.toLowerCase();
  const cls = element.classList[0] ? `.${element.classList[0]}` : '';
  const rect = element.getBoundingClientRect();
  return `${owner ? `${owner} · ` : ''}${tag}${cls}  ${Math.round(rect.width)}×${Math.round(rect.height)}`;
}

/**
 * Copy text using the document that owns the user gesture (the main window or
 * the native mpv overlay window). `execCommand('copy')` runs synchronously in
 * the focused window and works on `about:blank` overlay portals where
 * `navigator.clipboard.writeText` can resolve without writing to the clipboard.
 */
async function copyText(text: string, targetDoc: Document): Promise<boolean> {
  try {
    const area = targetDoc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    targetDoc.body.append(area);
    const prevFocus = targetDoc.activeElement as HTMLElement | null;
    area.focus({ preventScroll: true });
    area.select();
    const ok = targetDoc.execCommand('copy');
    area.remove();
    prevFocus?.focus?.({ preventScroll: true });
    if (ok) return true;
  } catch {
    // Fall through to async Clipboard API.
  }
  const view = targetDoc.defaultView ?? window;
  try {
    await view.navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const CopyButton: React.FC<{ value: string; label?: string; onCopied: (what: string) => void }> = ({
  value,
  label = 'Copy',
  onCopied,
}) => (
  <Button
    variant="ambient"
    iconOnly
    icon={Copy}
    className="ui-inspector__icon"
    title={label}
    aria-label={label}
    onClick={(event) => {
      const targetDoc = event.currentTarget.ownerDocument ?? document;
      void copyText(value, targetDoc).then((ok) => onCopied(ok ? 'Copied' : 'Copy failed'));
    }}
  />
);

const Section: React.FC<{
  id: string;
  title: string;
  count?: number;
  open: boolean;
  onToggle: (id: string, open: boolean) => void;
  copyChecked?: boolean;
  onCopyToggle?: () => void;
  children: React.ReactNode;
}> = ({ id, title, count, open, onToggle, copyChecked, onCopyToggle, children }) => (
  <details
    className="ui-inspector__section"
    open={open}
    onToggle={(event) => onToggle(id, (event.currentTarget as HTMLDetailsElement).open)}
  >
    <summary>
      <ChevronRight size={13} className="ui-inspector__chevron" aria-hidden />
      {onCopyToggle !== undefined && (
        <input
          type="checkbox"
          className="ui-inspector__copy-check"
          checked={Boolean(copyChecked)}
          aria-label={`Include ${title} in Copy inspection`}
          title={copyChecked ? `Included in Copy inspection` : `Excluded from Copy inspection`}
          onClick={(event) => event.stopPropagation()}
          onChange={onCopyToggle}
        />
      )}
      {title}
      {count !== undefined && <span className="ui-inspector__count">{count}</span>}
    </summary>
    <div className="ui-inspector__section-body">{children}</div>
  </details>
);

const DEFAULT_SECTIONS: Record<string, boolean> = {
  content: true,
  hierarchy: false,
  props: false,
  state: false,
  interaction: false,
};

export const UiInspector: React.FC = () => {
  const [picking, setPicking] = useState(false);
  const [hovered, setHovered] = useState<Element | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [editor, setEditor] = useState<InspectorEditor>(() => readStore(EDITOR_KEY, 'vscode'));
  const [width, setWidth] = useState<number>(() => readStore(WIDTH_KEY, 400));
  const [sections, setSections] = useState<Record<string, boolean>>(() => ({
    ...DEFAULT_SECTIONS,
    ...readStore<Record<string, boolean>>(SECTIONS_KEY, {}),
  }));
  const [copySections, setCopySections] = useState<CopySections>(() => ({
    ...DEFAULT_COPY_SECTIONS,
    ...readStore<Partial<CopySections>>(COPY_SECTIONS_KEY, {}),
  }));
  const toggleCopySection = useCallback((key: keyof CopySections) => {
    setCopySections((current) => {
      const next = { ...current, [key]: !current[key] };
      writeStore(COPY_SECTIONS_KEY, next);
      return next;
    });
  }, []);
  const [sourceNode, setSourceNode] = useState<SourceNodeDetails | null>(null);
  const sourceCache = useRef<Map<string, Promise<SourceNodeDetails | null>>>(new Map());
  /**
   * Unpinned, the panel is a popover: a press anywhere else in the app closes
   * it, like every other temporary panel. Pinned, it stays while the app is
   * used beside it — the way to watch one component across interactions.
   */
  const [pinned, setPinned] = useState<boolean>(() => readStore(PINNED_KEY, false));
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;

  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const pendingInspectRef = useRef<Element | null>(null);
  const [overlayVersion, setOverlayVersion] = useState(0);

  useEffect(() => subscribeOverlayWindows(() => setOverlayVersion((v) => v + 1)), []);

  const flashTimer = useRef<number | null>(null);
  const notify = useCallback((text: string) => {
    setFlash(text);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 1800);
  }, []);

  const select = useCallback((element: Element, focus?: number) => {
    const inspection = inspect(element);
    setSelection({ element, inspection, focus: focus ?? initialFocus(inspection) });
    setHovered(null);
    setPicking(false);
  }, []);

  // --- global gestures -----------------------------------------------------
  useEffect(() => {
    const windows = [window, ...getOverlayWindows()];
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        event.stopPropagation();
        setPicking((current) => !current);
        setHovered(null);
        return;
      }
      if (event.key === 'Escape') {
        if (pickingRef.current) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setPicking(false);
          setHovered(null);
          pendingInspectRef.current = null;
        } else if (selectionRef.current) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setSelection(null);
        }
        return;
      }
      const current = selectionRef.current;
      if (current && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const next =
          event.key === 'ArrowUp' ? current.element.parentElement : current.element.firstElementChild;
        if (next && !isInspectorUi(next) && next !== current.element.ownerDocument.documentElement) {
          event.preventDefault();
          select(next);
        }
      }
    };
    const onStart = () => {
      setPicking(true);
      setHovered(null);
    };
    for (const win of windows) {
      try {
        syncInspectorStyles(win.document);
        win.addEventListener('keydown', onKey, true);
      } catch {
        // Closed overlay window.
      }
    }
    window.addEventListener(UI_INSPECTOR_EVENT, onStart);
    return () => {
      for (const win of windows) {
        try {
          win.removeEventListener('keydown', onKey, true);
        } catch {
          // Closed overlay window.
        }
      }
      window.removeEventListener(UI_INSPECTOR_EVENT, onStart);
    };
  }, [select, overlayVersion]);

  useEffect(() => {
    const windows = [window, ...getOverlayWindows()];
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    const onMove = (event: MouseEvent) => {
      if (!pickingRef.current || isInspectorUi(event.target)) return;
      const target = isElementNode(event.target) ? event.target : null;
      setHovered((current) => (current === target ? current : target));
    };
    const onDown = (event: MouseEvent) => {
      if (isInspectorUi(event.target)) return;
      const wantsInspect = pickingRef.current || (event.altKey && event.button === 0);
      if (wantsInspect) {
        swallow(event);
        if (isElementNode(event.target)) pendingInspectRef.current = event.target;
        return;
      }
      // Not swallowed: the press still does what it would have done.
      if (selectionRef.current && !pinnedRef.current) setSelection(null);
    };
    const onUp = (event: MouseEvent) => {
      if (isInspectorUi(event.target)) return;
      if (pickingRef.current || pendingInspectRef.current || (event.altKey && event.button === 0)) {
        swallow(event);
      }
    };
    const onClick = (event: MouseEvent) => {
      if (isInspectorUi(event.target)) return;
      const pending = pendingInspectRef.current;
      const wantsInspect = pickingRef.current || Boolean(pending) || (event.altKey && event.button === 0);
      if (!wantsInspect) return;
      swallow(event);
      pendingInspectRef.current = null;
      const target = isElementNode(event.target) ? event.target : pending;
      if (target) select(target);
    };
    const clearPending = () => {
      pendingInspectRef.current = null;
    };
    for (const win of windows) {
      try {
        syncInspectorStyles(win.document);
        win.addEventListener('mousemove', onMove, true);
        win.addEventListener('pointerdown', onDown, true);
        win.addEventListener('mousedown', onDown, true);
        win.addEventListener('mouseup', onUp, true);
        win.addEventListener('click', onClick, true);
        win.addEventListener('pointercancel', clearPending, true);
        win.addEventListener('blur', clearPending);
      } catch {
        // Closed overlay window.
      }
    }
    return () => {
      pendingInspectRef.current = null;
      for (const win of windows) {
        try {
          win.removeEventListener('mousemove', onMove, true);
          win.removeEventListener('pointerdown', onDown, true);
          win.removeEventListener('mousedown', onDown, true);
          win.removeEventListener('mouseup', onUp, true);
          win.removeEventListener('click', onClick, true);
          win.removeEventListener('pointercancel', clearPending, true);
          win.removeEventListener('blur', clearPending);
        } catch {
          // Closed overlay window.
        }
      }
    };
  }, [select, overlayVersion]);

  useEffect(() => {
    const docs = [document, ...getOverlayWindows().map((win) => win.document)];
    for (const doc of docs) {
      try {
        doc.body.classList.toggle('ui-inspector-picking', picking);
      } catch {
        // Closed overlay window.
      }
    }
    return () => {
      for (const doc of docs) {
        try {
          doc.body.classList.remove('ui-inspector-picking');
        } catch {
          // Closed overlay window.
        }
      }
    };
  }, [picking, overlayVersion]);

  // --- what is highlighted ---------------------------------------------------
  const focused: ComponentInfo | undefined = selection?.inspection.hierarchy[selection.focus];
  const element = selection?.inspection.element;
  const sourceQueryLoc = element?.writtenAt ?? focused?.renderedAt;

  // Fetch exact JSX snippet, expressions, and enclosing .map()/if conditions from the dev server
  useEffect(() => {
    if (!sourceQueryLoc || !isAppSourcePath(sourceQueryLoc)) {
      setSourceNode(null);
      return;
    }
    let cancelled = false;
    let pending = sourceCache.current.get(sourceQueryLoc);
    if (!pending) {
      pending = fetch(`/__cs3-debug/node?loc=${encodeURIComponent(sourceQueryLoc)}`)
        .then((res) => (res.ok ? (res.json() as Promise<SourceNodeDetails | null>) : null))
        .catch(() => null);
      sourceCache.current.set(sourceQueryLoc, pending);
    }
    void pending.then((details) => {
      if (!cancelled) setSourceNode(details);
    });
    return () => {
      cancelled = true;
    };
  }, [sourceQueryLoc]);

  const childGroups = useMemo(() => {
    if (!focused) return selection?.inspection.renderedItems?.children ?? [];
    return groupChildComponents(findImmediateChildren(focused.fiber));
  }, [focused, selection?.inspection.renderedItems?.children]);

  const itemPosition = useMemo(() => {
    if (!selection) return null;
    const mapLoc = sourceNode?.conditions.find((c) => c.type === 'map' && c.loc)?.loc;
    if (mapLoc) {
      const fromMap = findRepeatedItemPosition(selection.element, mapLoc);
      if (fromMap) return fromMap;
    }
    const existing = selection.inspection.renderedItems;
    return existing?.itemIndex !== undefined && existing.totalItems
      ? { itemIndex: existing.itemIndex, totalItems: existing.totalItems }
      : null;
  }, [selection, sourceNode]);

  const focusNode = useMemo(() => {
    if (!selection || !focused) return selection?.element ?? null;
    // The clicked element when the focus is the component that drew it,
    // otherwise that component's own first element.
    if (focused === selection.inspection.responsible || focused === selection.inspection.owner) {
      return selection.element;
    }
    return firstHostNode(focused.fiber) ?? selection.element;
  }, [selection, focused]);

  const hoverRect = useTrackedRect(picking ? hovered : null);
  const selectedRect = useTrackedRect(focusNode);
  const hoverText = useMemo(() => (hovered ? hoverLabel(hovered) : undefined), [hovered]);

  const dockView = (getOverlayWindows()[0] ?? window);
  const dockLeft = selectedRect ? selectedRect.left + selectedRect.width / 2 > dockView.innerWidth / 2 : false;

  // --- actions ---------------------------------------------------------------
  const openSource = useCallback(
    async (location: string | undefined) => {
      if (!isAppSourcePath(location)) return;
      const parsed = parseLocation(location);
      if (!parsed) return;
      const result = await window.cloudstream?.openInEditor?.(parsed.file, parsed.line, parsed.column, editor);
      if (!result?.ok) {
        const copied = await copyText(location ?? '', getOverlayWindows()[0]?.document ?? document);
        notify(`${result?.error ?? 'Could not open the editor'}${copied ? ' — path copied' : ''}`);
      }
    },
    [editor, notify]
  );

  const toggleSection = useCallback((id: string, open: boolean) => {
    setSections((current) => {
      if (current[id] === open) return current;
      const next = { ...current, [id]: open };
      writeStore(SECTIONS_KEY, next);
      return next;
    });
  }, []);

  const startResize = (event: React.PointerEvent) => {
    event.preventDefault();
    const view = event.currentTarget.ownerDocument?.defaultView ?? window;
    const startX = event.clientX;
    const startWidth = width;
    const move = (e: PointerEvent) => {
      const delta = dockLeft ? e.clientX - startX : startX - e.clientX;
      setWidth(Math.max(300, Math.min(view.innerWidth - 120, startWidth + delta)));
    };
    const up = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      setWidth((current) => {
        writeStore(WIDTH_KEY, current);
        return current;
      });
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
  };

  // --- render ------------------------------------------------------------------
  const hierarchy = selection?.inspection.hierarchy ?? [];
  const props = Object.entries(focused?.props ?? {});
  const visibleState = (focused?.state ?? [])
    .map((value, index) => classifyState(value, index))
    .filter((entry): entry is ClassifiedState => entry !== null);
  const handlers = element
    ? [
        ...element.handlers
          .filter((handler) => isAppSourcePath(handler.at))
          .map((handler) => ({
            name: handler.name,
            where: `on <${handler.on}>`,
            at: handler.at,
          })),
        ...props
          .filter(([key, value]) => /^on[A-Z]/.test(key) && typeof value === 'function')
          .map(([key]) => ({ name: key, where: `prop of ${focused?.name}`, at: undefined as string | undefined })),
      ]
    : [];
  const primaryLocation = element?.writtenAt ?? focused?.definedAt;
  const content = selection?.inspection.content;
  const hasContentSection = Boolean(
    content || itemPosition || childGroups.length > 0 || (sourceNode && (sourceNode.bindings.length > 0 || sourceNode.conditions.length > 0))
  );

  const activeOverlayDoc = getOverlayWindows()[0]?.document ?? null;
  const uiTargetDoc = activeOverlayDoc ?? document;
  if (activeOverlayDoc) syncInspectorStyles(activeOverlayDoc);

  const renderBox = (node: Element | null, rect: DOMRect | null, variant: 'hover' | 'selected', label?: string) => {
    if (!rect) return null;
    const box = <Box rect={rect} variant={variant} label={label} />;
    const targetDoc = node?.ownerDocument ?? uiTargetDoc;
    if (targetDoc !== document) syncInspectorStyles(targetDoc);
    return createPortal(box, targetDoc.body);
  };

  return (
    <>
      {picking && renderBox(hovered, hoverRect, 'hover', hoverText)}
      {selection && renderBox(focusNode, selectedRect, 'selected')}

      {picking &&
        createPortal(
          <div data-cs3-inspector className="ui-inspector__hint" role="status">
            <Crosshair size={14} /> Click anything to inspect it · Esc to stop
          </div>,
          uiTargetDoc.body
        )}

      {selection &&
        element &&
        createPortal(
        <aside
          data-cs3-inspector
          className={`ui-inspector${dockLeft ? ' ui-inspector--left' : ''}`}
          style={{ width }}
          aria-label="UI inspector"
        >
          <div className="ui-inspector__resize" onPointerDown={startResize} aria-hidden />
          <header className="ui-inspector__head">
            <span className="ui-inspector__title">UI Inspector</span>
            <div className="ui-inspector__head-actions">
              <Button variant="ambient" iconOnly icon={ArrowUpToLine} className="ui-inspector__icon" onClick={() => { const parent = selection.element.parentElement; if (parent && parent !== selection.element.ownerDocument.documentElement) select(parent); }} aria-label="Select parent element" title="Parent element (Alt+↑)" />
              <Button variant="ambient" iconOnly icon={ArrowDownToLine} className="ui-inspector__icon" disabled={!selection.element.firstElementChild} onClick={() => { const child = selection.element.firstElementChild; if (child) select(child); }} aria-label="Select first child element" title="First child (Alt+↓)" />
              <button
                type="button"
                className={`ui-inspector__icon${pinned ? ' ui-inspector__icon--on' : ''}`}
                onClick={() => {
                  setPinned((current) => {
                    writeStore(PINNED_KEY, !current);
                    return !current;
                  });
                }}
                aria-pressed={pinned}
                aria-label={pinned ? 'Unpin the inspector' : 'Pin the inspector open'}
                title={pinned ? 'Pinned: stays open while you use the app' : 'Pin: keep open when clicking elsewhere'}
              >
                {pinned ? <Pin size={14} /> : <PinOff size={14} />}
              </button>
              <Button variant="ambient" iconOnly icon={X} className="ui-inspector__icon" onClick={() => setSelection(null)} aria-label="Close the inspector" title="Close (Esc)" />
            </div>
          </header>

          <div className="ui-inspector__scroll">
            <div className="ui-inspector__identity">
              <div className="ui-inspector__name">
                {focused?.name ?? 'App Source'}
                <span className="ui-inspector__tag-inline">
                  &lt;{sourceNode?.tag ?? element.tag}&gt; · {element.size.width}×{element.size.height}
                </span>
              </div>
              {primaryLocation ? (
                <div className="ui-inspector__location">
                  <button
                    type="button"
                    className="ui-inspector__path"
                    title={`Open ${primaryLocation}`}
                    onClick={() => void openSource(primaryLocation)}
                  >
                    {shortLocation(primaryLocation)}
                    <ExternalLink size={12} aria-hidden />
                  </button>
                  <CopyButton value={primaryLocation} label="Copy location" onCopied={notify} />
                </div>
              ) : (
                <p className="ui-inspector__muted">
                  No app source stamp. Run with <code>bun run dev</code> for exact source locations.
                </p>
              )}
              {sourceNode?.snippet && (
                <div className="ui-inspector__snippet" title={sourceNode.snippet}>
                  {sourceNode.snippet}
                </div>
              )}
              <dl className="ui-inspector__facts">
                {focused?.definedAt && focused.definedAt !== primaryLocation && (
                  <>
                    <dt>Defined at</dt>
                    <dd>
                      <button type="button" className="ui-inspector__link" onClick={() => void openSource(focused.definedAt)}>
                        {shortLocation(focused.definedAt)}
                      </button>
                    </dd>
                  </>
                )}
                {focused?.renderedAt && focused.renderedAt !== primaryLocation && (
                  <>
                    <dt>Used at</dt>
                    <dd>
                      <button type="button" className="ui-inspector__link" onClick={() => void openSource(focused.renderedAt)}>
                        {shortLocation(focused.renderedAt)}
                      </button>
                    </dd>
                  </>
                )}
              </dl>
            </div>

            {hasContentSection && (
              <Section
                id="content"
                title="Content & Rendered Items"
                open={sections.content}
                onToggle={toggleSection}
                copyChecked={copySections.content}
                onCopyToggle={() => toggleCopySection('content')}
              >
                {content && (
                  <div className="ui-inspector__content-row">
                    {content.kind !== 'text' && <span className="ui-inspector__kind">{content.kind}</span>}
                    <span className="ui-inspector__content-text" title={content.text}>
                      {content.text}
                    </span>
                    <CopyButton value={content.text} label="Copy content" onCopied={notify} />
                  </div>
                )}

                {itemPosition && (
                  <div className="ui-inspector__item-row">
                    <span className="ui-inspector__badge">
                      Item {itemPosition.itemIndex + 1} of {itemPosition.totalItems}
                    </span>
                  </div>
                )}

                {sourceNode && sourceNode.bindings.length > 0 && (
                  <div className="ui-inspector__bindings">
                    {sourceNode.bindings.map((binding, idx) => (
                      <div key={idx} className="ui-inspector__binding">
                        {binding.name && <span className="ui-inspector__binding-name">{binding.name}=</span>}
                        <code>{`{${binding.expression}}`}</code>
                      </div>
                    ))}
                  </div>
                )}

                {sourceNode && sourceNode.conditions.length > 0 && (
                  <div className="ui-inspector__conditions">
                    {sourceNode.conditions.map((cond, idx) => (
                      <div key={idx} className="ui-inspector__condition">
                        <span className="ui-inspector__kind">{cond.type}</span>
                        <code title={cond.expression}>
                          {cond.type === 'map'
                            ? `${cond.expression}.map(${cond.alias ?? 'item'})`
                            : cond.expression}
                        </code>
                        <button
                          type="button"
                          className="ui-inspector__link"
                          onClick={() => void openSource(`${sourceNode.file}:${cond.line}:1`)}
                        >
                          :{cond.line}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {childGroups.length > 0 && (
                  <div className="ui-inspector__children-block">
                    <span className="ui-inspector__subheading">
                      Rendered items ({childGroups.reduce((sum, g) => sum + g.count, 0)})
                    </span>
                    <div className="ui-inspector__chip-grid">
                      {childGroups.map((group) => (
                        <button
                          key={`${group.name}-${group.definedAt ?? ''}`}
                          type="button"
                          className="ui-inspector__chip"
                          title={group.definedAt ?? group.name}
                          onClick={() => {
                            const childNode = firstHostNode(group.fiber);
                            if (childNode) select(childNode);
                          }}
                        >
                          {group.name}
                          {group.count > 1 && <span className="ui-inspector__chip-dim">×{group.count}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </Section>
            )}

            {hierarchy.length > 0 && (
              <Section
                id="hierarchy"
                title="Source tree"
                count={hierarchy.length}
                open={sections.hierarchy}
                onToggle={toggleSection}
                copyChecked={copySections.hierarchy}
                onCopyToggle={() => toggleCopySection('hierarchy')}
              >
                <ol className="ui-inspector__tree">
                  {hierarchy.map((entry, index) => (
                    <li key={index} style={{ paddingLeft: `${Math.min(index, 14) * 10}px` }}>
                      <button
                        type="button"
                        className={`ui-inspector__node${index === selection.focus ? ' is-focused' : ''}`}
                        title={entry.definedAt ?? entry.name}
                        onClick={() => setSelection({ ...selection, focus: index })}
                      >
                        {index > 0 && <span className="ui-inspector__branch">└</span>}
                        {entry.name}
                        {entry.definedAt && (
                          <span className="ui-inspector__node-file">{shortLocation(entry.definedAt)?.split('/').pop()}</span>
                        )}
                        {index === selection.focus && <span className="ui-inspector__dot" aria-label="selected" />}
                      </button>
                    </li>
                  ))}
                </ol>
              </Section>
            )}

            {props.length > 0 && (
              <Section
                id="props"
                title={`Props${focused ? ` — ${focused.name}` : ''}`}
                count={props.length}
                open={sections.props}
                onToggle={toggleSection}
                copyChecked={copySections.props}
                onCopyToggle={() => toggleCopySection('props')}
              >
                <table className="ui-inspector__table">
                  <tbody>
                    {props.map(([key, value]) => (
                      <tr key={key}>
                        <th>{key}</th>
                        <td title={preview(value)}>{preview(value)}</td>
                        <td>
                          <CopyButton value={`${key}: ${preview(value)}`} label={`Copy ${key}`} onCopied={notify} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Section>
            )}

            {visibleState.length > 0 && (
              <Section
                id="state"
                title="State"
                count={visibleState.length}
                open={sections.state}
                onToggle={toggleSection}
                copyChecked={copySections.state}
                onCopyToggle={() => toggleCopySection('state')}
              >
                <table className="ui-inspector__table">
                  <tbody>
                    {visibleState.map((entry) => (
                      <tr key={entry.index}>
                        <th>
                          [{entry.index}]
                          {entry.category !== 'general' && (
                            <span className={`ui-inspector__cat-tag ui-inspector__cat-tag--${entry.category}`}>
                              {entry.category}
                            </span>
                          )}
                        </th>
                        <td title={entry.preview}>{entry.preview}</td>
                        <td>
                          <CopyButton value={entry.preview} label={`Copy state ${entry.index}`} onCopied={notify} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Section>
            )}

            {handlers.length > 0 && (
              <Section
                id="interaction"
                title="Interaction"
                count={handlers.length}
                open={sections.interaction}
                onToggle={toggleSection}
                copyChecked={copySections.interaction}
                onCopyToggle={() => toggleCopySection('interaction')}
              >
                <ul className="ui-inspector__list">
                  {handlers.map((handler) => (
                    <li key={`${handler.name}-${handler.where}-${handler.at ?? ''}`}>
                      <code>{handler.name}</code> <span className="ui-inspector__muted">{handler.where}</span>
                      {handler.at && (
                        <button type="button" className="ui-inspector__link" onClick={() => void openSource(handler.at)}>
                          {shortLocation(handler.at)}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>

          <div className="ui-inspector__copy-extras" role="group" aria-label="Additional copy sections">
            <span className="ui-inspector__copy-label">Copy:</span>
            <label title="Include Rendered Items in Copy inspection">
              <input type="checkbox" className="ui-inspector__copy-check" checked={copySections.items} onChange={() => toggleCopySection('items')} />
              Items
            </label>
            <label title="Include JSX Expressions in Copy inspection">
              <input type="checkbox" className="ui-inspector__copy-check" checked={copySections.expressions} onChange={() => toggleCopySection('expressions')} />
              JSX
            </label>
            <label title="Include Layout dimensions and selector in Copy inspection">
              <input type="checkbox" className="ui-inspector__copy-check" checked={copySections.layout} onChange={() => toggleCopySection('layout')} />
              Layout
            </label>
          </div>

          <footer className="ui-inspector__foot">
            <select
              className="ui-inspector__editor"
              value={editor}
              aria-label="Open source files in"
              title="Open source files in"
              onChange={(event) => {
                const next = event.target.value as InspectorEditor;
                setEditor(next);
                writeStore(EDITOR_KEY, next);
              }}
            >
              <option value="vscode">VS Code</option>
              <option value="cursor">Cursor</option>
              <option value="windsurf">Windsurf</option>
              <option value="vscode-insiders">VS Code Insiders</option>
              <option value="system">Default app</option>
            </select>
            <span className="ui-inspector__spacer" />
            <Button size="compact" icon={Crosshair} onClick={() => setPicking(true)}>Inspect another</Button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={(event) => {
                const targetDoc = event.currentTarget.ownerDocument ?? document;
                const text = formatForAgent(selection.inspection, focused, sourceNode, copySections);
                void copyText(text, targetDoc).then((ok) =>
                  notify(ok ? 'Inspection copied' : 'Copy failed')
                );
              }}
            >
              {flash === 'Inspection copied' ? <Check size={13} /> : <Copy size={13} />} Copy inspection
            </button>
          </footer>
          {flash && (
            <div className="ui-inspector__flash" role="status">
              <Check size={12} /> {flash}
            </div>
          )}
        </aside>,
          uiTargetDoc.body
        )}
    </>
  );
};

export default UiInspector;
