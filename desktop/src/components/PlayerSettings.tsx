import React, { useEffect, useState } from 'react';
import { useFlash } from '../utils/useFlash';
import { Ban, Download, ExternalLink, Headphones, Layers, Minimize2, Pause, PictureInPicture2, Play, Plus, RefreshCw, Rows3, SkipForward, Volume2, VolumeX, Wand2, Zap, X } from 'lucide-react';
import { useReveal } from '../utils/ExperienceModeContext';
import { isDependencyBusy, stateLabel, useDependencies } from '../utils/useDependencies';
import { SettingFold, SettingGroup, SettingRow } from './settings/SettingRow';
import { AspectRatioMode, PLAYER_CONTROL_LAYOUT_KEY, type PlayerControlLayout } from '../types/player';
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

type FloatingMode = 'mini' | 'floating' | 'pip' | 'background';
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
  { value: 'floating', label: 'Above other apps', icon: <Layers size={18} /> },
  { value: 'pip', label: 'Picture-in-picture', icon: <PictureInPicture2 size={18} /> },
  { value: 'background', label: 'Audio only', icon: <Headphones size={18} /> },
];

export const PlayerSettings: React.FC = () => {
  const technical = useReveal('technical');
  const [showSpeedControl, setShowSpeedControl] = useState(false);
  const [showAspectControl, setShowAspectControl] = useState(false);
  const [showSubtitlesControl, setShowSubtitlesControl] = useState(true);
  const [controlLayout, setControlLayout] = useState<PlayerControlLayout>('overlay');
  const [defaultAspect, setDefaultAspect] = useState<string>(AspectRatioMode.Fit);
  const [defaultSpeed, setDefaultSpeed] = useState<string>('1');
  const { message: statusMessage, flash: setStatusMessage } = useFlash<string>(3000);

  const [floatingMode, setFloatingMode] = useState<FloatingMode>('mini');
  const [backgroundPlayback, setBackgroundPlayback] = useState<BackgroundPlayback>('continue');
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [floatWhenAway, setFloatWhenAway] = useState(true);
  const [wheelAction, setWheelAction] = useState<WheelAction>('volume');
  const [startVolume, setStartVolume] = useState<StartVolume>('last');

  useEffect(() => {
    void window.cloudstream?.getPlayerPreferences().then((stored) => {
      if (!stored?.ok) return;
      setFloatingMode(stored.preferences.floatingMode ?? 'mini');
      setBackgroundPlayback(stored.preferences.backgroundPlayback ?? 'continue');
      setAlwaysOnTop(stored.preferences.alwaysOnTop === true);
      setFloatWhenAway(stored.preferences.floatWhenAway !== false);
      setWheelAction(stored.preferences.wheelAction ?? 'volume');
      setStartVolume(stored.preferences.startVolume === 'muted' ? 'muted' : 'last');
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
    alwaysOnTop?: boolean;
    floatWhenAway?: boolean;
    wheelAction?: WheelAction;
    startVolume?: StartVolume;
  }) => {
    if (patch.floatingMode !== undefined) setFloatingMode(patch.floatingMode);
    if (patch.backgroundPlayback !== undefined) setBackgroundPlayback(patch.backgroundPlayback);
    if (patch.alwaysOnTop !== undefined) setAlwaysOnTop(patch.alwaysOnTop);
    if (patch.floatWhenAway !== undefined) setFloatWhenAway(patch.floatWhenAway);
    if (patch.wheelAction !== undefined) setWheelAction(patch.wheelAction);
    if (patch.startVolume !== undefined) setStartVolume(patch.startVolume);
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
        ]);
        if (active) {
          setShowSpeedControl(speedEnabled === 'true' || customSpeed === 'true');
          setShowAspectControl(resizeEnabled === 'true' || customAspect === 'true');
          setShowSubtitlesControl(subsEnabled !== 'false' && customSubs !== 'false');
          setControlLayout(savedControlLayout === 'dedicated' ? 'dedicated' : 'overlay');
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
        {navigator.userAgent.includes('Windows') && (
          <SettingRow
            label="Open video files with CloudStream"
            description="Adds CloudStream to Windows' list of players and opens Default apps, where you pick the file types. Nothing changes until you do."
            keywords="default player file association open with vlc double click explorer"
          >
            <Button size="compact" onClick={() => void handleChooseAsPlayer()}>Choose in Windows</Button>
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
              <strong>Small window in the app</strong> keeps the video in a corner of CloudStream,
              and floats it above other apps while you are in one (below).{' '}
              <strong>Floating above other apps</strong> pins the whole CloudStream window on top,
              which works for every kind of video.{' '}
              <strong>Picture-in-Picture</strong> is the detached window with the system’s own
              controls; a video playing in the high-performance player or in VLC uses the small
              window instead. <strong>Audio only</strong> hides the picture entirely.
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
                stays in the app; use “Keep CloudStream above other windows” for those.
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
          label="Keep CloudStream above other windows"
          onReset={alwaysOnTop && (() => void saveFloating({ alwaysOnTop: false }))}
          description="Pins the app on top while the player is minimised, until you close the player."
          hint="Works for every kind of video, because it moves the window rather than the picture. It switches itself off when you close the player, so the window never stays pinned by accident."
        >
          <Switch
            checked={alwaysOnTop}
            onChange={(checked) => void saveFloating({ alwaysOnTop: checked })}
            label="Keep CloudStream above other windows"
          />
        </SettingRow>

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
        description="Some videos need a faster player. It opens them in its own window."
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
              <strong>Whenever it can</strong> also takes videos that would play fine in the app,
              so the separate window appears more often. <strong>Never</strong> keeps everything
              in the built-in player.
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

        <OtherPlayersFold flash={flash} />
      </SettingGroup>
    </div>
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
