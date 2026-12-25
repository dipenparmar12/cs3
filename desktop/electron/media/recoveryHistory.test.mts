import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RecoveryHistory } from './recoveryHistory.ts';
import { PrivacyMode, resetPrivacyModeForTests } from '../cs3/privacyMode.ts';
import { runAsProfile } from '../profiles/profileContext.ts';
import type { DatastoreManager } from '../datastore.ts';

const key = 'a'.repeat(64);
const report = { playbackSeconds: 6, firstFrameMs: 400, advancedSeconds: 6, presentedFrames: 10,
  seekCount: 0, stallCount: 0, stallTotalMs: 0, ended: false };
function fixture() {
  let disk: unknown = [];
  const history = new RecoveryHistory({ getObject: () => disk,
    setObject: (_: string, value: unknown) => { disk = value; } } as unknown as DatastoreManager);
  return { history, rows: () => disk as { verified: number; handler: string }[] };
}

test('wall time, a seek, a declined match or missing video frames cannot teach a plan', () => {
  const { history, rows } = fixture();
  for (const change of [{ firstFrameMs: 0 }, { advancedSeconds: 0 }, { playbackSeconds: 1 },
    { presentedFrames: 0 }, { presentedFrames: NaN }, { mismatchWarning: 'chose-another' as const }]) {
    history.watch('id', history.begin(key, true)!);
    history.report('id', { ...report, ...change });
    history.report('id', report);
    assert.equal(rows().length, 0);
  }
  history.watch('audio', history.begin(key, false)!);
  history.report('audio', { ...report, presentedFrames: 0 });
  assert.ok(history.begin(key, false)?.proven);
  assert.equal(history.begin(key, true)?.proven, false);
});

test('private and stale sessions cannot contribute, including late reports', () => {
  const { history, rows } = fixture();
  const privacy = new PrivacyMode({ getBool: () => false, setBool() {} });
  try {
    const old = history.begin(key, true)!;
    history.watch('first', old);
    history.discardPending();
    history.report('first', report);
    assert.equal(history.watch('second', old), false);
    history.watch('third', history.begin(key, true)!);
    runAsProfile('different', () => history.report('third', report));
    privacy.setActive(true);
    assert.equal(history.begin(key, true), undefined);
    assert.equal(rows().length, 0);
  } finally { resetPrivacyModeForTests(); }
});

test('only the built-in handler, a current observation and a bounded history can be reused', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { history, rows } = fixture();
  for (let i = 0; i < 130; ++i) {
    history.watch('id', history.begin(i.toString(16).padStart(64, '0'), true)!);
    history.report('id', report);
  }
  assert.equal(rows().length, 128);
  const remember = () => {
    history.watch('id', history.begin(key, true)!);
    history.report('id', report);
  };
  remember();
  remember();
  assert.equal(rows()[0].verified, 2);
  rows()[0].handler = 'unrecognized';
  assert.equal(history.begin(key, true)?.proven, false);
  remember();
  t.mock.timers.tick(7 * 24 * 60 * 60_000);
  assert.equal(history.begin(key, true)?.proven, false);
  history.clear();
  assert.equal(rows().length, 0);
});
