import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueCss, qualityTracks } from './pageModel.ts';
import { failureFromShaka, protectedFailureMessage, RUNTIME_MISSING, type ProtectedFailure } from './protocol.ts';
import { plainMessage } from '../utils/experienceMode.ts';
import { DEFAULT_SUBTITLE_STYLE, subtitleMpvProperties } from '../utils/subtitleStyle.ts';

test('one quality per height, whatever the sound tracks and bitrates multiply it to', () => {
  const rows = qualityTracks([
    { height: 480, bandwidth: 1 }, { height: 1080, bandwidth: 5, active: false }, { height: 1080, bandwidth: 6, active: true }, { height: null },
  ]);
  assert.deepEqual(rows.map((row) => [row.id, row.title, row.selected]), [[1080, '1080p', true], [480, '480p', false]]);
  assert.deepEqual(qualityTracks([]), []);
});

test('the viewer’s subtitle appearance survives the change of player', () => {
  const css = cueCss(subtitleMpvProperties({ ...DEFAULT_SUBTITLE_STYLE, scale: 1.5, color: '#f2e14c', background: 'box', boxOpacity: 0.5, weight: 'bold', position: 20 }));
  assert.match(css, /font-size: 8\.75vh/);
  assert.match(css, /color: #f2e14c/);
  assert.match(css, /background-color: #00000080/);
  assert.match(css, /font-weight: 700/);
  assert.match(css, /translateY\(-17%\)/);
  assert.doesNotMatch(cueCss({ 'sub-color': 'red; } body { display: none' }), /display/);
});

test('Shaka’s codes, told apart by what the viewer can do', () => {
  assert.equal(failureFromShaka(6012), 'no-license-server');
  assert.equal(failureFromShaka(6007, 403), 'license-refused');
  assert.equal(failureFromShaka(6007, 504), 'license-unreachable');
  assert.equal(failureFromShaka(6007), 'license-unreachable');
  assert.equal(failureFromShaka(6001), 'system-unavailable');
  assert.equal(failureFromShaka(4012), 'output-restricted');
  assert.equal(failureFromShaka(1001, 404), 'network');
  assert.equal(failureFromShaka(3016), 'playback');
});

test('every protected message reaches the viewer as written', () => {
  const failures: ProtectedFailure[] = ['no-license-server', 'license-refused', 'license-unreachable', 'license-expired', 'output-restricted', 'system-unavailable', 'playback'];
  for (const system of ['widevine', 'playready'] as const) {
    for (const failure of failures) {
      const message = protectedFailureMessage(failure, system, 403);
      assert.equal(plainMessage(message).summary, message);
    }
  }
  assert.equal(plainMessage(RUNTIME_MISSING).summary, RUNTIME_MISSING);
});
