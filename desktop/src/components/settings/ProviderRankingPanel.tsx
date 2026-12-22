import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useFlash } from '../../utils/useFlash';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Pin,
  PinOff,
  RotateCcw,
  ShieldOff,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AnalyticsSettings,
  ProviderRecommendation,
  ProviderScore,
  RankingCriterionInfo,
} from '../../types/analytics';
import { InfoHint } from './InfoHint';
import { SettingGroup, SettingMore, SettingRow } from './SettingRow';
import { ConfirmButton } from './ConfirmButton';
import { CommunityRatingsGroup } from './CommunityRatingsGroup';
import { Button, Switch } from '../ui';

/** Rows shown before "Show all": enough to see the order, short enough to scan. */
const LEADERBOARD_PREVIEW = 8;

/**
 * What every provider has actually done, and the score built from it.
 *
 * The screen exists so the ranking is arguable. A system that quietly reorders
 * search results and picks default sources on evidence nobody can see is one
 * users learn to distrust the first time it is wrong — and with hundreds of
 * scrapers of third-party sites it will sometimes be wrong. So every number is
 * shown, every criterion says what it measured and how many observations it
 * has, and a user can override any of it by hand.
 *
 * The privacy controls are here too rather than buried elsewhere, next to the
 * data they govern: what is collected, and the button that erases it.
 */

const BAND_LABELS: Record<string, { label: string; tone: string }> = {
  strong: { label: 'Strong', tone: 'strong' },
  good: { label: 'Good', tone: 'good' },
  unproven: { label: 'Not enough data', tone: 'unproven' },
  weak: { label: 'Weak', tone: 'weak' },
  failing: { label: 'Failing', tone: 'failing' },
};

