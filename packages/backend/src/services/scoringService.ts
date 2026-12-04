import { githubService, RateLimitError } from './githubService';
import { hasBeginnerLabel } from '../lib/beginnerLabels';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface IssueData {
  source: 'github' | 'sonarqube';
  labels: Array<{ name: string; color: string }>;
  body: string | null;
  sonarqube_severity?: string | null;
  sonarqube_type?: string | null;
  sonarqube_file?: string | null;
  sonarqube_line?: number | null;
}

export interface ScoredIssue {
  difficulty_score: number;
  difficulty_label: 'easy' | 'medium' | 'hard' | 'expert';
  complexity_score: number;
  churn_score: number;
  loc_affected: number;
}

/** Shared allowance of GitHub churn lookups. Decremented by one per lookup; exhausted at 0. */
export interface ChurnBudget {
  remaining: number;
}

export interface ScoreOptions {
  /**
   * Whether the per-file commit-history lookup (one GitHub call) may run.
   *  - true (default): unbounded lookups
   *  - false: never look up, use the default churn value
   *  - ChurnBudget: shared counter, decremented per lookup; once exhausted (or after a rate limit)
   *    the remaining issues are scored with the default churn value
   */
  allowChurnLookup?: boolean | ChurnBudget;
}

// ─── Scoring model ────────────────────────────────────────────────────────────
//
// difficulty_score = complexity (0-40) + churn (0-30) + type (0-20) + length (0-10), capped at 100.
//
// Recalibrated (2026-12) against the 511 open GitHub issues in the catalog. The old floor was ~30 (complexity
// 10 + default churn 10 + type 8 + length 2), so every ordinary issue was Medium and 0 of 511 were Easy.
// Target distribution: ~15% easy, ~50% medium, ~30% hard, ~5% expert. Measured with these weights:
// 18% / 50% / 28% / 3% (calibrate again when the weights change; db/rescoreIssues.ts --dry-run prints it).
//
//   labels         easy <= 22, medium <= 32, hard <= 48, expert above. The reachable range is ~20-70
//                  (typical issues 22-50), so the cut-offs sit lower than the old 25/50/75
//   beginner label any "good first issue"-style label (lib/beginnerLabels) caps the score at 20 => easy
//   complexity     sum of distinct label kinds: security 25, bug/crash/regression 20, feature/enhancement
//                  and performance 15, help wanted 5, beginner 5, other topic labels 2 each (max 6).
//                  Triage/status/component/area/priority/version labels ("Status: Unconfirmed",
//                  "Component: DOM", "p2-edge-case", "6.x") add 0: they used to add 10 each (unknown label)
//                  so a triage tag alone inflated the score. Floor 5 when nothing informative is left
//                  (was 10)
//   churn          commits touching the file named in the body: <=5 => 5, <=20 => 15, <=50 => 22, else 30.
//                  No file named => 5 (was 10). File named but never measured (churn budget spent, rate
//                  limited, lookups off, offline re-score) => 10, the midpoint of the 5 and 15 buckets:
//                  an issue that points at a file is a bit more likely to touch busy code than one that
//                  names nothing, but it is not known to be hot
//   type           security 20, bug/crash 14, feature/enhancement/perf 10, other 8, beginner 5, docs 3
//   length         body chars on a log scale: <=500 => 2 ... >=6000 => 10 (was 2/5/10 at 200/800). Issue
//                  templates alone are ~600-1000 chars and the median body is ~2k, so the old 800 step
//                  gave 91% of issues the maximum

const NO_FILE_CHURN = 5;
const UNMEASURED_FILE_CHURN = 10;
const NO_LABEL_COMPLEXITY = 5;
const BEGINNER_SCORE_CAP = 20;

const LOC_MIN_CHARS = 500;
const LOC_MAX_CHARS = 6000;

const EASY_MAX = 22;
const MEDIUM_MAX = 32;
const HARD_MAX = 48;

// ─── Label thresholds ─────────────────────────────────────────────────────────

function labelFor(score: number): 'easy' | 'medium' | 'hard' | 'expert' {
  if (score <= EASY_MAX) return 'easy';
  if (score <= MEDIUM_MAX) return 'medium';
  if (score <= HARD_MAX) return 'hard';
  return 'expert';
}

// ─── Label classification ─────────────────────────────────────────────────────

