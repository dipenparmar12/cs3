import React, { useEffect, useState } from 'react';
import { useFlash } from '../utils/useFlash';
import { Ban, Download, ExternalLink, FastForward, Headphones, Layers, Minimize2, Pause, PictureInPicture2, Play, Plus, RefreshCw, Rows3, SkipForward, Volume2, VolumeX, Wand2, Zap, X } from 'lucide-react';
import { useReveal } from '../utils/ExperienceModeContext';
import { isDependencyBusy, stateLabel, useDependencies } from '../utils/useDependencies';
import { SettingFold, SettingGroup, SettingRow } from './settings/SettingRow';
import { DEFAULT_SKIP_MODE, type SkipMode } from '../utils/mediaSegments';
import { AspectRatioMode, PLAYER_CONTROL_LAYOUT_KEY, PLAYER_OWN_WINDOW_KEY, type PlayerControlLayout } from '../types/player';
import {
  DEFAULT_PICTURE_AND_SOUND,
  type MpvAudioChannels,
  type MpvAudioPassthrough,
  type MpvDeinterlaceMode,
  type MpvDrawingMode,
  type MpvHdrMode,
  type MpvHwdecMode,
  type MpvReplayGainMode,
  type PictureAndSoundSettings,
} from '../types/mpv';
import { CONTROLS_HIDE_CHOICES, CONTROLS_NEVER_HIDE, DEFAULT_CONTROLS_HIDE_DELAYS, type ControlsHideDelays } from './player/controlsVisibility';
import { useControlsHideDelays } from './player/useControlsHideDelays';
import { Button, ChoiceCards, Select, Switch } from './ui';
import type { ChoiceCardOption } from './ui';

/**
 * Settings ▸ Player.
 *
 * What the player does while you are elsewhere, which buttons it shows, how a
 * video starts, and handing a video to another player. Subtitles and keyboard
 * shortcuts have their own pages.
 */
type NativePolicy = 'off' | 'auto' | 'aggressive';

type FloatingMode = 'mini' | 'pip' | 'background';
type BackgroundPlayback = 'continue' | 'audio-only' | 'pause';
type WheelAction = 'volume' | 'seek';
type StartVolume = 'last' | 'muted';

/**
 * Plain-language names for the stored values.
 *
 * The stored keys are the engineering words (`pip`, `background`) because they
 * are what the code branches on; nothing a viewer reads should be one of them.
 * The menu is built from this table, so the two cannot drift apart.
 */
const FLOATING_OPTIONS: ReadonlyArray<ChoiceCardOption<FloatingMode>> = [
  { value: 'mini', label: 'In the app', icon: <Minimize2 size={18} /> },
  { value: 'pip', label: 'Separate small window', icon: <PictureInPicture2 size={18} /> },
  { value: 'background', label: 'Audio only', icon: <Headphones size={18} /> },
];

const hideDelayOptions = (mode: keyof ControlsHideDelays): Array<ChoiceCardOption<string>> =>
  CONTROLS_HIDE_CHOICES[mode].map((ms) => ({
    value: String(ms),
    label: ms === CONTROLS_NEVER_HIDE ? 'Never' : `${ms / 1000} s`,
  }));

const onWindows = navigator.userAgent.includes('Windows');

