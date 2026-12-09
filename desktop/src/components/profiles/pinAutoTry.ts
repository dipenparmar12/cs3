import { useEffect, useEffectEvent, useRef, useState } from 'react';

/**
 * Whether a PIN being typed is tried without Enter (lock screen, unlock dialog).
 *
 * The stored secret's length is not known here, so a 4- or 6-digit entry is a
 * guess. A guess that fails is silent: the text stays and nothing is shown, so
 * a longer PIN or a password can be typed through it and sent with Enter, which
 * is the only way a wrong PIN is reported (AUDIT-0002: a failed guess used to
 * clear the field, so a numeric PIN of 7 digits or more could not be typed).
 * The same text is never tried twice. Each try still counts as an attempt in
 * main (60 free, reset by a success), which is what keeps guessing honest.
 */
export function shouldTryPin(secret: string, tried: ReadonlySet<string>): boolean {
  return /^(\d{4}|\d{6})$/.test(secret) && !tried.has(secret);
}

/**
 * Tries each qualifying entry once, quietly, through `attempt`, which must show
 * nothing when the PIN is wrong. One try at a time; the entry typed meanwhile is
 * considered when it finishes. Returns the set of texts already tried, so a
 * caller can add one it sent itself or clear it for another profile.
 */
export function usePinAutoTry(
  secret: string,
  enabled: boolean,
  attempt: (candidate: string) => Promise<unknown>
): Set<string> {
  const tried = useRef(new Set<string>());
  const [trying, setTrying] = useState(false);
  const tryQuietly = useEffectEvent(attempt);
  useEffect(() => {
    if (!enabled || trying || !shouldTryPin(secret, tried.current)) return;
    tried.current.add(secret);
    setTrying(true);
    void tryQuietly(secret).finally(() => setTrying(false));
  }, [secret, enabled, trying]);
  return tried.current;
}
