/**
 * Pins every formatter to the exact string its call site produced before this
 * module existed.
 *
 *   node --experimental-strip-types src/utils/format.test.mts
 *
 * Six copies of "format a byte count" were consolidated here, and **the six did
 * not agree** — different zero placeholders, different bases, different
 * precision. The whole risk of that consolidation is picking one behaviour and
 * quietly changing what five screens display, so the expectations below were
 * computed from the *old* implementations rather than from what seemed
 * reasonable.
 *
 * Read a surprising expectation as documentation of what shipped, not as an
 * endorsement. `formatDownloadSize(0) === 'Unknown'` while
 * `formatPanelSize(0) === '0 MB'` for the same condition, and that inconsistency
 * is real and preserved. Changing it is a UI decision; this file only makes sure
 * it does not change by accident.
 */
import assert from 'node:assert/strict';
import {
  extractSizeBytes,
  formatBytes,
  formatCompactBytes,
  resolveSourceSize,
  formatDownloadSize,
  formatEta,
  formatEtaDuration,
  formatHistorySize,
  formatInfoFileSize,
  formatSetupSize,
  formatPanelSize,
  formatReleaseSize,
  formatRuntime,
  formatTimecode,
  formatTransferRate,
} from './format.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const KIB = 1024;
const MIB = KIB * 1024;
const GIB = MIB * 1024;

// --- formatBytes: the full ladder (was SourcePicker.formatBytes) ------------

test('formatBytes climbs the unit ladder in binary steps', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(KIB), '1.0 KB');
  assert.equal(formatBytes(MIB), '1.0 MB');
  assert.equal(formatBytes(GIB), '1.0 GB');
  assert.equal(formatBytes(GIB * 1024), '1.0 TB');
});

test('formatBytes drops the decimal once the number is large enough to read', () => {
  // `950 MB` and `1.4 GB` both scan; `950.0 MB` and `1 GB` do not.
  assert.equal(formatBytes(9.5 * MIB), '9.5 MB');
  assert.equal(formatBytes(10 * MIB), '10 MB');
  assert.equal(formatBytes(1.4 * GIB), '1.4 GB');
});

test('formatBytes never shows a fractional byte', () => {
  assert.equal(formatBytes(1), '1 B');
  assert.equal(formatBytes(1023), '1023 B');
});

test('formatBytes stops at TB rather than running off the ladder', () => {
  assert.equal(formatBytes(GIB * 1024 * 5000), '5000 TB');
});

test('formatBytes answers the caller placeholder for nothing', () => {
  assert.equal(formatBytes(0), '—');
  assert.equal(formatBytes(undefined), '—');
  assert.equal(formatBytes(0, 'Unknown'), 'Unknown');
});

// --- formatCompactBytes (was ProvenancePanel.formatSize) --------------------

test('formatCompactBytes covers the extension-archive range', () => {
  assert.equal(formatCompactBytes(0), '0 B');
  assert.equal(formatCompactBytes(900), '900 B');
  assert.equal(formatCompactBytes(2048), '2.0 KB');
  assert.equal(formatCompactBytes(3 * MIB), '3.00 MB');
  // Stops at MB on purpose: no `.cs3` archive reaches a gigabyte.
  assert.equal(formatCompactBytes(2 * GIB), '2048.00 MB');
});

// --- the media-size presets ------------------------------------------------

test('formatDownloadSize matches what the file manager will say', () => {
  // Base 1024, so the number agrees with the OS once the file lands.
  assert.equal(formatDownloadSize(500 * MIB), '500 MB');
  assert.equal(formatDownloadSize(2 * GIB), '2.00 GB');
  assert.equal(formatDownloadSize(1023 * MIB), '1023 MB');
});

test('formatReleaseSize uses SI, because the provider quoted SI', () => {
  /**
   * The one difference here with a user-visible consequence: a release listed
   * as "4.3 GB" on the site it was scraped from must not be redrawn as
   * "4.00 GB", or the viewer comparing the two reads them as different files.
   */
  assert.equal(formatReleaseSize(4.3e9), '4.30 GB');
  assert.equal(formatReleaseSize(700e6), '700 MB');
  assert.equal(formatReleaseSize(1e9), '1.00 GB');
});

test('the two bases genuinely disagree about the same file', () => {
  const fourPointThreeGigabytes = 4.3e9;
  assert.equal(formatReleaseSize(fourPointThreeGigabytes), '4.30 GB');
  assert.equal(formatDownloadSize(fourPointThreeGigabytes), '4.00 GB');
});

