import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  AUDIO_EXTENSIONS,
  PLAYLIST_EXTENSIONS,
  VIDEO_CONTAINER_EXTENSIONS,
} from '../src/utils/mediaContainers.ts';

/** The name Windows lists the player under. */
export const WINDOWS_PLAYER_NAME = 'CloudStream 3 Desktop';
const FILE_CLASS = 'CloudStream3.Media';
const SHELL_VERB_KEY = 'PlayWithCloudStream';

function registeredExtensions(): string[] {
  return [...new Set([...VIDEO_CONTAINER_EXTENSIONS, ...AUDIO_EXTENSIONS, ...PLAYLIST_EXTENSIONS])];
}

function executableNameOf(executablePath: string): string {
  const base = path.win32.basename(executablePath || 'CloudStream 3 Desktop.exe');
  return base || 'CloudStream 3 Desktop.exe';
}

/**
 * The entries that put CloudStream on Windows' list of players: under "Open
 * with", in Settings -> Default apps, and in Explorer's right-click context
 * menu ("Play with CloudStream 3 Desktop") for video files, audio files, and
 * media folders. They offer; none of them makes CloudStream the default, which
 * Windows only lets the viewer do. Current user only (`HKCU`), so no
 * administrator / UAC prompt is ever asked.
 *
 * `command` is the program and any arguments that come before the file.
 */
export function windowsPlayerRegistry(command: readonly string[], root = 'HKEY_CURRENT_USER\\Software'): string {
  const text = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const capabilities = `${root}\\CloudStream3\\Capabilities`;
  const extensions = registeredExtensions();
  const exeName = executableNameOf(command[0] ?? '');
  const icon = text(`${command[0]},0`);
  const openCmd = text([...command, '%1'].map((part) => `"${part}"`).join(' '));
  const dirCmd = text([...command, '%V'].map((part) => `"${part}"`).join(' '));
  const appKey = `${root}\\Classes\\Applications\\${exeName}`;

  const contextMenu = (scope: string, cmdValue: string) => [
    `[${root}\\Classes\\${scope}\\shell\\${SHELL_VERB_KEY}]`,
    `@=${text(`Play with ${WINDOWS_PLAYER_NAME}`)}`,
    `"Icon"=${icon}`,
    `[${root}\\Classes\\${scope}\\shell\\${SHELL_VERB_KEY}\\command]`,
    `@=${cmdValue}`,
  ];

  return [
    'Windows Registry Editor Version 5.00',
    '',
    `[${root}\\Classes\\${FILE_CLASS}]`,
    '@="Video, audio or playlist"',
    `[${root}\\Classes\\${FILE_CLASS}\\DefaultIcon]`,
    `@=${icon}`,
    `[${root}\\Classes\\${FILE_CLASS}\\shell\\open\\command]`,
    `@=${openCmd}`,
    `[${appKey}]`,
    `"FriendlyAppName"=${text(WINDOWS_PLAYER_NAME)}`,
    `[${appKey}\\DefaultIcon]`,
    `@=${icon}`,
    `[${appKey}\\shell\\open\\command]`,
    `@=${openCmd}`,
    `[${appKey}\\SupportedTypes]`,
    ...extensions.map((ext) => `".${ext}"=""`),
    `[${capabilities}]`,
    `"ApplicationName"=${text(WINDOWS_PLAYER_NAME)}`,
    '"ApplicationDescription"="Plays video, audio, playlists and streams"',
    `[${capabilities}\\FileAssociations]`,
    ...extensions.map((ext) => `".${ext}"="${FILE_CLASS}"`),
    ...extensions.flatMap((ext) => [`[${root}\\Classes\\.${ext}\\OpenWithProgids]`, `"${FILE_CLASS}"=""`]),
    ...contextMenu('SystemFileAssociations\\video', openCmd),
    ...contextMenu('SystemFileAssociations\\audio', openCmd),
    ...contextMenu('Directory', dirCmd),
    `[${root}\\RegisteredApplications]`,
    `${text(WINDOWS_PLAYER_NAME)}="Software\\\\CloudStream3\\\\Capabilities"`,
    '',
  ].join('\r\n');
}

/**
 * Generates a `.reg` script that cleanly removes all per-user Windows player
 * registration and Explorer context menu entries added by {@link windowsPlayerRegistry}.
 */
export function windowsPlayerUnregisterRegistry(
  executablePath: string,
  root = 'HKEY_CURRENT_USER\\Software'
): string {
  const text = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const exeName = executableNameOf(executablePath);
  const extensions = registeredExtensions();
  return [
    'Windows Registry Editor Version 5.00',
    '',
    `[-${root}\\Classes\\${FILE_CLASS}]`,
    `[-${root}\\Classes\\Applications\\${exeName}]`,
    `[-${root}\\CloudStream3\\Capabilities]`,
    `[-${root}\\Classes\\SystemFileAssociations\\video\\shell\\${SHELL_VERB_KEY}]`,
    `[-${root}\\Classes\\SystemFileAssociations\\audio\\shell\\${SHELL_VERB_KEY}]`,
    `[-${root}\\Classes\\Directory\\shell\\${SHELL_VERB_KEY}]`,
    ...extensions.flatMap((ext) => [`[${root}\\Classes\\.${ext}\\OpenWithProgids]`, `"${FILE_CLASS}"=-`]),
    `[${root}\\RegisteredApplications]`,
    `${text(WINDOWS_PLAYER_NAME)}=-`,
    '',
  ].join('\r\n');
}

async function importRegistryText(content: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-player-'));
  try {
    const file = path.join(dir, 'player.reg');
    fs.writeFileSync(file, `\ufeff${content}`, 'utf16le');
    await promisify(execFile)('reg.exe', ['import', file], { windowsHide: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Adds the entries. Safe to repeat: they are the same each time. */
export async function registerWindowsPlayer(command: readonly string[], root?: string): Promise<void> {
  await importRegistryText(windowsPlayerRegistry(command, root));
}

/** Removes the per-user Windows player and context-menu entries cleanly. */
export async function unregisterWindowsPlayer(executablePath: string, root?: string): Promise<void> {
  await importRegistryText(windowsPlayerUnregisterRegistry(executablePath, root));
}
