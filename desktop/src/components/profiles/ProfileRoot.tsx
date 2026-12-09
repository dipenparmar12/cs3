import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { Button, FormField, SecretInput } from '../ui';
import { ProfileAvatar } from './ProfileAvatar';
import type { UserProfilesState } from '../../types/profiles';
import { loadUserProfiles, switchProfile, useUserProfiles, verifyProfile } from '../../utils/useUserProfiles';
import { usePinAutoTry } from './pinAutoTry';

/**
 * What decides which profile the app is drawn for.
 *
 * The app is keyed on the active profile, so a switch unmounts it whole and
 * mounts it fresh: no screen, filter or player can carry one person's state
 * into another's. Nothing is drawn until the main process has said which
 * profile is open — one round trip at launch — because the answer may be a
 * locked profile that must show nothing until it is unlocked.
 */
export const ProfileRoot: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { state, switchingTo } = useUserProfiles();
  useEffect(() => {
    void loadUserProfiles();
  }, []);

  if (!state) return null;
  if (switchingTo) {
    return (
      <div className="profile-screen" role="status" aria-live="polite">
        <ProfileAvatar avatar={switchingTo.avatar} size="lg" />
        <p className="profile-screen__caption">Opening {switchingTo.name}…</p>
      </div>
    );
  }
  if (state.gated) return <ProfileLockScreen state={state} />;
  return <React.Fragment key={state.activeId}>{children}</React.Fragment>;
};

/**
 * The app opened on a locked profile. Its PIN, or another profile — never a
 * glimpse of the locked one's library first.
 */
const ProfileLockScreen: React.FC<{ state: UserProfilesState }> = ({ state }) => {
  const [chosenId, setChosenId] = useState(state.activeId);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shaking, setShaking] = useState(false);

  const chosen = state.profiles.find((profile) => profile.id === chosenId) ?? state.profiles[0];
  const others = state.profiles.filter((profile) => profile.id !== chosen.id);

  const triggerShake = () => {
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
  };

  // No secret is the Open button of an unprotected profile; the locked paths
  // (Unlock and the PIN auto-submit) only call this with one. One at a time:
  // Enter pressed while the typed PIN is being checked must not switch twice.
  const opening = React.useRef(false);
  const open = async (profileId: string, withSecret?: string) => {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    setError(null);
    const result = await switchProfile(profileId, withSecret);
    opening.current = false;
    setBusy(false);
    if (!result.ok) {
      if (withSecret) tried.add(withSecret);
      setError(result.error);
      triggerShake();
      setSecret('');
    }
  };

  // A 4- or 6-digit entry is checked as it is typed, without a word when it is
  // wrong; a right one opens the profile, as Unlock would.
  const tried = usePinAutoTry(secret, chosen.locked && !busy, async (candidate) => {
    if ((await verifyProfile(chosen.id, candidate)).ok) void open(chosen.id, candidate);
  });

  return (
    <div className="profile-screen">
      <div className="profile-screen__card">
        <ProfileAvatar avatar={chosen.avatar} size="lg" />
        <h1 className="profile-screen__name">{chosen.name}</h1>
        {chosen.locked ? (
          <form
            className={`profile-screen__form${shaking ? ' profile-screen__form--shake' : ''}`}
            onAnimationEnd={() => setShaking(false)}
            onSubmit={(event) => {
              event.preventDefault();
              if (secret && !busy) void open(chosen.id, secret);
            }}
          >
            <FormField label="PIN or password" error={error ?? undefined}>
              {(control) => (
                <SecretInput
                  {...control}
                  key={chosen.id}
                  autoComplete="off"
                  autoFocus
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
              )}
            </FormField>
            <Button type="submit" variant="prominent" icon={Lock} loading={busy} disabled={!secret}>
              Unlock
            </Button>
          </form>
        ) : (
          // An unprotected profile opens on Enter with no extra click.
          <Button key={chosen.id} variant="prominent" loading={busy} autoFocus onClick={() => void open(chosen.id)}>
            Open
          </Button>
        )}
      </div>

      {others.length > 0 ? (
        <div className="profile-screen__others">
          <span className="profile-screen__caption">Use another profile</span>
          <div className="profile-screen__choices">
            {others.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className="profile-screen__choice"
                onClick={() => {
                  setChosenId(profile.id);
                  setSecret('');
                  setError(null);
                  tried.clear();
                  if (!profile.locked) void open(profile.id);
                }}
                disabled={busy}
              >
                <ProfileAvatar avatar={profile.avatar} size="md" />
                <span>{profile.name}</span>
                {profile.locked ? <Lock size={11} aria-label="Locked" /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
