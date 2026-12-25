/**
 * What the UI inspector knows about a piece of the screen — read from React's
 * fiber tree and the development source stamps (`vite-plugins/sourceLocator.ts`).
 *
 * Pure apart from reading the objects it is handed, so it is tested with fake
 * fibers: every wrong answer here sends a developer (or an AI agent) to the
 * wrong file, which is the one thing this tool exists to prevent.
 *
 * ## The fiber fields read, and why each is safe enough
 *
 * React does not publish its fiber shape. These are the fields every React
 * devtool reads and that React 19 still has: `tag`, `type`, `return`, `child`,
 * `sibling`, `memoizedProps`, `memoizedState`, `stateNode`, `_debugOwner`.
 * Anything missing degrades to "unknown" rather than throwing.
 */

export interface Fiber {
  tag: number;
  type: unknown;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps?: Record<string, unknown> | null;
  memoizedState?: unknown;
  stateNode?: unknown;
  _debugOwner?: Fiber | null;
}

/** React's work tags — the ones this file distinguishes. */
export const FiberTag = {
  FunctionComponent: 0,
  ClassComponent: 1,
  HostRoot: 3,
  HostComponent: 5,
  HostText: 6,
  Fragment: 7,
  ContextProvider: 10,
  ForwardRef: 11,
  MemoComponent: 14,
  SimpleMemoComponent: 15,
  HostHoistable: 26,
  HostSingleton: 27,
} as const;

const COMPONENT_TAGS = new Set<number>([
  FiberTag.FunctionComponent,
  FiberTag.ClassComponent,
  FiberTag.ForwardRef,
  FiberTag.MemoComponent,
  FiberTag.SimpleMemoComponent,
]);
const HOST_TAGS = new Set<number>([FiberTag.HostComponent, FiberTag.HostHoistable, FiberTag.HostSingleton]);

export type ComponentKind = 'app' | 'library' | 'framework';

export interface ComponentInfo {
  name: string;
  kind: ComponentKind;
  /** Where the component is defined — `src/…/File.tsx:line:col`. */
  definedAt?: string;
  /** Where this instance was rendered from — the parent's JSX. */
  renderedAt?: string;
  props: Record<string, unknown>;
  /** `useState`/`useReducer` values, in hook order. */
  state: unknown[];
  fiber: Fiber;
}

export interface ElementInfo {
  tag: string;
  id?: string;
  classes: string[];
  /** Where this element's JSX is — the most precise location there is. */
  writtenAt?: string;
  attributes: Array<[string, string]>;
  /**
   * Event handlers on the element and the few ancestors around it. A click on
   * a button's label lands on a `<span>` with no handler of its own; the one
   * that runs is on the `<button>` two levels up, and that is the one asked about.
   */
  handlers: HandlerInfo[];
  text?: string;
  size: { width: number; height: number };
}

export interface HandlerInfo {
  name: string;
  /** The element carrying it: `button.play-button-overlay`. */
  on: string;
  /** That element's JSX location, when stamped. */
  at?: string;
  /** Levels above the inspected element (0 = the element itself). */
  depth: number;
}

export interface RenderedContent {
  kind: 'text' | 'value' | 'checked' | 'img' | 'link';
  text: string;
}

export interface RenderedChildGroup {
  name: string;
  count: number;
  definedAt?: string;
  fiber: Fiber;
}

export interface RenderedItemsInfo {
  /** 0-based position when the clicked element is one of multiple repeated sibling items. */
  itemIndex?: number;
  /** Total sibling items rendered at the same source location. */
  totalItems?: number;
  /** App child components rendered by the focused component, grouped by component name. */
  children: RenderedChildGroup[];
}

export interface SourceBinding {
  kind: 'prop' | 'expr';
  name?: string;
  expression: string;
}

export interface SourceCondition {
  type: 'map' | 'if' | 'ternary';
  expression: string;
  alias?: string;
  line: number;
  loc?: string;
}

export interface SourceNodeDetails {
  file: string;
  line: number;
  column: number;
  tag: string;
  snippet: string;
  bindings: SourceBinding[];
  conditions: SourceCondition[];
}

export type StateCategory = 'flag' | 'filter' | 'selection' | 'data' | 'status' | 'general';

export interface ClassifiedState {
  index: number;
  category: StateCategory;
  value: unknown;
  preview: string;
}

