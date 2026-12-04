import type { Difficulty } from '../../types';

/**
 * Chart colours for the stats UI (light surface only, matching the rest of the app).
 *
 * Follows the dataviz method:
 *  - one measure, one hue: the default series is categorical slot 1 (blue)
 *  - magnitude (heatmap) is a one-hue sequential ramp, light to dark
 *  - ordered classes (difficulty) are an ordinal ramp: `validate_palette --ordinal` passes
 *    (monotone lightness, step gaps >= 0.06, light end 2.06:1 against white, single hue)
 *  - text never wears a data colour: labels use the ink tokens below
 */
export const CHART = {
  /** categorical slot 1 / sequential step 450 */
  series: '#257de0',
  /** hovered / emphasised mark (sequential step 600) */
  seriesStrong: '#1757ac',
  surface: '#ffffff',
  ink: '#000000',
  inkSecondary: '#666666',
  /** hairline gridlines */
  grid: '#e7e7e7',
  baseline: '#c2c2c2',
  /** heatmap cell with no contributions */
  empty: '#ebedf0',
} as const;

/** Heatmap levels 1..4 (sequential blue steps 200, 350, 500, 650). Level 0 is `CHART.empty`. */
export const HEAT_LEVELS = ['#9dc8f7', '#519ced', '#2370cd', '#0f4a96'] as const;

/** Difficulty is an ordered scale, so it takes an ordinal ramp (blue steps 250, 400, 550, 700). */
export const DIFFICULTY_COLORS: Record<Difficulty, string> = {
  easy: '#84b9f3',
  medium: '#338ced',
  hard: '#1b64be',
  expert: '#0e3d7e',
};

export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};

/** Points per difficulty, used until /meta (the source of truth) has loaded. */
export const FALLBACK_POINTS: Record<Difficulty, number> = {
  easy: 10,
  medium: 25,
  hard: 50,
  expert: 100,
};