type LabelKind =
  | 'beginner' | 'security' | 'bug' | 'performance' | 'feature' | 'docs' | 'help' | 'noise' | 'topic';

const SECURITY_RE = /secur|vulnerab|\bcve\b/i;
const BUG_RE = /\b(bug|crash(es|ed|ing)?|regression|defect)\b/i;
const PERFORMANCE_RE = /\bperf(ormance)?\b/i;
const FEATURE_RE = /enhancement|feature|improvement/i;
const DOCS_RE = /\b(docs?|documentation|typo)\b/i;
const HELP_WANTED_RE = /^help[ -]wanted$/i;

// "Status: Unconfirmed", "Component: DOM", "p2-edge-case", "linear: next", "feat: css", "6.x", "React 19":
// metadata about who triages an issue, where it lives or when it was filed. Not how hard it is to fix.
const NOISE_PREFIX_RE =
  /^(status|resolution|priority|severity|triage|state|stage|team|area|scope|component|pkg|package|module|plugin|platform|os|browser|version|size|difficulty|linear|release|milestone|feat)\s*[:_/-]|^p[0-4](?![a-z0-9])|^needs?\s/i;
const NOISE_WORD_RE =
  /triage|unconfirmed|confirmed|\bneeds?\b|awaiting|waiting|pending|cannot[ -]reproduce|can'?t[ -]reproduce|stale|wontfix|won'?t[ -]fix|duplicate|invalid|question|discuss|\bideas?\b|backlog|workaround|blocked|on[ -]hold|upstream|downstream|\bpartner\b|\bteam\b|^pr$/i;
const VERSION_RE_LABEL = /(^|\s)v?\d+(\.(\d+|x))*$/i;

function classifyLabel(name: string): LabelKind {
  const n = name.trim();
  if (hasBeginnerLabel([{ name: n }])) return 'beginner';
  if (SECURITY_RE.test(n)) return 'security';
  if (BUG_RE.test(n)) return 'bug';
  if (PERFORMANCE_RE.test(n)) return 'performance';
  if (FEATURE_RE.test(n)) return 'feature';
  if (DOCS_RE.test(n)) return 'docs';
  if (HELP_WANTED_RE.test(n)) return 'help';
  if (NOISE_PREFIX_RE.test(n) || NOISE_WORD_RE.test(n) || VERSION_RE_LABEL.test(n)) return 'noise';
  return 'topic';
}

const KIND_COMPLEXITY: Record<Exclude<LabelKind, 'topic' | 'noise'>, number> = {
  security: 25, bug: 20, performance: 15, feature: 15, help: 5, beginner: 5, docs: 0,
};
const TOPIC_LABEL_COMPLEXITY = 2;
const TOPIC_COMPLEXITY_MAX = 6;

function labelKinds(issue: IssueData): LabelKind[] {
  return (issue.labels ?? []).map((l) => classifyLabel(l?.name ?? ''));
}

// ─── Complexity score (0–40) ──────────────────────────────────────────────────

function calcComplexity(issue: IssueData): number {
  if (issue.source === 'sonarqube') {
    const map: Record<string, number> = {
      INFO: 5, MINOR: 15, MAJOR: 25, CRITICAL: 35, BLOCKER: 40,
    };
    return map[issue.sonarqube_severity ?? ''] ?? 10;
  }

  const kinds = labelKinds(issue);
  let total = 0;
  for (const kind of new Set(kinds)) {
    if (kind !== 'topic' && kind !== 'noise') total += KIND_COMPLEXITY[kind];
  }
  const topics = kinds.filter((k) => k === 'topic').length;
  total += Math.min(topics * TOPIC_LABEL_COMPLEXITY, TOPIC_COMPLEXITY_MAX);

  // The floor keeps a lone topic label from scoring below an issue that has no labels at all
  return Math.min(Math.max(total, NO_LABEL_COMPLEXITY), 40);
}

// ─── Churn score (0–30) ───────────────────────────────────────────────────────

const SOURCE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'rb', 'c', 'cc', 'cpp', 'h', 'hpp',
  'cs', 'php', 'kt', 'swift', 'scala', 'dart', 'lua', 'sh', 'sql', 'css', 'scss', 'html', 'vue', 'svelte',
  'md', 'yml', 'yaml', 'json', 'toml',
]);

