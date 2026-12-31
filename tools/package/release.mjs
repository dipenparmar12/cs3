#!/usr/bin/env node
/**
 * Smart, conflict-free release cutter for CloudStream 3 Desktop.
 *
 * Checks that the working tree is clean, the branch is up to date with origin,
 * and new commits exist since the latest stable vX.Y.Z tag; then surgically
 * updates ONLY the "version" field in desktop/package.json, commits only that
 * file, creates the annotated vX.Y.Z tag, and optionally pushes both
 * atomically so .github/workflows/release.yml builds and publishes the release.
 *
 *   bun run release              # +1 patch (e.g. 1.0.3 -> 1.0.4) if commits were added
 *   bun run release minor        # 1.0.3 -> 1.1.0
 *   bun run release major        # 1.0.3 -> 2.0.0
 *   bun run release 1.2.0        # explicit version
 *   bun run release --push       # also push commit + tag atomically to origin
 *   bun run release --dry-run    # run all checks and preview without modifying anything
 *   bun run release --force      # cut a release even if no commits were added since last tag
 *   bun run release --no-fetch   # skip fetching origin before checking sync/tags
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG_REL_PATH = 'desktop/package.json';
const GIT_IN_PROGRESS_MARKERS = [
  'MERGE_HEAD',
  'REBASE_HEAD',
  'rebase-merge',
  'rebase-apply',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
];

export function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim());
  return m ? m.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function selectLatestStableTag(tagNames) {
  const stable = [];
  for (const raw of tagNames) {
    const tag = raw.trim();
    if (!tag.startsWith('v')) continue;
    const version = parseVersion(tag.slice(1));
    if (version) stable.push({ tag, version });
  }
  stable.sort((a, b) => compareVersions(a.version, b.version));
  return stable.at(-1) ?? null;
}

export function computeNextVersion(pkgVersionStr, latestTag, bump = 'patch') {
  const pkgVersion = parseVersion(pkgVersionStr);
  if (!pkgVersion) {
    throw new Error(`desktop/package.json version '${pkgVersionStr}' is not X.Y.Z`);
  }

  const tagVersion = latestTag?.version ?? [0, 0, 0];
  const base = compareVersions(pkgVersion, tagVersion) >= 0 ? pkgVersion : tagVersion;

  let next;
  if (parseVersion(bump)) {
    next = parseVersion(bump);
  } else if (bump === 'patch' || bump === 'minor' || bump === 'major') {
    next = [...base];
    const i = { major: 0, minor: 1, patch: 2 }[bump];
    next[i] += 1;
    for (let j = i + 1; j < 3; j++) next[j] = 0;
  } else {
    throw new Error(`Unknown version '${bump}'. Use patch, minor, major or X.Y.Z.`);
  }

  const version = next.join('.');
  if (compareVersions(next, base) <= 0) {
    throw new Error(
      `${version} is not newer than ${base.join('.')} (package.json ${pkgVersionStr}, newest tag ${latestTag?.tag ?? 'none'})`,
    );
  }

  return {
    baseVersion: base.join('.'),
    nextVersion: version,
    tag: `v${version}`,
  };
}

/**
 * Surgically updates ONLY the top-level "version" field in package.json,
 * preserving exact line endings, indentation, key ordering and trailing newline.
 */