export interface Inspection {
  element: ElementInfo;
  /** Current visible/rendered content of the clicked element. */
  content?: RenderedContent;
  /** Repeated list item position and grouped app children rendered here. */
  renderedItems?: RenderedItemsInfo;
  /** Application components only (`src/`), root first, nearest last. */
  hierarchy: ComponentInfo[];
  /** The nearest application component — "the component responsible". */
  responsible?: ComponentInfo;
  /** The application component whose render produced the element (its JSX owner). */
  owner?: ComponentInfo;
  /** Immediate application child components of the focused component. */
  immediateChildren: ComponentInfo[];
}

/** Wrappers that are infrastructure, not UI anyone would ask to change. */
const FRAMEWORK_NAMES = new Set([
  'ErrorBoundary',
  'Suspense',
  'StrictMode',
  'Provider',
  'Consumer',
  'Context',
  'Lazy',
  'Root',
]);

export function fiberFromNode(node: Node | null): Fiber | null {
  if (!node) return null;
  for (const key of Object.keys(node)) {
    if (key.startsWith('__reactFiber$')) return (node as unknown as Record<string, Fiber>)[key];
  }
  return null;
}

/** The function or class behind a component fiber, unwrapping memo and forwardRef. */
function componentType(fiber: Fiber): Record<string, unknown> | null {
  let type = fiber.type as Record<string, unknown> | null;
  // memo(X) → X; forwardRef(render) → render; memo(forwardRef(render)) → render.
  for (let i = 0; i < 3 && type && typeof type === 'object'; i++) {
    type = ((type.type ?? type.render) as Record<string, unknown> | null) ?? null;
  }
  return type;
}

export function componentName(fiber: Fiber): string {
  const outer = fiber.type as Record<string, unknown> | null;
  const inner = componentType(fiber);
  const named = (value: Record<string, unknown> | null | undefined) =>
    value && (typeof value.displayName === 'string' ? value.displayName : typeof value.name === 'string' ? value.name : '');
  return named(outer) || named(inner) || 'Anonymous';
}

export function isAppSourcePath(location: string | undefined): boolean {
  if (!location) return false;
  const normalized = location.replace(/\\/g, '/');
  return normalized.startsWith('src/') && !normalized.includes('node_modules');
}

function sourceOf(fiber: Fiber): string | undefined {
  const outer = fiber.type as Record<string, unknown> | null;
  const inner = componentType(fiber);
  const value = (outer && outer.__cs3Source) || (inner && inner.__cs3Source);
  return typeof value === 'string' && isAppSourcePath(value) ? value : undefined;
}

export function isComponentFiber(fiber: Fiber): boolean {
  return COMPONENT_TAGS.has(fiber.tag);
}

export function kindOf(fiber: Fiber): ComponentKind {
  const name = componentName(fiber);
  if (FRAMEWORK_NAMES.has(name) || name === 'Anonymous') return 'framework';
  return sourceOf(fiber) ? 'app' : 'library';
}

const NOISE_PROP = /^(children|className|style|tabIndex|role|aria-.*|data-.*)$/;

/** Props worth showing: no children, styling/DOM noise, stamps, or undefined values. */
export function visibleProps(props: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || NOISE_PROP.test(key)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * `useState`/`useReducer` values of a function component.
 *
 * A function component's hooks are a linked list on `memoizedState`; a state
 * hook is the one with an update `queue`. Effects, refs and memos carry no
 * queue and say nothing a viewer changed. A class component's state is its
 * `memoizedState` object as a whole.
 */
export function componentState(fiber: Fiber): unknown[] {
  if (fiber.tag === FiberTag.ClassComponent) {
    return fiber.memoizedState === null || fiber.memoizedState === undefined ? [] : [fiber.memoizedState];
  }
  const values: unknown[] = [];
  let hook = fiber.memoizedState as { memoizedState?: unknown; queue?: unknown; next?: unknown } | null;
  for (let i = 0; hook && typeof hook === 'object' && i < 60; i++) {
    if (hook.queue && typeof hook.queue === 'object' && 'dispatch' in (hook.queue as object)) {
      values.push(hook.memoizedState);
    }
    hook = (hook.next as typeof hook) ?? null;
  }
  return values;
}

export function describeComponent(fiber: Fiber): ComponentInfo {
  const props = fiber.memoizedProps ?? {};
  const site = props['data-cs3-site'];
  return {
    name: componentName(fiber),
    kind: kindOf(fiber),
    definedAt: sourceOf(fiber),
    renderedAt: typeof site === 'string' && isAppSourcePath(site) ? site : undefined,
    props: visibleProps(props),
    state: componentState(fiber),
    fiber,
  };
}

/** Every component above a fiber, root first. */
export function componentPath(fiber: Fiber | null): ComponentInfo[] {
  const path: ComponentInfo[] = [];
  for (let current = fiber; current; current = current.return) {
    if (isComponentFiber(current)) path.unshift(describeComponent(current));
  }
  return path;
}

/**
 * Cross-realm element check. Elements rendered inside the native mpv overlay
 * window come from a different `Window` realm, where `instanceof Element` is
 * false against the main window's constructor.
 */
export function isElementNode(node: unknown): node is Element {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as Node).nodeType === 1 &&
    typeof (node as Element).tagName === 'string'
  );
}

