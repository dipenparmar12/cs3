import React, { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import type { TelemetryConsent } from '../../types/telemetry';
import { needsSharingNotice, sharedKinds, sharingLine } from '../../utils/sharingLine';
import { Button } from '../ui';
import './sharing.css';

/**
 * Says that sharing is on, with the switch in the same line. Showing it once
 * is enough: it notes that the viewer was told. Draws nothing when nothing is
 * shared.
 *
 * In the first-run dialog it stands above the buttons, where it is seen without
 * scrolling. The switch is here and not a link to Settings, because that dialog
 * is left by its own buttons only.
 */
export const SharingLine: React.FC = () => {
  // What was on when the line appeared, so "Share" brings back that and nothing more.
  const [kinds, setKinds] = useState<(keyof TelemetryConsent)[]>([]);
  const [sharing, setSharing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void window.cloudstream?.getTelemetrySettings().then((settings) => {
      const shared = sharedKinds(settings);
      setKinds(shared);
      if (shared.length > 0) void window.cloudstream?.acknowledgeSharing();
    }, () => undefined);
  }, []);

  const api = window.cloudstream;
  if (!api || kinds.length === 0) return null;

  const change = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      for (const kind of kinds) await api.setTelemetryConsent(kind, on);
      setSharing(on);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <p className="sharing-line" role="status">
      {failed
        ? 'That could not be saved. The switches are in Settings → Privacy.'
        : sharing ? sharingLine(kinds) : 'Nothing is shared. You can change this in Settings → Privacy.'}{' '}
      <button type="button" className="link-button" disabled={busy} onClick={() => void change(!sharing)}>
        {sharing ? "Don't share" : 'Share'}
      </button>
    </p>
  );
};

/**
 * The same line, one time, for someone who had the app before sharing started
 * switched on (1.0.3 and older). Updating turns it on, and the first-run dialog
 * is not shown again, so without this nothing would tell them.
 */
export const SharingNotice: React.FC = () => {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api) return;
    void Promise.all([api.getTelemetrySettings(), api.getRegions()]).then(
      ([settings, regions]) => setShown(needsSharingNotice(settings, regions.needsSelection)), () => undefined);
  }, []);

  if (!shown) return null;
  return (
    <div className="first-run">
      <span className="first-run__icon"><Info size={15} aria-hidden /></span>
      <div className="first-run__body"><SharingLine /></div>
      <Button size="compact" onClick={() => setShown(false)}>OK</Button>
    </div>
  );
};
