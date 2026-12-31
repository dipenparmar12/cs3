// node --test tools/package/package-layout.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { binaryArchs } from './package-layout.mjs';

/** The least of a Windows binary that its headers are read from. */
function pe(machine, clrFlags) {
  const file = Buffer.alloc(4096);
  file.write('MZ', 0, 'latin1');
  file.writeUInt32LE(0x80, 0x3c);
  file.write('PE\0\0', 0x80, 'latin1');
  file.writeUInt16LE(machine, 0x84);
  file.writeUInt16LE(1, 0x86); // sections
  file.writeUInt16LE(224, 0x94); // optional header size
  const optional = 0x98;
  file.writeUInt16LE(0x10b, optional);
  const section = optional + 224;
  file.writeUInt32LE(0x1000, section + 8);
  file.writeUInt32LE(0x2000, section + 12);
  file.writeUInt32LE(0x400, section + 16);
  file.writeUInt32LE(0x600, section + 20);
  if (clrFlags !== undefined) {
    file.writeUInt32LE(0x2008, optional + 208);
    file.writeUInt32LE(clrFlags, 0x608 + 16);
  }
  const at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-pe-')), 'file.dll');
  fs.writeFileSync(at, file);
  return binaryArchs(at);
}

test('.NET code for any CPU passes for x64 and arm64, though its header says ia32', () => {
  assert.ok(pe(0x14c, 1).includes('x64'));
  assert.ok(pe(0x14c, 9).includes('arm64')); // signed as well
});

test('real 32-bit code, and .NET code that asks for 32 bits, are still ia32 only', () => {
  assert.deepEqual(pe(0x14c), ['ia32']);
  assert.deepEqual(pe(0x14c, 3), ['ia32']);
  assert.deepEqual(pe(0x14c, 0), ['ia32']);
  assert.deepEqual(pe(0x8664), ['x64']);
});