/** The first DOM element a component renders, for highlighting it. */
export function firstHostNode(fiber: Fiber | null): Element | null {
  const stack: Fiber[] = fiber ? [fiber] : [];
  // Depth-first, children before siblings, bounded so a huge tree cannot hang the UI.
  for (let steps = 0; stack.length > 0 && steps < 5000; steps++) {
    const current = stack.pop()!;
    if (HOST_TAGS.has(current.tag) && isElementNode(current.stateNode)) return current.stateNode;
    if (current.sibling && current !== fiber) stack.push(current.sibling);
    if (current.child) stack.push(current.child);
  }
  return null;
}

/**
 * Immediate application child components rendered by this component fiber.
 *
 * Traverses down through host nodes, fragments, and library wrappers until
 * finding the first `app` component fibers in each branch, without recursing
 * into their own children.
 */
export function findImmediateChildren(fiber: Fiber | null): ComponentInfo[] {
  if (!fiber || !fiber.child) return [];
  const children: ComponentInfo[] = [];
  const queue: Fiber[] = [fiber.child];
  const seenFibers = new Set<Fiber>();

  while (queue.length > 0 && children.length < 60) {
    const current = queue.shift()!;
    if (seenFibers.has(current)) continue;
    seenFibers.add(current);

    if (isComponentFiber(current) && kindOf(current) === 'app') {
      children.push(describeComponent(current));
    } else if (current.child) {
      queue.push(current.child);
    }
    if (current.sibling) queue.push(current.sibling);
  }
  return children;
}

export function groupChildComponents(children: ComponentInfo[]): RenderedChildGroup[] {
  const map = new Map<string, RenderedChildGroup>();
  for (const child of children) {
    if (child.kind !== 'app') continue;
    const key = `${child.name}|${child.definedAt ?? ''}`;
    const existing = map.get(key);
    if (existing) {
      existing.count++;
    } else {
      map.set(key, { name: child.name, count: 1, definedAt: child.definedAt, fiber: child.fiber });
    }
  }
  return [...map.values()];
}

/**
 * Classifies local state values into meaningful categories.
 * Skips noisy internal variables (e.g. uninitialized refs, zero rects).
 */
export function classifyState(value: unknown, index: number): ClassifiedState | null {
  if (value === undefined) return null;
  if (value === null) {
    return { index, category: 'status', value, preview: 'null' };
  }
  if (typeof value === 'boolean') {
    return { index, category: 'flag', value, preview: String(value) };
  }
  if (typeof value === 'number') {
    return { index, category: 'status', value, preview: String(value) };
  }
  if (typeof value === 'string') {
    const cat = value.length <= 40 ? 'filter' : 'general';
    return { index, category: cat, value, preview: preview(value) };
  }
  if (Array.isArray(value)) {
    return { index, category: 'data', value, preview: `Array(${value.length})` };
  }
  if (value instanceof Set) {
    return { index, category: 'data', value, preview: `Set(${value.size})` };
  }
  if (value instanceof Map) {
    return { index, category: 'data', value, preview: `Map(${value.size})` };
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 0) return null;
    if (keys.length === 4 && 'top' in record && 'left' in record && 'width' in record && 'height' in record) {
      if (record.width === 0 && record.height === 0) return null;
    }
    return { index, category: 'general', value, preview: preview(value) };
  }
  return { index, category: 'general', value, preview: preview(value) };
}

const SKIPPED_ATTRIBUTES = new Set(['class', 'style', 'data-cs3-loc', 'data-cs3-site']);

function nearestSourceElement(element: Element): Element | null {
  for (let cur: Element | null = element; cur && cur !== cur.ownerDocument?.body; cur = cur.parentElement) {
    const loc = cur.getAttribute('data-cs3-loc');
    if (loc && isAppSourcePath(loc)) return cur;
  }
  return null;
}