export function updatePackageJsonVersion(rawText, nextVersion) {
  if (!parseVersion(nextVersion)) {
    throw new Error(`Invalid target version '${nextVersion}' (expected X.Y.Z)`);
  }

  const parsed = JSON.parse(rawText);
  if (typeof parsed?.version !== 'string') {
    throw new Error('desktop/package.json is missing a string "version" field');
  }

  const topIndentMatch = /^([ \t]+)"[^"]+"\s*:/m.exec(rawText);
  const topIndent = topIndentMatch ? topIndentMatch[1] : '  ';
  const escapedIndent = topIndent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^(${escapedIndent}"version"[ \\t]*:[ \\t]*")([^"]+)(")`, 'gm');

  const matches = [...rawText.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 top-level "version" field in desktop/package.json, found ${matches.length}`,
    );
  }

  const match = matches[0];
  if (match[2] !== parsed.version) {
    throw new Error(
      `Matched "version" value '${match[2]}' does not equal parsed version '${parsed.version}'`,
    );
  }

  const start = match.index;
  const end = start + match[0].length;
  const replacement = `${match[1]}${nextVersion}${match[3]}`;
  const updated = rawText.slice(0, start) + replacement + rawText.slice(end);

  const reparsed = JSON.parse(updated);
  if (reparsed.version !== nextVersion) {
    throw new Error('Verification failed: updated desktop/package.json did not parse to the new version');
  }

  const expected = { ...parsed, version: nextVersion };
  if (JSON.stringify(reparsed) !== JSON.stringify(expected)) {
    throw new Error('Verification failed: updating version unexpectedly altered another field in desktop/package.json');
  }

  return updated;
}

export function parsePorcelainStatus(porcelainText) {
  const dirtyTracked = [];
  for (const line of porcelainText.split(/\r?\n/)) {
    if (!line || line.length < 3) continue;
    const xy = line.slice(0, 2);
    if (xy === '??' || xy === '!!') continue;
    dirtyTracked.push(line);
  }
  return dirtyTracked;
}

export function parseAheadBehind(output) {
  const parts = String(output ?? '').trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const behind = Number(parts[0]);
  const ahead = Number(parts[1]);
  if (!Number.isInteger(behind) || !Number.isInteger(ahead)) return null;
  return { behind, ahead };
}

function createGit(root) {
  return function git(...args) {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  };
}

function tryGit(git, ...args) {
  try {
    return { ok: true, output: git(...args) };
  } catch (err) {
    return {
      ok: false,
      output: String(err?.stdout ?? '').trim(),
      stderr: String(err?.stderr ?? err?.message ?? '').trim(),
    };
  }
}

function printUsage(log) {
  log(
    [
      'Usage: bun run release [patch|minor|major|X.Y.Z] [options]',
      '',
      'Options:',
      '  --push       Push commit and tag atomically to origin',
      '  --dry-run    Run all checks and show the planned release without changing anything',
      '  --force      Allow cutting a release even when no new commits exist since the last tag',
      '  --no-fetch   Skip fetching origin tags/branch before checking sync',
      '  -h, --help   Show this help message',
    ].join('\n'),
  );
}

export function runRelease({
  root = DEFAULT_ROOT,
  args = process.argv.slice(2),
  log = console.log,
  error = console.error,
} = {}) {
  const flags = new Set(args.filter((a) => a.startsWith('-')));
  if (flags.has('--help') || flags.has('-h')) {
    printUsage(log);
    return { status: 'help', exitCode: 0 };
  }

  const knownFlags = new Set(['--push', '--dry-run', '--force', '--no-fetch', '--help', '-h']);
  for (const f of flags) {
    if (!knownFlags.has(f)) {
      error(`Unknown option '${f}'. Run with --help for usage.`);
      return { status: 'error', exitCode: 1 };
    }
  }

  const push = flags.has('--push');
  const dryRun = flags.has('--dry-run');
  const force = flags.has('--force');
  const noFetch = flags.has('--no-fetch');
  const positional = args.filter((a) => !a.startsWith('-'));
  if (positional.length > 1) {
    error(`Unexpected arguments: ${positional.join(' ')}. Pass at most one bump target (patch|minor|major|X.Y.Z).`);
    return { status: 'error', exitCode: 1 };
  }
  const bump = positional[0] || 'patch';

  const git = createGit(root);
  const pkgPath = path.join(root, PKG_REL_PATH);

  // 1. Refuse if a merge, rebase, cherry-pick, revert or bisect is in progress.
  const gitDirRes = tryGit(git, 'rev-parse', '--git-dir');
  if (!gitDirRes.ok) {
    error('Not inside a git repository.');
    return { status: 'error', exitCode: 1 };
  }
  const gitDir = path.resolve(root, gitDirRes.output);
  for (const marker of GIT_IN_PROGRESS_MARKERS) {
    if (existsSync(path.join(gitDir, marker))) {
      error(`Git operation in progress (${marker}). Finish or abort it before releasing.`);
      return { status: 'error', exitCode: 1 };
    }
  }

  // 2. Refuse detached HEAD so the release commit always lands on a real branch.
  const branchRes = tryGit(git, 'symbolic-ref', '--short', '-q', 'HEAD');
  if (!branchRes.ok || !branchRes.output) {
    error('Cannot cut a release from a detached HEAD. Check out your release branch first.');
    return { status: 'error', exitCode: 1 };
  }
  const branch = branchRes.output;

  // 3. Refuse any staged or unstaged changes to tracked files so source code
  //    changes can never leak into the release commit or cause conflicts.
  const porcelain = git('status', '--porcelain=v1', '--untracked-files=no');
  const dirtyTracked = parsePorcelainStatus(porcelain);
  if (dirtyTracked.length > 0) {
    error(
      [
        'Working tree or staging area has uncommitted changes to tracked files.',
        'Commit or stash them before releasing so no source changes mix with the version bump:',
        ...dirtyTracked.map((l) => `  ${l}`),
      ].join('\n'),
    );
    return { status: 'error', exitCode: 1 };
  }

  // 4. Fetch origin tags and branch state (unless --no-fetch or no origin remote)
  //    and refuse if local branch is behind upstream (prevents push conflicts).
  const remotes = tryGit(git, 'remote').output.split(/\r?\n/).filter(Boolean);
  const hasOrigin = remotes.includes('origin');
  if (hasOrigin && !noFetch) {
    const fetchRes = tryGit(git, 'fetch', 'origin', '--tags', '--quiet');
    if (!fetchRes.ok) {
      error(`Failed to fetch from origin: ${fetchRes.stderr || 'unknown git error'}`);
      return { status: 'error', exitCode: 1 };
    }
  }

  const upstreamRes = tryGit(git, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  if (upstreamRes.ok && upstreamRes.output) {
    const abRes = tryGit(git, 'rev-list', '--left-right', '--count', '@{u}...HEAD');
    const counts = abRes.ok ? parseAheadBehind(abRes.output) : null;
    if (counts && counts.behind > 0) {
      error(
        `Branch '${branch}' is behind '${upstreamRes.output}' by ${counts.behind} commit(s). Pull or rebase before releasing to avoid conflicts.`,
      );
      return { status: 'error', exitCode: 1 };
    }
  }

  // 5. Find latest stable vX.Y.Z tag and verify HEAD actually has new commits.
  const allTags = git('tag', '--list', 'v*').split(/\r?\n/).filter(Boolean);
  const latestTag = selectLatestStableTag(allTags);
  let commitsSinceLastTag = null;

  if (latestTag) {
    const ancestorRes = tryGit(git, 'merge-base', '--is-ancestor', latestTag.tag, 'HEAD');
    if (!ancestorRes.ok) {
      error(
        `HEAD (${branch}) does not contain the latest release tag ${latestTag.tag}. Merge or switch to the release branch before cutting a release.`,
      );
      return { status: 'error', exitCode: 1 };
    }

    commitsSinceLastTag = Number(git('rev-list', '--count', `${latestTag.tag}..HEAD`));
    if (commitsSinceLastTag === 0 && !force) {
      log(`No new commits since ${latestTag.tag} (HEAD is already at ${latestTag.tag}) — nothing to release.`);
      return { status: 'noop', exitCode: 0, latestTag: latestTag.tag, commitsSinceLastTag: 0 };
    }
  }

  // 6. Compute the next version and verify the tag does not already exist.
  const rawPkg = readFileSync(pkgPath, 'utf8');
  const currentPkgVersion = JSON.parse(rawPkg).version;
  let plan;
  try {
    plan = computeNextVersion(currentPkgVersion, latestTag, bump);
  } catch (err) {
    error(err.message);
    return { status: 'error', exitCode: 1 };
  }

  const existingTag = tryGit(git, 'rev-parse', '-q', '--verify', `refs/tags/${plan.tag}`);
  if (existingTag.ok) {
    error(`Tag ${plan.tag} already exists.`);
    return { status: 'error', exitCode: 1 };
  }

  let updatedPkg;
  try {
    updatedPkg = updatePackageJsonVersion(rawPkg, plan.nextVersion);
  } catch (err) {
    error(err.message);
    return { status: 'error', exitCode: 1 };
  }

  const commitSummary = latestTag
    ? `${commitsSinceLastTag} new commit(s) since ${latestTag.tag}`
    : 'initial release tag';
  log(`${commitSummary} on ${branch}`);
  log(`desktop/package.json ${currentPkgVersion} -> ${plan.nextVersion} (tag ${plan.tag})`);

  if (dryRun) {
    log('Dry run: no files, commits, tags or remotes were modified.');
    return {
      status: 'dry-run',
      exitCode: 0,
      version: plan.nextVersion,
      tag: plan.tag,
      commitsSinceLastTag,
    };
  }

  // 7. Write surgical version update, commit ONLY desktop/package.json, and tag.
  writeFileSync(pkgPath, updatedPkg, 'utf8');
  try {
    git('commit', '--only', '-m', `chore(release): ${plan.tag}`, '--', PKG_REL_PATH);
    const committedFiles = git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD')
      .split(/\r?\n/)
      .filter(Boolean);
    if (committedFiles.length !== 1 || committedFiles[0] !== PKG_REL_PATH) {
      throw new Error(`Release commit touched unexpected files: ${committedFiles.join(', ')}`);
    }
    git('tag', '-a', plan.tag, '-m', `CloudStream 3 Desktop ${plan.nextVersion}`);
  } catch (err) {
    // Restore package.json if commit failed before creating a commit.
    try {
      git('checkout', '--', PKG_REL_PATH);
    } catch {
      // Ignore cleanup errors.
    }
    error(`Release failed: ${err.message}`);
    return { status: 'error', exitCode: 1 };
  }

  if (push) {
    if (!hasOrigin) {
      error(`Committed and tagged ${plan.tag} locally, but remote 'origin' is not configured.`);
      return { status: 'error', exitCode: 1 };
    }
    const pushRes = tryGit(git, 'push', '--atomic', 'origin', 'HEAD', `refs/tags/${plan.tag}`);
    if (!pushRes.ok) {
      error(`Committed and tagged ${plan.tag} locally, but atomic push failed:\n${pushRes.stderr}`);
      return { status: 'error', exitCode: 1 };
    }
    log(`Pushed ${branch} and ${plan.tag} atomically. Release workflow started.`);
  } else {
    log(`Committed and tagged ${plan.tag}. Push atomically with: git push --atomic origin HEAD refs/tags/${plan.tag}`);
  }

  return {
    status: 'released',
    exitCode: 0,
    version: plan.nextVersion,
    tag: plan.tag,
    commitsSinceLastTag,
  };
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isExecutedDirectly()) {
  const result = runRelease();
  process.exit(result.exitCode);
}
