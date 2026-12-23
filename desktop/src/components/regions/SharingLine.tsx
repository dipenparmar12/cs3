import React, { useEffect, useState } from 'react';
import type { TelemetryConsent } from '../../types/telemetry';
import { sharedKinds, sharingLine } from '../../utils/sharingLine';

/**
 * Says on first start that sharing is on, with the switch in the same line.
 *
 * The switch is here and not a link to Settings, because the first-run dialog
 * is left by its own two buttons only. It stands above those buttons, where it
 * is seen without scrolling. Draws nothing when nothing is shared.
 */
export const SharingLine: React.FC = () => {
  // What was on when the line appeared, so "Share" brings back that and nothing more.
  const [kinds, setKinds] = useState<(keyof TelemetryConsent)[]>([]);
  const [sharing, setSharing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void window.cloudstream?.getTelemetrySettings().then((settings) => setKinds(sharedKinds(settings)), () => undefined);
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
    <p className="region-onboarding__sharing" role="status">
      {failed
        ? 'That could not be saved. The switches are in Settings → Privacy.'
        : sharing ? sharingLine(kinds) : 'Nothing is shared. You can change this in Settings → Privacy.'}{' '}
      <button type="button" className="link-button" disabled={busy} onClick={() => void change(!sharing)}>
        {sharing ? "Don't share" : 'Share'}
      </button>
    </p>
  );
};
