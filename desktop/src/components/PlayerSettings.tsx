import React, { useEffect, useState } from 'react';
import { useFlash } from '../utils/useFlash';
import { Tv, Play, Cpu, Download, ExternalLink, PictureInPicture2, Plus, RefreshCw, X } from 'lucide-react';
import { SettingGroup, SettingRow } from './settings/SettingRow';
import { AspectRatioMode, PLAYER_CONTROL_LAYOUT_KEY, type PlayerControlLayout } from '../types/player';
import { Button, Select, Switch } from './ui';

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

/**
 * Plain-language names for the stored values.
 *
 * The stored keys are the engineering words (`pip`, `background`) because they
 * are what the code branches on; nothing a viewer reads should be one of them.
 * The menu is built from this table, so the two cannot drift apart.
 */
const FLOATING_LABELS: Record<FloatingMode, string> = {
  mini: 'Small window in the app',
  floating: 'Floating above other apps',
  pip: 'Picture-in-Picture window',
  background: 'Audio only',
};

export const PlayerSettings: React.FC = () => {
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

  useEffect(() => {
    void window.cloudstream?.getPlayerPreferences().then((stored) => {
      if (!stored?.ok) return;
      setFloatingMode(stored.preferences.floatingMode ?? 'mini');
      setBackgroundPlayback(stored.preferences.backgroundPlayback ?? 'continue');
      setAlwaysOnTop(stored.preferences.alwaysOnTop === true);
      setFloatWhenAway(stored.preferences.floatWhenAway !== false);
      setWheelAction(stored.preferences.wheelAction ?? 'volume');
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
  }) => {
    if (patch.floatingMode !== undefined) setFloatingMode(patch.floatingMode);
    if (patch.backgroundPlayback !== undefined) setBackgroundPlayback(patch.backgroundPlayback);
    if (patch.alwaysOnTop !== undefined) setAlwaysOnTop(patch.alwaysOnTop);
    if (patch.floatWhenAway !== undefined) setFloatWhenAway(patch.floatWhenAway);
    if (patch.wheelAction !== undefined) setWheelAction(patch.wheelAction);
    await window.cloudstream?.setPlayerPreferences(patch);
    setStatusMessage('Saved.');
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
  const [installingNative, setInstallingNative] = useState(false);
  const [nativeProgress, setNativeProgress] = useState<string | null>(null);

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
  }, []);

  const handleChangeNativePolicy = async (policy: NativePolicy) => {
    setNativePolicy(policy);
    await window.cloudstream?.setNativeEnginePolicy(policy);
    flash(
      policy === 'off'
        ? 'The native engine is off: everything plays in the built-in player.'
        : policy === 'aggressive'
          ? 'The native engine will take every stream the browser cannot play.'
          : 'The native engine will take the streams the built-in player handles badly.'
    );
  };

  const handleInstallNative = async () => {
    setInstallingNative(true);
    setNativeProgress('Starting…');
    /**
     * Progress arrives on the shared binary channel, so it is filtered by
     * component: the ffmpeg install can be running at the same time from the
     * components screen, and showing its percentage here would be a lie.
     */
    const stop = window.cloudstream?.onBinarySetupProgress?.((update) => {
      if (update.component === 'mpv') setNativeProgress(update.status);
    });
    try {
      const result = await window.cloudstream?.setupMpv();
      if (result?.ok) {
        setNativeAvailable(true);
        setNativeVersion(result.status?.version ?? null);
        setNativeDecoders(result.status?.hardwareDecoders ?? []);
        flash('The native playback engine is installed and ready.');
      } else {
        flash(result?.error ?? 'The native playback engine could not be installed.');
      }
    } finally {
      stop?.();
      setInstallingNative(false);
      setNativeProgress(null);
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
    flash(enabled ? 'Playback speed control enabled in player.' : 'Playback speed control hidden.');
  };

  const handleToggleAspect = async (enabled: boolean) => {
    setShowAspectControl(enabled);
    if (window.cloudstream) {
      await Promise.all([
        window.cloudstream.setSetting('player_resize_enabled_key', enabled),
        window.cloudstream.setSetting('player_show_aspect_ratio', enabled),
      ]);
    }
    flash(enabled ? 'Display settings control enabled in player.' : 'Display settings control hidden.');
  };

  const handleToggleSubtitles = async (enabled: boolean) => {
    setShowSubtitlesControl(enabled);
    if (window.cloudstream) {
      await Promise.all([
        window.cloudstream.setSetting('player_subtitles_enabled_key', enabled),
        window.cloudstream.setSetting('player_show_subtitles', enabled),
      ]);
    }
    flash(enabled ? 'Subtitles control enabled in player.' : 'Subtitles control hidden from player.');
  };

  const handleChangeDefaultAspect = async (val: string) => {
    setDefaultAspect(val);
    await window.cloudstream?.setSetting('default_aspect_ratio', val);
    flash(`Default video scaling set to ${val}.`);
  };

  const handleChangeDefaultSpeed = async (val: string) => {
    setDefaultSpeed(val);
    await window.cloudstream?.setSetting('default_playback_speed', val);
    flash(`Default playback speed set to ${val}×.`);
  };

  return (
    <div className="player-settings">
      {statusMessage && <div className="settings__flash">{statusMessage}</div>}

      <SettingGroup title="While you do other things" icon={<PictureInPicture2 size={16} />}>
        <SettingRow
          label="When you minimise the player"
          description="Where the video goes when you shrink the player to do something else."
          hint={
            <>
              <strong>Small window in the app</strong> keeps the film in a corner of CloudStream,
              and floats it above other apps while you are in one (below).{' '}
              <strong>Floating above other apps</strong> pins the whole CloudStream window on top,
              which works for every kind of stream including 4K files played by the native engine.{' '}
              <strong>Picture-in-Picture</strong> is the browser-style detached window with the
              system's own controls; it is only available for streams playing inside the app, so a
              file handed to the native engine or to VLC falls back to the small window.{' '}
              <strong>Audio only</strong> hides the picture entirely.
            </>
          }
        >
          <Select
            size="compact"
            value={floatingMode}
            onChange={(e) => void saveFloating({ floatingMode: e.target.value as FloatingMode })}
            aria-label="When you minimise the player"
            options={(Object.keys(FLOATING_LABELS) as FloatingMode[]).map((value) => ({
              value,
              label: FLOATING_LABELS[value],
            }))}
          />
        </SettingRow>

        {floatingMode === 'mini' && (
          <SettingRow
            label="Float above other apps while you are away"
            description="Keeps the small window in view when you switch to another app."
            hint={
              <>
                While the small window is playing, switching to another app moves the film into a
                floating window above it, and coming back to CloudStream puts it in the corner again.
                A film the native engine is playing stays in the app; keep CloudStream above other
                windows for those.
              </>
            }
          >
            <Switch
              checked={floatWhenAway}
              onChange={(checked) => void saveFloating({ floatWhenAway: checked })}
              label="Float above other apps while you are away"
              stateLabel={floatWhenAway ? 'Enabled' : 'Disabled'}
            />
          </SettingRow>
        )}

        <SettingRow
          label="Keep CloudStream above other windows"
          description="Pins the app on top while the player is minimised, until you close it."
          hint={
            <>
              Applies while the player is minimised, and is switched off again the moment you close
              it — a window that stayed pinned after the film ended would be very hard to work out
              how to un-pin. This is the only option that works for every stream, because it changes
              where the window sits rather than moving the picture anywhere.
            </>
          }
        >
          <Switch
            checked={alwaysOnTop}
            onChange={(checked) => void saveFloating({ alwaysOnTop: checked })}
            label="Keep the window on top"
            stateLabel={alwaysOnTop ? 'Enabled' : 'Disabled'}
          />
        </SettingRow>

        <SettingRow
          label="When the picture is hidden"
          description="Keep playing, play sound only, or pause until you come back."
          hint={
            <>
              <strong>Keep playing</strong> is what happens today.{' '}
              <strong>Audio only</strong> additionally stops the video being decoded when the
              native engine is playing, which is real work saved on a 4K file; for streams playing
              inside the app there is nothing extra to stop, so it behaves the same as keep
              playing. <strong>Pause</strong> stops the film and starts it again when you come
              back — but only if it was CloudStream that paused it, so a film you paused yourself
              stays paused.
            </>
          }
        >
          <Select
            size="compact"
            value={backgroundPlayback}
            onChange={(e) =>
              void saveFloating({ backgroundPlayback: e.target.value as BackgroundPlayback })
            }
            aria-label="When the picture is hidden"
            options={[
              { value: 'continue', label: 'Keep playing' },
              { value: 'audio-only', label: 'Sound only' },
              { value: 'pause', label: 'Pause until I come back' },
            ]}
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup
        title="Player buttons"
        icon={<Tv size={16} />}
        description="Extra buttons to show under the video. Fewer buttons keep the player tidy."
        keywords="optional player controls toolbar"
      >
        <SettingRow
          label="Subtitles"
          description="Pick, search for and sync subtitles."
          keywords="subtitles selector"
          hint={
            <>
              Adds a subtitle search and selector button to the bottom toolbar in the video player.
              Enabled by default; can be disabled to keep player controls clean and uncluttered.
            </>
          }
        >
          <Switch
            checked={showSubtitlesControl}
            onChange={(checked) => handleToggleSubtitles(checked)}
            label="Toggle subtitles control"
            stateLabel={showSubtitlesControl ? 'Enabled' : 'Disabled'}
          />
        </SettingRow>

        <SettingRow
          label="Picture and layout"
          description="Change how the picture fits and where the controls sit."
          keywords="display settings menu aspect ratio scaling"
          hint={
            <>
              Shows video scaling and control layout in the player toolbar
              in the video player. Disabled by default to keep player controls clean and uncluttered.
            </>
          }
        >
          <Switch
            checked={showAspectControl}
            onChange={(checked) => handleToggleAspect(checked)}
            label="Toggle display settings control"
            stateLabel={showAspectControl ? 'Enabled' : 'Disabled'}
          />
        </SettingRow>

        <SettingRow
          label="Playback speed"
          description="Watch slower or faster, from 0.5× to 2×."
          keywords="playback speed selector"
          hint={
            <>
              Adds a playback speed menu (0.5× to 2×) to the bottom toolbar in the video player.
              Disabled by default to keep player controls clean and uncluttered.
            </>
          }
        >
          <Switch
            checked={showSpeedControl}
            onChange={(checked) => handleToggleSpeed(checked)}
            label="Toggle playback speed control"
            stateLabel={showSpeedControl ? 'Enabled' : 'Disabled'}
          />
        </SettingRow>

        <SettingRow
          label="Scrolling over the video"
          description="What the mouse wheel does while the pointer is on the picture."
          keywords="mouse wheel scroll action volume seek"
          hint={
            <>
              Choose what scrolling up or down on the video player does. By default, scrolling
              up or down adjusts the volume (+/-5%). You can configure it to seek backward or forward
              along the playback timeline instead.
            </>
          }
        >
          <Select
            size="compact"
            value={wheelAction}
            onChange={(e) => void saveFloating({ wheelAction: e.target.value as WheelAction })}
            aria-label="Scrolling over the video"
            options={[
              { value: 'volume', label: 'Changes the volume' },
              { value: 'seek', label: 'Skips back and forward' },
            ]}
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="High-performance engine" icon={<Cpu size={16} />} level="advanced">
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
         */}
        <SettingRow
          label="High-performance video engine"
          level="advanced"
          note={
            nativeAvailable === null
              ? 'Checking…'
              : nativeAvailable
                ? nativeVersion ?? 'Installed'
                : 'Not installed'
          }
          hint={
            <>
              Streams the browser cannot decode — 4K and HEVC, 10-bit, HDR, VC-1, MPEG-2,
              DTS-HD and TrueHD — are otherwise re-encoded by FFmpeg, which costs a whole
              CPU core, drops HDR and flattens surround sound to stereo. The native engine
              (mpv) decodes them on the GPU untouched instead, in its own window, driven by
              the controls in the player.
              <br />
              <br />
              <strong>Automatic</strong> hands over what the built-in player would have
              re-encoded or downmixed: 4K, HEVC, 10-bit and HDR video, and any soundtrack with
              more than two channels — which is most 1080p WEB-DL releases, where E-AC-3 5.1
              would otherwise be flattened to stereo.
              <br />
              <strong>Always</strong> also hands over the cases that lose nothing, such as a
              stereo container remux, at the cost of leaving the in-app window more often.
              <br />
              <strong>Never</strong> keeps everything in the built-in player and its FFmpeg
              conversion path, exactly as before this engine existed.
            </>
          }
        >
          <Select
            size="compact"
            value={nativePolicy}
            onChange={(event) => handleChangeNativePolicy(event.target.value as NativePolicy)}
            aria-label="Native engine policy"
            disabled={nativeAvailable === false}
            options={[
              { value: 'auto', label: 'Automatic (recommended)' },
              { value: 'aggressive', label: 'Always, when the browser cannot play it' },
              { value: 'off', label: 'Never' },
            ]}
          />
        </SettingRow>

        {nativeAvailable === false && (
          <SettingRow
            label="Install the high-performance engine"
          level="advanced"
            note={nativeProgress ?? '~32 MB download'}
            hint={
              <>
                Fetches a portable build of mpv into this app's own folder. Nothing is
                installed system-wide and no existing mpv configuration is used or changed.
                This is deliberately not part of "install all components": someone who only
                watches H.264 web releases never needs it.
              </>
            }
          >
            <Button
              size="compact"
              icon={Download}
              loading={installingNative}
              onClick={handleInstallNative}
              disabled={installingNative}
            >
              {installingNative ? 'Installing…' : 'Install'}
            </Button>
          </SettingRow>
        )}

        {nativeAvailable && nativeDecoders.length > 0 && (
          <SettingRow
            label="Graphics-card decoding"
          level="advanced"
            hint={
              <>
                What this build can offer, as reported by mpv. Which one is actually used is
                chosen per stream and shown in the player while it is running — a decoder
                that fails to open falls back to software silently, so the two are not the
                same claim.
              </>
            }
          >
            <span className="setting-row__note">{nativeDecoders.join(', ')}</span>
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup title="When a video starts" icon={<Play size={16} />} keywords="playback defaults">
        <SettingRow
          label="Picture fit"
          description="How the picture fills the player."
          keywords="default video scaling aspect ratio"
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
          label="Controls"
          description="Over the picture, or in their own bars above and below it."
          keywords="player control layout overlay dedicated"
        >
          <Select
            size="compact"
            aria-label="Controls"
            value={controlLayout}
            onChange={(event) => {
              const layout = event.target.value === 'dedicated' ? 'dedicated' : 'overlay';
              setControlLayout(layout);
              void window.cloudstream?.setSetting(PLAYER_CONTROL_LAYOUT_KEY, layout);
            }}
            options={[
              { value: 'overlay', label: 'Over the picture' },
              { value: 'dedicated', label: 'In their own bars' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Playback speed"
          description="The speed every video starts at."
          keywords="default playback speed"
        >
          <Select
            size="compact"
            value={defaultSpeed}
            onChange={(e) => handleChangeDefaultSpeed(e.target.value)}
            aria-label="Playback speed"
            options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => ({
              value: String(speed),
              label: speed === 1 ? 'Normal (1×)' : `${speed}×`,
            }))}
          />
        </SettingRow>
      </SettingGroup>

      <NativePlayerSettingsGroup flash={flash} />
    </div>
  );
};

const NativePlayerSettingsGroup: React.FC<{ flash: (msg: string) => void }> = ({ flash }) => {
  const [players, setPlayers] = useState<Array<{ id: string; name: string; path?: string }>>([]);
  const [downloads, setDownloads] = useState<
    Array<{ id: string; name: string; url: string; note: string }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [showNativeButton, setShowNativeButton] = useState(true);

  const loadPlayers = async (refresh = false) => {
    setLoading(true);
    try {
      const res = await window.cloudstream?.listExternalPlayers?.(refresh);
      setPlayers(res?.players ?? []);
      setDownloads(res?.downloads ?? []);
      const btnEnabled = await window.cloudstream?.getSetting('player_show_native_player_btn', 'true');
      setShowNativeButton(btnEnabled !== 'false');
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

  const handleToggleNativeButton = async (enabled: boolean) => {
    setShowNativeButton(enabled);
    await window.cloudstream?.setSetting('player_show_native_player_btn', enabled);
    flash(
      enabled
        ? 'Native Player button enabled in player toolbar.'
        : 'Native Player button hidden from player toolbar.'
    );
  };

  return (
    <SettingGroup
      title="Other players"
      icon={<ExternalLink size={16} />}
      description="Send a video to VLC or another player installed on this computer."
      keywords="platform native external players vlc mpv iina"
    >
      <SettingRow
        label="“Open in another player” button"
        description="Adds the button to the player’s controls."
        keywords="button to open in another app native player"
        hint={
          <>
            Shows a quick one-click button in the player controls to launch streams into platform native
            players (VLC, mpv, IINA, or OS Default). Recommended for 4K 10-bit HEVC, DTS:X, and TrueHD.
          </>
        }
      >
        <Switch
          checked={showNativeButton}
          onChange={(checked) => handleToggleNativeButton(checked)}
          label="Toggle native player button"
          stateLabel={showNativeButton ? 'Enabled' : 'Disabled'}
        />
      </SettingRow>

      <SettingRow
        label="Players on this computer"
        description={
          players.length === 0
            ? 'None found yet. Add one by hand if it is installed somewhere unusual.'
            : 'These appear when you choose another player.'
        }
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
            flash('Looked for players again.');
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
    </SettingGroup>
  );
};
