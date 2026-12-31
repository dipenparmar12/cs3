import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { Plugin } from 'vite';

/**
 * Where each piece of UI was written, stamped on it in development.
 *
 * The UI inspector (`src/components/devtools/`) answers "which component is
 * this, and which file do I change?" React 19 can no longer answer the second
 * half on its own: `fiber._debugSource` — what every click-to-component tool
 * read — was removed, and owner stacks point into transformed modules. So the
 * location is written into the module before React's transform sees it:
 *
 *  - every intrinsic element (`<div>`, `<button>`) gets
 *    `data-cs3-loc="src/…/File.tsx:line:col"` — the JSX that produced it;
 *  - every application component element (`<PosterCard …>`) gets
 *    `data-cs3-site="…"` — where it was *used*, read back from the fiber's
 *    props, so the hierarchy can say "rendered at SearchView.tsx:564";
 *  - every top-level component definition gets a non-enumerable
 *    `__cs3Source = "file:line"` — where it is *defined*.
 *
 * **Development only** (`apply: 'serve'`): a packaged build carries none of
 * it, which is also why the inspector says so instead of guessing. Inserting
 * attributes adds no newlines, so line numbers in stack traces and breakpoints
 * stay exact; only columns on stamped lines shift.
 *
 * Parsed with the TypeScript compiler rather than matched with a regex: JSX in
 * strings, comments, generics (`<T,>`) and comparisons all look like tags to a
 * pattern, and a wrong insertion here breaks the module it touches.
 */

/** React's own element types: a data prop on these warns or means nothing. */
const SKIPPED_COMPONENTS = new Set(['Fragment', 'Suspense', 'StrictMode', 'Profiler', 'Activity']);

const isComponentName = (name: string) => /^[A-Z]/.test(name);

export function annotateSource(code: string, relativePath: string): string | null {
  if (!code.includes('<')) return null;
  const source = ts.createSourceFile(relativePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const insertions: Array<{ at: number; text: string }> = [];
  const location = (node: ts.Node) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    return `${relativePath}:${line + 1}:${character + 1}`;
  };

  const hasAttribute = (attributes: ts.JsxAttributes, name: string) =>
    attributes.properties.some(
      (property) => ts.isJsxAttribute(property) && property.name.getText(source) === name
    );

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      if (ts.isIdentifier(tag)) {
        const name = tag.text;
        const intrinsic = /^[a-z]/.test(name);
        const attribute = intrinsic ? 'data-cs3-loc' : 'data-cs3-site';
        if (
          (intrinsic || (isComponentName(name) && !SKIPPED_COMPONENTS.has(name))) &&
          !hasAttribute(node.attributes, attribute)
        ) {
          // After the tag name and any type arguments: `<Select<string> …`.
          const at = node.typeArguments ? node.typeArguments.end + 1 : tag.end;
          insertions.push({ at, text: ` ${attribute}="${location(node)}"` });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  /*
   * Definitions: top-level `function Name` and `const Name = (…) => …`,
   * `memo(…)`, `forwardRef(…)`. Lowercase names are hooks and helpers, not
   * components, and are left alone.
   */
  const definitions: string[] = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && isComponentName(statement.name.text)) {
      definitions.push(defineSource(statement.name.text, location(statement)));
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !isComponentName(declaration.name.text)) continue;
        const init = declaration.initializer;
        if (!init) continue;
        const isFunction = ts.isArrowFunction(init) || ts.isFunctionExpression(init);
        const isWrapped =
          ts.isCallExpression(init) && /(memo|forwardRef)$/.test(init.expression.getText(source));
        if (isFunction || isWrapped) {
          definitions.push(defineSource(declaration.name.text, location(declaration)));
        }
      }
    }
  }

  if (insertions.length === 0 && definitions.length === 0) return null;

  let output = code;
  for (const { at, text } of insertions.sort((a, b) => b.at - a.at)) {
    output = output.slice(0, at) + text + output.slice(at);
  }
  if (definitions.length > 0) output += `\n;${definitions.join(';')};\n`;
  return output;
}

function defineSource(name: string, where: string): string {
  return `try{Object.defineProperty(${name},'__cs3Source',{value:${JSON.stringify(where)},configurable:true})}catch{}`;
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

const NOISE_PROP = /^(className|style|key|ref|id|role|tabIndex|aria-.*|data-.*)$/;

function compactText(text: string, max = 140): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length <= max ? single : `${single.slice(0, max - 1)}…`;
}

function snippetOfJsx(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, source: ts.SourceFile): string {
  const full = ts.isJsxElement(node.parent) ? node.parent.getText(source) : node.getText(source);
  const compact = full.replace(/\s+/g, ' ').trim();
  if (compact.length <= 140) return compact;
  const open = node.getText(source).replace(/\s+/g, ' ').trim();
  return open.length <= 140 ? `${open}…` : `${open.slice(0, 139)}…`;
}

