/**
 * What counts as a "beginner" label: "good first issue", "good-first-bug", "beginner friendly",
 * "first-timers-only", "starter", "easy", "easy fix", "newcomer"... Matched case-insensitively on the
 * label name. One definition for SQL filters, scoring and the sync's beginner pass.
 */
export const BEGINNER_LABEL_PATTERN =
  '(good[ _-]?first|beginner|first[ _-]?timers?|starter|^easy$|easy[ _-]?fix|newcomer)';

/** Same pattern as a JS RegExp (case-insensitive). */
export const BEGINNER_LABEL_RE = new RegExp(BEGINNER_LABEL_PATTERN, 'i');

export function isBeginnerLabel(name: string | null | undefined): boolean {
  return !!name && BEGINNER_LABEL_RE.test(name);
}

export function hasBeginnerLabel(labels: ReadonlyArray<{ name?: string | null } | null> | null | undefined): boolean {
  return (labels ?? []).some((l) => isBeginnerLabel(l?.name));
}
