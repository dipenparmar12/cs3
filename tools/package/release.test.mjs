import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareVersions,
  computeNextVersion,
  parseAheadBehind,
  parsePorcelainStatus,
  parseVersion,
  runRelease,
  selectLatestStableTag,
  updatePackageJsonVersion,
} from './release.mjs';

let passed = 0;
let failed = 0;
let skipped = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

function gitIn(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createTempRepo({ initialVersion = '1.0.3', withTag = 'v1.0.3' } = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'cs3-release-test-'));
  const work = path.join(base, 'work');
  mkdirSync(work, { recursive: true });

  gitIn(work, 'init', '-b', 'master');
  gitIn(work, 'config', 'user.email', 'test@example.com');
  gitIn(work, 'config', 'user.name', 'Test User');

  mkdirSync(path.join(work, 'desktop'), { recursive: true });
  writeFileSync(
    path.join(work, 'desktop/package.json'),
    `{\r\n  "name": "cloudstream-desktop",\r\n  "version": "${initialVersion}",\r\n  "private": true\r\n}\r\n`,
    'utf8',
  );
  writeFileSync(path.join(work, 'README.md'), 'hello\n', 'utf8');
  gitIn(work, 'add', '.');
  gitIn(work, 'commit', '-m', 'initial');

  if (withTag) {
    gitIn(work, 'tag', '-a', withTag, '-m', `Release ${initialVersion}`);
  }

  return {
    base,
    work,
    cleanup() {
      rmSync(base, { recursive: true, force: true });
    },
  };
}

function captureRun(root, args) {
  const logs = [];
  const errors = [];
  const res = runRelease({
    root,
    args,
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  });
  return { res, logs, errors };
}

// --- Pure unit tests ---

test('parseVersion parses strict X.Y.Z only', () => {
  assert.deepEqual(parseVersion('1.0.3'), [1, 0, 3]);
  assert.deepEqual(parseVersion('0.0.0'), [0, 0, 0]);
  assert.equal(parseVersion('1.0'), null);
  assert.equal(parseVersion('v1.0.3'), null);
  assert.equal(parseVersion('1.0.3-beta.1'), null);
  assert.equal(parseVersion(''), null);
});

test('selectLatestStableTag handles empty list and ignores non-semver/beta tags', () => {
  assert.equal(selectLatestStableTag([]), null);
  const latest = selectLatestStableTag([
    'v0',
    'v1',
    'v2',
    'v0.0.1',
    'v1.0.3',
    'v1.0.10',
    'v1.1.0-beta.20261216.1',
    'release-1.9.9',
  ]);
  assert.deepEqual(latest, { tag: 'v1.0.10', version: [1, 0, 10] });
});

test('compareVersions orders numerically', () => {
  assert.ok(compareVersions([1, 0, 10], [1, 0, 2]) > 0);
  assert.equal(compareVersions([1, 2, 3], [1, 2, 3]), 0);
  assert.ok(compareVersions([1, 2, 3], [2, 0, 0]) < 0);
});

test('computeNextVersion bumps from higher of package.json and latest tag', () => {
  const fromPkg = computeNextVersion('1.0.3', { tag: 'v1.0.2', version: [1, 0, 2] }, 'patch');
  assert.deepEqual(fromPkg, { baseVersion: '1.0.3', nextVersion: '1.0.4', tag: 'v1.0.4' });

  const fromTag = computeNextVersion('1.0.1', { tag: 'v1.0.3', version: [1, 0, 3] }, 'patch');
  assert.deepEqual(fromTag, { baseVersion: '1.0.3', nextVersion: '1.0.4', tag: 'v1.0.4' });

  const minor = computeNextVersion('1.0.3', null, 'minor');
  assert.deepEqual(minor, { baseVersion: '1.0.3', nextVersion: '1.1.0', tag: 'v1.1.0' });

  const major = computeNextVersion('1.0.3', null, 'major');
  assert.deepEqual(major, { baseVersion: '1.0.3', nextVersion: '2.0.0', tag: 'v2.0.0' });

  const explicit = computeNextVersion('1.0.3', null, '1.5.0');
  assert.deepEqual(explicit, { baseVersion: '1.0.3', nextVersion: '1.5.0', tag: 'v1.5.0' });

  assert.throws(() => computeNextVersion('1.0.3', null, '1.0.3'), /not newer/);
  assert.throws(() => computeNextVersion('1.0.3', null, 'bogus'), /Unknown version/);
});

test('updatePackageJsonVersion surgically replaces only version and preserves CRLF and formatting', () => {
  const raw = '{\r\n  "name": "app",\r\n  "version": "1.0.3",\r\n  "nested": {\r\n    "version": "9.9.9"\r\n  }\r\n}\r\n';
  const updated = updatePackageJsonVersion(raw, '1.0.4');
  assert.equal(
    updated,
    '{\r\n  "name": "app",\r\n  "version": "1.0.4",\r\n  "nested": {\r\n    "version": "9.9.9"\r\n  }\r\n}\r\n',
  );
});

