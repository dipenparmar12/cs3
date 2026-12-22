/** Marks a subtitle read from beside the file; also what the subtitle list says. */
export const BESIDE_FILE = 'beside the file';

export async function addNativeSubtitle(url: string, label: string, language?: string, select = true) {
  // Blob URLs belong to Chromium's renderer. mpv needs their contents over IPC.
  const subtitle = url.startsWith('blob:') ? await (await fetch(url)).text() : url;
  return window.cloudstream?.mpvAddSubtitle(subtitle, label, language, select);
}
