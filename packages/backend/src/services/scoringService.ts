import { githubService } from './githubService';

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

function extractFilesFromBody(body: string | null): string[] {
  if (!body) return [];
  // Match tokens that look like relative file paths (contain a dot + short extension)
  const matches = body.match(/[\w./\\-]+\.[a-zA-Z]{1,6}/g) ?? [];
  return [...new Set(matches)].slice(0, 3);
}

function churnBucket(commits: number): number {
  if (commits <= 5)  return 5;
  if (commits <= 20) return 15;
  if (commits <= 50) return 22;
  return 30;
}

async function calcChurn(issue: IssueData, owner: string, repo: string): Promise<number> {
  let filePath: string | null = null;

  if (issue.source === 'sonarqube' && issue.sonarqube_file) {
    filePath = issue.sonarqube_file;
  } else {
    filePath = extractFilesFromBody(issue.body)[0] ?? null;
  }

  if (!filePath) return 10;

  try {
    const count = await githubService.getFileCommitHistory(owner, repo, filePath);
    return churnBucket(count);
  } catch {
    return 10;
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
): Promise<ScoredIssue> {
  const [complexity, churn] = await Promise.all([
    Promise.resolve(calcComplexity(issue)),
    calcChurn(issue, repoOwner, repoName),
  ]);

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
): Promise<(T & ScoredIssue)[]> {
  const scored = await Promise.all(
    issues.map(async (issue) => ({
      ...issue,
      ...(await scoreIssue(issue, repoOwner, repoName)),
    })),
  );

  return scored.sort((a, b) => a.difficulty_score - b.difficulty_score);
}