function bindingsOfJsx(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, source: ts.SourceFile): SourceBinding[] {
  const out: SourceBinding[] = [];
  for (const prop of node.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      const name = prop.name.getText(source);
      if (NOISE_PROP.test(name)) continue;
      if (prop.initializer && ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
        out.push({ kind: 'prop', name, expression: compactText(prop.initializer.expression.getText(source), 100) });
      }
    } else if (ts.isJsxSpreadAttribute(prop)) {
      out.push({ kind: 'prop', name: '...', expression: compactText(prop.expression.getText(source), 100) });
    }
  }
  if (ts.isJsxElement(node.parent)) {
    for (const child of node.parent.children) {
      if (ts.isJsxExpression(child) && child.expression) {
        out.push({ kind: 'expr', expression: compactText(child.expression.getText(source), 100) });
      }
    }
  }
  return out;
}

function firstJsxIn(node: ts.Node): ts.JsxOpeningElement | ts.JsxSelfClosingElement | null {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) return node;
  if (ts.isJsxElement(node)) return node.openingElement;
  let found: ts.JsxOpeningElement | ts.JsxSelfClosingElement | null = null;
  ts.forEachChild(node, (child) => {
    if (!found) found = firstJsxIn(child);
  });
  return found;
}

function conditionsAroundJsx(
  target: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  source: ts.SourceFile,
  relativePath: string
): SourceCondition[] {
  const conditions: SourceCondition[] = [];
  const lineOf = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
  const locOf = (n: ts.Node) => {
    const { line, character } = source.getLineAndCharacterOfPosition(n.getStart(source));
    return `${relativePath}:${line + 1}:${character + 1}`;
  };

  let cur: ts.Node | undefined = target.parent;
  while (cur) {
    if (
      ts.isCallExpression(cur) &&
      ts.isPropertyAccessExpression(cur.expression) &&
      cur.expression.name.text === 'map' &&
      cur.arguments.length > 0
    ) {
      const cb = cur.arguments[0];
      if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) {
        const alias = cb.parameters.map((p) => p.name.getText(source)).join(', ');
        const rootJsx = firstJsxIn(cb.body);
        conditions.unshift({
          type: 'map',
          expression: compactText(cur.expression.expression.getText(source), 90),
          alias: alias || undefined,
          line: lineOf(cur),
          loc: rootJsx ? locOf(rootJsx) : undefined,
        });
      }
    } else if (
      ts.isBinaryExpression(cur) &&
      cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      cur.right.pos <= target.pos &&
      target.end <= cur.right.end
    ) {
      conditions.unshift({
        type: 'if',
        expression: compactText(cur.left.getText(source), 90),
        line: lineOf(cur),
      });
    } else if (ts.isConditionalExpression(cur)) {
      const inFalse = cur.whenFalse.pos <= target.pos && target.end <= cur.whenFalse.end;
      const condText = compactText(cur.condition.getText(source), 90);
      conditions.unshift({
        type: 'ternary',
        expression: inFalse ? `!(${condText})` : condText,
        line: lineOf(cur),
      });
    }
    cur = cur.parent;
  }
  return conditions;
}

/**
 * Reads a stamped JSX location (`src/.../File.tsx:line:col`) from TypeScript AST
 * and returns the exact source snippet, expressions rendered there, and any
 * enclosing `.map()` / conditional render guards.
 */
export function describeSourceNode(
  code: string,
  relativePath: string,
  line: number,
  column: number
): SourceNodeDetails | null {
  if (!code || !relativePath.startsWith('src/') || relativePath.includes('node_modules')) return null;
  const source = ts.createSourceFile(relativePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let hit: ts.JsxOpeningElement | ts.JsxSelfClosingElement | null = null;
  const visit = (node: ts.Node) => {
    if (hit) return;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
      if (pos.line + 1 === line && pos.character + 1 === column) {
        hit = node;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!hit) return null;
  const matched = hit as ts.JsxOpeningElement | ts.JsxSelfClosingElement;
  return {
    file: relativePath,
    line,
    column,
    tag: matched.tagName.getText(source),
    snippet: snippetOfJsx(matched, source),
    bindings: bindingsOfJsx(matched, source),
    conditions: conditionsAroundJsx(matched, source, relativePath),
  };
}

function readAppSource(root: string, file: string): string | null {
  const normalized = file.replace(/\\/g, '/');
  if (!normalized.startsWith('src/') || normalized.includes('node_modules')) return null;
  const abs = path.resolve(root, normalized);
  const rel = path.relative(path.join(root, 'src'), abs);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !/\.(tsx|ts|jsx|js)$/.test(abs)) return null;
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
}

export function sourceLocator(): Plugin {
  let root = process.cwd();
  return {
    name: 'cs3-source-locator',
    apply: 'serve',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.endsWith('.tsx') || file.includes('/node_modules/')) return null;
      const relative = path.relative(root, file).split(path.sep).join('/');
      if (relative.startsWith('..') || !relative.startsWith('src/')) return null;
      try {
        const annotated = annotateSource(code, relative);
        return annotated === null ? null : { code: annotated, map: null };
      } catch {
        // A file the parser cannot read is served untouched, never broken.
        return null;
      }
    },
    configureServer(server) {
      server.middlewares.use('/__cs3-debug', (req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        let body: SourceNodeDetails | null = null;
        if (url.pathname === '/node') {
          const loc = url.searchParams.get('loc') ?? '';
          const match = /^(src\/.+?):(\d+):(\d+)$/.exec(loc);
          if (match) {
            const code = readAppSource(root, match[1]);
            if (code !== null) {
              body = describeSourceNode(code, match[1], Number(match[2]), Number(match[3]));
            }
          }
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      });
    },
  };
}
