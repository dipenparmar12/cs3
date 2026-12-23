import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2, Minus, RotateCcw } from 'lucide-react';
import type { AppResetOverview } from '../../types/appReset';
import { describeError } from '../../utils/errors';
import { formatBytes } from '../../utils/format';
import { profileSuffix } from '../../utils/profileStorage';
import { readViewPrefs } from '../../utils/viewPrefs';
import { Button, Checkbox, Dialog, DialogActions, FormField, SecretInput } from '../ui';
import './dataCare.css';

/**
 * Settings → Storage → "Reset the app": back to its first start.
 *
 * One screen, because there is one decision. It says what goes and what stays
 * before it asks anything, saves a backup unless told not to, and names in the
 * button what will happen. Doing it without a backup takes one more tick: that
 * is the only way to lose something here.
 */
export const ResetDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [overview, setOverview] = useState<AppResetOverview | null>(null);
  const [backup, setBackup] = useState(true);
  const [sure, setSure] = useState(false);
  const [keepTools, setKeepTools] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'ask' | 'working' | 'closing'>('ask');
  const [error, setError] = useState<{ text: string; profileId?: string } | null>(null);

  useEffect(() => {
    let active = true;
    void window.cloudstream?.getAppResetOverview().then((answer) => {
      if (!active) return;
      if (answer.overview) setOverview(answer.overview);
      else setError({ text: answer.error ?? 'What would be removed could not be read.' });
    });
    return () => {
      active = false;
    };
  }, []);

  const locked = overview?.profiles.filter((profile) => profile.needsSecret) ?? [];
  const ready = overview && !overview.blocked && (backup || sure) && locked.every((profile) => secrets[profile.id]);

  const reset = async () => {
    if (!overview) return;
    setPhase('working');
    setError(null);
    try {
      const views = Object.fromEntries(
        overview.profiles.map(({ id }) => [id, readViewPrefs(localStorage, profileSuffix(id))])
      );
      const result = await window.cloudstream?.runAppReset({ backup, keepTools, secrets, views });
      if (result?.ok) {
        setPhase('closing');
        return;
      }
      setError({ text: result?.error ?? 'The app did not answer.', profileId: result?.profileId });
    } catch (err) {
      setError({ text: describeError(err) });
    }
    setPhase('ask');
  };

  if (phase !== 'ask') {
    return (
      <Dialog title="Resetting the app" icon={<RotateCcw size={18} />} tone="danger" onClose={onClose} dismissable={false}>
        <div className="care-busy" role="status">
          <Loader2 size={18} className="spin" />
          {phase === 'working' && backup ? 'Saving a backup…' : 'The app closes and starts again…'}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Reset the app"
      description={`Puts ${overview?.appName ?? 'the app'} back to how it is right after it is first installed.`}
      icon={<RotateCcw size={18} />}
      tone="danger"
      size="lg"
      onClose={onClose}
      footer={
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={!ready} onClick={() => void reset()}>
            {backup ? 'Back up and reset' : 'Reset without a backup'}
          </Button>
        </DialogActions>
      }
    >
      <div className="care">
        {!overview ? (
          !error && (
            <p role="status">
              <Loader2 size={14} className="spin" /> Looking at what is here…
            </p>
          )
        ) : (
          <>
            {overview.development && (
              <p>This is the development build. The installed app has its own data and is not touched.</p>
            )}
            <WhatChanges overview={overview} keepTools={keepTools} />
            {overview.blocked ? (
              <div className="care-say care-say--bad" role="alert">
                <AlertTriangle size={15} aria-hidden />
                <div>{overview.blocked}</div>
              </div>
            ) : (
              <Choices
                overview={overview}
                backup={backup}
                setBackup={setBackup}
                sure={sure}
                setSure={setSure}
                keepTools={keepTools}
                setKeepTools={setKeepTools}
              />
            )}
            {!overview.blocked &&
              locked.map((profile) => (
                <FormField
                  key={profile.id}
                  label={`PIN or password of “${profile.name}”`}
                  helper="This profile is locked, and a reset removes it."
                  error={error?.profileId === profile.id ? error.text : undefined}
                >
                  {(control) => (
                    <SecretInput
                      {...control}
                      autoComplete="off"
                      value={secrets[profile.id] ?? ''}
                      onChange={(event) => setSecrets({ ...secrets, [profile.id]: event.target.value })}
                    />
                  )}
                </FormField>
              ))}
          </>
        )}
        {error && !error.profileId && (
          <div className="care-say care-say--bad" role="alert">
            <AlertTriangle size={15} aria-hidden />
            <div>{error.text}</div>
          </div>
        )}
      </div>
    </Dialog>
  );
};