export const PlayerSettings: React.FC = () => {
  const technical = useReveal('technical');
  const [showSpeedControl, setShowSpeedControl] = useState(false);
  const [showAspectControl, setShowAspectControl] = useState(false);
  const [showSubtitlesControl, setShowSubtitlesControl] = useState(true);
  const [controlLayout, setControlLayout] = useState<PlayerControlLayout>('overlay');
  const [hideDelays, changeHideDelay] = useControlsHideDelays();
  const [defaultAspect, setDefaultAspect] = useState<string>(AspectRatioMode.Fit);
  const [defaultSpeed, setDefaultSpeed] = useState<string>('1');
  const { message: statusMessage, flash: setStatusMessage } = useFlash<string>(3000);

  const [floatingMode, setFloatingMode] = useState<FloatingMode>('mini');
  const [backgroundPlayback, setBackgroundPlayback] = useState<BackgroundPlayback>('continue');
  const [floatWhenAway, setFloatWhenAway] = useState(true);
  const [wheelAction, setWheelAction] = useState<WheelAction>('volume');
  const [startVolume, setStartVolume] = useState<StartVolume>('last');
  const [skipSegments, setSkipSegments] = useState<SkipMode>(DEFAULT_SKIP_MODE);
  const [lookUpSegments, setLookUpSegments] = useState(false);

  useEffect(() => {
    void window.cloudstream?.getPlayerPreferences().then((stored) => {
      if (!stored?.ok) return;
      setFloatingMode(stored.preferences.floatingMode ?? 'mini');
      setBackgroundPlayback(stored.preferences.backgroundPlayback ?? 'continue');
      setFloatWhenAway(stored.preferences.floatWhenAway !== false);
      setWheelAction(stored.preferences.wheelAction ?? 'volume');
      setStartVolume(stored.preferences.startVolume === 'muted' ? 'muted' : 'last');
      setSkipSegments(stored.preferences.skipSegments ?? DEFAULT_SKIP_MODE);
      setLookUpSegments(stored.preferences.lookUpSegments === true);
    });
  }, []);

  /**
   * Written through the same `player:setPreferences` the player itself uses,
   * which merges rather than replacing — so saving a floating mode here does
   * not erase the volume the player wrote a second ago.
   */
  const saveFloating = async (patch: {
    floatingMode?: FloatingMode;
    backgroundPlayback?: BackgroundPlayback;
    floatWhenAway?: boolean;
    wheelAction?: WheelAction;
    startVolume?: StartVolume;
    skipSegments?: SkipMode;
    lookUpSegments?: boolean;
  }) => {
    if (patch.floatingMode !== undefined) setFloatingMode(patch.floatingMode);
    if (patch.backgroundPlayback !== undefined) setBackgroundPlayback(patch.backgroundPlayback);
    if (patch.floatWhenAway !== undefined) setFloatWhenAway(patch.floatWhenAway);
    if (patch.wheelAction !== undefined) setWheelAction(patch.wheelAction);
    if (patch.startVolume !== undefined) setStartVolume(patch.startVolume);
    if (patch.skipSegments !== undefined) setSkipSegments(patch.skipSegments);
    if (patch.lookUpSegments !== undefined) setLookUpSegments(patch.lookUpSegments);
    await window.cloudstream?.setPlayerPreferences(patch);
  };

  /**
   * `null` while the answer is unknown, which is different from "not installed".
   *
   * Rendering "Not installed" during the round trip puts an install button in
   * front of someone who already has the engine, and they click it.
   */
  const [nativeAvailable, setNativeAvailable] = useState<boolean | null>(null);
  const [nativeVersion, setNativeVersion] = useState<string | null>(null);
  const [nativeDecoders, setNativeDecoders] = useState<string[]>([]);
  const [nativePolicy, setNativePolicy] = useState<NativePolicy>('auto');
  const [ownWindow, setOwnWindow] = useState(false);
  const { byId, install: installDeps } = useDependencies();
  const mpvDep = byId('mpv');
  const installingNative = Boolean(mpvDep && isDependencyBusy(mpvDep.state));
  const nativeProgress = installingNative
    ? `${stateLabel(mpvDep!.state)}${mpvDep!.percent > 0 ? ` · ${mpvDep!.percent}%` : ''}${mpvDep!.statusMessage ? ` — ${mpvDep!.statusMessage}` : ''}`
    : mpvDep?.state === 'failed'
      ? mpvDep.error ?? null
      : null;

  const flash = (message: string) => {
    setStatusMessage(message);
  };

  useEffect(() => {
    let active = true;
    const loadSettings = async () => {
      if (!window.cloudstream) return;
      try {
        const [
          speedEnabled,
          resizeEnabled,
          customSpeed,
          customAspect,
          savedAspect,
          savedSpeed,
          subsEnabled,
          customSubs,
          savedControlLayout,
          savedOwnWindow,
        ] = await Promise.all([
          window.cloudstream.getSetting('playback_speed_enabled_key', 'false'),
          window.cloudstream.getSetting('player_resize_enabled_key', 'false'),
          window.cloudstream.getSetting('player_show_playback_speed', 'false'),
          window.cloudstream.getSetting('player_show_aspect_ratio', 'false'),
          window.cloudstream.getSetting('default_aspect_ratio', AspectRatioMode.Fit),
          window.cloudstream.getSetting('default_playback_speed', '1'),
          window.cloudstream.getSetting('player_subtitles_enabled_key', 'true'),
          window.cloudstream.getSetting('player_show_subtitles', 'true'),
          window.cloudstream.getSetting(PLAYER_CONTROL_LAYOUT_KEY, 'overlay'),
          window.cloudstream.getSetting(PLAYER_OWN_WINDOW_KEY, 'false'),
        ]);
        if (active) {
          setShowSpeedControl(speedEnabled === 'true' || customSpeed === 'true');
          setShowAspectControl(resizeEnabled === 'true' || customAspect === 'true');
          setShowSubtitlesControl(subsEnabled !== 'false' && customSubs !== 'false');
          setControlLayout(savedControlLayout === 'dedicated' ? 'dedicated' : 'overlay');
          setOwnWindow(String(savedOwnWindow) === 'true');
          if (savedAspect) setDefaultAspect(savedAspect);
          if (savedSpeed) setDefaultSpeed(savedSpeed);
        }
      } catch {
        // Defaults
      }
    };
    void loadSettings();

    const loadNative = async () => {
      const [status, policy] = await Promise.all([
        window.cloudstream?.getMpvStatus(),
        window.cloudstream?.getNativeEnginePolicy(),
      ]);
      if (!active) return;
      if (status?.ok) {
        setNativeAvailable(status.status.available);
        setNativeVersion(status.status.version);
        setNativeDecoders(status.status.hardwareDecoders);
      } else {
        setNativeAvailable(false);
      }
      if (policy?.ok) setNativePolicy(policy.policy);
    };
    void loadNative();

    return () => {
      active = false;
    };
  }, [mpvDep?.state]);

  const handleChangeNativePolicy = async (policy: NativePolicy) => {
    setNativePolicy(policy);
    await window.cloudstream?.setNativeEnginePolicy(policy);
  };

  const changeOwnWindow = (own: boolean) => {
    setOwnWindow(own);
    void window.cloudstream?.setSetting(PLAYER_OWN_WINDOW_KEY, own);
  };

  const handleInstallNative = async () => {
    if (mpvDep && !mpvDep.canInstallInApp && mpvDep.installHint) {
      flash(mpvDep.installHint);
      return;
    }
    const snap = await installDeps(['mpv']);
    const updated = snap?.items.find((i) => i.id === 'mpv');
    if (updated?.state === 'failed') {
      flash(updated.error ?? 'The high-performance player could not be installed.');
    } else if (updated?.state === 'ready') {
      flash('The high-performance player is installed and ready.');
    } else {
      flash('Downloading the high-performance player in the background — you can leave this screen.');
    }
  };

  const handleToggleSpeed = async (enabled: boolean) => {
    setShowSpeedControl(enabled);
    if (window.cloudstream) {
      await Promise.all([
        window.cloudstream.setSetting('playback_speed_enabled_key', enabled),
        window.cloudstream.setSetting('player_show_playback_speed', enabled),
      ]);
    }
  };

  const handleToggleAspect = async (enabled: boolean) => {
    setShowAspectControl(enabled);
    if (window.cloudstream) {
      await Promise.all([
        window.cloudstream.setSetting('player_resize_enabled_key', enabled),
        window.cloudstream.setSetting('player_show_aspect_ratio', enabled),
      ]);
    }
  };

  const handleToggleSubtitles = async (enabled: boolean) => {
    setShowSubtitlesControl(enabled);
    if (window.cloudstream) {
      await Promise.all([
        window.cloudstream.setSetting('player_subtitles_enabled_key', enabled),
        window.cloudstream.setSetting('player_show_subtitles', enabled),
      ]);
    }
  };

  const changeControlLayout = (layout: PlayerControlLayout) => {
    setControlLayout(layout);
    void window.cloudstream?.setSetting(PLAYER_CONTROL_LAYOUT_KEY, layout);
  };

  const handleChangeDefaultAspect = async (val: string) => {
    setDefaultAspect(val);
    await window.cloudstream?.setSetting('default_aspect_ratio', val);
  };

  const handleChangeDefaultSpeed = async (val: string) => {
    setDefaultSpeed(val);
    await window.cloudstream?.setSetting('default_playback_speed', val);
  };

  const handleChooseAsPlayer = async () => {
    const result = await window.cloudstream?.chooseAsPlayer();
    if (!result?.ok) flash(result?.error ?? 'Windows settings could not be opened.');
    else flash('Added to Windows Open with, Explorer context menu, and Default apps.');
  };

  const handleUnregisterAsPlayer = async () => {
    const result = await window.cloudstream?.unregisterAsPlayer();
    if (!result?.ok) flash(result?.error ?? 'Windows player entries could not be removed.');
    else flash('Removed CloudStream from Windows Open with and Explorer context menu.');
  };

  const engineStatus =
    nativeAvailable === null
      ? 'Checking…'
      : nativeAvailable
        ? technical && nativeVersion
          ? `Installed · ${nativeVersion}`
          : 'Installed'
        : 'Not installed yet';

  /*
   * Order is how often each group is reached for: how a video starts and
   * which buttons the player shows, then what it does while you are in
   * another app, then the two ways out of the built-in player for files it
   * cannot show at full quality.
   */
  return (
    <div className="player-settings">
      {statusMessage && (
        <div className="settings__flash" role="status">
          {statusMessage}
        </div>
      )}

      <SettingGroup title="When a video starts" keywords="playback defaults">
        {onWindows && (
          <SettingRow
            label="Open media files with CloudStream"
            description="Adds CloudStream to Windows' Open with list, Explorer's right-click Play with menu (video, audio, playlists, folders), and Default apps. Nothing becomes default until you choose."
            keywords="default player file association open with context menu vlc double click explorer folder playlist"
          >
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <Button size="compact" onClick={() => void handleChooseAsPlayer()}>Choose in Windows</Button>
              <Button size="compact" variant="ambient" onClick={() => void handleUnregisterAsPlayer()}>Remove</Button>
            </div>
          </SettingRow>
        )}
        <SettingRow
          label="Picture fit"
          onReset={defaultAspect !== AspectRatioMode.Fit && (() => void handleChangeDefaultAspect(AspectRatioMode.Fit))}
          description="How the picture fills the player."
          keywords="default video scaling aspect ratio zoom stretch"
        >
          <Select
            size="compact"
            value={defaultAspect}
            onChange={(e) => handleChangeDefaultAspect(e.target.value)}
            aria-label="Picture fit"
            options={Object.values(AspectRatioMode).map((mode) => ({ value: mode, label: mode }))}
          />
        </SettingRow>

        <SettingRow
          label="Playback speed"
          onReset={defaultSpeed !== '1' && (() => void handleChangeDefaultSpeed('1'))}
          description="The speed every video starts at."
          keywords="default playback speed"
        >
          <ChoiceCards<string>
            compact
            label="Playback speed"
            value={defaultSpeed}
            onChange={(value) => handleChangeDefaultSpeed(value)}
            options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => ({
              value: String(speed),
              label: speed === 1 ? '1×' : `${speed}×`,
            }))}
          />
        </SettingRow>

        <SettingRow
          label="Player controls"
          onReset={controlLayout !== 'overlay' && (() => changeControlLayout('overlay'))}
          description="Over the picture, or in their own bars above and below it."
          keywords="player control layout overlay dedicated"
        >
          <ChoiceCards<string>
            label="Player controls"
            value={controlLayout}
            onChange={(value) => changeControlLayout(value === 'dedicated' ? 'dedicated' : 'overlay')}
            options={[
              { value: 'overlay', label: 'Over the picture', icon: <Layers size={18} /> },
              { value: 'dedicated', label: 'In their own bars', icon: <Rows3 size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Hide controls in full screen"
          onReset={hideDelays.fullscreen !== DEFAULT_CONTROLS_HIDE_DELAYS.fullscreen && (() => void changeHideDelay('fullscreen', DEFAULT_CONTROLS_HIDE_DELAYS.fullscreen))}
          description="How long the controls and the mouse pointer stay after you stop moving the mouse."
          keywords="auto hide autohide controls fullscreen cursor delay timeout seconds disappear"
          hint="They stay twice as long while the pointer rests on them, and for as long as the video is paused or a menu is open."
        >
          <ChoiceCards<string>
            compact
            label="Hide controls in full screen"
            value={String(hideDelays.fullscreen)}
            onChange={(value) => void changeHideDelay('fullscreen', Number(value))}
            options={hideDelayOptions('fullscreen')}
          />
        </SettingRow>

        <SettingRow
          label="Hide controls in a window"
          onReset={hideDelays.windowed !== DEFAULT_CONTROLS_HIDE_DELAYS.windowed && (() => void changeHideDelay('windowed', DEFAULT_CONTROLS_HIDE_DELAYS.windowed))}
          description="How long the controls stay after you stop moving the mouse, when the video is not full screen."
          keywords="auto hide autohide controls windowed normal player delay timeout seconds disappear"
          hint="They also hide as soon as the pointer leaves the video, unless this is Never. Controls in their own bars always stay."
        >
          <ChoiceCards<string>
            compact
            label="Hide controls in a window"
            value={String(hideDelays.windowed)}
            onChange={(value) => void changeHideDelay('windowed', Number(value))}
            options={hideDelayOptions('windowed')}
          />
        </SettingRow>

        <SettingRow
          label="Mouse wheel over the video"
          onReset={wheelAction !== 'volume' && (() => void saveFloating({ wheelAction: 'volume' }))}
          description="What scrolling does while the pointer is on the picture."
          keywords="scrolling scroll action volume seek"
          hint="Scrolling changes the volume by 5% a step, or skips back and forward through the video."
        >
          <ChoiceCards<WheelAction>
            label="Mouse wheel over the video"
            value={wheelAction}
            onChange={(value) => void saveFloating({ wheelAction: value })}
            options={[
              { value: 'volume', label: 'Volume', icon: <Volume2 size={18} /> },
              { value: 'seek', label: 'Skip', icon: <SkipForward size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Volume when a video starts"
          onReset={startVolume !== 'last' && (() => void saveFloating({ startVolume: 'last' }))}
          description="Start at the volume you left the last video on, or start every video muted."
          keywords="volume start startup muted mute remember last level sound"
          hint="Muted keeps your last volume, so unmuting brings it back."
        >
          <ChoiceCards<StartVolume>
            label="Volume when a video starts"
            value={startVolume}
            onChange={(value) => void saveFloating({ startVolume: value })}
            options={[
              { value: 'last', label: 'Last volume', icon: <Volume2 size={18} /> },
              { value: 'muted', label: 'Muted', icon: <VolumeX size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Intros, recaps and credits"
          onReset={skipSegments !== DEFAULT_SKIP_MODE && (() => void saveFloating({ skipSegments: DEFAULT_SKIP_MODE }))}
          description="What to do with the parts most people skip."
          keywords="skip intro outro opening ending recap preview credits chapters automatic next episode"
          hint="Used when it is known where they are: from the file, from the sound two downloaded episodes of a season share, or from the lookup below. After a skip, a button takes you back."
        >
          <ChoiceCards<SkipMode>
            label="Intros, recaps and credits"
            value={skipSegments}
            onChange={(value) => void saveFloating({ skipSegments: value })}
            options={[
              { value: 'button', label: 'Show a Skip button', icon: <SkipForward size={18} /> },
              { value: 'auto', label: 'Skip them', icon: <FastForward size={18} /> },
              { value: 'off', label: 'Play them', icon: <Play size={18} /> },
            ]}
          />
        </SettingRow>

        {skipSegments !== 'off' && (
          <SettingRow
            label="Look up intro and credits times online"
            onReset={lookUpSegments && (() => void saveFloating({ lookUpSegments: false }))}
            description="For files that do not say where these parts are. Works for many popular series and films."
            keywords="skip intro recap credits database skipdb introdb theintrodb online lookup timestamps privacy"
            hint="Asks SkipDB, IntroDB and TheIntroDB, three free databases filled in by viewers. They see which title and episode you play, and your IP address. Never asked in Incognito. Only times that two of them agree on are skipped without asking."
          >
            <Switch checked={lookUpSegments} onChange={(value) => void saveFloating({ lookUpSegments: value })} label="Look up intro and credits times online" />
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup
        title="Buttons in the player"
        description="Extra buttons under the video. Fewer buttons keep the player tidy; keyboard shortcuts work either way."
        keywords="optional player buttons controls toolbar"
      >
        <SettingRow
          label="Subtitles button"
          onReset={!showSubtitlesControl && (() => void handleToggleSubtitles(true))}
          description="Pick, search for and sync subtitles."
          keywords="subtitles selector"
        >
          <Switch
            checked={showSubtitlesControl}
            onChange={(checked) => handleToggleSubtitles(checked)}
            label="Subtitles button"
          />
        </SettingRow>

        <SettingRow
          label="Speed button"
          onReset={showSpeedControl && (() => void handleToggleSpeed(false))}
          description="Watch slower or faster, from 0.5× to 2×."
          keywords="playback speed selector"
        >
          <Switch
            checked={showSpeedControl}
            onChange={(checked) => handleToggleSpeed(checked)}
            label="Speed button"
          />
        </SettingRow>

        <SettingRow
          label="Picture and layout"
          onReset={showAspectControl && (() => void handleToggleAspect(false))}
          description="Change how the picture fits and where the controls sit while watching."
          keywords="display settings menu aspect ratio scaling"
        >
          <Switch
            checked={showAspectControl}
            onChange={(checked) => handleToggleAspect(checked)}
            label="Picture and layout button"
          />
        </SettingRow>

        <OpenElsewhereButtonRow />
      </SettingGroup>

      <SettingGroup
        title="While you do other things"
        keywords="minimise minimize mini player picture in picture pip floating background"
      >
        <SettingRow
          label="When you minimise the player"
          onReset={floatingMode !== 'mini' && (() => void saveFloating({ floatingMode: 'mini' }))}
          description="Where the video goes when you shrink the player to do something else."
          hint={
            <>
              <strong>In the app</strong> keeps the video in a corner of CloudStream, and floats it
              above other apps while you are in one (below).{' '}
              <strong>Separate small window</strong> always floats above other apps, and its pin
              turns that off. <strong>Audio only</strong> hides the picture. A video that has not
              started yet, or is in the high-performance player, stays in the corner instead of
              the small window.
            </>
          }
        >
          <ChoiceCards<FloatingMode>
            label="When you minimise the player"
            value={floatingMode}
            onChange={(value) => void saveFloating({ floatingMode: value })}
            options={FLOATING_OPTIONS}
          />
        </SettingRow>

        {floatingMode === 'mini' && (
          <SettingRow
            label="Float above other apps while you are away"
            onReset={!floatWhenAway && (() => void saveFloating({ floatWhenAway: true }))}
            description="Keeps the small window in view when you switch to another app."
            hint={
              <>
                Switching to another app moves the small window into a floating one above it, and
                coming back puts it in the corner again. A video in the high-performance player
                stays in the app.
              </>
            }
          >
            <Switch
              checked={floatWhenAway}
              onChange={(checked) => void saveFloating({ floatWhenAway: checked })}
              label="Float above other apps while you are away"
            />
          </SettingRow>
        )}

        <SettingRow
          label="When the picture is hidden"
          onReset={backgroundPlayback !== 'continue' && (() => void saveFloating({ backgroundPlayback: 'continue' }))}
          level="advanced"
          description="Keep playing, play sound only, or pause until you come back."
          keywords="background audio only pause"
          hint={
            <>
              <strong>Sound only</strong> also stops decoding the picture in the high-performance
              player, which saves real work on a 4K file. <strong>Pause</strong> starts the video
              again when you come back, but only if CloudStream paused it: a video you paused
              yourself stays paused.
            </>
          }
        >
          <ChoiceCards<BackgroundPlayback>
            label="When the picture is hidden"
            value={backgroundPlayback}
            onChange={(value) => void saveFloating({ backgroundPlayback: value })}
            options={[
              { value: 'continue', label: 'Keep playing', icon: <Play size={18} /> },
              { value: 'audio-only', label: 'Sound only', icon: <Headphones size={18} /> },
              { value: 'pause', label: 'Pause', icon: <Pause size={18} /> },
            ]}
          />
        </SettingRow>
      </SettingGroup>

      {/**
       * The setting exists because the trade-off is real in both directions,
       * not because there was no defensible default.
       *
       * Routing a stream to mpv buys hardware decoding, full resolution, HDR
       * and the original channel layout — and costs the in-app player: the
       * video renders in the engine's own window, driven from here. That is
       * clearly worth it for a 4K HEVC release the app would otherwise
       * downscale to 1080p at 100% CPU. It is clearly not worth it for a
       * 720p H.264 web-rip that plays perfectly in place. `auto` draws that
       * line; the other two let someone who disagrees say so.
       *
       * Shown to everyone, in plain words: a soft 4K picture or a 5.1 track
       * coming out stereo is the one thing here a viewer notices, and the
       * install button is the fix.
       */}
      <SettingGroup
        title="4K, HDR and surround sound"
        description={
          // Only Windows lets another program draw inside this window.
          onWindows
            ? 'Some videos need a faster player, which plays them in this window.'
            : 'Some videos need a faster player. It opens them in its own window.'
        }
        keywords="native engine mpv hevc 10-bit hdr dts truehd surround 5.1 4k high performance gpu hardware decoding"
        storageKey="high-performance-engine"
      >
        {nativeAvailable === false && (
          <SettingRow
            label="Install the high-performance player"
            description="Recommended. 66 MB, kept in CloudStream’s own folder. Nothing else on your computer changes."
            note={nativeProgress ?? undefined}
            keywords="install mpv"
            hint="A portable copy of mpv. No existing mpv configuration is used or changed. Without it these videos are converted while you watch, which loses quality and can stutter."
          >
            <Button
              size="compact"
              variant="prominent"
              icon={Download}
              loading={installingNative}
              onClick={() => void handleInstallNative()}
              disabled={installingNative}
            >
              {installingNative
                ? 'Installing in background…'
                : mpvDep && !mpvDep.canInstallInApp
                  ? 'How to install'
                  : 'Download in background'}
            </Button>
          </SettingRow>
        )}

        <SettingRow
          label="Use the high-performance player"
          onReset={nativePolicy !== 'auto' && (() => void handleChangeNativePolicy('auto'))}
          description="Which videos it takes over from the built-in player."
          unavailable={nativeAvailable === false && 'Available once it is installed.'}
          note={engineStatus}
          keywords="native engine policy automatic always never"
          hint={
            <>
              Videos the built-in player cannot decode (4K, HEVC, 10-bit, HDR, DTS and TrueHD
              sound) are otherwise converted on the fly, which uses a whole processor core,
              loses HDR and turns surround sound into stereo.
              <br />
              <br />
              <strong>Automatic</strong> hands over only what would lose quality.{' '}
              <strong>Whenever it can</strong> also takes videos the built-in player shows just as
              well. <strong>Never</strong> keeps everything in the built-in player.
            </>
          }
        >
          <ChoiceCards<NativePolicy>
            label="Use the high-performance player"
            value={nativePolicy}
            onChange={(value) => handleChangeNativePolicy(value)}
            options={[
              { value: 'auto', label: 'Automatic', hint: 'Recommended', icon: <Wand2 size={18} /> },
              { value: 'aggressive', label: 'Whenever it can', icon: <Zap size={18} /> },
              { value: 'off', label: 'Never', icon: <Ban size={18} /> },
            ]}
          />
        </SettingRow>

        {onWindows && nativePolicy !== 'off' && (
          <SettingRow
            label="Where it plays"
            onReset={ownWindow && (() => changeOwnWindow(false))}
            description="Inside CloudStream, or in a window you can move to another screen."
            unavailable={nativeAvailable === false && 'Available once it is installed.'}
            keywords="native engine mpv embed separate window second screen monitor"
            hint="Used from the next video on. The button in the player still moves the one that is playing. Protected streams always play inside CloudStream."
          >
            <ChoiceCards<'inside' | 'own'>
              label="Where it plays"
              value={ownWindow ? 'own' : 'inside'}
              onChange={(value) => changeOwnWindow(value === 'own')}
              options={[
                { value: 'inside', label: 'Inside CloudStream', hint: 'Recommended', icon: <Layers size={18} /> },
                { value: 'own', label: 'Its own window', icon: <ExternalLink size={18} /> },
              ]}
            />
          </SettingRow>
        )}

        {nativeAvailable && nativeDecoders.length > 0 && (
          <SettingRow
            label="Graphics-card decoding"
            level="advanced"
            description="What the high-performance player can hand to your graphics card."
            keywords="hardware decoders d3d11va nvdec vaapi videotoolbox"
            note={nativeDecoders.join(', ')}
            hint="As reported by mpv. Which one is used is chosen per video and shown in the player while it runs; one that fails to open falls back to the processor without saying so."
          >
            {null}
          </SettingRow>
        )}

        <PictureAndSoundFold available={nativeAvailable !== false} />
        <OtherPlayersFold flash={flash} />
      </SettingGroup>
    </div>
  );
};

const HDR_LABELS: Record<MpvHdrMode, string> = {
  auto: 'Auto HDR',
  tonemap: 'Tone-map to SDR',
  passthrough: 'HDR pass-through',
};

const PASSTHROUGH_LABELS: Record<MpvAudioPassthrough, string> = {
  off: 'PCM audio',
  standard: 'AC-3 / DTS passthrough',
  hd: 'Atmos / TrueHD / DTS:X passthrough',
};

const PictureAndSoundFold: React.FC<{ available: boolean }> = ({ available }) => {
  const [settings, setSettings] = useState<PictureAndSoundSettings>(DEFAULT_PICTURE_AND_SOUND);

  useEffect(() => {
    void window.cloudstream?.getPictureAndSound?.().then((res) => {
      if (res?.ok && res.settings) setSettings(res.settings);
    });
  }, []);

  const update = async (patch: Partial<PictureAndSoundSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    const res = await window.cloudstream?.setPictureAndSound?.(patch);
    if (res?.ok && res.settings) setSettings(res.settings);
  };

  const summary = `${HDR_LABELS[settings.hdrMode]} · ${
    settings.audioChannels === 'stereo' ? 'Stereo' : 'Surround'
  } · ${PASSTHROUGH_LABELS[settings.audioPassthrough]}`;

  return (
    <SettingFold
      label="Picture and sound"
      summary={summary}
      description="HDR, Dolby Vision, receiver passthrough (Atmos and DTS:X), deinterlacing and loudness."
      keywords="hdr dolby vision hdr10 hlg tonemap passthrough bitstream hdmi receiver soundbar atmos dtsx truehd dtshd spdif wasapi deinterlace replaygain hwdec"
      rows
    >
      <SettingRow
        label="Smooth playback"
        onReset={settings.drawing !== DEFAULT_PICTURE_AND_SOUND.drawing && (() => void update({ drawing: DEFAULT_PICTURE_AND_SOUND.drawing }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Draw each frame with less work when 4K stutters on this computer."
        keywords="4k 2160p uhd lag laggy stutter smooth slow choppy dropped frames performance fast weak gpu graphics"
        hint="Automatic starts with the best picture. If frames are dropped it draws more simply within a few seconds, and remembers that this computer needs it. The film keeps its full resolution."
      >
        <Select
          size="compact"
          value={settings.drawing}
          aria-label="Smooth playback"
          onChange={(e) => void update({ drawing: e.target.value as MpvDrawingMode })}
          options={[
            { value: 'auto', label: 'Automatic (Recommended)' },
            { value: 'light', label: 'Always lighter' },
            { value: 'best', label: 'Always best picture' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="HDR and Dolby Vision output"
        onReset={settings.hdrMode !== DEFAULT_PICTURE_AND_SOUND.hdrMode && (() => void update({ hdrMode: DEFAULT_PICTURE_AND_SOUND.hdrMode }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Pass HDR through on HDR screens, or tone-map cleanly to standard dynamic range."
        keywords="hdr hdr10 hdr10+ hlg dolby vision tonemap colorspace"
        hint="Automatic passes HDR10 and HLG to an HDR screen and tone-maps on an SDR screen. Dolby Vision RPU metadata is read and rendered as HDR10-style output."
      >
        <Select
          size="compact"
          value={settings.hdrMode}
          aria-label="HDR and Dolby Vision output"
          onChange={(e) => void update({ hdrMode: e.target.value as MpvHdrMode })}
          options={[
            { value: 'auto', label: 'Automatic (Recommended)' },
            { value: 'tonemap', label: 'Always tone-map to SDR' },
            { value: 'passthrough', label: 'Always pass through HDR' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Hardware video decoding"
        level="advanced"
        onReset={settings.hwdec !== DEFAULT_PICTURE_AND_SOUND.hwdec && (() => void update({ hwdec: DEFAULT_PICTURE_AND_SOUND.hwdec }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="How video decoding uses your graphics card."
        keywords="hardware decoding hwdec gpu d3d11va nvdec videotoolbox vaapi software"
      >
        <Select
          size="compact"
          value={settings.hwdec}
          aria-label="Hardware video decoding"
          onChange={(e) => void update({ hwdec: e.target.value as MpvHwdecMode })}
          options={[
            { value: 'auto-safe', label: 'Automatic (Safe)' },
            { value: 'auto-copy-safe', label: 'Automatic (Copy-back)' },
            { value: 'no', label: 'Processor only (Software)' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Speaker channels"
        onReset={settings.audioChannels !== DEFAULT_PICTURE_AND_SOUND.audioChannels && (() => void update({ audioChannels: DEFAULT_PICTURE_AND_SOUND.audioChannels }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Keep 5.1 and 7.1 surround layouts, or mix down to stereo."
        keywords="audio channels surround 5.1 7.1 stereo downmix speakers headphones"
      >
        <Select
          size="compact"
          value={settings.audioChannels}
          aria-label="Speaker channels"
          onChange={(e) => void update({ audioChannels: e.target.value as MpvAudioChannels })}
          options={[
            { value: 'auto-safe', label: 'Match output device (5.1 / 7.1)' },
            { value: 'stereo', label: 'Force stereo (2.0)' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Receiver bitstream passthrough (HDMI / S/PDIF)"
        level="advanced"
        onReset={settings.audioPassthrough !== DEFAULT_PICTURE_AND_SOUND.audioPassthrough && (() => void update({ audioPassthrough: DEFAULT_PICTURE_AND_SOUND.audioPassthrough }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Send untouched Dolby or DTS bitstreams to an AV receiver or soundbar."
        keywords="audio passthrough bitstream spdif hdmi receiver soundbar dolby atmos truehd dts dtsx eac3 ac3 wasapi exclusive"
        hint="Required for full Dolby Atmos and DTS:X object audio on an AV receiver. While active, your receiver controls the volume instead of CloudStream."
      >
        <Select
          size="compact"
          value={settings.audioPassthrough}
          aria-label="Receiver bitstream passthrough"
          onChange={(e) => void update({ audioPassthrough: e.target.value as MpvAudioPassthrough })}
          options={[
            { value: 'off', label: 'Off (Decode in app)' },
            { value: 'standard', label: 'Standard (AC-3, E-AC-3, DTS)' },
            { value: 'hd', label: 'Full HD (adds TrueHD / Atmos, DTS-HD / DTS:X)' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Deinterlacing"
        level="advanced"
        onReset={settings.deinterlace !== DEFAULT_PICTURE_AND_SOUND.deinterlace && (() => void update({ deinterlace: DEFAULT_PICTURE_AND_SOUND.deinterlace }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Smooth combing lines on interlaced broadcast TV and DVD video."
        keywords="deinterlace interlaced 1080i 576i 480i broadcast dvd combing"
      >
        <Select
          size="compact"
          value={settings.deinterlace}
          aria-label="Deinterlacing"
          onChange={(e) => void update({ deinterlace: e.target.value as MpvDeinterlaceMode })}
          options={[
            { value: 'auto', label: 'Automatic' },
            { value: 'yes', label: 'Always on' },
            { value: 'no', label: 'Off' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Audio ReplayGain"
        level="advanced"
        onReset={settings.replayGain !== DEFAULT_PICTURE_AND_SOUND.replayGain && (() => void update({ replayGain: DEFAULT_PICTURE_AND_SOUND.replayGain }))}
        unavailable={!available && 'Available once the high-performance player is installed.'}
        description="Even out volume differences across music tracks that carry ReplayGain tags."
        keywords="replaygain loudness normalize music flac mp3 volume"
      >
        <Select
          size="compact"
          value={settings.replayGain}
          aria-label="Audio ReplayGain"
          onChange={(e) => void update({ replayGain: e.target.value as MpvReplayGainMode })}
          options={[
            { value: 'no', label: 'Off' },
            { value: 'track', label: 'Per track' },
            { value: 'album', label: 'Per album' },
          ]}
        />
      </SettingRow>
    </SettingFold>
  );
};

/**
 * The player-toolbar button that hands a video to VLC or another player.
 * It is a player button, so it sits with the others; the players it offers
 * are listed under "Other players".
 */
const OpenElsewhereButtonRow: React.FC = () => {
  const [showNativeButton, setShowNativeButton] = useState(false);
  useEffect(() => {
    void window.cloudstream
      ?.getSetting('player_show_native_player_btn', 'false')
      .then((value) => setShowNativeButton(value === 'true'));
  }, []);
  const change = (shown: boolean) => {
    setShowNativeButton(shown);
    void window.cloudstream?.setSetting('player_show_native_player_btn', shown);
  };
  return (
    <SettingRow
      label="Open in another player"
      onReset={showNativeButton && (() => change(false))}
      description="Sends the video to VLC or another player on this computer."
      keywords="button to open in another app native player external vlc"
    >
      <Switch
        checked={showNativeButton}
        onChange={change}
        label="Open in another player button"
      />
    </SettingRow>
  );
};

const OtherPlayersFold: React.FC<{ flash: (msg: string) => void }> = ({ flash }) => {
  const [players, setPlayers] = useState<Array<{ id: string; name: string; path?: string }>>([]);
  const [downloads, setDownloads] = useState<
    Array<{ id: string; name: string; url: string; note: string }>
  >([]);
  const [loading, setLoading] = useState(false);

  const loadPlayers = async (refresh = false) => {
    setLoading(true);
    try {
      const res = await window.cloudstream?.listExternalPlayers?.(refresh);
      setPlayers(res?.players ?? []);
      setDownloads(res?.downloads ?? []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPlayers(false);
  }, []);

  const addCustomPlayer = async () => {
    const res = await window.cloudstream?.addCustomExternalPlayer?.();
    if (!res) return;
    if (res.players) setPlayers(res.players);
    if (!res.ok) flash(res.error ?? 'That program could not be added.');
    else if (!res.cancelled) flash('Player added. It appears wherever you choose another player.');
  };

  const removeCustomPlayer = async (id: string, name: string) => {
    const res = await window.cloudstream?.removeCustomExternalPlayer?.(id);
    if (res?.players) setPlayers(res.players);
    flash(`${name} removed from the list. The program itself is untouched.`);
  };

  return (
    <SettingFold
      label="Other players"
      summary={loading ? 'Looking…' : players.map((player) => player.name).join(', ') || 'None found'}
      description="Players on this computer a video can be sent to."
      keywords="platform native external players vlc mpv iina"
      rows
    >
      <SettingRow
        label="Players on this computer"
        description="These appear when you choose another player."
        note={players.length === 0 ? 'None found yet. Add one by hand if it is installed somewhere unusual.' : undefined}
        keywords="players found detected installed rescan add custom"
        stacked={players.length > 0}
      >
        {players.length > 0 && (
          <ul className="player-chips">
            {players.map((p) => (
              <li
                key={p.id}
                className="player-chip"
                title={p.id.startsWith('custom:') ? `Added by you: ${p.path}` : p.path}
              >
                <span>{p.name}</span>
                {p.id.startsWith('custom:') && (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={X}
                    aria-label={`Remove ${p.name}`}
                    onClick={() => void removeCustomPlayer(p.id, p.name)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {/* For an install detection cannot find: a portable build, an unusual folder. */}
        <Button size="compact" icon={Plus} onClick={() => void addCustomPlayer()} disabled={loading}>
          Add a player…
        </Button>
        <Button
          size="compact"
          variant="ambient"
          icon={RefreshCw}
          onClick={() => {
            void loadPlayers(true);
          }}
          loading={loading}
        >
          {loading ? 'Looking…' : 'Look again'}
        </Button>
      </SettingRow>

      {downloads.length > 0 && (
        <SettingRow
          label="Get a free player"
          description="Free players that play almost anything, including 4K and surround sound."
          keywords="players you can install download vlc"
        >
          {downloads.map((d) => (
            <Button
              key={d.id}
              size="compact"
              icon={ExternalLink}
              title={d.note}
              onClick={() => window.cloudstream?.openExternalLink?.(d.url)}
            >
              Get {d.name}
            </Button>
          ))}
        </SettingRow>
      )}
    </SettingFold>
  );
};
