import { telemetryConsentKeys, type TelemetryConsent, type TelemetrySettings } from '../types/telemetry.ts';

type Kind = keyof TelemetryConsent;

const names: Record<Kind, string> = {
  usage: 'anonymous usage', errors: 'crash reports', performance: 'timings',
};
const order: Kind[] = ['usage', 'errors', 'performance'];

/** What this build sends now: allowed by the viewer, and with somewhere to go. */
export function sharedKinds({ consent, available }: TelemetrySettings): Kind[] {
  return telemetryConsentKeys.filter((kind) => consent[kind] && available[kind]);
}

/** Whether the line is owed outside the first-run dialog, which has it already. */
export function needsSharingNotice(settings: TelemetrySettings, firstRun: boolean): boolean {
  return !firstRun && !settings.told && sharedKinds(settings).length > 0;
}

/** Names everything that is shared, so a line about usage cannot hide that crash reports go too. */
export function sharingLine(kinds: readonly Kind[]): string {
  const shared = order.filter((kind) => kinds.includes(kind)).map((kind) => names[kind]);
  const last = shared.pop();
  return `CloudStream shares ${shared.length ? `${shared.join(', ')} and ` : ''}${last}, never titles, searches or links.`;
}
