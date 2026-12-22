/** Positive evidence for a fixed set of local audio demuxers. An ID3 tag,
 * RIFF wrapper or Ogg magic alone is insufficient. ffprobe verifies the tracks. */
function layer3Length(b: Buffer, i: number): number {
  if (i + 4 > b.length || b[i] !== 255 || (b[i + 1] & 0xe6) !== 0xe2) return 0;
  const version = (b[i + 1] >> 3) & 3;
  const sample = (b[i + 2] >> 2) & 3;
  if (version === 1 || sample === 3) return 0;
  const rates = version === 3
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const rate = rates[b[i + 2] >> 4];
  if (!rate) return 0;
  const hz = [44100, 48000, 32000][sample] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  return Math.floor((version === 3 ? 144000 : 72000) * rate / hz) + ((b[i + 2] >> 1) & 1);
}

export function audioContainer(b: Buffer, size: number): 'flac' | 'ogg' | 'mp3' | 'wav' | undefined {
  if (b.length < 16 || size < b.length) return;
  const magic = b.toString('latin1', 0, 4);
  if (magic === 'fLaC') {
    // STREAMINFO is mandatory and fixed length.
    if (b.length >= 42 && size > 42 && (b[4] & 127) === 0 && b.readUIntBE(5, 3) === 34 &&
        b.readUInt16BE(8) >= 16 && b.readUInt16BE(10) >= b.readUInt16BE(8) && b.readUIntBE(18, 3) >> 4) return 'flac';
    return;
  }
  if (magic === 'OggS') {
    if (b.length < 28 || b[4] !== 0 || b[5] !== 2 || b[26] === 0) return;
    const data = 27 + b[26];
    if (data + 8 > b.length) return;
    let end = data;
    for (let i = 27; i < data; i++) end += b[i];
    if (end > b.length || end >= size) return;
    if ((b[27] >= 19 && b.toString('latin1', data, data + 8) === 'OpusHead') ||
        (b[27] >= 30 && b.toString('latin1', data, data + 7) === '\x01vorbis')) return 'ogg';
    return;
  }
  if (magic === 'RIFF') {
    if (b.readUInt32LE(4) + 8 !== size || b.toString('latin1', 8, 12) !== 'WAVE') return;
    let pcm = false;
    for (let pos = 12; pos + 8 <= b.length;) {
      const kind = b.toString('latin1', pos, pos + 4);
      const length = b.readUInt32LE(pos + 4);
      pos += 8;
      if (pos + length > size) return;
      if (kind === 'fmt ') {
        if (pcm || length < 16 || pos + 16 > b.length || ![1, 3].includes(b.readUInt16LE(pos))) return;
        pcm = b.readUInt16LE(pos + 2) > 0 && b.readUInt32LE(pos + 4) > 0;
      }
      if (kind === 'data') return pcm && length ? 'wav' : undefined;
      pos += length + (length & 1);
    }
    return;
  }
  let start = 0;
  if (magic.startsWith('ID3')) {
    if (b[3] < 2 || b[3] > 4) return;
    for (const n of b.subarray(6, 10)) {
      if (n & 128) return;
      start = start * 128 + n;
    }
    start += 10;
  }
  const length = layer3Length(b, start);
  const next = start + length;
  const second = layer3Length(b, next);
  if (length && second && next + second <= size && (b[start + 1] & 0xfe) === (b[next + 1] & 0xfe) &&
      (b[start + 2] & 12) === (b[next + 2] & 12)) return 'mp3';
}
