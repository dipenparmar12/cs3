/** `--sub-pos=90` → `sub-pos`. */
export function optionName(arg: string): string {
  return /^--(?:no-)?([^=]+)/.exec(arg)?.[1] ?? '';
}

/** The option mpv named as the reason it would not start, if that is what it said. */
export function refusedOption(message: string | undefined): string | null {
  return /Error parsing option ([\w-]+)/.exec(message ?? '')?.[1] ?? null;
}