test('updatePackageJsonVersion preserves LF and rejects missing version', () => {
  const raw = '{\n  "name": "app",\n  "version": "1.0.3"\n}\n';
  assert.equal(updatePackageJsonVersion(raw, '1.0.4'), '{\n  "name": "app",\n  "version": "1.0.4"\n}\n');
  assert.throws(() => updatePackageJsonVersion('{\n  "name": "app"\n}\n', '1.0.4'), /missing a string "version"/);
});

test('parsePorcelainStatus ignores untracked files and flags tracked/staged changes', () => {
  assert.deepEqual(parsePorcelainStatus(''), []);
  assert.deepEqual(parsePorcelainStatus('?? scratch.txt\n!! ignored.log\n'), []);
  assert.deepEqual(parsePorcelainStatus(' M src/a.ts\nA  src/b.ts\n?? tmp.txt\n'), [
    ' M src/a.ts',
    'A  src/b.ts',
  ]);
});

test('parseAheadBehind parses git rev-list --left-right --count output', () => {
  assert.deepEqual(parseAheadBehind('0\t3'), { behind: 0, ahead: 3 });
  assert.deepEqual(parseAheadBehind('2 0'), { behind: 2, ahead: 0 });
  assert.equal(parseAheadBehind(''), null);
});

// --- Real git integration tests ---

test('no-ops cleanly when no new commits exist since latest release tag', () => {
  const repo = createTempRepo();
  try {
    const { res, logs } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'noop');
    assert.equal(res.exitCode, 0);
    assert.match(logs.join('\n'), /No new commits since v1\.0\.3/);
    assert.equal(gitIn(repo.work, 'tag', '--list'), 'v1.0.3');
  } finally {
    repo.cleanup();
  }
});

test('cuts a +1 patch release when commits were added and touches only desktop/package.json', () => {
  const repo = createTempRepo();
  try {
    writeFileSync(path.join(repo.work, 'README.md'), 'updated\n', 'utf8');
    gitIn(repo.work, 'add', 'README.md');
    gitIn(repo.work, 'commit', '-m', 'feat: something new');

    // Untracked file should not block or be committed.
    writeFileSync(path.join(repo.work, 'notes.tmp'), 'local scratch\n', 'utf8');

    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'released', errors.join('\n'));
    assert.equal(res.exitCode, 0);
    assert.equal(res.version, '1.0.4');
    assert.equal(res.tag, 'v1.0.4');

    // Verify commit touched ONLY desktop/package.json and preserved CRLF.
    const committedFiles = gitIn(repo.work, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD');
    assert.equal(committedFiles, 'desktop/package.json');
    const pkgRaw = readFileSync(path.join(repo.work, 'desktop/package.json'), 'utf8');
    assert.ok(pkgRaw.includes('\r\n'), 'CRLF line endings preserved');
    assert.equal(JSON.parse(pkgRaw).version, '1.0.4');
    assert.equal(
      gitIn(repo.work, 'rev-parse', 'v1.0.4^{commit}'),
      gitIn(repo.work, 'rev-parse', 'HEAD'),
    );

    // Running again immediately is a clean no-op.
    const second = captureRun(repo.work, ['--no-fetch']);
    assert.equal(second.res.status, 'noop');
    assert.equal(second.res.exitCode, 0);
  } finally {
    repo.cleanup();
  }
});

test('refuses when tracked files are modified or staged', () => {
  const repo = createTempRepo();
  try {
    writeFileSync(path.join(repo.work, 'README.md'), 'dirty\n', 'utf8');
    const modRun = captureRun(repo.work, ['--no-fetch']);
    assert.equal(modRun.res.status, 'error');
    assert.equal(modRun.res.exitCode, 1);
    assert.match(modRun.errors.join('\n'), /uncommitted changes/);

    gitIn(repo.work, 'add', 'README.md');
    const stagedRun = captureRun(repo.work, ['--no-fetch']);
    assert.equal(stagedRun.res.status, 'error');
    assert.equal(stagedRun.res.exitCode, 1);
    assert.match(stagedRun.errors.join('\n'), /uncommitted changes/);
  } finally {
    repo.cleanup();
  }
});

test('refuses when local branch is behind its upstream tracking branch', () => {
  const repo = createTempRepo();
  try {
    const baseSha = gitIn(repo.work, 'rev-parse', 'HEAD');
    // Create a simulated ahead remote ref origin/master without spawning git-receive-pack.
    writeFileSync(path.join(repo.work, 'README.md'), 'remote commit\n', 'utf8');
    gitIn(repo.work, 'add', 'README.md');
    gitIn(repo.work, 'commit', '-m', 'remote commit');
    const remoteSha = gitIn(repo.work, 'rev-parse', 'HEAD');
    gitIn(repo.work, 'remote', 'add', 'origin', 'https://example.invalid/repo.git');
    gitIn(repo.work, 'update-ref', 'refs/remotes/origin/master', remoteSha);
    gitIn(repo.work, 'reset', '--hard', baseSha);
    gitIn(repo.work, 'branch', '--set-upstream-to=origin/master', 'master');

    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'error');
    assert.equal(res.exitCode, 1);
    assert.match(errors.join('\n'), /behind 'origin\/master' by 1 commit/);
  } finally {
    repo.cleanup();
  }
});