// Conventional top-level directories: "src/components" is a path, "client/server" is prose.
const SOURCE_DIRS = new Set([
  'src', 'lib', 'app', 'apps', 'packages', 'pkg', 'cmd', 'internal', 'include', 'test', 'tests', 'spec',
  'docs', 'scripts', 'components', 'pages', 'public', 'bin', 'tools', 'examples', 'source',
]);

// "Node.js", "Vue.js", ...: product names, not files
const JS_PRODUCT_NAME_RE =
  /^(node|vue|next|nuxt|react|express|d3|three|chart|angular|ember|backbone|alpine|p5|socket|moment|deno|nest|svelte|solid|preact|lit|jquery|handlebars)\.js$/i;

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+/gi;
const VERSION_RE = /^v?\d+(\.\d+)+/i;

/** "github.com", "docs.python.org": a hostname, not a directory. */
function looksLikeDomain(segment: string): boolean {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(segment)) return false;
  const tld = segment.slice(segment.lastIndexOf('.') + 1).toLowerCase();
  return /^[a-z]{2,}$/.test(tld) && !SOURCE_EXTENSIONS.has(tld);
}

/**
 * Pulls up to 3 path-like tokens out of an issue body. A token qualifies when it has a known source
 * extension (`.ts`, `.py`, ...) or is a multi-segment path under a conventional source directory.
 * URLs, bare domains, version strings and product names such as "Node.js" are ignored.
 * Tokens with a known extension come first.
 */
export function extractFilesFromBody(body: string | null): string[] {
  if (!body) return [];

  const text = body.replace(URL_RE, ' ').replace(/\\/g, '/');
  const files: string[] = [];
  const dirs: string[] = [];

  for (const match of text.matchAll(/[\w@.\-/]+/g)) {
    const token = match[0]
      .replace(/^(?:\.{1,2}\/)+/, '') // ./foo, ../foo
      .replace(/^[-/]+/, '')
      .replace(/[./]+$/, '');
    if (token.length < 3 || token.length > 200) continue;
    if (!/[a-z]/i.test(token) || VERSION_RE.test(token)) continue;

    const segments = token.split('/');
    if (segments.some((s) => s === '' || s === '.' || s === '..')) continue;

    const hasSlash = segments.length > 1;
    const base = segments[segments.length - 1];
    const dot = base.lastIndexOf('.');
    const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
    const knownExt = ext !== '' && SOURCE_EXTENSIONS.has(ext);

    if (hasSlash && looksLikeDomain(segments[0])) continue;
    if (!hasSlash && JS_PRODUCT_NAME_RE.test(base)) continue;

    if (knownExt) {
      files.push(token);
    } else if (hasSlash && (segments.length >= 3 || SOURCE_DIRS.has(segments[0].toLowerCase()))) {
      dirs.push(token);
    }
  }

  return [...new Set([...files, ...dirs])].slice(0, 3);
}

function churnBucket(commits: number): number {
  if (commits <= 5)  return 5;
  if (commits <= 20) return 15;
  if (commits <= 50) return 22;
  return 30;
}

/** The file whose commit history we would look up: the Sonar file, or the first path named in the body. */
function churnFilePath(issue: IssueData): string | null {
  if (issue.source === 'sonarqube' && issue.sonarqube_file) return issue.sonarqube_file;
  return extractFilesFromBody(issue.body)[0] ?? null;
}

/** Churn when it was not measured: low if the issue names no file, a middle value if it names one. */
export function defaultChurn(issue: IssueData): number {
  return churnFilePath(issue) ? UNMEASURED_FILE_CHURN : NO_FILE_CHURN;
}

async function calcChurn(
  issue: IssueData,
  owner: string,
  repo: string,
  allow: boolean | ChurnBudget,
): Promise<number> {
  const filePath = churnFilePath(issue);
  if (!filePath) return NO_FILE_CHURN;

  // Decide synchronously (before the first await) so concurrent scoring cannot overspend a budget
  if (allow === false) return UNMEASURED_FILE_CHURN;
  if (typeof allow === 'object') {
    if (allow.remaining <= 0) return UNMEASURED_FILE_CHURN;
    allow.remaining -= 1;
  }

  try {
    const count = await githubService.getFileCommitHistory(owner, repo, filePath);
    return churnBucket(count);
  } catch (err) {
    // Churn is a nicety: never fail scoring over it. Stop spending the budget once GitHub pushes back.
    if (err instanceof RateLimitError && typeof allow === 'object') allow.remaining = 0;
    return UNMEASURED_FILE_CHURN;
  }
}

