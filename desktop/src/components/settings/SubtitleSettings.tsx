import React, { useEffect, useState } from 'react';
import { Type } from 'lucide-react';
import { SettingGroup, SettingRow } from './SettingRow';
import { Button, Select, Switch } from '../ui';
import {
  DEFAULT_SUBTITLE_STYLE,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_COLORS,
  SUBTITLE_SCALES,
  subtitleCssVariables,
  type SubtitleBackground,
  type SubtitleStyle,
} from '../../utils/subtitleStyle';

/**
 * How subtitles look, with a preview that shows it.
 *
 * The preview is not decoration. Every one of these settings is judged against
 * a moving picture, and the only honest way to choose an outline over a box is
 * to see both over something bright — which is why the sample sits on a light
 * gradient rather than on the panel's own dark surface. Choosing blind and then
 * finding out mid-film is the experience this replaces.
 *
 * Writes are immediate rather than behind an Apply button: there is nothing to
 * validate, every change is reversible, and a player already open picks the new
 * values up the next time it reads preferences.
 */
export const SubtitleSettings: React.FC = () => {
  const [style, setStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await window.cloudstream?.getPlayerPreferences();
      if (cancelled || !stored?.ok) {
        setLoaded(true);
        return;
      }
      const p = stored.preferences;
      setStyle({
        scale: p.subtitleScale ?? DEFAULT_SUBTITLE_STYLE.scale,
        color: p.subtitleColor ?? DEFAULT_SUBTITLE_STYLE.color,
        background: p.subtitleBackground ?? DEFAULT_SUBTITLE_STYLE.background,
        weight: p.subtitleWeight ?? DEFAULT_SUBTITLE_STYLE.weight,
        position: p.subtitlePosition ?? DEFAULT_SUBTITLE_STYLE.position,
      });
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Applied locally first so the preview never lags the click. */
  const update = (patch: Partial<SubtitleStyle>) => {
    const next = { ...style, ...patch };
    setStyle(next);
    void window.cloudstream?.setPlayerPreferences({
      subtitleScale: next.scale,
      subtitleColor: next.color,
      subtitleBackground: next.background,
      subtitleWeight: next.weight,
      subtitlePosition: next.position,
    });
  };

  const vars = subtitleCssVariables(style);

  return (
    <SettingGroup
      title="How subtitles look"
      icon={<Type size={16} />}
      keywords="subtitle appearance captions style"
    >
      <SettingRow
        label="Preview"
        hint="Shown over a bright picture on purpose. Subtitles are hardest to read over snow, a white wall or light credits, so that is the case worth judging a setting against."
        stacked
      >
        <div className="sub-preview" style={vars as React.CSSProperties}>
          <span className="sub-preview__cue">
            They're not going to make it. We should go back.
          </span>
        </div>
      </SettingRow>

      <SettingRow label="Size" keywords="subtitle size scale bigger smaller">
        <div className="settings__slider">
          <input
            type="range"
            min={0.5}
            max={2.5}
            step={0.05}
            value={style.scale}
            disabled={!loaded}
            onChange={(event) => update({ scale: Number(event.target.value) })}
            aria-label="Subtitle size"
            list="subtitle-size-marks"
          />
          {/* The common sizes, as tick marks on the slider rather than a row of buttons. */}
          <datalist id="subtitle-size-marks">
            {SUBTITLE_SCALES.map((scale) => (
              <option key={scale} value={scale} label={`${Math.round(scale * 100)}%`} />
            ))}
          </datalist>
          <span className="settings__slider-value">{Math.round(style.scale * 100)}%</span>
        </div>
      </SettingRow>

      <SettingRow label="Colour" keywords="subtitle colour color">
        <div className="sub-choices">
          {SUBTITLE_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`sub-swatch${style.color === option.value ? ' sub-swatch--on' : ''}`}
              style={{ background: option.value }}
              disabled={!loaded}
              title={option.label}
              aria-label={option.label}
              aria-pressed={style.color === option.value}
              onClick={() => update({ color: option.value })}
            />
          ))}
        </div>
      </SettingRow>

      <SettingRow
        label="Background"
        description={SUBTITLE_BACKGROUNDS.find((b) => b.value === style.background)?.hint}
        keywords="subtitle background outline shadow box"
      >
        <Select
          size="compact"
          value={style.background}
          disabled={!loaded}
          aria-label="Subtitle background"
          onChange={(event) => update({ background: event.target.value as SubtitleBackground })}
          options={SUBTITLE_BACKGROUNDS.map((option) => ({ value: option.value, label: option.label }))}
        />
      </SettingRow>

      <SettingRow
        label="Bold"
        description="Thicker letters are easier to read on blurry videos."
        hint="Heavier strokes survive compression artefacts better on low-bitrate releases."
      >
        <Switch
          checked={style.weight === 'bold'}
          disabled={!loaded}
          onChange={(checked) => update({ weight: checked ? 'bold' : 'normal' })}
          label="Bold subtitles"
        />
      </SettingRow>

      <SettingRow
        label="Raise from bottom"
        description="Lifts subtitles clear of text that is part of the picture."
        hint="Burned-in text is common on exactly the releases where an external subtitle is most wanted."
      >
        <div className="settings__slider">
          <input
            type="range"
            min={0}
            max={40}
            step={5}
            value={style.position}
            disabled={!loaded}
            onChange={(event) => update({ position: Number(event.target.value) })}
            aria-label="Raise subtitles from the bottom"
          />
          <span className="settings__slider-value">
            {style.position === 0 ? 'Off' : `${style.position}%`}
          </span>
        </div>
      </SettingRow>

      <SettingRow label="Start over" description="Puts every subtitle setting back to how it came." keywords="reset defaults">
        <Button size="compact" disabled={!loaded} onClick={() => update(DEFAULT_SUBTITLE_STYLE)}>
          Reset
        </Button>
      </SettingRow>
    </SettingGroup>
  );
};
