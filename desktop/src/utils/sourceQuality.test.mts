import assert from 'node:assert/strict';
import {
  declaredResolution, describeQuality, fileNameIn, judgeQuality, keptResolution, pictureResolution,
  rejudged, rejudgedStored, resolutionOf, sharedNames, statedResolution,
} from './sourceQuality.ts';
import { extractSizeBytes } from './format.ts';
import { measuredMedia } from '../components/player/measuredMedia.ts';
import type { StoredSource } from '../types/library.ts';
import type { TorrentResult } from '../types/torrent.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('400 is the extension library saying "unknown", never a quality', () => {
  assert.equal(declaredResolution(400), 0);
  assert.deepEqual(judgeQuality({ name: 'HubCloud', declared: 400 }), { resolution: 0 });
  // The reported link: the title says 1080p, the list said 400p, 1080p played.
  assert.deepEqual(judgeQuality({ name: 'HubCloud [FSL Server] Film.2024.1080p.WEB-DL.x265.mkv [1.97 GB]', declared: 400 }),
    { resolution: 1080, basis: 'name' });
  assert.equal(describeQuality({ title: 'HubCloud', parsed: { resolution: 0 }, qualityBasis: 'none' }).label, '');
});

test('a picture is named by its step, however it is cropped', () => {
  const steps: Array<[number, number, number]> = [
    [1920, 1080, 1080], [1920, 800, 1080], [1916, 796, 1080], [1440, 1080, 1080], [1280, 534, 720], [1280, 720, 720],
    [3840, 1600, 2160], [4096, 2160, 2160], [2048, 858, 1080], [854, 356, 480], [720, 576, 576], [720, 480, 480],
    [640, 360, 360], [1080, 1920, 1080], [7680, 4320, 4320], [0, 0, 0], [16, 16, 0],
  ];
  for (const [w, h, step] of steps) assert.equal(pictureResolution(w, h), step, `${w}×${h}`);
});

test('a provider number is a step, a picture height, a width, or nothing', () => {
  const numbers: Array<[number | string, number]> = [
    [1080, 1080], [2160, 2160], [480, 480], [576, 576], [540, 540], [144, 144],
    [800, 1080], [816, 1080], [1081, 1080], [1088, 1080], [534, 720], [544, 720], [721, 720], [692, 720], [1600, 2160],
    [1920, 1080], [3840, 2160], [1280, 720], [404, 480], [0, 0], [-1, 0], [1, 0], [99, 0], ['1080', 1080], [NaN, 0], [999999, 0],
  ];
  for (const [number, step] of numbers) assert.equal(declaredResolution(number), step, String(number));
});

test('what a name states', () => {
  const stated: Array<[string, number]> = [
    ['Film 2024 1080p WEB-DL', 1080], ['Hindi1080p', 1080], ['1080p60', 1080], ['Film.1080i.HDTV', 1080], ['VCloud [720p]', 720],
    ['Film_2160p_HDR', 2160], ['Film 4K HDR', 2160], ['Film UHD', 2160], ['Full HD', 1080], ['1920x800 x264', 1080], ['Server [1080]', 1080],
    ['Film 1080 BluRay', 1080], ['Film 720 WEBRip', 720], ['Film 576p', 576],
    // A film made from a 4K disc or scan is what its number says.
    ['Film.1080p.UHD.BluRay.x265', 1080], ['Film 1080p 4K Remaster', 1080], ['Film 4K Remastered BluRay', 0], ['4K HDHub Server 2', 0],
    // No statement, or two.
    ['HD', 0], ['Film HD Rip', 0], ['SD', 0], ['Nosferatu 1920', 0], ['Server 720', 0], ['Area 480', 0], ['1080 MB', 0], ['1080 kbps', 0],
    ['Pack 720p + 1080p', 0], ['S01E10 80p', 0], ['', 0],
  ];
  for (const [text, step] of stated) assert.equal(statedResolution(text), step, text);
});

test('the name, then the file, then the provider, then the rest of the address', () => {
  assert.deepEqual(judgeQuality({ name: 'Server 1', declared: 720 }), { resolution: 720, basis: 'provider' });
  assert.deepEqual(judgeQuality({ name: 'Server 1', declared: 400, url: 'https://x.example/f/Film.2024.720p.mkv?t=1' }), { resolution: 720, basis: 'file' });
  assert.deepEqual(judgeQuality({ name: 'Server 1', declared: 400, url: 'https://x.example/hls/abc/480/index.m3u8' }), { resolution: 480, basis: 'address' });
  assert.deepEqual(judgeQuality({ name: 'Server 1', url: 'https://x.example/play?id=1080&quality=720' }), { resolution: 720, basis: 'address' });
  assert.deepEqual(judgeQuality({ name: 'Server 1', url: 'https://x.example/v.m3u8?id=1080' }), { resolution: 0 });
  assert.deepEqual(judgeQuality({ name: 'x', url: 'https://x.example/q1080pAbC/a8c720p3/v' }), { resolution: 0 });
});

test('evidence that disagrees is said to, and a tie is settled by the number', () => {
  const link = judgeQuality({ name: 'Film 1080p', declared: 720 });
  assert.deepEqual(link, { resolution: 1080, basis: 'name', disputed: { resolution: 720, basis: 'provider' } });
  const shown = describeQuality({ title: 'Film 1080p', parsed: { resolution: 1080 }, qualityBasis: 'name', qualityDisputed: link.disputed });
  assert.equal(shown.sure, false);
  assert.match(shown.detail, /name says 1080p, the provider says 720p/);
  assert.deepEqual(judgeQuality({ name: '720p / 1080p', declared: 720 }), { resolution: 720, basis: 'name' });
  assert.deepEqual(judgeQuality({ name: '720p / 1080p', url: 'https://x.example/1080p/v.m3u8' }), { resolution: 0 });
});

