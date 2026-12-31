import React from 'react';
import { SettingFold, SettingGroup, SettingRow } from './SettingRow';
import { EMERGENCY_BLUR_KEY_LABEL } from '../../utils/emergencyBlur';

interface ShortcutItem {
  action: string;
  keys: string[];
}

interface ShortcutCategory {
  title: string;
  note: string;
  keywords: string;
  items: ShortcutItem[];
}

const SHORTCUT_CATEGORIES: ShortcutCategory[] = [
  {
    title: 'Playing',
    note: 'Pause, mini player, full screen and closing panels.',
    keywords: 'play pause space k mini player pip collapse expand c fullscreen f exit escape',
    items: [
      { action: 'Play or pause', keys: ['Space', 'K'] },
      { action: 'Mini player on or off', keys: ['C'] },
      { action: 'Full screen', keys: ['F'] },
      { action: 'Leave full screen or close a panel', keys: ['Esc'] },
    ],
  },
  {
    title: 'Volume',
    note: 'Up and down in steps of 5%.',
    keywords: 'volume audio sound mute m arrow up down scroll wheel',
    items: [
      { action: 'Mute or unmute', keys: ['M'] },
      { action: 'Louder', keys: ['↑', 'Scroll up'] },
      { action: 'Quieter', keys: ['↓', 'Scroll down'] },
    ],
  },
  {
    title: 'Moving through the video',
    note: 'Arrows jump 10 seconds; hold Shift for 3. The mouse wheel can seek too: Playback → Scrolling over the video.',
    keywords: 'seek forward backward 10s 3s fine shift jump arrow left right j l home end percentage scroll wheel',
    items: [
      { action: 'Forward 10 seconds', keys: ['→', 'L'] },
      { action: 'Back 10 seconds', keys: ['←', 'J'] },
      { action: 'Forward 3 seconds', keys: ['Shift + →'] },
      { action: 'Back 3 seconds', keys: ['Shift + ←'] },
      { action: 'Jump to 0% … 90%', keys: ['0', '–', '9'] },
      { action: 'Go to the start', keys: ['Home'] },
      { action: 'Go to the end', keys: ['End'] },
    ],
  },
  {
    title: 'Subtitles',
    note: 'Turn them on, switch language, or fix their timing.',
    keywords: 'subtitles cc captions tracks cycle toggle v s drawer sync',
    items: [
      { action: 'Toggle or cycle subtitles', keys: ['V'] },
      { action: 'Find subtitles or fix timing', keys: ['S'] },
    ],
  },
  {
    title: 'Sources',
    note: 'The list of links for what is playing. Opened with its key, it is worked with the arrows too.',
    keywords: 'sources links providers quality server switch change o panel list arrows',
    items: [
      { action: 'Open or close the sources panel', keys: ['O'] },
      { action: 'Move through the list', keys: ['↑', '↓'] },
      { action: 'Open or close a provider', keys: ['→', '←'] },
      { action: 'Play the source', keys: ['Enter'] },
    ],
  },
  {
    title: 'Speed and episodes',
    note: 'Faster, slower, skipping an intro, and moving between episodes.',
    keywords: 'speed rate faster slower episodes next previous series skip intro recap credits n p e i channel live tv last backspace page',
    items: [
      { action: 'Faster', keys: ['>', ']'] },
      { action: 'Slower', keys: ['<', '['] },
      { action: 'Skip the intro, recap or credits', keys: ['I'] },
      { action: 'Next episode', keys: ['N'] },
      { action: 'Previous episode', keys: ['P'] },
      { action: 'Show episodes', keys: ['E'] },
      { action: 'Next or previous channel', keys: ['Page Down', 'Page Up'] },
      { action: 'Back to the last channel', keys: ['Backspace'] },
    ],
  },
  {
    title: 'Privacy',
    note: 'Works on every screen, except while you are typing.',
    keywords: 'privacy blur panic hide nsfw adult emergency backtick',
    items: [{ action: 'Blur adult content now', keys: [EMERGENCY_BLUR_KEY_LABEL] }],
  },
];

/**
 * Every group also answers to the page's own words, so "shortcuts" or
 * "keyboard" lists them all, while "captions" lists only the subtitle keys.
 */
const PAGE_KEYWORDS = 'keyboard shortcuts keys hotkeys';

const KEY_COUNT = SHORTCUT_CATEGORIES.reduce((count, category) => count + category.items.length, 0);

/** The whole reference as one line, for the end of All settings. */
export const PlayerShortcutsFold: React.FC = () => (
  <SettingFold label="Keys in the player" summary={`${KEY_COUNT} keys: Space plays, F is full screen`}>
    <PlayerShortcutsPanel />
  </SettingFold>
);

/**
 * The player's keys, as a reference list: one group per subject, one row per
 * key, so a search for "subtitles" or "mute" lands on the row itself. The
 * groups filter themselves; wrapped in one searchable panel, a match on any
 * of them drew all six headings over empty cards.
 */
export const PlayerShortcutsPanel: React.FC = () => {
  return (
    <div className="player-shortcuts">
      {SHORTCUT_CATEGORIES.map((category) => (
        <SettingGroup
          key={category.title}
          title={category.title}
          description={category.note}
          keywords={`${category.keywords} ${PAGE_KEYWORDS}`}
        >
          {category.items.map((item) => (
            <SettingRow key={item.action} label={item.action} keywords={category.keywords}>
              <span className="player-shortcut-row__keys">
                {item.keys.map((k, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && item.keys[idx - 1] !== '0' && k !== '–' && item.keys[idx - 1] !== '–' && (
                      <span className="player-kbd-sep">or</span>
                    )}
                    <kbd className="player-kbd">{k}</kbd>
                  </React.Fragment>
                ))}
              </span>
            </SettingRow>
          ))}
        </SettingGroup>
      ))}
    </div>
  );
};