function reactProps(element: Element): Record<string, unknown> {
  for (const key of Object.keys(element)) {
    if (key.startsWith('__reactProps$')) return (element as unknown as Record<string, Record<string, unknown>>)[key];
  }
  return {};
}

const HANDLER_DEPTH = 5;

function handlersAround(element: Element): HandlerInfo[] {
  const found: HandlerInfo[] = [];
  let current: Element | null = element;
  for (let depth = 0; current && depth <= HANDLER_DEPTH && current !== current.ownerDocument?.body; depth++) {
    const at = current.getAttribute('data-cs3-loc') ?? undefined;
    if (at && isAppSourcePath(at)) {
      const props = reactProps(current);
      const names = Object.keys(props).filter((key) => /^on[A-Z]/.test(key) && typeof props[key] === 'function');
      if (names.length > 0) {
        const tag = current.tagName.toLowerCase();
        const cls = current.classList[0] ? `.${current.classList[0]}` : '';
        for (const name of names) {
          found.push({ name, on: `${tag}${cls}`, at, depth });
        }
      }
    }
    current = current.parentElement;
  }
  return found;
}

function cleanText(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function describeContent(element: Element): RenderedContent | undefined {
  const tag = element.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const input = element as HTMLInputElement;
    if (input.type === 'checkbox' || input.type === 'radio') {
      return { kind: 'checked', text: String(input.checked) };
    }
    const val = input.value ?? '';
    return { kind: 'value', text: val || (input.placeholder ? `(placeholder: ${input.placeholder})` : '') };
  }
  if (tag === 'img') {
    const alt = element.getAttribute('alt') ?? '';
    const src = element.getAttribute('src') ?? '';
    const text = alt ? `${alt}${src ? ` (${src})` : ''}` : src;
    return text ? { kind: 'img', text: text.slice(0, 240) } : undefined;
  }
  if (tag === 'a') {
    const text = cleanText(element);
    const href = element.getAttribute('href') ?? '';
    const combined = text ? (href ? `${text} → ${href}` : text) : href;
    return combined ? { kind: 'link', text: combined.slice(0, 240) } : undefined;
  }
  const sourceEl = nearestSourceElement(element);
  const text = cleanText(element) || (sourceEl && sourceEl !== element ? cleanText(sourceEl) : '');
  return text ? { kind: 'text', text: text.slice(0, 240) } : undefined;
}

export function findRepeatedItemPosition(element: Element, matchLoc?: string): { itemIndex: number; totalItems: number } | null {
  for (let cur: Element | null = element; cur && cur !== cur.ownerDocument?.body; cur = cur.parentElement) {
    const loc = cur.getAttribute('data-cs3-loc');
    if (!loc || !isAppSourcePath(loc)) continue;
    if (matchLoc && loc !== matchLoc) continue;
    const parent = cur.parentElement;
    if (!parent) continue;
    const siblings = Array.from(parent.children).filter((child) => child.getAttribute('data-cs3-loc') === loc);
    if (siblings.length > 1) {
      return { itemIndex: siblings.indexOf(cur), totalItems: siblings.length };
    }
    if (matchLoc) return null;
  }
  return null;
}

export function describeElement(element: Element): ElementInfo {
  const rect = element.getBoundingClientRect();
  const sourceEl = nearestSourceElement(element);
  const text = cleanText(element);
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || undefined,
    classes: [...element.classList],
    writtenAt: sourceEl?.getAttribute('data-cs3-loc') ?? undefined,
    attributes: [...element.attributes]
      .filter((attribute) => !SKIPPED_ATTRIBUTES.has(attribute.name))
      .map((attribute) => [attribute.name, attribute.value] as [string, string]),
    handlers: handlersAround(element),
    text: text ? text.slice(0, 120) : undefined,
    size: { width: Math.round(rect.width), height: Math.round(rect.height) },
  };
}