// ─── Issue type score (0–20) ──────────────────────────────────────────────────

function calcIssueType(issue: IssueData): number {
  if (issue.source === 'sonarqube') {
    const map: Record<string, number> = {
      CODE_SMELL: 8, BUG: 14, VULNERABILITY: 20,
    };
    return map[issue.sonarqube_type ?? ''] ?? 8;
  }

  const kinds = new Set(labelKinds(issue));
  if (kinds.has('security'))                         return 20;
  if (kinds.has('bug'))                              return 14;
  if (kinds.has('feature') || kinds.has('performance')) return 10;
  if (kinds.has('beginner'))                         return 5;
  if (kinds.has('docs'))                             return 3;
  return 8;
}

// ─── LOC score (0–10) ────────────────────────────────────────────────────────

function calcLoc(issue: IssueData): number {
  if (issue.source === 'sonarqube') {
    const line = issue.sonarqube_line ?? 0;
    if (line <= 50)  return 2;
    if (line <= 200) return 5;
    return 10;
  }

  const len = (issue.body ?? '').length;
  if (len <= LOC_MIN_CHARS) return 2;
  // Log scale: the 10th-90th percentile of real bodies spans 850-5,100 chars, a 6x range
  const t = Math.log(len / LOC_MIN_CHARS) / Math.log(LOC_MAX_CHARS / LOC_MIN_CHARS);
  return Math.min(10, Math.max(2, Math.round(2 + 8 * t)));
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Bodies with fewer meaningful characters than this count as "not described". */
const UNDESCRIBED_MAX_CHARS = 40;

/**
 * Length of the text a person actually wrote: issue-template HTML comments, headings, checkbox
 * markers and whitespace removed.
 */
function meaningfulLength(body: string | null): number {
  if (!body) return 0;
  return body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#{1,6}\s.*$/gm, '')
    .replace(/^\s*[-*]\s*\[[ xX]\]/gm, '')
    .replace(/\s+/g, '')
    .length;
}

/** Pure scoring step: everything except the (possibly remote) churn measurement. */
export function scoreWithChurn(issue: IssueData, churn: number): ScoredIssue {
  const complexity = calcComplexity(issue);
  const type = calcIssueType(issue);
  const loc  = calcLoc(issue);

  let total = Math.min(Math.round(complexity + churn + type + loc), 100);
  if (hasBeginnerLabel(issue.labels)) {
    // A beginner label is the maintainers' own statement that the issue is approachable.
    total = Math.min(total, BEGINNER_SCORE_CAP);
  } else if (issue.source === 'github' && meaningfulLength(issue.body) < UNDESCRIBED_MAX_CHARS) {
    // An unfilled template ("Bug:" with no description) scores low on every signal, but nobody can
    // tell what to fix: it is not an easy first issue, so it never lands below Medium.
    total = Math.max(total, EASY_MAX + 1);
  }

  return {
    difficulty_score: total,
    difficulty_label: labelFor(total),
    complexity_score: complexity,
    churn_score:      churn,
    loc_affected:     loc,
  };
}

/**
 * Re-scores without any GitHub call. When the body (or Sonar record) names a file the previously
 * measured churn is reused; otherwise the default applies. Used by the re-score job.
 */
export function scoreIssueOffline(issue: IssueData, storedChurn: number | null): ScoredIssue {
  const named = churnFilePath(issue) !== null;
  const churn = named && storedChurn !== null && Number.isFinite(storedChurn) ? storedChurn : defaultChurn(issue);
  return scoreWithChurn(issue, churn);
}

export async function scoreIssue(
  issue: IssueData,
  repoOwner: string,
  repoName: string,
  opts: ScoreOptions = {},
): Promise<ScoredIssue> {
  const churn = await calcChurn(issue, repoOwner, repoName, opts.allowChurnLookup ?? true);
  return scoreWithChurn(issue, churn);
}

export async function scoreBatch<T extends IssueData>(
  issues: T[],
  repoOwner: string,
  repoName: string,
  opts: ScoreOptions = {},
): Promise<(T & ScoredIssue)[]> {
  const scored = await Promise.all(
    issues.map(async (issue) => ({
      ...issue,
      ...(await scoreIssue(issue, repoOwner, repoName, opts)),
    })),
  );

  return scored.sort((a, b) => a.difficulty_score - b.difficulty_score);
}
