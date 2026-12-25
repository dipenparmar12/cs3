/**
 *   node --experimental-strip-types --test src/components/extensions/problemsModel.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SitePlugin } from '../../types/plugin.ts';
import type { ExtensionLine, LineProblem } from './drilldownModel.ts';
import { describeProblem, planProblems, PROBLEM_KINDS, problemsOf } from './problemsModel.ts';

const line = (name: string, problem: LineProblem, installed = false, url = 'https://a'): ExtensionLine =>
  ({
    key: name,
    row: { fetchUrl: url, url },
    entry: installed ? { extension: { internalName: name, name }, providers: [] } : null,
    plugin: installed ? null : ({ internalName: name, name } as SitePlugin),
    problem,
  }) as unknown as ExtensionLine;

test('every kind has its words, and every reason is told in plain ones', () => {
  assert.deepEqual(PROBLEM_KINDS.map((kind) => kind.id), ['install', 'update', 'marked', 'broken']);
  assert.match(describeProblem({ kind: 'install', message: 'HTTP 404 Not Found' }), /file that is not there/);
  assert.match(describeProblem({ kind: 'install', message: 'This site is rate-limiting us; it will answer again shortly.' }), /refusing downloads just now/);
  assert.match(describeProblem({ kind: 'marked' }), /not working by its maker/);
  for (const message of ['NoClassDefFoundError: android/widget/Spinner', "NoSuchMethodError: 'java.lang.String android.os.Build.getSerial()'"]) {
    assert.match(describeProblem({ kind: 'broken', message }), /a computer does not have/);
  }
});

test('trying again asks by repository, and only an update or an install can be tried', () => {
  const lines = [
    line('One', { kind: 'install' }),
    line('Two', { kind: 'marked' }, false, 'https://b'),
    line('Three', { kind: 'install' }),
    line('Up', { kind: 'update' }, true),
    line('Phone', { kind: 'broken' }, true),
  ];
  const plan = planProblems(lines);
  assert.deepEqual([...plan.install].map(([url, plugins]) => [url, plugins.map((p) => p.name)]), [['https://a', ['One', 'Three']], ['https://b', ['Two']]]);
  assert.deepEqual([plan.installCount, plan.update, plan.exclude, plan.turnOff], [3, ['Up'], ['One', 'Two', 'Three'], ['Up', 'Phone']]);
  assert.deepEqual(problemsOf(lines, 'install').map((l) => l.key), ['One', 'Three']);
});
