import type { Difficulty } from '../config/scoring';

/**
 * Pure scoring rules for one merged pull request. No IO: everything the rules need is passed in,
 * so the same function scores a freshly fetched PR (contributionService) and a stored row
 * (recomputeScores) and can be unit tested without a database.
 *
 *   base points = size tier (lines changed) x star multiplier, rounded
 *   exclusions  = PRs that earn nothing but are still listed, with a reason code
 *
 * Catalog bonuses (issue difficulty) and the daily caps are NOT decided here: the bonus needs the
 * database ("already paid?") and the caps need every other PR of the day.
 */

export type ScoredStatus = 'counted' | 'excluded';

export type ExclusionReason = 'own_repo' | 'fork_repo' | 'low_stars' | 'self_merged';

/** The subset of a MergedPR (or of a stored contributions row) that the rules look at. */
export interface ScorableFacts {
  additions: number;
  deletions: number;
  authorAssociation: string | null;
  mergedByLogin: string | null;
  repo: {
    /** Login of the repository owner (user or organisation). */
    owner: string;
    isFork: boolean;
    stars: number;
  };
}

export interface ScoringContext {
  /** GitHub login of the contributor (the PR author). */
  authorLogin: string;
  /** Repos with fewer stars than this are excluded. */
  minRepoStars: number;
}

export interface ScoreResult {
  status: ScoredStatus;
  exclusionReason: ExclusionReason | null;
  /** 0 when excluded. */
  basePoints: number;
}

// ─── Tables ───────────────────────────────────────────────────────────────────

/** Size tier on additions + deletions: the first tier whose `below` the line count is under. */
export const SIZE_TIERS: ReadonlyArray<{ readonly below: number; readonly points: number }> = [
  { below: 10,                      points: 3  },
  { below: 100,                     points: 6  },
  { below: 500,                     points: 10 },
  { below: Number.POSITIVE_INFINITY, points: 15 },
];

/** Multiplier on the size tier: the first tier whose `below` the star count is under. */
export const STAR_TIERS: ReadonlyArray<{ readonly below: number; readonly multiplier: number }> = [
  { below: 100,                      multiplier: 1    },
  { below: 1_000,                    multiplier: 1.25 },
  { below: 10_000,                   multiplier: 1.5  },
  { below: Number.POSITIVE_INFINITY, multiplier: 2    },
];

/** A PR the author merged themselves only counts on repos with at least this many stars. */
export const SELF_MERGE_MIN_STARS = 100;

// ─── Rules ────────────────────────────────────────────────────────────────────

export function sizePoints(linesChanged: number): number {
  const lines = Math.max(0, linesChanged);
  for (const tier of SIZE_TIERS) {
    if (lines < tier.below) return tier.points;
  }
  return SIZE_TIERS[SIZE_TIERS.length - 1]!.points;
}

export function starMultiplier(stars: number): number {
  const s = Math.max(0, stars);
  for (const tier of STAR_TIERS) {
    if (s < tier.below) return tier.multiplier;
  }
  return STAR_TIERS[STAR_TIERS.length - 1]!.multiplier;
}

/** Size tier x star multiplier, rounded to a whole number (3..30 with the default tables). */
export function computeBasePoints(linesChanged: number, stars: number): number {
  return Math.round(sizePoints(linesChanged) * starMultiplier(stars));
}

function sameLogin(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** The first matching exclusion, or null when the PR earns points. */
export function exclusionFor(facts: ScorableFacts, ctx: ScoringContext): ExclusionReason | null {
  if (sameLogin(facts.repo.owner, ctx.authorLogin) || facts.authorAssociation?.toUpperCase() === 'OWNER') {
    return 'own_repo';
  }
  if (facts.repo.isFork) return 'fork_repo';
  if (facts.repo.stars < ctx.minRepoStars) return 'low_stars';
  if (sameLogin(facts.mergedByLogin, ctx.authorLogin) && facts.repo.stars < SELF_MERGE_MIN_STARS) {
    return 'self_merged';
  }
  return null;
}

export function scoreContribution(facts: ScorableFacts, ctx: ScoringContext): ScoreResult {
  const reason = exclusionFor(facts, ctx);
  if (reason) return { status: 'excluded', exclusionReason: reason, basePoints: 0 };

  return {
    status: 'counted',
    exclusionReason: null,
    basePoints: computeBasePoints(facts.additions + facts.deletions, facts.repo.stars),
  };
}

// ─── Catalog bonus ────────────────────────────────────────────────────────────

export interface BonusCandidate {
  issueId: string;
  difficulty: Difficulty;
}

export interface BonusPick extends BonusCandidate {
  points: number;
}

/**
 * Of the catalog issues a PR closes, the one worth the most points (ties: the first listed).
 * Null when there are no candidates or none is worth anything.
 */
export function pickBonus(
  candidates: readonly BonusCandidate[],
  points: Readonly<Record<Difficulty, number>>,
): BonusPick | null {
  let best: BonusPick | null = null;
  for (const c of candidates) {
    const p = points[c.difficulty];
    if (!(p > 0)) continue;
    if (best === null || p > best.points) best = { issueId: c.issueId, difficulty: c.difficulty, points: p };
  }
  return best;
}
