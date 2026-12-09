import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planSandbox, sandboxFailure, SANDBOX_CONTAINER, type SandboxInput } from './extensionSandbox.ts';

const base: SandboxInput = {
  platform: 'win32',
  turnedOff: false,
  packaged: true,
  launcher: 'C:\\rt\\sidecar\\cs3-sandbox.exe',
  launcherExists: true,
  java: 'C:\\rt\\jre\\bin\\java.exe',
  javaArgs: ['-Xmx2048m', '-cp', 'a;b\\*', 'Main'],
  read: ['C:\\rt\\jre', 'C:\\App Data\\extensions'],
  write: ['C:\\rt\\translated'],
};

test('on Windows the runtime starts through the launcher, java and its arguments untouched after --', () => {
  const plan = planSandbox(base);
  assert.ok(plan.ok);
  assert.equal(plan.command, base.launcher);
  const sep = plan.args.indexOf('--');
  assert.deepEqual(plan.args.slice(sep + 1), [base.java, ...base.javaArgs]);
  assert.deepEqual(plan.args.slice(0, sep), [
    '--name', SANDBOX_CONTAINER,
    '--read', 'C:\\rt\\jre', '--read', 'C:\\App Data\\extensions',
    '--write', 'C:\\rt\\translated',
  ]);
  assert.equal(plan.status.state, 'on');
});

test('a missing launcher stops extensions instead of running them unconfined', () => {
  const plan = planSandbox({ ...base, launcherExists: false });
  assert.equal(plan.ok, false);
  assert.match(!plan.ok ? plan.reason : '', /cs3-sandbox\.exe/);
  assert.match(!plan.ok ? plan.reason : '', /Reinstall/);
  const dev = planSandbox({ ...base, launcherExists: false, packaged: false });
  assert.match(!dev.ok ? dev.reason : '', /bun run setup/);
});

test('only the viewer turning it off runs java directly, and the status says so', () => {
  const plan = planSandbox({ ...base, turnedOff: true, launcherExists: false });
  assert.ok(plan.ok);
  assert.equal(plan.command, base.java);
  assert.deepEqual(plan.args, base.javaArgs);
  assert.equal(plan.status.state, 'off');
  assert.ok(plan.status.limits.some((line) => /any file/.test(line)));
});

test('a system with no sandbox yet runs java and reports it unavailable, not on', () => {
  for (const platform of ['darwin', 'linux']) {
    const plan = planSandbox({ ...base, platform });
    assert.ok(plan.ok);
    assert.equal(plan.command, base.java);
    assert.equal(plan.status.state, 'unavailable');
  }
});

test('no grants is still a sandbox: nothing readable is not everything readable', () => {
  const plan = planSandbox({ ...base, read: [], write: [] });
  assert.ok(plan.ok);
  assert.deepEqual(plan.args.slice(0, 3), ['--name', SANDBOX_CONTAINER, '--']);
});

test('the launcher’s own failure line is recognised; java’s output is not', () => {
  assert.equal(sandboxFailure('cs3-sandbox: could not grant access to C:\\x: denied'), 'could not grant access to C:\\x: denied');
  assert.equal(sandboxFailure('Error: Could not create the Java Virtual Machine.'), null);
  assert.equal(sandboxFailure(''), null);
});