test('refuses detached HEAD', () => {
  const repo = createTempRepo();
  try {
    gitIn(repo.work, 'checkout', '--detach', 'HEAD');
    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'error');
    assert.equal(res.exitCode, 1);
    assert.match(errors.join('\n'), /detached HEAD/);
  } finally {
    repo.cleanup();
  }
});

test('dry-run previews without modifying files, commits or tags', () => {
  const repo = createTempRepo();
  try {
    writeFileSync(path.join(repo.work, 'README.md'), 'v2\n', 'utf8');
    gitIn(repo.work, 'add', 'README.md');
    gitIn(repo.work, 'commit', '-m', 'feat: change');

    const headBefore = gitIn(repo.work, 'rev-parse', 'HEAD');
    const { res, errors } = captureRun(repo.work, ['--dry-run', '--no-fetch']);
    assert.equal(res.status, 'dry-run', errors.join('\n'));
    assert.equal(res.exitCode, 0);
    assert.equal(res.version, '1.0.4');
    assert.equal(gitIn(repo.work, 'rev-parse', 'HEAD'), headBefore);
    assert.equal(gitIn(repo.work, 'tag', '--list'), 'v1.0.3');
    assert.equal(JSON.parse(readFileSync(path.join(repo.work, 'desktop/package.json'), 'utf8')).version, '1.0.3');
  } finally {
    repo.cleanup();
  }
});

test('force allows releasing even with 0 new commits', () => {
  const repo = createTempRepo();
  try {
    const { res, errors } = captureRun(repo.work, ['--force', '--no-fetch']);
    assert.equal(res.status, 'released', errors.join('\n'));
    assert.equal(res.version, '1.0.4');
    assert.equal(res.tag, 'v1.0.4');
  } finally {
    repo.cleanup();
  }
});

test('refuses when HEAD does not contain latest release tag', () => {
  const repo = createTempRepo();
  try {
    const baseSha = gitIn(repo.work, 'rev-parse', 'HEAD');
    gitIn(repo.work, 'checkout', '-b', 'old-branch', baseSha);
    gitIn(repo.work, 'checkout', 'master');
    writeFileSync(path.join(repo.work, 'README.md'), 'newer\n', 'utf8');
    gitIn(repo.work, 'add', 'README.md');
    gitIn(repo.work, 'commit', '-m', 'newer');
    gitIn(repo.work, 'tag', '-a', 'v1.0.4', '-m', 'Release 1.0.4');

    gitIn(repo.work, 'checkout', 'old-branch');
    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'error');
    assert.equal(res.exitCode, 1);
    assert.match(errors.join('\n'), /does not contain the latest release tag v1\.0\.4/);
  } finally {
    repo.cleanup();
  }
});

test('handles first-ever release when no vX.Y.Z tags exist yet', () => {
  const repo = createTempRepo({ initialVersion: '0.1.0', withTag: null });
  try {
    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'released', errors.join('\n'));
    assert.equal(res.version, '0.1.1');
    assert.equal(res.tag, 'v0.1.1');
  } finally {
    repo.cleanup();
  }
});

test('refuses when a merge is in progress', () => {
  const repo = createTempRepo();
  try {
    const gitDir = path.resolve(repo.work, gitIn(repo.work, 'rev-parse', '--git-dir'));
    writeFileSync(path.join(gitDir, 'MERGE_HEAD'), gitIn(repo.work, 'rev-parse', 'HEAD') + '\n', 'utf8');
    const { res, errors } = captureRun(repo.work, ['--no-fetch']);
    assert.equal(res.status, 'error');
    assert.equal(res.exitCode, 1);
    assert.match(errors.join('\n'), /MERGE_HEAD/);
  } finally {
    repo.cleanup();
  }
});

test('pushes commit and tag atomically to bare origin when local transport is available', () => {
  const repo = createTempRepo();
  const origin = path.join(repo.base, 'origin.git');
  try {
    gitIn(repo.base, 'init', '--bare', origin);
    gitIn(repo.work, 'remote', 'add', 'origin', origin);
    try {
      gitIn(repo.work, 'push', '-u', 'origin', 'master', '--tags');
    } catch (err) {
      if (String(err?.stderr ?? '').includes('NtCreateDirectoryObject')) {
        skipped += 1;
        return;
      }
      throw err;
    }

    writeFileSync(path.join(repo.work, 'README.md'), 'push test\n', 'utf8');
    gitIn(repo.work, 'add', 'README.md');
    gitIn(repo.work, 'commit', '-m', 'feat: push test');

    const { res, errors } = captureRun(repo.work, ['--push']);
    assert.equal(res.status, 'released', errors.join('\n'));
    assert.equal(res.tag, 'v1.0.4');
    assert.ok(gitIn(origin, 'tag', '--list').split(/\r?\n/).includes('v1.0.4'));
    assert.equal(
      gitIn(repo.work, 'rev-parse', 'HEAD'),
      gitIn(origin, 'rev-parse', 'refs/heads/master'),
    );
  } finally {
    repo.cleanup();
  }
});

console.log(`release.test.mjs: ${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed > 0) process.exit(1);
