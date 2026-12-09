#!/usr/bin/env node
/**
 * Generate cross-platform app icons from a master SVG variant.
 *
 * Variants live in `desktop/build/variants/*.svg`:
 *   - cloud-play       (default — Option 1: Cloud + Play negative space)
 *   - stream-aperture  (Option 2: Luminous "C" arc + play glyph)
 *   - classic-cloud    (Option 3: Classic CloudStream cloud + stream ribbons)
 *
 * Outputs:
 *   - desktop/build/icon.svg            (active master SVG)
 *   - desktop/build/icon.ico            (Windows multi-size 16..256 ICO)
 *   - desktop/build/icon.icns           (macOS multi-size 16..1024 ICNS)
 *   - desktop/build/icon.png            (512x512 master PNG)
 *   - desktop/build/icons/<N>x<N>.png   (Linux hicolor PNGs)
 *   - desktop/public/favicon.svg        (Vite / HTML favicon)
 *   - desktop/public/icon.png           (256x256 runtime BrowserWindow icon)
 *   - desktop/src/assets/app-icon.svg   (in-app React brand mark)
 *
 * Usage:
 *   node tools/package/build-icons.mjs
 *   node tools/package/build-icons.mjs --variant stream-aperture
 *   node tools/package/build-icons.mjs --variant classic-cloud
 *   node tools/package/build-icons.mjs --from-current
 *   node tools/package/build-icons.mjs --list
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const desktop = path.join(root, 'desktop');
const buildDir = path.join(desktop, 'build');
const variantsDir = path.join(buildDir, 'variants');
const iconsDir = path.join(buildDir, 'icons');

const ALL_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const LINUX_SIZES = [16, 32, 48, 64, 128, 256, 512];
const ICNS_TYPES = [
  [16, 'icp4'],
  [32, 'icp5'],
  [64, 'icp6'],
  [128, 'ic07'],
  [256, 'ic08'],
  [512, 'ic09'],
  [1024, 'ic10'],
];

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const idx = argv.indexOf(name);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : null;
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: node tools/package/build-icons.mjs [options]

  --variant <name>  Select SVG from desktop/build/variants/<name>.svg (default: cloud-play)
  --from-current    Rebuild binary icons from desktop/build/icon.svg without overwriting it
  --list            List available icon variants
`);
  process.exit(0);
}

const availableVariants = fs.existsSync(variantsDir)
  ? fs
      .readdirSync(variantsDir)
      .filter((f) => f.endsWith('.svg'))
      .map((f) => f.replace(/\.svg$/, ''))
      .sort()
  : [];

if (argv.includes('--list')) {
  console.log('Available icon variants:');
  for (const name of availableVariants) {
    console.log(`  - ${name}`);
  }
  process.exit(0);
}

const fromCurrent = argv.includes('--from-current');
const variant = flagValue('--variant') || 'cloud-play';

const sourceSvg = fromCurrent
  ? path.join(buildDir, 'icon.svg')
  : path.join(variantsDir, `${variant}.svg`);

if (!fs.existsSync(sourceSvg)) {
  console.error(`Icon source not found: ${sourceSvg}`);
  if (availableVariants.length) {
    console.error(`Available variants: ${availableVariants.join(', ')}`);
  }
  process.exit(1);
}

/** Pack PNG buffers into a Windows .ico container (Vista+ PNG-in-ICO format). */
function buildIco(pngBySize) {
  const entries = ICO_SIZES.map((size) => ({ size, data: pngBySize.get(size) }));
  const headerSize = 6;
  const dirSize = 16 * entries.length;
  let offset = headerSize + dirSize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirBuffers = [];
  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0); // width (0 = 256)
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1); // height (0 = 256)
    dir.writeUInt8(0, 2); // color palette
    dir.writeUInt8(0, 3); // reserved
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(entry.data.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += entry.data.length;
    dirBuffers.push(dir);
  }

  return Buffer.concat([header, ...dirBuffers, ...entries.map((e) => e.data)]);
}

/** Pack PNG buffers into a macOS .icns container. */
function buildIcns(pngBySize) {
  const chunks = [];
  let totalLength = 8;
  for (const [size, ostype] of ICNS_TYPES) {
    const data = pngBySize.get(size);
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(ostype, 0, 4, 'ascii');
    chunkHeader.writeUInt32BE(8 + data.length, 4);
    chunks.push(chunkHeader, data);
    totalLength += 8 + data.length;
  }
  const fileHeader = Buffer.alloc(8);
  fileHeader.write('icns', 0, 4, 'ascii');
  fileHeader.writeUInt32BE(totalLength, 4);
  return Buffer.concat([fileHeader, ...chunks]);
}

function findElectronBinary() {
  const dist = path.join(desktop, 'node_modules', 'electron', 'dist');
  const candidates =
    process.platform === 'win32'
      ? [path.join(dist, 'electron.exe')]
      : process.platform === 'darwin'
        ? [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron')]
        : [path.join(dist, 'electron')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Electron binary not found under ${dist}. Run 'bun install' in desktop/ first.`);
}

const electronBin = findElectronBinary();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-icons-out-'));

try {
  const rasterizer = path.join(__dirname, 'icon-rasterizer.cjs');
  const result = spawnSync(
    electronBin,
    ['--no-sandbox', '--disable-gpu', rasterizer, sourceSvg, tmpDir, ALL_SIZES.join(',')],
    {
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' },
    },
  );
  if (result.status !== 0) {
    throw new Error(`Icon rasterizer exited with status ${result.status ?? 'null'}`);
  }

  const pngBySize = new Map();
  for (const size of ALL_SIZES) {
    pngBySize.set(size, fs.readFileSync(path.join(tmpDir, `${size}.png`)));
  }

  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(iconsDir, { recursive: true });
  fs.mkdirSync(path.join(desktop, 'public'), { recursive: true });
  fs.mkdirSync(path.join(desktop, 'src', 'assets'), { recursive: true });

  const svgContent = fs.readFileSync(sourceSvg);
  if (!fromCurrent) {
    fs.writeFileSync(path.join(buildDir, 'icon.svg'), svgContent);
  }
  fs.writeFileSync(path.join(desktop, 'public', 'favicon.svg'), svgContent);
  fs.writeFileSync(path.join(desktop, 'src', 'assets', 'app-icon.svg'), svgContent);

  fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(pngBySize));
  fs.writeFileSync(path.join(buildDir, 'icon.icns'), buildIcns(pngBySize));
  fs.writeFileSync(path.join(buildDir, 'icon.png'), pngBySize.get(512));
  fs.writeFileSync(path.join(desktop, 'public', 'icon.png'), pngBySize.get(256));

  for (const size of LINUX_SIZES) {
    fs.writeFileSync(path.join(iconsDir, `${size}x${size}.png`), pngBySize.get(size));
  }

  const label = fromCurrent ? 'desktop/build/icon.svg' : `variant "${variant}"`;
  console.log(`Generated app icons from ${label}:`);
  console.log('  desktop/build/icon.ico   (16..256px)');
  console.log('  desktop/build/icon.icns  (16..1024px)');
  console.log('  desktop/build/icon.png   (512x512)');
  console.log('  desktop/build/icons/     (16..512px PNGs)');
  console.log('  desktop/public/icon.png  (256x256)');
  console.log('  desktop/public/favicon.svg');
  console.log('  desktop/src/assets/app-icon.svg');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
