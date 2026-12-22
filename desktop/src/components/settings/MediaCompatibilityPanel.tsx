import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { Button, Chip, SearchInput } from '../ui';
import type { FormatStatus, FormatSupportReport } from '../../types/media';
import {
  countByStatus,
  detailFor,
  groupEntries,
  reportAsMarkdown,
  STATUS_LABEL,
  STATUS_MEANING,
  STATUS_ORDER,
  statusTone,
} from './mediaCompatibilityModel';

/**
 * Issue #64's checklist, answered by this machine: which containers, codecs,
 * subtitles, protocols, video technologies and protections CloudStream can
 * play here, and what is missing.
 *
 * The answer comes from asking the ffmpeg and mpv the app would use what they
 * can decode (main process, cached until either binary changes) and from the
 * built-in player's own decoder probe. Listed by a tool is not the same as
 * played through CloudStream, and the statuses keep the two apart.
 */
export const MediaCompatibilityPanel: React.FC = () => {
  const [report, setReport] = useState<FormatSupportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<FormatStatus | null>(null);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    try {
      const answer = await window.cloudstream?.getFormatSupport?.({ refresh });
      if (answer?.ok && answer.report) {
        setReport(answer.report);
        setError(null);
      } else {
        setError(answer?.error ?? 'The media tools could not be checked.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const counts = useMemo(() => countByStatus(report?.entries ?? []), [report]);
  const groups = useMemo(() => (report ? groupEntries(report, { status, query }) : []), [report, status, query]);

  const copy = useCallback(async () => {
    if (!report) return;
    await navigator.clipboard.writeText(reportAsMarkdown(report));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }, [report]);

  return (
    <div className="media-compat">
      <div className="media-compat__toolbar">
        <dl className="startup-profile__marks">
          {(report?.tools ?? []).map((tool) => (
            <div key={tool.tool} className={tool.path && tool.complete ? undefined : 'startup-profile__mark--bad'}>
              <dt>{tool.tool}</dt>
              <dd title={tool.path ?? undefined}>
                {tool.path ? (tool.complete ? tool.version ?? 'Found' : 'Did not answer') : 'Not found'}
              </dd>
            </div>
          ))}
        </dl>
        <div className="settings-group__actions">
          <Button variant="ambient" icon={Copy} disabled={!report} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy as Markdown'}
          </Button>
          <Button variant="ambient" icon={RefreshCw} loading={loading} onClick={() => void load(true)}>
            Check again
          </Button>
        </div>
      </div>

      {error ? <p className="settings-note">{error}</p> : null}
      {!report && !error ? <p className="settings-note">Asking ffmpeg and mpv what they can play…</p> : null}

      {report ? (
        <>
          <div className="media-compat__filters" role="group" aria-label="Show formats by status">
            <Chip size="compact" selected={status === null} count={report.entries.length} onClick={() => setStatus(null)}>
              All
            </Chip>
            {STATUS_ORDER.filter((key) => counts[key] > 0).map((key) => (
              <Chip
                key={key}
                size="compact"
                selected={status === key}
                count={counts[key]}
                title={STATUS_MEANING[key]}
                onClick={() => setStatus(status === key ? null : key)}
              >
                {STATUS_LABEL[key]}
              </Chip>
            ))}
            <SearchInput value={query} onChange={setQuery} label="Find a format" variant="compact" className="media-compat__search" />
          </div>

          {groups.length === 0 ? <p className="settings-note">No formats match.</p> : null}
          {groups.map((group) => (
            <section key={group.category} className="media-compat__group">
              <h4 className="startup-profile__heading">{group.label}</h4>
              <ul className="media-compat__list">
                {group.entries.map((entry) => {
                  const detail = detailFor(entry);
                  return (
                    <li key={entry.id} className="media-compat__row">
                      <span className="media-compat__label">
                        {entry.label}
                        {entry.priority ? <span className="media-compat__priority">{entry.priority}</span> : null}
                      </span>
                      <span className={`media-compat__badge media-compat__badge--${statusTone(entry.status)}`} title={STATUS_MEANING[entry.status]}>
                        {STATUS_LABEL[entry.status]}
                      </span>
                      {detail ? <span className="media-compat__detail">{detail}</span> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          <p className="settings-note">
            Ready means the tools here can read it; it has not necessarily been played through CloudStream. Hardware decoding is
            what mpv lists, not a test of this GPU. P0 to P3 is the priority from the compatibility plan.
            {report.cached ? ' This answer was saved earlier; Check again asks the tools afresh.' : ''}
          </p>
        </>
      ) : null}
    </div>
  );
};