test('formatHistorySize carries one more decimal below a gigabyte', () => {
  assert.equal(formatHistorySize(500 * MIB), '500.0 MB');
  assert.equal(formatHistorySize(2 * GIB), '2.00 GB');
});

test('the zero placeholders differ by surface, and that is preserved', () => {
  assert.equal(formatDownloadSize(0), 'Unknown');
  assert.equal(formatPanelSize(0), '0 MB');
  assert.equal(formatReleaseSize(0), '—');
  assert.equal(formatHistorySize(0), 'Unknown size');
  assert.equal(formatHistorySize(undefined), 'Unknown size');
});

test('a negative size is treated as absent rather than rendered', () => {
  assert.equal(formatDownloadSize(-1), 'Unknown');
  assert.equal(formatReleaseSize(-1), '—');
});

// --- transfer rates --------------------------------------------------------

test('formatTransferRate switches to MB/s at one megabyte', () => {
  assert.equal(formatTransferRate(MIB), '1.0 MB/s');
  assert.equal(formatTransferRate(MIB * 12.34), '12.3 MB/s');
  assert.equal(formatTransferRate(500 * KIB), '500 KB/s');
});

test('formatTransferRate answers 0 KB/s for a stalled transfer', () => {
  // Not an em dash and not blank: a download list showing nothing next to a
  // task reads as a rendering bug, where `0 KB/s` reads as a stall.
  assert.equal(formatTransferRate(0), '0 KB/s');
  assert.equal(formatTransferRate(-5), '0 KB/s');
});

test('formatTransferRate honours the SI base the player uses', () => {
  assert.equal(formatTransferRate(1e6, 1000), '1.0 MB/s');
  assert.equal(formatTransferRate(500e3, 1000), '500 KB/s');
});

// --- durations -------------------------------------------------------------

test('formatTimecode drops the hour field below an hour', () => {
  assert.equal(formatTimecode(0), '0:00');
  assert.equal(formatTimecode(9), '0:09');
  assert.equal(formatTimecode(75), '1:15');
  assert.equal(formatTimecode(599), '9:59');
});

test('formatTimecode zero-pads minutes once hours appear', () => {
  assert.equal(formatTimecode(3600), '1:00:00');
  assert.equal(formatTimecode(3661), '1:01:01');
  assert.equal(formatTimecode(7384), '2:03:04');
});

test('formatTimecode survives the NaN duration a video element starts with', () => {
  // `video.duration` is NaN until metadata loads. A timeline reading `NaN:NaN`
  // looks like a crash in the two seconds before the real value arrives.
  assert.equal(formatTimecode(NaN), '0:00');
  assert.equal(formatTimecode(Infinity), '0:00');
  assert.equal(formatTimecode(-10), '0:00');
});

test('formatRuntime reads as prose and omits itself when unknown', () => {
  assert.equal(formatRuntime(45 * 60), '45 min');
  assert.equal(formatRuntime(59 * 60), '59 min');
  // The switch is at exactly an hour, so a feature-length film reads in hours
  // and minutes rather than as a three-digit minute count.
  assert.equal(formatRuntime(60 * 60), '1h 0m');
  assert.equal(formatRuntime(95 * 60), '1h 35m');
  assert.equal(formatRuntime(135 * 60), '2h 15m');
  // null, not a dash: the caller omits the field rather than printing a
  // placeholder into a row that has plenty of real metadata in it.
  assert.equal(formatRuntime(0), null);
  assert.equal(formatRuntime(undefined), null);
});


// --- the two that lived in electron/ ---------------------------------------

/**
 * These are the seventh and eighth byte formatters, and they were missed by the
 * consolidation that found the first six because that pass only looked at
 * `src/`. Their expectations below are computed from the implementations they
 * replace, exactly as the original six were — including the parts that look
 * wrong, because preserving what a shipped surface displays is the point.
 */