const count = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString()} ${value === 1 ? one : many}`;

const WhatChanges: React.FC<{ overview: AppResetOverview; keepTools: boolean }> = ({ overview, keepTools }) => {
  const several = overview.profiles.length > 1;
  const own = [count(overview.titles, 'title'), count(overview.events, 'history entry', 'history entries')];
  return (
    <div className="care-sides">
      <section>
        <h4 className="care-title">Removed</h4>
        <ul>
          <Line icon="goes" text={`Library, history and saved pages${several ? ` of all ${overview.profiles.length} profiles` : ''}`}>
            {several ? `In this profile: ${own.join(', ')}` : own.join(', ')}
          </Line>
          <Line icon="goes" text="Extensions and repositories">
            {count(overview.extensions, 'extension')} from {count(overview.repositories, 'repository', 'repositories')}
          </Line>
          <Line icon="goes" text="Settings, profiles, sign-ins and server keys" />
          <Line icon="goes" text={keepTools ? 'Download list and caches' : 'Download list, caches and downloaded tools'}>
            {overview.runningDownloads > 0 &&
              `${count(overview.runningDownloads, 'download')} still at work ${overview.runningDownloads === 1 ? 'stops' : 'stop'}`}
          </Line>
        </ul>
      </section>
      <section className="care-sides--stay">
        <h4 className="care-title">Kept</h4>
        <ul>
          <Line icon="stays" text="Films and episodes you downloaded, with their subtitles">
            {overview.downloadFolder}
          </Line>
          <Line icon="stays" text="Your backups" />
          {keepTools && <Line icon="stays" text="Downloaded tools" />}
        </ul>
      </section>
    </div>
  );
};

const Line: React.FC<{ icon: 'goes' | 'stays'; text: string; children?: React.ReactNode }> = ({ icon, text, children }) => (
  <li>
    {icon === 'goes' ? <Minus size={14} aria-hidden /> : <Check size={14} aria-hidden />}
    <span>
      {text}
      {children ? <small>{children}</small> : null}
    </span>
  </li>
);

const Choices: React.FC<{
  overview: AppResetOverview;
  backup: boolean;
  setBackup: (on: boolean) => void;
  sure: boolean;
  setSure: (on: boolean) => void;
  keepTools: boolean;
  setKeepTools: (on: boolean) => void;
}> = ({ overview, backup, setBackup, sure, setSure, keepTools, setKeepTools }) => {
  const several = overview.profiles.length > 1;
  return (
    <div className="care-choices">
      <Checkbox
        checked={backup}
        onChange={setBackup}
        label={several ? 'Save a backup of every profile first' : 'Save a backup first'}
        description={
          <>
            Kept on this computer. When the app starts again, it offers to restore it.
            {overview.secrets.length > 0 && ' It holds your server keys as readable text.'}
          </>
        }
      />
      {!backup && (
        <Checkbox checked={sure} onChange={setSure} label="Reset without a backup. I know this cannot be undone." />
      )}
      {overview.toolBytes > 0 && (
        <Checkbox
          checked={keepTools}
          onChange={setKeepTools}
          label={`Keep the downloaded tools (${formatBytes(overview.toolBytes)})`}
          description="The players and converters. Leave this off for a start exactly like the first one."
        />
      )}
    </div>
  );
};
