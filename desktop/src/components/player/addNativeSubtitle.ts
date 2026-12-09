export async function addNativeSubtitle(url: string, label: string, language?: string) {
  // Blob URLs belong to Chromium's renderer. mpv needs their contents over IPC.
  const subtitle = url.startsWith('blob:') ? await (await fetch(url)).text() : url;
  return window.cloudstream?.mpvAddSubtitle(subtitle, label, language);
}
