/**
 * What the small player says while it has no picture.
 *
 *   node --experimental-strip-types src/components/player/miniStatus.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { miniStatus, settling, type MiniStatusInput } from './miniStatus.ts';

const playing: MiniStatusInput = {
  isDeveloper: false,
  inspecting: false,
  nativeOpening: false,
  buffering: false,
  stalled: false,
  started: true,
};
const session = { phase: 'searching' as const, sourceCount: 0, searched: 2, totalIndexers: 9, searchDone: false };
const say = (input: Partial<MiniStatusInput>) => miniStatus({ ...playing, ...input });

test('a film that plays has nothing to say', () => {
  assert.equal(say({}), null);
  assert.equal(say({ resolving: null, failure: null, switchingTo: null, switchError: null }), null);
});

test('every step of the wait has a name and asks nothing of the viewer', () => {
  const waits: Array<[string, Partial<MiniStatusInput>]> = [
    ['Checking saved links…', { resolving: { ...session, searched: 0, totalIndexers: 0 } }],
    ['Finding links…', { resolving: session }],
    ['3 links found', { resolving: { ...session, sourceCount: 3 } }],
    ['Starting…', { resolving: { ...session, phase: 'starting', sourceCount: 3 } }],
    ['Trying link 2 of 3…', { resolving: { ...session, phase: 'starting', sourceCount: 3, tried: 1 } }],
    ['Getting it ready…', { inspecting: true }],
    ['Getting it ready…', { nativeOpening: true, started: false }],
    ['That link did not work — trying another one…', { failure: { moreToTry: true } }],
    ['Trying another way to play this…', { failure: { retrying: true } }],
    ['Buffering…', { buffering: true, started: false }],
    ['Loading S1 E4…', { switchingTo: { season: 1, episode: 4, name: 'The Bridge' } }],
  ];
  for (const [label, input] of waits) {
    const status = say(input);
    assert.equal(status?.label, label);
    assert.equal(status?.tone, 'busy', label);
    assert.ok(!status?.needsViewer && !status?.overPicture, label);
  }
  assert.equal(say({ resolving: session })?.detail, 'Checked 2 of 9 places');
});

test('a stop says so and leads back to the full player', () => {
  const stops: Array<[string, Partial<MiniStatusInput>]> = [
    ['This title would not play right now.', { resolving: { ...session, phase: 'error', searchDone: true } }],
    ['No working link yet', { resolving: { ...session, phase: 'error', searchDone: true, canWiden: true } }],
    ['Search stopped', { resolving: { ...session, phase: 'error', searchDone: true, searchCancelled: true } }],
    ['This link would not play', { failure: {} }],
    ['That link is gone', { failure: { dead: true } }],
    ['Nothing is arriving from this link', { buffering: true, stalled: true }],
    ['That episode did not start', { switchError: 'No sources.' }],
  ];
  for (const [label, input] of stops) {
    const status = say(input);
    assert.equal(status?.label, label);
    assert.equal(status?.tone, 'error', label);
    assert.equal(status?.needsViewer, true, label);
  }
});

test('links that wait for a choice are not drawn as work going on', () => {
  const status = say({ resolving: { ...session, sourceCount: 4, searchDone: true } });
  assert.equal(status?.label, '4 links found');
  assert.equal(status?.tone, 'waiting');
  assert.equal(status?.needsViewer, true);
  // Nobody has answered with anything: still a search, not a choice of none.
  assert.equal(say({ resolving: { ...session, searchDone: true } })?.tone, 'busy');
});

test('a failure is first said as the step it usually turns out to be', () => {
  const status = say({ failure: {} })!;
  assert.deepEqual([settling(status).label, settling(status).tone], ['Trying another way to play this…', 'busy']);
  assert.ok(!settling(status).needsViewer);
});

test('mid-film the picture stays, and only buffering is marked over it', () => {
  assert.equal(say({ buffering: true })?.overPicture, true);
  assert.ok(!say({ buffering: true, started: false })?.overPicture);
  assert.ok(!say({ failure: {} })?.overPicture);
});

test('the steps rank as in the full player: a switch, the session, the look, the error', () => {
  const all: Partial<MiniStatusInput> = {
    switchingTo: { name: 'Next' }, resolving: session, inspecting: true, failure: {}, buffering: true,
  };
  assert.equal(say(all)?.label, 'Loading Next…');
  assert.equal(say({ ...all, switchingTo: null })?.label, 'Finding links…');
  assert.equal(say({ ...all, switchingTo: null, resolving: null })?.label, 'Getting it ready…');
  assert.equal(say({ ...all, switchingTo: null, resolving: null, inspecting: false })?.label, 'This link would not play');
});
