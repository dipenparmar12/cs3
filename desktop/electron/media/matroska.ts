/**
 * Read only the EBML header and track table. Element sizes are absolute bounds
 * on their children. A large Cluster may extend past the prefix but must fit
 * inside the completed file. Unknown lengths and linked segments fail closed.
 */
type Element = { id: number; start: number; end: number };

function element(bytes: Buffer, offset: number, limit: number): Element | undefined {
  const idWidth = Math.clz32(bytes[offset]) - 23;
  if (idWidth > 4 || offset + idWidth >= bytes.length) return;
  const id = bytes.readUIntBE(offset, idWidth);
  offset += idWidth;
  const width = Math.clz32(bytes[offset]) - 23;
  const start = offset + width;
  if (width > 8 || start > bytes.length || start > limit) return;
  const mask = 0xff >>> width;
  let size = bytes[offset] & mask;
  let unknown = size === mask;
  for (let i = offset + 1; i < start; i++) {
    size = size * 256 + bytes[i];
    unknown = unknown && bytes[i] === 255;
  }
  if (unknown || !Number.isSafeInteger(size) || size > limit - start) return;
  return { id, start, end: start + size };
}

function children(bytes: Buffer, parent: Element, max: number): Element[] | undefined {
  if (parent.end > bytes.length) return;
  const result: Element[] = [];
  for (let pos = parent.start; pos < parent.end;) {
    const child = element(bytes, pos, parent.end);
    if (!child || result.length >= max) return;
    result.push(child);
    pos = child.end;
  }
  return result;
}

function clearTracks(bytes: Buffer, table: Element): boolean {
  const entries = children(bytes, table, 128);
  if (!entries) return false;
  let av = false;
  for (const entry of entries) {
    if (entry.id === 0xec || entry.id === 0xbf) continue; // Void or CRC-32
    if (entry.id !== 0xae) return false;
    const fields = children(bytes, entry, 128);
    // ContentEncodings can include encryption, compression or both. Never
    // guess from a codec name or from a byte pattern inside CodecPrivate.
    if (!fields || fields.some(f => f.id === 0x6d80 || f.id === 0x5035)) return false;
    const types = fields.filter(f => f.id === 0x83);
    const codecs = fields.filter(f => f.id === 0x86);
    if (types.length !== 1 || codecs.length !== 1 || types[0].end - types[0].start !== 1) return false;
    const type = bytes[types[0].start];
    if (type === 1 || type === 2) {
      const codec = codecs[0];
      if (codec.end - codec.start < 3 || bytes.toString('latin1', codec.start, codec.start + 2) !==
          (type === 1 ? 'V_' : 'A_')) return false;
      av = true;
    }
  }
  return av;
}

export function matroskaType(bytes: Buffer, fileSize: number): 'webm' | 'matroska' | undefined {
  const header = element(bytes, 0, fileSize);
  if (header?.id !== 0x1a45dfa3 || header.end > 4096) return;
  const docs = children(bytes, header, 32)?.filter(field => field.id === 0x4282);
  if (docs?.length !== 1) return;
  const type = bytes.toString('latin1', docs[0].start, docs[0].end);
  if (type !== 'webm' && type !== 'matroska') return;
  const segment = element(bytes, header.end, fileSize);
  if (segment?.id !== 0x18538067 || segment.end !== fileSize) return;
  let tracks = false;
  let pos = segment.start;
  for (let i = 0; i < 128 && pos < segment.end; i++) {
    const child = element(bytes, pos, segment.end);
    if (!child) return;
    if (child.id === 0x1f43b675) return tracks && child.end > child.start ? type : undefined;
    if (child.id === 0x1654ae6b) {
      if (tracks || !clearTracks(bytes, child)) return;
      tracks = true;
    } else if (child.id === 0x1549a966) {
      const info = children(bytes, child, 128);
      if (!info || info.some(f => f.id === 0x3cb923 || f.id === 0x3eb923)) return;
    }
    pos = child.end;
  }
}
