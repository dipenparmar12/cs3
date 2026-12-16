#!/usr/bin/env node
/**
 * Cuts a release: updates desktop/package.json to the new version, commits it
 * and creates the vX.Y.Z tag that .github/workflows/release.yml builds from.
 *
 *   node tools/package/release.mjs patch        # 1.0.3 -> 1.0.4
 *   node tools/package/release.mjs minor        # 1.0.3 -> 1.1.0
 *   node tools/package/release.mjs major        # 1.0.3 -> 2.0.0
 *   node tools/package/release.mjs 1.2.0        # explicit version
 *   node tools/package/release.mjs patch --push # also push the commit and tag
 *   node tools/package/release.mjs patch --dry-run
 *
 * The base version is the higher of desktop/package.json and the newest
 * stable vX.Y.Z tag, so a release cut from an older package.json still moves
 * forward. The app reports package.json's version, and its update check
 * compares that with the newest GitHub release: if the two drift apart, the
 * app offers an update to the version it already is.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG = path.join(ROOT, 'desktop/package.json');

const args = process.argv.slice(2);
const push = args.includes('--push');
const dryRun = args.includes('--dry-run');
const bump = args.find((a) => !a.startsWith('--')) || 'patch';

function git(...a) {
  return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function parse(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
const pkgVersion = parse(pkg.version);
if (!pkgVersion) {
  console.error(`desktop/package.json version '${pkg.version}' is not X.Y.Z`);
  process.exit(1);
}

const tags = git('tag', '--list', 'v*')
  .split(/\r?\n/)
  .map((t) => ({ tag: t, version: parse(t.slice(1)) }))
  .filter((t) => t.version);
tags.sort((a, b) => compare(a.version, b.version));
const tagVersion = tags.at(-1)?.version ?? [0, 0, 0];
const base = compare(pkgVersion, tagVersion) >= 0 ? pkgVersion : tagVersion;

let next;
if (parse(bump)) {
  next = parse(bump);
} else if (bump === 'patch' || bump === 'minor' || bump === 'major') {
  next = [...base];
  const i = { major: 0, minor: 1, patch: 2 }[bump];
  next[i] += 1;
  for (let j = i + 1; j < 3; j++) next[j] = 0;
} else {
  console.error(`Unknown version '${bump}'. Use patch, minor, major or X.Y.Z.`);
  process.exit(1);
}

const version = next.join('.');
const tag = `v${version}`;
if (compare(next, base) <= 0) {
  console.error(`${version} is not newer than ${base.join('.')} (package.json ${pkg.version}, newest tag ${tags.at(-1)?.tag ?? 'none'})`);
  process.exit(1);
}
try {
  git('rev-parse', '-q', '--verify', `refs/tags/${tag}`);
  console.error(`Tag ${tag} already exists.`);
  process.exit(1);
} catch {
  // Tag does not exist yet: good.
}

console.log(`package.json ${pkg.version} -> ${version} (tag ${tag})`);
if (dryRun) process.exit(0);

pkg.version = version;
writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n');
git('add', 'desktop/package.json');
git('commit', '-m', `chore(release): ${tag}`);
git('tag', '-a', tag, '-m', `CloudStream 3 Desktop ${version}`);

if (push) {
  git('push', 'origin', 'HEAD');
  git('push', 'origin', tag);
  console.log(`Pushed ${tag}. Release workflow started.`);
} else {
  console.log(`Committed and tagged ${tag}. Push it with: git push origin HEAD && git push origin ${tag}`);
}
