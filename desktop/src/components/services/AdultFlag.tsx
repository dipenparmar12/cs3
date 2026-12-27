/**
 * The 18+ flag on a service: sensitive content is disclosed before it is
 * opened. Outlined for a service that is general content with some 18+ rows.
 */
export function AdultFlag({ partial = false }: { partial?: boolean }) {
  return partial ? (
    <span
      className="adult-badge adult-badge--partial"
      title="Has some adult (18+) rows — hidden while adult content is off, otherwise shown after you confirm your age"
    >
      18+
    </span>
  ) : (
    <span className="adult-badge" title="Adult content (18+) — you will be asked to confirm your age">
      18+
    </span>
  );
}
