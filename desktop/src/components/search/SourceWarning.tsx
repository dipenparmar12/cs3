/**
 * The line over the results when sources the search was limited to could not
 * be asked. It offers the fix, follows it, and offers the search again once it
 * is over: results are never swapped under the viewer.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Wrench } from 'lucide-react';
import { sourceFix, useSourceFix } from './sourceFixStore';
import { describeWarning } from './fixSourcesModel';

export const SourceWarning: React.FC<{
  providers: readonly string[];
  indexers: readonly string[];
  onSearchAgain?: () => void;
}> = ({ providers, indexers, onSearchAgain }) => {
  const { run, excluded } = useSourceFix();
  const view = describeWarning(providers, run, excluded);

  if (view.state === 'fixing') {
    return (
      <div className="search-alert search-alert--saved" role="status">
        <Loader2 size={14} className="spin" />
        <span>Fixing sources, {view.done} of {view.total} done. You can go on searching.</span>
      </div>
    );
  }
  if (view.state === 'fixed') {
    return (
      <div className="search-alert search-alert--saved" role="status">
        <CheckCircle2 size={14} />
        <span>
          {view.count === 1 ? '1 source works' : `${view.count} sources work`} again. These results are from before.
          {view.left.length > 0 ? ` ${view.left.length} still can’t be asked.` : ''}
        </span>
        {onSearchAgain ? (
          <button type="button" className="search-alert__action" onClick={onSearchAgain}><RotateCcw size={13} /> Search again</button>
        ) : null}
        {view.left.length > 0 ? (
          <button type="button" className="search-alert__action" onClick={() => sourceFix.open(view.left)}><Wrench size={13} /> See why</button>
        ) : null}
      </div>
    );
  }
  const names = [...(view.state === 'missing' ? view.names : []), ...indexers];
  if (names.length === 0) return null;
  return (
    <div className="search-alert search-alert--warn" role="status">
      <AlertTriangle size={14} />
      <span>{names.length === 1 ? `${names[0]} is` : `${names.length} selected sources are`} turned off or not installed.</span>
      {view.state === 'missing' ? (
        <button type="button" className="search-alert__action" onClick={() => sourceFix.open(view.names)}><Wrench size={13} /> Fix</button>
      ) : null}
    </div>
  );
};
