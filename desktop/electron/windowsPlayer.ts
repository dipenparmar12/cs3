import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AUDIO_EXTENSIONS, VIDEO_CONTAINER_EXTENSIONS } from '../src/utils/mediaContainers.ts';

/** The name Windows lists the player under. */
export const WINDOWS_PLAYER_NAME = 'CloudStream 3 Desktop';
const FILE_CLASS = 'CloudStream3.Media';

/**
 * The entries that put CloudStream on Windows' list of players: under "Open
 * with", and in Settings, Default apps. They offer; none of them makes it the
 * default, which Windows only lets the viewer do. Current user only, so no
 * administrator is asked.
 *
 * `command` is the program and any arguments that come before the file.
 */
export function windowsPlayerRegistry(command: readonly string[], root = 'HKEY_CURRENT_USER\\Software'): string {
  const text = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const capabilities = `${root}\\CloudStream3\\Capabilities`;
  const extensions = [...VIDEO_CONTAINER_EXTENSIONS, ...AUDIO_EXTENSIONS];
  return [
    'Windows Registry Editor Version 5.00',
    '',
    `[${root}\\Classes\\${FILE_CLASS}]`,
    '@="Video or audio"',
    `[${root}\\Classes\\${FILE_CLASS}\\DefaultIcon]`,
    `@=${text(`${command[0]},0`)}`,
    `[${root}\\Classes\\${FILE_CLASS}\\shell\\open\\command]`,
    `@=${text([...command, '%1'].map((part) => `"${part}"`).join(' '))}`,
    `[${capabilities}]`,
    `"ApplicationName"=${text(WINDOWS_PLAYER_NAME)}`,
    '"ApplicationDescription"="Plays video, audio and streams"',
    `[${capabilities}\\FileAssociations]`,
    ...extensions.map((ext) => `".${ext}"="${FILE_CLASS}"`),
    ...extensions.flatMap((ext) => [`[${root}\\Classes\\.${ext}\\OpenWithProgids]`, `"${FILE_CLASS}"=""`]),
    `[${root}\\RegisteredApplications]`,
    `${text(WINDOWS_PLAYER_NAME)}="Software\\\\CloudStream3\\\\Capabilities"`,
    '',
  ].join('\r\n');
}

/** Adds the entries. Safe to repeat: they are the same each time. */
export async function registerWindowsPlayer(command: readonly string[], root?: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-player-'));
  try {
    const file = path.join(dir, 'player.reg');
    fs.writeFileSync(file, `\ufeff${windowsPlayerRegistry(command, root)}`, 'utf16le');
    await promisify(execFile)('reg.exe', ['import', file], { windowsHide: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
