/**
 * Minimise works before there is a stream, by the key and by the button.
 *
 * Both decided on their own that the separate-window style means the window,
 * and the window's opener returned without a word while nothing was playing. The
 * decision is `minimizeTarget` (miniPlayerModel.test.mts); this holds the two
 * ways in to it, and the resume that must not outlive a closed player.
 *
 *   node --experimental-strip-types src/components/player/minimizeAnytime.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const player = read('../VideoPlayer.tsx');
const app = read('../../App.tsx');
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `${from} is gone`);
  return source.slice(start, source.indexOf(to, start));
};

test('C and the Minimise button go through one decision', () => {
  const key = between(player, 'const toggleMiniPlayer', 'const keyboardStateRef');
  const button = between(player, 'icon={Minimize2}', '/>');
  for (const [name, source] of [['C', key], ['the button', button]] as const) {
    assert.match(source, /minimizePlayer\(\)/, `${name} asks where to go`);
    assert.doesNotMatch(source, /enterWindowsFloating|=== 'pip'/, `${name} does not decide for itself`);
  }
  assert.match(between(player, 'const minimizePlayer', '}, ['), /else onMinimize\?\.\(\)/, 'the corner is always there');
});

test('a Picture-in-Picture that is refused does not leave the player hidden', () => {
  const opener = between(player, 'const enterWindowsFloating', 'const minimizesTo');
  assert.match(opener, /await floating\.enterPip\(\);[\s\S]*pictureInPictureElement\) onMinimize/);
});

test('C belongs to an open dialog in both sizes of the player', () => {
  assert.match(player, /isModalBlocking: isMiniToggleKey && isModalOpen/);
});

test('the small player has one state in place of the full overlays, and a tap there does not pause', () => {
  assert.match(read('../../styles/playerChrome.css'), /\.player--mini \.player__overlay \{ display: none; \}/);
  assert.match(between(player, 'onPointerUp={(e)', 'onDoubleClick'), /if \(miniWaiting\) return;/);
});

test('a resume asks whether it is still wanted before it opens a session', () => {
  const resume = between(app, 'const handleResume = useCallback', 'const handleQuickPlay');
  const asks = resume.indexOf('pendingStart.current.wants(start)');
  assert.ok(asks > 0 && asks < resume.indexOf('await startSession('), 'asked before the session starts');
  assert.match(between(app, 'const handleClosePlayer', 'setPreparing(null)'), /pendingStart\.current\.clear\(\)/);
});
