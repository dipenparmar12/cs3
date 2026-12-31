import React from 'react';
import { useFlash } from '../utils/useFlash';
import { Check, ClipboardCopy, Download, FileSpreadsheet, FileText } from 'lucide-react';
import type { TorrentResult } from '../types/torrent';
import {
  sourceAddress,
  sourceReportFile,
  toSourceCsv,
  toSourceText,
  type SourceReportOptions,
} from '../utils/sourceExport';
import { Button, Menu } from './ui';

/**
 * Reports cover every result, including folded torrent groups. Keep clipboard
 * actions scoped to the rows the viewer chose to display.
 */
export const SourceExportButton: React.FC<SourceReportOptions & {
  sources: TorrentResult[];
  allSources: TorrentResult[];
  /** One icon, with copying inside the menu. */
  compact?: boolean;
}> = ({ sources, allSources, provenanceFor, sourceStates, heading = 'Sources', mediaContext, compact }) => {
  const { message, flash } = useFlash(2000);

  async function write(text: string) {
    if (!text.trim()) return flash('No links');
    try {
      await navigator.clipboard.writeText(text);
      flash('Copied');
    } catch {
      flash('Copy failed');
    }
  }

  function save(format: 'csv' | 'md') {
    try {
      const file = sourceReportFile(allSources, format, {
        heading: `${heading} (${allSources.length})`, provenanceFor, sourceStates, mediaContext,
      });
      const link = document.createElement('a');
      link.download = file.filename;
      link.href = URL.createObjectURL(new Blob([file.text], { type: file.mime }));
      try {
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(link.href);
      }
    } catch {
      flash('Export failed');
    }
  }

  if (allSources.length === 0) return null;
  const copyCsv = () => void write(toSourceCsv(sources, provenanceFor));

  return (
    <div className="source-export">
      {!compact && (
        <Button
          size="compact"
          variant="ambient"
          icon={message === 'Copied' ? Check : ClipboardCopy}
          disabled={!sources.length}
          className="source-export__main"
          onClick={copyCsv}
          title="Copy visible sources as CSV with provider links"
        >
          <span role="status">{message ?? `Copy ${sources.length}`}</span>
        </Button>
      )}
      <Menu
        label="Export sources"
        trigger={(props) => (
          <Button
            {...props}
            size={compact ? undefined : 'compact'}
            variant="ambient"
            iconOnly
            icon={compact && message === 'Copied' ? Check : Download}
            className={compact ? undefined : 'source-export__more'}
            aria-label="Export sources"
            title="Download all sources as CSV or Markdown, or copy visible sources"
          />
        )}
        items={[
          {
            label: 'Download CSV',
            icon: FileSpreadsheet,
            description: `All ${allSources.length} sources, metadata only`,
            onSelect: () => save('csv'),
          },
          {
            label: 'Download Markdown',
            icon: FileText,
            description: mediaContext
              ? 'Full media info, providers & all sources'
              : 'Same columns in a single table',
            onSelect: () => save('md'),
          },
          ...(compact ? [{
            separatorBefore: true,
            disabled: !sources.length,
            label: `Copy ${sources.length} as CSV`,
            description: 'Visible sources with provider links',
            onSelect: copyCsv,
          }] : []),
          {
            separatorBefore: !compact,
            disabled: !sources.length,
            label: 'Copy as text',
            description: 'Visible sources with link details',
            onSelect: () => void write(toSourceText(sources, provenanceFor, `${heading} (${sources.length})`)),
          },
          {
            disabled: !sources.length,
            label: 'Copy as Markdown',
            icon: FileText,
            description: 'Visible sources as a Markdown table',
            onSelect: () =>
              void write(
                sourceReportFile(sources, 'md', {
                  heading: `${heading} (${sources.length})`, provenanceFor, sourceStates, mediaContext,
                }).text,
              ),
          },
          {
            disabled: !sources.length,
            label: 'Copy links only',
            description: 'Original links may include private tokens',
            onSelect: () => void write(sources.map(sourceAddress).filter(Boolean).join('\n')),
          },
        ]}
      />
    </div>
  );
};