test('formatInfoFileSize reproduces the download-info companion exactly', () => {
  const before = (bytes: number): string => {
    if (!bytes || bytes < 0) return '0 MB';
    const gb = bytes / 1e9;
    return gb >= 1 ? `${gb.toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
  };
  for (const bytes of [0, -1, 1, 999, 1_000_000, 999_999_999, 1e9, 4.3e9, 1.5e10]) {
    assert.equal(formatInfoFileSize(bytes), before(bytes), String(bytes));
  }
});

test('formatInfoFileSize and formatDownloadSize still disagree, on purpose', () => {
  /**
   * The companion file uses SI and the download list uses binary, for one film.
   * That divergence is flagged rather than fixed — it is a UI decision, not a
   * refactor — and the two renderings sit side by side here so it stays visible
   * to whoever makes it.
   */
  const film = 4_294_967_296; // exactly 4 GiB
  assert.equal(formatInfoFileSize(film), '4.29 GB');
  assert.equal(formatDownloadSize(film), '4.00 GB');
});

test('formatSetupSize keeps its kilobyte rung', () => {
  const before = (bytes: number): string => {
    if (bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  };
  for (const bytes of [0, -1, 1, 1024, 100_000, 1_048_576, 5_000_000, 1_073_741_824, 5e9]) {
    assert.equal(formatSetupSize(bytes), before(bytes), String(bytes));
  }
  // The rung itself: a first-run installer reading `0.1 MB` where it could read
  // `98 KB` looks stalled exactly when a new user is judging whether this works.
  assert.equal(formatSetupSize(100_000), '98 KB');
});

test('formatEta returns nothing rather than a placeholder', () => {
  // Every caller interpolates this behind a `?` guard, so a placeholder would
  // put "unknown remaining" into the status line for the first seconds of
  // every download, before a rate has been measured.
  assert.equal(formatEta(0), '');
  assert.equal(formatEta(-5), '');
  assert.equal(formatEta(Number.POSITIVE_INFINITY), '');
  assert.equal(formatEta(NaN), '');
  assert.equal(formatEta(45), '45s remaining');
  assert.equal(formatEta(125), '2m 5s remaining');
  assert.equal(formatEta(600), '10m 0s remaining');
  assert.equal(formatEta(1200), '20m 0s remaining');
  assert.equal(formatEta(3600), '1h 0m 0s remaining');
  assert.equal(formatEta(3665), '1h 1m 5s remaining');
});

test('formatEtaDuration formats transfer durations in human-friendly hour/min/seconds', () => {
  assert.equal(formatEtaDuration(0), '');
  assert.equal(formatEtaDuration(-5), '');
  assert.equal(formatEtaDuration(Number.POSITIVE_INFINITY), '');
  assert.equal(formatEtaDuration(NaN), '');
  assert.equal(formatEtaDuration(45), '45s');
  assert.equal(formatEtaDuration(60), '1m 0s');
  assert.equal(formatEtaDuration(125), '2m 5s');
  assert.equal(formatEtaDuration(600), '10m 0s');
  assert.equal(formatEtaDuration(1200), '20m 0s');
  assert.equal(formatEtaDuration(3600), '1h 0m 0s');
  assert.equal(formatEtaDuration(3665), '1h 1m 5s');
  assert.equal(formatEtaDuration(7325), '2h 2m 5s');
});

// --- runner ----------------------------------------------------------------

test('extractSizeBytes reads sizes from titles and URLs without false positives', () => {
  assert.equal(extractSizeBytes('HubCloud [2.03 GB] 1080p'), 2_030_000_000);
  assert.equal(extractSizeBytes('Pixeldrain - 650 MB'), 650_000_000);
  assert.equal(extractSizeBytes('Server 1 (420MiB)'), 420 * 1024 * 1024);
  assert.equal(
    extractSizeBytes('OkRU', 'https://cdn.example/Movie.2026.1080p.1.8GB.mkv'),
    1_800_000_000
  );
  assert.equal(
    extractSizeBytes('Stream', 'https://rr1.googlevideo.com/videoplayback?clen=1456789012&mime=video/mp4'),
    1_456_789_012
  );
  assert.equal(
    extractSizeBytes('Stream', 'https://cdn.example/stream?filesize=750MB'),
    750_000_000
  );
  // Must not false-match hex hashes, bit-depth, or tiny values.
  assert.equal(extractSizeBytes('Movie 10bit x265', 'https://cdn.example/a850mb3f9c/index.m3u8'), 0);
  assert.equal(extractSizeBytes('Clip 128 KB'), 0);
  assert.equal(extractSizeBytes('', ''), 0);

  // resolveSourceSize prefers explicit sizeBytes over extracted fallback.
  assert.equal(resolveSourceSize({ sizeBytes: 5_000_000_000, title: 'Movie [1.5 GB]' }), 5_000_000_000);
  assert.equal(resolveSourceSize({ sizeBytes: 0, title: 'Movie [1.5 GB]' }), 1_500_000_000);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
