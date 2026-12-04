// Scoring configuration shared by the stats layer (leaderboards, /meta) and the
// contribution ingestion pipeline. Thresholds can be overridden through env vars.

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';

export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

/** Catalog bonus per issue difficulty, paid to the earliest merged PR closing the issue. */
export const POINTS: Record<Difficulty, number> = {
  easy:   10,
  medium: 25,
  hard:   50,
  expert: 100,
};

function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const SCORING = {
  /** PRs to repos with fewer stars than this are excluded (0 points). */
  minRepoStars:    envInt('SCORING_MIN_REPO_STARS', 10),
  /** Max counted non-bonus PRs per user per repo per UTC day. */
  perRepoDailyCap: 2,
  /** Max counted PRs per user per UTC day. */
  dailyCap:        5,
  /** How far back the first GitHub sync looks. */
  backfillDays:    envInt('BACKFILL_DAYS', 365),
  /** Bump to trigger a recompute of every contribution. */
  version:         1,
} as const;
