import React, { useEffect, useState } from 'react';
import {
  clampJobConcurrency,
  DEFAULT_JOB_CONCURRENCY,
  JOB_CONCURRENCY_CHOICES,
} from '../../../electron/cs3/extensionJobs';
import { Select, Switch } from '../ui';
import { SettingRow } from './SettingRow';

const OPTIONS = JOB_CONCURRENCY_CHOICES.map((count) => ({
  value: String(count),
  label:
    count === 1
      ? '1 (one by one)'
      : count === DEFAULT_JOB_CONCURRENCY
        ? `${count} (default)`
        : String(count),
}));

/**
 * Settings → Sources → Finding videos: how many extensions install or update side
 * by side. The same stored value as the Updates tab's Update settings menu,
 * so changing either changes both; the queue takes a change at once.
 */
export const ExtensionUpdateSettings: React.FC = () => {
  const [atOnce, setAtOnce] = useState<number | null>(null);
  const [turnedOffToo, setTurnedOffToo] = useState(false);

  useEffect(() => {
    let live = true;
    window.cloudstream
      ?.getUpdateSettings?.()
      .then((settings) => {
        if (!live) return;
        setAtOnce(clampJobConcurrency(settings?.concurrency));
        setTurnedOffToo(settings?.updateTurnedOff === true);
      })
      .catch(() => {
        if (live) setAtOnce(DEFAULT_JOB_CONCURRENCY);
      });
    return () => {
      live = false;
    };
  }, []);

  const changeTurnedOffToo = async (value: boolean) => {
    setTurnedOffToo(value);
    const saved = await window.cloudstream?.saveUpdateSettings?.({ updateTurnedOff: value }).catch(() => null);
    if (saved) setTurnedOffToo(saved.updateTurnedOff);
  };

  const change = async (value: number) => {
    setAtOnce(value);
    const saved = await window.cloudstream?.saveUpdateSettings?.({ concurrency: value }).catch(() => null);
    if (saved) setAtOnce(clampJobConcurrency(saved.concurrency));
  };

  return (
    <>
      <SettingRow
        label="Update turned-off extensions too"
        onReset={turnedOffToo && (() => void changeTurnedOffToo(false))}
        description="They stay off. Without this, an extension catches up when you turn it back on."
        keywords="disabled extensions repositories automatic update all"
        hint="Automatic updates follow this. “Update all” asks each time, starting from this answer."
      >
        <Switch
          checked={turnedOffToo}
          onChange={(checked) => void changeTurnedOffToo(checked)}
          label="Update turned-off extensions too"
        />
      </SettingRow>
      <SettingRow
        label="Extension updates at once"
        onReset={atOnce !== null && atOnce !== DEFAULT_JOB_CONCURRENCY && (() => void change(DEFAULT_JOB_CONCURRENCY))}
        description="How many extensions update at the same time. The rest wait their turn."
        keywords="parallel concurrent simultaneous concurrency queue one by one update install extensions plugins"
        hint={
          <>
            Also set from the Extensions screen’s Updates tab, and used when installing several
            extensions together, such as a whole repository. Most come from the same few sites and
            are set up one after another, so a higher number mostly adds waiting; the most is 20.
          </>
        }
      >
        <Select
          size="compact"
          aria-label="Extension updates at once"
          value={atOnce === null ? '' : String(atOnce)}
          disabled={atOnce === null}
          onChange={(event) => void change(Number(event.target.value))}
          options={atOnce === null ? [{ value: '', label: '…' }] : OPTIONS}
        />
      </SettingRow>
    </>
  );
};