export const ProviderRankingPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [scores, setScores] = useState<ProviderScore[]>([]);
  /**
   * The ranking's workings (the weighted criteria, each source's breakdown)
   * are no longer behind the technical-details switch. The weights fold under
   * the leaderboard's More options, and a source's breakdown is shown when its
   * row is opened: both are a step someone takes on purpose, which is the
   * disclosure the switch was standing in for. What a viewer acts on (what is
   * collected, the erase button, pin and never-use) is always in view.
   */
  const [showAll, setShowAll] = useState(false);
  const [criteria, setCriteria] = useState<RankingCriterionInfo[]>([]);
  const [settings, setSettings] = useState<AnalyticsSettings | null>(null);
  const [recommendations, setRecommendations] = useState<ProviderRecommendation[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { message: flashMessage, flash: setFlash } = useFlash<string>(4000);

  const load = useCallback(async () => {
    const [board, recs] = await Promise.all([
      window.cloudstream?.getProviderLeaderboard?.(),
      window.cloudstream?.getProviderRecommendations?.(8),
    ]);
    if (board?.ok) {
      setScores(board.scores ?? []);
      setCriteria(board.criteria ?? []);
      if (board.settings) setSettings(board.settings);
    }
    if (recs?.ok) setRecommendations(recs.recommendations ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const say = (message: string) => {
    setFlash(message);
  };

  const updateSettings = async (patch: Partial<AnalyticsSettings>) => {
    const response = await window.cloudstream?.setAnalyticsSettings?.(patch);
    if (response?.ok) setSettings(response.settings);
  };

  const setPreference = async (provider: string, preference: 'preferred' | 'blocked' | null) => {
    await window.cloudstream?.setProviderPreference?.(provider, preference);
    void load();
  };

  /** Measured providers first; the never-used tail is noise at the top. */
  const measured = useMemo(() => scores.filter((score) => score.samples > 0), [scores]);
  const unmeasured = useMemo(() => scores.filter((score) => score.samples === 0), [scores]);

  if (loading) {
    return (
      <div className="ranking__loading">
        <Loader2 size={16} className="spin" /> Reading source scores…
      </div>
    );
  }

  return (
    <div className="ranking">
      {flashMessage && (
        <div className="settings__flash" role="status">
          {flashMessage}
        </div>
      )}

      {/* --- what is collected, and the switch --------------------------- */}
      <SettingGroup
        title="Learn which sources work"
        description="Keeps score of which sources answer quickly and actually play, and puts the good ones first."
        keywords="ranking rank providers score analytics measurements privacy"
      >
        <SettingRow
          label="Keep score of sources"
          description="Only counts: answered, how fast, whether it played. Stays on this computer."
          hint="No titles, no searches and no viewing history are recorded, and nothing is sent anywhere — this file never leaves your machine."
        >
          <Switch
            checked={settings?.enabled ?? true}
            onChange={(checked) => void updateSettings({ enabled: checked })}
            label="Keep score of sources"
          />
        </SettingRow>
        <SettingRow
          label="Put the best sources first"
          description="Uses the scores to order results and choose what plays."
          note={settings?.enabled === false ? 'Needs “Keep score of sources” on.' : undefined}
          hint="Off means the scores are still shown here but nothing acts on them."
        >
          <Switch
            checked={settings?.applyToRanking ?? false}
            disabled={!settings?.enabled}
            onChange={(checked) => void updateSettings({ applyToRanking: checked })}
            label="Put the best sources first"
          />
        </SettingRow>
        <SettingRow
          label="Turn good sources back on"
          level="advanced"
          description="Switches a source you turned off back on once it proves reliable."
          hint={`A source you have switched off is turned back on once it scores ${
            settings?.autoEnableMinScore ?? 70
          } or better over ${
            settings?.autoEnableMinSamples ?? 25
          } recorded outcomes. Nothing is ever switched off automatically.`}
        >
          <>
            <Button
              size="compact"
              variant="ambient"
              icon={Sparkles}
              disabled={!settings?.enabled}
              onClick={async () => {
                const response = await window.cloudstream?.applyProviderAutoEnable?.();
                const count = response?.enabled?.length ?? 0;
                say(
                  count > 0
                    ? `Turned on ${count} source${count === 1 ? '' : 's'}: ${response!.enabled.join(', ')}`
                    : 'No source has proved itself yet.'
                );
                void load();
              }}
            >
              Check now
            </Button>
            <Switch
              checked={settings?.autoEnableProven ?? false}
              disabled={!settings?.enabled}
              onChange={(checked) => void updateSettings({ autoEnableProven: checked })}
              label="Turn good sources back on"
            />
          </>
        </SettingRow>
        <SettingRow
          label="Erase the scores"
          description="Starts counting again from nothing."
          keywords="clear reset delete forget analytics"
        >
          <ConfirmButton
            icon={Trash2}
            question="Erase every source’s score?"
            confirmLabel="Erase"
            onConfirm={async () => {
              await window.cloudstream?.resetProviderAnalytics?.();
              say('Source scores erased.');
              void load();
            }}
          >
            Erase…
          </ConfirmButton>
        </SettingRow>
      </SettingGroup>

      <CommunityRatingsGroup onSay={say} />

      {/* --- recommendations --------------------------------------------- */}
      {recommendations.length > 0 && (
        <SettingGroup
          title="Recommended for you"
          description="Based on what has actually worked for you, not on popularity."
          keywords="recommendations suggested best"
        >
          <ul className="ranking__recs">
            {recommendations.map((rec) => (
              <li key={rec.provider}>
                <div>
                  <strong>{rec.provider}</strong>
                  {rec.extensionName && (
                    <span className="ranking__origin">
                      {rec.repositoryName ? `${rec.repositoryName} ▸ ` : ''}
                      {rec.extensionName}
                    </span>
                  )}
                  <em>{rec.reason}</em>
                </div>
                <span className={`ranking__badge ranking__badge--${BAND_LABELS[rec.band]?.tone}`}>
                  {rec.score}
                </span>
                {!rec.currentlyEnabled && <span className="ranking__off">currently off</span>}
              </li>
            ))}
          </ul>
        </SettingGroup>
      )}

      {/* --- the leaderboard ---------------------------------------------- */}
      <SettingGroup
        title="Every source, ranked"
        description="Open a source to always prefer it, never use it, or forget its score."
        keywords="leaderboard ranking providers pin never use block prefer"
      >
        {measured.length === 0 ? (
          <p className="ranking__note">
            Nothing scored yet. Search and play a few things; scores appear as you go.
          </p>
        ) : (
          <ul className="ranking__list">
            {(showAll ? measured : measured.slice(0, LEADERBOARD_PREVIEW)).map((score) => {
              const open = expanded === score.provider;
              const band = BAND_LABELS[score.band] ?? BAND_LABELS.unproven;
              return (
                <li key={score.provider} className="ranking__row">
                  <button
                    className="ranking__head"
                    onClick={() => setExpanded(open ? null : score.provider)}
                    aria-expanded={open}
                  >
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span className={`ranking__badge ranking__badge--${band.tone}`}>
                      {score.score}
                    </span>
                    <span className="ranking__name">{score.provider}</span>
                    {score.preference === 'preferred' && <Pin size={12} />}
                    {score.preference === 'blocked' && <ShieldOff size={12} />}
                    <span className="ranking__meta">
                      {band.label} · {score.samples} outcome{score.samples === 1 ? '' : 's'}
                    </span>
                  </button>

                  {open && (
                    <div className="ranking__detail">
                      {(score.repositoryName || score.extensionName) && (
                        <p className="ranking__origin">
                          {[score.repositoryName, score.extensionName].filter(Boolean).join(' ▸ ')}
                        </p>
                      )}
                      {score.criteria.length > 0 && (
                        <dl>
                          {score.criteria.map((criterion) => (
                            <React.Fragment key={criterion.id}>
                              <dt>{criterion.label}</dt>
                              <dd>
                                {criterion.score === null
                                  ? '—'
                                  : `${Math.round(criterion.score * 100)}%`}
                                <em>{criterion.detail}</em>
                              </dd>
                            </React.Fragment>
                          ))}
                        </dl>
                      )}
                      <div className="ranking__row-actions">
                        <Button
                          size="compact"
                          variant="ambient"
                          icon={score.preference === 'preferred' ? PinOff : Pin}
                          onClick={() =>
                            void setPreference(
                              score.provider,
                              score.preference === 'preferred' ? null : 'preferred'
                            )
                          }
                        >
                          {score.preference === 'preferred' ? 'Unpin' : 'Always prefer'}
                        </Button>
                        <Button
                          size="compact"
                          variant="ambient"
                          icon={ShieldOff}
                          onClick={() =>
                            void setPreference(
                              score.provider,
                              score.preference === 'blocked' ? null : 'blocked'
                            )
                          }
                        >
                          {score.preference === 'blocked' ? 'Allow again' : 'Never use'}
                        </Button>
                        <Button
                          size="compact"
                          variant="ambient"
                          icon={Trash2}
                          onClick={async () => {
                            await window.cloudstream?.resetProviderAnalytics?.(score.provider);
                            void load();
                          }}
                        >
                          Forget its score
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {measured.length > LEADERBOARD_PREVIEW && (
          <Button
            size="compact"
            variant="ambient"
            className="ranking__show-all"
            aria-expanded={showAll}
            icon={showAll ? ChevronDown : ChevronRight}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? 'Show the top 8 only' : `Show all ${measured.length}`}
          </Button>
        )}

        {unmeasured.length > 0 && (
          <p className="ranking__note">
            {unmeasured.length} more source{unmeasured.length === 1 ? ' has' : 's have'} not been
            used yet. They are searched as normal until there is something to go on.
          </p>
        )}

        {/*
          The weights behind every score. Reachable by anyone who opens More
          options, never shown to someone who did not ask.
        */}
        <SettingMore keywords="criteria weights how score worked out ranking formula">
          <div className="ranking__workings">
            <h4 className="ranking__workings-title">
              How the score is worked out
              <InfoHint label="About how the score is worked out">
                Each criterion contributes in proportion to its weight. A criterion with no data is
                left out of the average rather than counted as zero — a provider you have never
                downloaded from is not ranked below one whose downloads always fail.
              </InfoHint>
            </h4>
            <ul className="ranking__criteria">
              {criteria.map((criterion) => (
                <li key={criterion.id} className={criterion.available ? '' : 'ranking__criterion--soon'}>
                  <div>
                    <strong>{criterion.label}</strong>
                    <em>{criterion.description}</em>
                  </div>
                  {criterion.available ? (
                    <label>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.05}
                        aria-label={`Weight of ${criterion.label}`}
                        value={criterion.weight}
                        onChange={async (event) => {
                          const response = await window.cloudstream?.setRankingWeight?.(
                            criterion.id,
                            parseFloat(event.target.value)
                          );
                          if (response?.ok) setCriteria(response.criteria);
                        }}
                      />
                      <span>{criterion.weight.toFixed(2)}</span>
                    </label>
                  ) : (
                    <span className="ranking__soon">not measured yet</span>
                  )}
                </li>
              ))}
            </ul>
            <Button
              size="compact"
              variant="ambient"
              icon={RotateCcw}
              onClick={async () => {
                const response = await window.cloudstream?.resetRankingWeights?.();
                if (response?.ok) setCriteria(response.criteria);
              }}
            >
              Reset weights
            </Button>
          </div>
        </SettingMore>
      </SettingGroup>
    </div>
  );
};