test('a playlist step, or links that share a name, are told apart by the number', () => {
  assert.equal(judgeQuality({ name: 'Film 1080p', declared: 480, numberFirst: true }).resolution, 480);
  assert.equal(judgeQuality({ name: 'Film 1080p', declared: 400, numberFirst: true }).resolution, 1080);
  const names = sharedNames([
    { name: 'Film 1080p', quality: 1080 }, { name: 'Film 1080p', quality: 480 },
    { name: 'Mirror', quality: 720 }, { name: 'Mirror', quality: 721 }, { name: 'Other', quality: 400 }, { name: 'Other', quality: 1080 },
  ]);
  assert.deepEqual([...names], ['Film 1080p']);
  assert.equal(sharedNames([]).size, 0);
});

test('the name a file is saved under, from a signed address', () => {
  assert.equal(fileNameIn('https://r2.example/k?response-content-disposition=attachment%3B%20filename%3D%22Film%201080p%20%5B2.1GB%5D.mkv%22&X-Sig=1'), 'Film 1080p [2.1GB].mkv');
  assert.equal(fileNameIn('https://x.example/d/Film%20720p.mp4?t=1'), 'Film 720p.mp4');
  assert.equal(fileNameIn('https://x.example/play.php?id=3'), '');
  assert.equal(fileNameIn('magnet:?xt=1'), '');
  assert.equal(fileNameIn('https://%%%'), '');
});

test('what played outranks what was said', () => {
  const source = { title: 'Film 720p', parsed: { resolution: 720 }, qualityBasis: 'name' as const, measured: { width: 1920, height: 804 } };
  assert.equal(resolutionOf(source), 1080);
  assert.deepEqual(describeQuality(source), { label: '1080p', sure: true, detail: '1920×804, measured when it played' });
});

test('rows kept from before are read again, once', () => {
  const row = {
    infoHash: 'a', title: 'Film 1080p', directUrl: 'https://x.example/v', score: 412,
    parsed: { cleanTitle: 'Film', resolution: 400 },
  } as unknown as TorrentResult;
  const healed = rejudged(row);
  assert.deepEqual([healed.parsed.resolution, healed.qualityBasis, healed.score], [1080, 'name', 1092]);
  assert.equal(rejudged(healed), healed);
  assert.equal(rejudged({ ...row, title: 'Film' }).parsed.resolution, 0);
  assert.equal(rejudged({ ...row, title: 'Film' }).score, 412, 'an unknown one keeps its place');
  const torrent = { ...row, directUrl: undefined };
  assert.equal(rejudged(torrent), torrent);

  const stored = { id: 'a', title: 'Film', directUrl: 'https://x.example/v', resolution: 400, quality: '400p' } as unknown as StoredSource;
  assert.deepEqual([rejudgedStored(stored).resolution, rejudgedStored(stored).quality], [undefined, undefined]);
  assert.equal(rejudgedStored({ ...stored, title: 'Film 720p' }).quality, '720p');
  assert.deepEqual([keptResolution(400), keptResolution(400, 'Film 1080p'), keptResolution(720), keptResolution(undefined)], [undefined, 1080, 720, undefined]);
});

test('sizes: thousands, commas, rates, running times and two sizes in one name', () => {
  const sizes: Array<[string, number]> = [
    ['Film [1,024.5 MB]', 1_024_500_000], ['Film 1,234 MB', 1_234_000_000], ['Film 1,45 GB', 1_450_000_000], ['Film 2.1GB', 2_100_000_000],
    ['Server 15 MB/s', 0], ['8 Mbps', 0], ['Pack 12 GB, episode 450 MB', 0], ['Film [1.97 GB] 2GB', 1_970_000_000], ['1,4 Go', 1_400_000_000],
  ];
  for (const [text, bytes] of sizes) assert.equal(extractSizeBytes(text), bytes, text);
  assert.equal(extractSizeBytes('x', 'https://x.example/v?length=7200000'), 0);
});

test('the picture is read from whoever knows it', () => {
  const none = { converted: false };
  // The inspector writes 1920×1080 for a playlist it cannot read, so it is not asked about one.
  assert.equal(measuredMedia({ ...none, transport: 'hls', video: { width: 1920, height: 1080 } }), null);
  assert.deepEqual(measuredMedia({ ...none, transport: 'hls', ladder: { width: 1920, height: 1080 }, element: { width: 640, height: 360 } }), { width: 1920, height: 1080 });
  assert.deepEqual(measuredMedia({ ...none, transport: 'hls', element: { width: 1280, height: 720 } }), { width: 1280, height: 720 });
  assert.equal(measuredMedia({ converted: true, transport: 'hls', element: { width: 1280, height: 720 } }), null);
  assert.deepEqual(
    measuredMedia({ converted: true, transport: 'progressive', video: { width: 3840, height: 1600 }, sizeBytes: 9e9, element: { width: 1920, height: 800 } }),
    { width: 3840, height: 1600, sizeBytes: 9e9 });
  assert.deepEqual(measuredMedia({ ...none, transport: 'progressive', video: null, native: { width: 720, height: 576 }, sizeBytes: 500 }), { width: 720, height: 576 });
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`  ok   ${name}`); } catch (error) {
    failed++;
    console.log(`  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
