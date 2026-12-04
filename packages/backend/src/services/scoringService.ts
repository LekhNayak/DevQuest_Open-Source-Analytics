import { githubService, RateLimitError } from './githubService';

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

const DEFAULT_CHURN = 10;

// ─── Label thresholds ─────────────────────────────────────────────────────────

function labelFor(score: number): 'easy' | 'medium' | 'hard' | 'expert' {
  if (score <= 25) return 'easy';
  if (score <= 50) return 'medium';
  if (score <= 75) return 'hard';
  return 'expert';
}

// ─── Complexity score (0–40) ──────────────────────────────────────────────────

function calcComplexity(issue: IssueData): number {
  if (issue.source === 'sonarqube') {
    const map: Record<string, number> = {
      INFO: 5, MINOR: 15, MAJOR: 25, CRITICAL: 35, BLOCKER: 40,
    };
    return map[issue.sonarqube_severity ?? ''] ?? 10;
  }

  const labelMap: Record<string, number> = {
    'good first issue': 5,
    'bug':              20,
    'enhancement':      15,
    'help wanted':      10,
  };

  const total = issue.labels.reduce((sum, { name }) => {
    return sum + (labelMap[name.toLowerCase()] ?? 10);
  }, 0);

  return Math.min(total || 10, 40);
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

async function calcChurn(
  issue: IssueData,
  owner: string,
  repo: string,
  allow: boolean | ChurnBudget,
): Promise<number> {
  let filePath: string | null = null;

  if (issue.source === 'sonarqube' && issue.sonarqube_file) {
    filePath = issue.sonarqube_file;
  } else {
    filePath = extractFilesFromBody(issue.body)[0] ?? null;
  }

  if (!filePath) return DEFAULT_CHURN;

  // Decide synchronously (before the first await) so concurrent scoring cannot overspend a budget
  if (allow === false) return DEFAULT_CHURN;
  if (typeof allow === 'object') {
    if (allow.remaining <= 0) return DEFAULT_CHURN;
    allow.remaining -= 1;
  }

  try {
    const count = await githubService.getFileCommitHistory(owner, repo, filePath);
    return churnBucket(count);
  } catch (err) {
    // Churn is a nicety: never fail scoring over it. Stop spending the budget once GitHub pushes back.
    if (err instanceof RateLimitError && typeof allow === 'object') allow.remaining = 0;
    return DEFAULT_CHURN;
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

  const names = issue.labels.map((l) => l.name.toLowerCase());
  if (names.some((n) => n.includes('security') || n.includes('vulnerab'))) return 20;
  if (names.some((n) => n.includes('bug')      || n.includes('crash')))   return 14;
  if (names.some((n) => n.includes('enhanceme') || n.includes('feature'))) return 10;
  if (names.includes('good first issue'))                                   return 5;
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
  if (len < 200) return 2;
  if (len < 800) return 5;
  return 10;
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function scoreIssue(
  issue: IssueData,
  repoOwner: string,
  repoName: string,
  opts: ScoreOptions = {},
): Promise<ScoredIssue> {
  const complexity = calcComplexity(issue);
  const churn      = await calcChurn(issue, repoOwner, repoName, opts.allowChurnLookup ?? true);

  const type = calcIssueType(issue);
  const loc  = calcLoc(issue);

  const total  = complexity + churn + type + loc;
  const capped = Math.min(Math.round(total), 100);

  return {
    difficulty_score: capped,
    difficulty_label: labelFor(capped),
    complexity_score: complexity,
    churn_score:      churn,
    loc_affected:     loc,
  };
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
