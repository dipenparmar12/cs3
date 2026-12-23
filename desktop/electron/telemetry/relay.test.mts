/**
 * The analytics relay's own tests, run with the app's.
 *
 * They live beside the relay in `tools/telemetry/`, where the runner does not
 * look, so a change to the shared event list could break the relay unseen.
 */
const suite = '../../../tools/telemetry/ga4-relay.test.mjs';
await import(suite);
