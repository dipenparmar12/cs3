/**
 * The tests of the analytics relay and of the report that reads its figures,
 * run with the app's.
 *
 * They live in `tools/telemetry/`, where the runner does not look, so a change
 * to the shared event list could break either unseen.
 */
for (const suite of ['ga4-relay', 'report']) await import(`../../../tools/telemetry/${suite}.test.mjs`);