export function inspect(element: Element): Inspection {
  const fiber = fiberFromNode(element);
  // Strictly app source components (`src/`): never expose library or framework internals.
  const hierarchy = componentPath(fiber).filter((entry) => entry.kind === 'app');
  const responsible = hierarchy.length > 0 ? hierarchy[hierarchy.length - 1] : undefined;
  const ownerFiber =
    fiber?._debugOwner && isComponentFiber(fiber._debugOwner) && kindOf(fiber._debugOwner) === 'app'
      ? fiber._debugOwner
      : null;
  const owner = ownerFiber ? describeComponent(ownerFiber) : undefined;
  const targetFiber = responsible?.fiber ?? ownerFiber ?? null;
  const immediateChildren = targetFiber ? findImmediateChildren(targetFiber) : [];
  const groupedChildren = groupChildComponents(immediateChildren);
  const position = findRepeatedItemPosition(element);
  const renderedItems: RenderedItemsInfo | undefined =
    position || groupedChildren.length > 0
      ? { ...position, children: groupedChildren }
      : undefined;

  return {
    element: describeElement(element),
    content: describeContent(element),
    renderedItems,
    hierarchy,
    responsible,
    owner,
    immediateChildren,
  };
}

// --- presentation --------------------------------------------------------

/** A value as one short line: strings quoted, functions named, objects summarised. */
export function preview(value: unknown, depth = 0): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return JSON.stringify(value.length > 80 ? `${value.slice(0, 77)}…` : value);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (typeof value === 'function') return `ƒ ${(value as { name?: string }).name || 'anonymous'}()`;
  if (typeof value === 'symbol') return value.toString();
  if (typeof Element !== 'undefined' && value instanceof Element) return `<${value.tagName.toLowerCase()}>`;
  if (Array.isArray(value)) {
    if (depth > 0) return `Array(${value.length})`;
    const head = value.slice(0, 3).map((item) => preview(item, depth + 1));
    return `[${head.join(', ')}${value.length > 3 ? `, … ${value.length - 3} more` : ''}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('$$typeof' in record) return '<React element>';
    if ('current' in record && Object.keys(record).length === 1) return `ref(${preview(record.current, depth + 1)})`;
    const keys = Object.keys(record);
    if (depth > 0) return `{…${keys.length}}`;
    const head = keys.slice(0, 4).map((key) => `${key}: ${preview(record[key], depth + 1)}`);
    return `{ ${head.join(', ')}${keys.length > 4 ? `, … ${keys.length - 4} more` : ''} }`;
  }
  return String(value);
}

/** `src/views/X.tsx:12:5` → `src/views/X.tsx:12` for display; the column stays in copies. */
export function shortLocation(location: string | undefined): string | undefined {
  return location?.replace(/:(\d+):\d+$/, ':$1');
}

/** Which optional sections `formatForAgent` includes in the copied text. */
export interface CopySections {
  content: boolean;
  items: boolean;
  expressions: boolean;
  hierarchy: boolean;
  props: boolean;
  state: boolean;
  layout: boolean;
  interaction: boolean;
}

/**
 * Token-efficient defaults: component identity, source path/line, and visible
 * content only. Everything verbose (trees, props, state, JSX expressions,
 * rendered items, layout, interaction) is opt-in.
 */
export const DEFAULT_COPY_SECTIONS: CopySections = {
  content: true,
  items: false,
  expressions: false,
  hierarchy: false,
  props: false,
  state: false,
  layout: false,
  interaction: false,
};

/**
 * The inspection as concise text an AI coding agent can act on without a screenshot.
 * Always leads with component name and exact source location; optional sections
 * are controlled by `copySections` (defaults to {@link DEFAULT_COPY_SECTIONS}).
 */
export function formatForAgent(
  inspection: Inspection,
  selected: ComponentInfo | undefined,
  sourceNode?: SourceNodeDetails | null,
  copySections?: Partial<CopySections>
): string {
  const include: CopySections = { ...DEFAULT_COPY_SECTIONS, ...copySections };
  const candidate = selected ?? inspection.responsible ?? inspection.owner;
  const focus = candidate?.kind === 'app' ? candidate : undefined;
  const lines: string[] = [];
  lines.push('UI Component:', `  ${focus?.name ?? 'unknown'}`, '');
  lines.push('Source:');
  if (focus?.definedAt) lines.push(`  defined   ${focus.definedAt}`);
  if (focus?.renderedAt) lines.push(`  rendered  ${focus.renderedAt}`);
  if (inspection.element.writtenAt) lines.push(`  element   ${inspection.element.writtenAt}`);
  if (sourceNode?.snippet) lines.push(`  jsx       ${sourceNode.snippet}`);
  if (!focus?.definedAt && !inspection.element.writtenAt) {
    lines.push('  (no source location — run the app with `bun run dev` for source stamps)');
  }
  lines.push('');

  if (include.content) {
    const contentText = inspection.content?.text ?? inspection.element.text;
    if (contentText) {
      const label = inspection.content && inspection.content.kind !== 'text' ? ` (${inspection.content.kind})` : '';
      lines.push(`Content${label}:`, `  ${JSON.stringify(contentText)}`, '');
    }
  }

  if (include.items) {
    const children = focus?.fiber
      ? groupChildComponents(findImmediateChildren(focus.fiber))
      : inspection.renderedItems?.children ?? [];
    const itemPos = inspection.renderedItems;
    const mapConditions = sourceNode?.conditions.filter((c) => c.type === 'map') ?? [];
    if (itemPos?.totalItems || children.length > 0 || mapConditions.length > 0) {
      lines.push('Rendered Items:');
      if (itemPos?.itemIndex !== undefined && itemPos.totalItems) {
        lines.push(`  Item ${itemPos.itemIndex + 1} of ${itemPos.totalItems}`);
      }
      for (const cond of mapConditions) {
        lines.push(`  map       ${cond.expression}.map(${cond.alias ?? 'item'})  (${sourceNode!.file}:${cond.line})`);
      }
      if (children.length > 0) {
        lines.push(`  children  ${children.map((c) => (c.count > 1 ? `${c.name} ×${c.count}` : c.name)).join(', ')}`);
      }
      lines.push('');
    }
  }

  if (include.expressions && sourceNode && (sourceNode.bindings.length > 0 || sourceNode.conditions.some((c) => c.type !== 'map'))) {
    lines.push('JSX Expressions:');
    for (const b of sourceNode.bindings) {
      lines.push(`  ${b.name ? `${b.name}={${b.expression}}` : `{${b.expression}}`}`);
    }
    for (const c of sourceNode.conditions.filter((cond) => cond.type !== 'map')) {
      lines.push(`  ${c.type}       ${c.expression}  (${sourceNode.file}:${c.line})`);
    }
    lines.push('');
  }

  if (include.hierarchy) {
    const tree = inspection.hierarchy.filter((entry) => entry.kind === 'app');
    if (tree.length > 0) {
      lines.push('Source Tree (src/ only):');
      tree.forEach((entry, index) => {
        const marker = entry.fiber === focus?.fiber ? '  ← selected' : '';
        lines.push(`${'  '.repeat(index + 1)}${entry.name}${entry.definedAt ? `  (${shortLocation(entry.definedAt)})` : ''}${marker}`);
      });
      lines.push('');
    }
  }

  const props = Object.entries(focus?.props ?? {});
  if (include.props && props.length) {
    lines.push(`Props (${focus?.name}):`);
    for (const [key, value] of props.slice(0, 25)) lines.push(`  ${key}: ${preview(value)}`);
    lines.push('');
  }

  if (include.state) {
    const visibleState = (focus?.state ?? [])
      .map((value, index) => classifyState(value, index))
      .filter((entry): entry is ClassifiedState => entry !== null);
    if (visibleState.length) {
      lines.push(`State (${focus?.name}):`);
      for (const entry of visibleState.slice(0, 15)) {
        const tag = entry.category !== 'general' ? `  (${entry.category})` : '';
        lines.push(`  [${entry.index}] ${entry.preview}${tag}`);
      }
      lines.push('');
    }
  }

  if (include.layout) {
    const el = inspection.element;
    const selector = [el.tag, el.id ? `#${el.id}` : '', ...el.classes.slice(0, 4).map((c) => `.${c}`)].join('');
    lines.push('Layout:');
    lines.push(`  element   ${selector}  (${el.size.width}×${el.size.height})`);
    lines.push('');
  }

  if (include.interaction) {
    const handlers = [
      ...inspection.element.handlers
        .filter((handler) => isAppSourcePath(handler.at))
        .map(
          (handler) => `${handler.name} on <${handler.on}>${handler.at ? `  (${shortLocation(handler.at)})` : ''}`
        ),
      ...props
        .filter(([key, value]) => /^on[A-Z]/.test(key) && typeof value === 'function')
        .map(([key]) => `${key} (prop of ${focus?.name})`),
    ];
    if (handlers.length) {
      lines.push('Interaction:');
      for (const handler of [...new Set(handlers)]) lines.push(`  ${handler}`);
    }
  }
  return lines.join('\n').trimEnd();
}

/** `file:line:col` → its parts, for opening an editor. */
export function parseLocation(location: string | undefined): { file: string; line: number; column: number } | null {
  const match = location?.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (!match) return null;
  return { file: match[1], line: Number(match[2]), column: Number(match[3] ?? 1) };
}
