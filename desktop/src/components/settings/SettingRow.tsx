import React, { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '../ui';
import { InfoHint } from './InfoHint';
import {
  offersMoreOptions,
  rowVisible,
  useSettingsExplained,
  useSettingsQuery,
  type RowLevel,
} from './SettingsLevelContext';
import { CHANGED_QUERY, matchesSettingQuery, matchRanges } from './settingsSearch';
import { useSettingCollapse } from './useSettingCollapse';

// The two contexts a group gives its rows. Private to this file: only
// `SettingGroup` provides them and only the rows here read them.

/**
 * A group's More options, as the rows inside it see it.
 *
 * Rows register themselves rather than being counted from the group's
 * children, because most groups hold a component (`HomeSettings`,
 * `AdultContentSetting`) and only the rows know what they are. Outside any
 * group — the adult-content dialog on the Extensions screen — there is nothing
 * to fold into, so everything is open.
 */
interface MoreOptionsState {
  open: boolean;
  register: () => () => void;
}

const MoreOptionsContext = createContext<MoreOptionsState>({
  open: true,
  register: () => () => undefined,
});

function useMoreOptions(): MoreOptionsState {
  return useContext(MoreOptionsContext);
}

/**
 * True inside a group whose own title or keywords matched the query.
 *
 * Searching "downloads" should show the whole Downloads group, not only the
 * rows that happen to repeat the word; rows read this to stand down.
 */
const GroupMatchContext = createContext(false);

/**
 * One setting: what it is on the left, what you do about it on the right.
 *
 * Every row is the same shape, which is the point. The old screen gave each
 * setting its own card, its own heading weight and its own paragraph, so six
 * settings read as six unrelated features rather than one list you can scan.
 *
 * `description` and `hint` sit behind the ⓘ. `note` is for the short
 * piece of state that has to stay visible — a file path, "engines ready" —
 * which is different from prose about what the setting means.
 */
interface SettingRowProps {
  label: string;
  /**
   * One plain sentence saying what the setting does. Shown first in the ⓘ
   * beside the label, above `hint`; inline only in search results. The label
   * has to stand on its own, so write it as the thing being chosen. Live state
   * that must stay visible (why a control is off right now) is a `note`.
   */
  description?: React.ReactNode;
  hint?: React.ReactNode;
  /**
   * Live state the control cannot show itself: a folder path, "Checking…",
   * a version, or why a control is unavailable. Never an echo of the switch
   * or menu beside it.
   */
  note?: React.ReactNode;
  children: React.ReactNode;
  /** Stacks the control under the label, for controls that need the width. */
  stacked?: boolean;
  /**
   * `advanced` folds this row under its group's More options. See
   * `settingsLevel.ts` for the test — it is about whether the *label* needs
   * knowledge of how the app is built, not about how rare the setting is.
   */
  level?: RowLevel;
  /**
   * Why this cannot be used here, when it cannot. The row is then not drawn;
   * a search still finds it, and shows this in place of the note.
   */
  unavailable?: string | false;
  /**
   * Puts this one setting back to its default. Given only while it differs from
   * it: the row then carries a dot, and offers Reset when pointed at or focused.
   */
  onReset?: false | (() => void);
  /** Other words someone might search for this by. */
  keywords?: string;
}

/** Whether a row with these props is left by the current search. */
function rowMatches(query: string, props: Partial<SettingRowProps>): boolean {
  return matchesSettingQuery(
    query,
    props.label,
    props.description,
    props.note,
    props.hint,
    props.keywords,
    props.onReset ? CHANGED_QUERY : ''
  );
}

/** Counts this row into its group's More options while it is folded there. */
function useFoldedRegistration(level: RowLevel | undefined): boolean {
  const more = useMoreOptions();
  const { register } = more;
  const folded = level === 'advanced';
  useLayoutEffect(() => (folded ? register() : undefined), [folded, register]);
  return more.open;
}

/**
 * A label with the words a search found in it marked, so a result shows why
 * it is there. Plain text when nothing is typed or the match was elsewhere.
 */
const MarkedLabel: React.FC<{ text: string; query: string }> = ({ text, query }) => {
  const ranges = query ? matchRanges(text, query) : [];
  if (ranges.length === 0) return <span>{text}</span>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className="setting-row__match">
        {text.slice(start, end)}
      </mark>
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  // One span, so the title's flex gap does not open between the pieces.
  return <span>{parts}</span>;
};

/**
 * What the ⓘ holds: the one-line description first, then the long version.
 *
 * Both used to sit on the screen, the description under every label; a page of
 * eight settings carried eight sentences nobody needs once they know the app
 * (dpn, 2026-12-19: "lots of paragraphs … supposed to go into the info pop
 * up"). The label says what the setting is; this says what it does.
 */
export const HintContent: React.FC<{ description?: React.ReactNode; hint?: React.ReactNode }> = ({
  description,
  hint,
}) => (
  <>
    {description ? <span className="hint__lead">{description}</span> : null}
    {hint ? <span className="hint__more">{hint}</span> : null}
  </>
);

/** Resets, and hands the keyboard to the setting's own control: the button is about to go. */
function pressReset(event: React.MouseEvent<HTMLElement>, reset: () => void) {
  event.currentTarget.parentElement
    ?.querySelector<HTMLElement>(':is(button, select, input, [tabindex="0"]):not(.setting-row__reset, :disabled)')
    ?.focus({ preventScroll: true });
  reset();
}

/** A click on a setting's name works its switch, a target 20 px high otherwise. */
function pressSwitch(event: React.MouseEvent<HTMLElement>) {
  event.currentTarget
    .closest('.setting-row')
    ?.querySelector<HTMLButtonElement>(':scope > .setting-row__control > [role="switch"]')
    ?.click();
}

export const SettingRow: React.FC<SettingRowProps> = (props) => {
  const { label, description, hint, children, stacked = false, level = 'basic', unavailable, onReset } = props;
  const note = unavailable || props.note;
  const query = useSettingsQuery();
  const explainAll = useSettingsExplained();
  const groupMatched = useContext(GroupMatchContext);
  const moreOpen = useFoldedRegistration(unavailable ? 'basic' : level);
  const visible = rowVisible(level, {
    searching: query !== '',
    matched: groupMatched || rowMatches(query, props),
    moreOpen,
    unavailable: Boolean(unavailable),
  });
  if (!visible) return null;
  // A search result is read rather than scanned: there the description stays
  // in view, because it is often why the row matched.
  const explained = explainAll || (query !== '' && query !== CHANGED_QUERY);
  const explains = Boolean(hint || (description && !explained));
  return (
    <div className={`setting-row${stacked ? ' setting-row--stacked' : ''}`}>
      <div className="setting-row__label">
        {/* For the pointer only: the switch itself has the name and the keyboard. */}
        <span className="setting-row__title" onClick={pressSwitch}>
          {onReset && <span className="setting-row__changed" role="img" aria-label="Changed" />}
          <MarkedLabel text={label} query={query} />
          {explains && (
            <InfoHint label={`About ${label}`}>
              <HintContent description={explained ? undefined : description} hint={hint} />
            </InfoHint>
          )}
        </span>
        {description && explained && <span className="setting-row__description">{description}</span>}
        {note && <span className="setting-row__note">{note}</span>}
      </div>
      <div className="setting-row__control">
        {onReset && (
          <Button
            size="compact"
            variant="ambient"
            className="setting-row__reset"
            aria-label={`Reset ${label}`}
            onClick={(event) => pressReset(event, onReset)}
          >
            Reset
          </Button>
        )}
        {children}
      </div>
    </div>
  );
};

/**
 * One line that opens in place: what it is, its value in a few words, and
 * whatever is too long to leave on the page (a list, an editor, a legend).
 *
 * Closed until the viewer opens it, and remembered. While searching there is
 * nothing to open: a match shows its content, anything else is gone.
 */
export const SettingFold: React.FC<{
  label: string;
  /** The current value or a count, so the line answers without being opened. */
  summary?: React.ReactNode;
  description?: React.ReactNode;
  hint?: React.ReactNode;
  keywords?: string;
  /** A control that stays in reach while the line is closed. */
  action?: React.ReactNode;
  /** For a label that changes with its value: what opening it is remembered under. */
  storageKey?: string;
  /** The content is setting rows: a search then picks among them one by one. */
  rows?: boolean;
  children: React.ReactNode;
}> = ({ label, summary, description, hint, keywords, action, storageKey = label, rows = false, children }) => {
  const query = useSettingsQuery();
  const searching = query !== '';
  const groupMatched = useContext(GroupMatchContext);
  const [closed, toggle] = useSettingCollapse(`fold:${storageKey}`, true);
  const bodyId = useId();
  const explained = useSettingsExplained();
  const matched = groupMatched || matchesSettingQuery(query, label, description, hint, keywords);
  if (searching && !matched) return rows ? <>{children}</> : null;
  return (
    <div className="setting-fold">
      <div className="setting-row">
        <div className="setting-row__label">
          <span className="setting-row__title">
            <button
              type="button"
              className="setting-fold__toggle"
              aria-expanded={!closed}
              aria-controls={closed ? undefined : bodyId}
              onClick={searching ? undefined : toggle}
            >
              <ChevronDown
                size={15}
                aria-hidden
                className={`setting-group__chevron${closed ? ' setting-group__chevron--collapsed' : ''}`}
              />
              <MarkedLabel text={label} query={query} />
            </button>
            {hint || (description && !explained) ? (
              <InfoHint label={`About ${label}`}>
                <HintContent description={explained ? undefined : description} hint={hint} />
              </InfoHint>
            ) : null}
          </span>
          {description && explained && <span className="setting-row__description">{description}</span>}
        </div>
        {summary && <span className="setting-fold__summary">{summary}</span>}
        {action && <div className="setting-row__control">{action}</div>}
      </div>
      {!closed && (
        <div id={bodyId} className="setting-fold__body">
          <GroupMatchContext.Provider value={matched}>{children}</GroupMatchContext.Provider>
        </div>
      )}
    </div>
  );
};

/**
 * Something other than a row that belongs under a group's More options: a
 * list, a table, a form. Shown when the group's More options is open, or when
 * a search matches its `keywords`.
 */
export const SettingMore: React.FC<{ keywords: string; children: React.ReactNode }> = ({
  keywords,
  children,
}) => {
  const query = useSettingsQuery();
  const groupMatched = useContext(GroupMatchContext);
  const moreOpen = useFoldedRegistration('advanced');
  const visible = rowVisible('advanced', {
    searching: query !== '',
    matched: groupMatched || matchesSettingQuery(query, keywords),
    moreOpen,
  });
  return visible ? <>{children}</> : null;
};

/**
 * A titled group of rows: a title and one plain line above, the rows on one
 * card, and — when any row is folded — a More options line at the foot of the
 * card.
 *
 * No icon. The tab already says which page this is, and an icon on
 * every group heading is decoration the eye has to step over to read it.
 */
export const SettingGroup: React.FC<{
  title: string;
  children: React.ReactNode;
  /** An explanation for the whole group, behind the ⓘ beside its title. */
  hint?: React.ReactNode;
  /** One plain line saying what the group is for: first in the title's ⓘ. */
  description?: React.ReactNode;
  /** Other words someone might search for this group by. */
  keywords?: string;
  storageKey?: string;
  /** For a group that is its whole page: the page's own title is just above. */
  hideTitle?: boolean;
}> = ({
  title,
  children,
  hint,
  description,
  keywords,
  storageKey,
  hideTitle = false,
}) => {
  const query = useSettingsQuery();
  const key = storageKey || title;
  /**
   * More options is remembered per group, closed until opened: someone who
   * opened it once to change a setting is likely to come back for it, and
   * someone who never did should not meet it open.
   */
  const [moreClosed, toggleMore] = useSettingCollapse(`more:${key}`, true);
  const [folded, setFolded] = useState(0);
  const register = useCallback(() => {
    setFolded((count) => count + 1);
    return () => setFolded((count) => count - 1);
  }, []);
  const more = useMemo(() => ({ open: !moreClosed, register }), [moreClosed, register]);
  const headingId = useId();

  const groupMatched =
    query !== '' && matchesSettingQuery(query, title, description, keywords, hint);

  return (
    <section
      className="setting-group"
      aria-labelledby={headingId}
      data-matched={groupMatched ? '' : undefined}
    >
      <header className={hideTitle ? 'sr-only' : 'setting-group__header'}>
        <h3 id={headingId} className="setting-group__head">
          {title}
          {hint || description ? (
            <InfoHint label={`About ${title}`}>
              <HintContent description={description} hint={hint} />
            </InfoHint>
          ) : null}
        </h3>
      </header>
      <GroupMatchContext.Provider value={groupMatched}>
        <MoreOptionsContext.Provider value={more}>
          <div className="setting-group__body">
            {children}
            {offersMoreOptions(folded, query !== '') && (
              <button
                type="button"
                className="setting-group__more"
                aria-expanded={!moreClosed}
                onClick={toggleMore}
              >
                <span>{moreClosed ? 'More options' : 'Fewer options'}</span>
                <ChevronDown
                  size={15}
                  aria-hidden
                  className={`setting-group__chevron${
                    moreClosed ? '' : ' setting-group__chevron--open'
                  }`}
                />
              </button>
            )}
          </div>
        </MoreOptionsContext.Provider>
      </GroupMatchContext.Provider>
    </section>
  );
};
