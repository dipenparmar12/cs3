/**
 * A menu opened from a player panel is drawn in the body (`ui/PopoverPortal`),
 * outside the panel's DOM but inside its React tree. The player's own
 * pointer, wheel and key handlers all asked "is this inside a panel?" by DOM
 * ancestry, so a press on the menu read as a click outside: the panel closed
 * under the menu and no dropdown, the save-page menu included, could be used.
 *
 *   node --experimental-strip-types src/components/player/popoverGuards.test.mts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../VideoPlayer.tsx', import.meta.url), 'utf8');

const handler = source.slice(source.indexOf('const handlePlayerPointerDown'), source.indexOf('const miniFrame'));
assert.match(handler, /target\.closest\('\.player-panel, \[data-popover\]'\)/, 'a press inside a popover is not outside the panel');

const wheel = source.slice(source.indexOf('const handlePlayerWheel'), source.indexOf('const handlePlayerWheel') + 700);
assert.match(wheel, /\[data-popover\]/, 'wheel over a popover scrolls the popover');

assert.match(source, /inSidePanel: Boolean\(target\?\.closest\('\.player-panel, \[data-popover\]'\)\)/, 'keys in a popover are the popover\'s');

console.log('popoverGuards: ok');
