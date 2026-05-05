import axios, { AxiosInstance, AxiosResponseHeaders, RawAxiosResponseHeaders } from 'axios';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';

// ─── Errors ──────────────────────────────────────────────────────────────────

export class RateLimitError extends Error {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super(`GitHub API rate limit exceeded. Retry after ${retryAfter}s.`);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

// ─── Cache TTLs (seconds) ────────────────────────────────────────────────────

const TTL = {
  REPO:            30 * 60,
  LANGUAGES:       60 * 60,
  TOPICS:          60 * 60,
  CONTRIBUTORS:    60 * 60,
  README:       2 * 60 * 60,
  ISSUES:          15 * 60,
  COMMITS:         30 * 60,
  COMMIT_ACTIVITY: 60 * 60,
  SEARCH:          10 * 60,
} as const;

// ─── Mapped return types ──────────────────────────────────────────────────────

export interface MappedRepo {
  github_id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  watchers: number;
  open_issues_count: number;
  license: string | null;
  topics: string[];
  default_branch: string;
  homepage: string | null;
  github_url: string;
}

export interface RepoLanguage {
  language: string;
  bytes: number;
  percentage: number;
}

export interface Contributor {
  login: string;
  avatar_url: string;
  contributions: number;
}

export interface MappedIssue {
  external_id: string;
  source: 'github';
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  labels: Array<{ name: string; color: string }>;
  assignees: Array<{ login: string; avatar_url: string }>;
  author_username: string;
  author_avatar_url: string;
  github_url: string;
  comment_count: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface CommitActivity {
  week: number;
  days: number[];
  total: number;
}

// ─── Raw GitHub API shapes (minimal — only what we use) ───────────────────────

interface GHRepo {
  id: number;
  name: string;
  full_name: string;
  owner: { login: string };
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  watchers_count: number;
  open_issues_count: number;
  license: { spdx_id: string } | null;
  topics: string[];
  default_branch: string;
  homepage: string | null;
  html_url: string;
}

interface GHIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  labels: Array<{ name: string; color: string }>;
  assignees: Array<{ login: string; avatar_url: string }>;
  user: { login: string; avatar_url: string };
  html_url: string;
  comments: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  pull_request?: unknown;
}

interface GHSearchResult {
  items: GHRepo[];
  total_count: number;
}

// ─── Mappers ─────────────────────────────────────────────────────────────────

function mapRepo(r: GHRepo): MappedRepo {
  return {
    github_id:        r.id,
    owner:            r.owner.login,
    name:             r.name,
    full_name:        r.full_name,
    description:      r.description,
    language:         r.language,
    stars:            r.stargazers_count,
    forks:            r.forks_count,
    watchers:         r.watchers_count,
    open_issues_count: r.open_issues_count,
    license:          r.license?.spdx_id ?? null,
    topics:           r.topics ?? [],
    default_branch:   r.default_branch,
    homepage:         r.homepage,
    github_url:       r.html_url,
  };
}

function mapIssue(i: GHIssue): MappedIssue {
  return {
    external_id:      String(i.number),
    source:           'github',
    title:            i.title,
    body:             i.body,
    state:            i.state === 'open' ? 'open' : 'closed',
    labels:           i.labels.map(({ name, color }) => ({ name, color })),
    assignees:        i.assignees.map(({ login, avatar_url }) => ({ login, avatar_url })),
    author_username:  i.user.login,
    author_avatar_url: i.user.avatar_url,
    github_url:       i.html_url,
    comment_count:    i.comments,
    created_at:       i.created_at,
    updated_at:       i.updated_at,
    closed_at:        i.closed_at,
  };
}

// ─── Service ──────────────────────────────────────────────────────────────────

class GitHubService {
  private readonly http: AxiosInstance;

  constructor() {
    this.http = axios.create({
      baseURL: 'https://api.github.com',
      headers: {
        Authorization:        `Bearer ${process.env.GITHUB_API_TOKEN}`,
        Accept:               'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      timeout: 10_000,
    });
  }

  // ── Rate limit guard ───────────────────────────────────────────────────────

  private async trackRateLimit(
    headers: RawAxiosResponseHeaders | AxiosResponseHeaders,
  ): Promise<void> {
    const remaining = parseInt(String(headers['x-ratelimit-remaining'] ?? '1000'), 10);
    const reset     = parseInt(String(headers['x-ratelimit-reset']     ?? '0'),    10);
    const limit     = parseInt(String(headers['x-ratelimit-limit']     ?? '5000'), 10);

    try {
      const redis = await getRedis();
      await redis.set('github:rate_limit:remaining', String(remaining));
      await redis.set('github:rate_limit:reset',     String(reset));
    } catch {
      // Redis write failure must not break the request
    }

    if (remaining === 0) {
      const waitSeconds = Math.max(reset - Math.floor(Date.now() / 1000), 60);
      throw new RateLimitError(waitSeconds);
    }

    if (remaining < 100) {
      log.warn('GITHUB', `Rate limit low: ${remaining}/${limit} — resets at ${new Date(reset * 1000).toISOString()}`);
    }
  }

  // ── Core fetch (wraps axios, tracks rate limit, surfaces 403s) ────────────

  private async fetch<T>(path: string, extraHeaders?: Record<string, string>): Promise<T> {
    try {
      const res = await this.http.get<T>(path, { headers: extraHeaders });
      await this.trackRateLimit(res.headers);
      return res.data;
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        const h = err.response.headers;
        const reset = parseInt(String(h['x-ratelimit-reset'] ?? '0'), 10);
        const retryAfter = parseInt(String(h['retry-after'] ?? '0'), 10);
        const wait = retryAfter || Math.max(reset - Math.floor(Date.now() / 1000), 60);
        throw new RateLimitError(wait);
      }
      throw err;
    }
  }

  // ── Cache helper ──────────────────────────────────────────────────────────

  private async cached<T>(
    key: string,
    ttl: number,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    try {
      const redis = await getRedis();
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit) as T;

      const data = await fetcher();
      await redis.setEx(key, ttl, JSON.stringify(data));
      return data;
    } catch (err) {
      if (err instanceof RateLimitError) throw err;
      // If Redis is down, fall through to a live fetch
      return fetcher();
    }
  }

  private key(...parts: (string | number)[]): string {
    return `github:${parts.join(':')}`;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Public methods
  // ─────────────────────────────────────────────────────────────────────────

  async getRepo(owner: string, repo: string): Promise<MappedRepo> {
    return this.cached(
      this.key('repo', owner, repo),
      TTL.REPO,
      async () => mapRepo(await this.fetch<GHRepo>(`/repos/${owner}/${repo}`)),
    );
  }

  async getRepoLanguages(owner: string, repo: string): Promise<RepoLanguage[]> {
    return this.cached(
      this.key('languages', owner, repo),
      TTL.LANGUAGES,
      async () => {
        const raw = await this.fetch<Record<string, number>>(`/repos/${owner}/${repo}/languages`);
        const total = Object.values(raw).reduce((sum, b) => sum + b, 0);
        return Object.entries(raw).map(([language, bytes]) => ({
          language,
          bytes,
          percentage: total > 0 ? Math.round((bytes / total) * 10000) / 100 : 0,
        }));
      },
    );
  }

  async getRepoTopics(owner: string, repo: string): Promise<string[]> {
    return this.cached(
      this.key('topics', owner, repo),
      TTL.TOPICS,
      async () => {
        const { names } = await this.fetch<{ names: string[] }>(
          `/repos/${owner}/${repo}/topics`,
        );
        return names;
      },
    );
  }

  async getRepoContributors(owner: string, repo: string): Promise<Contributor[]> {
    return this.cached(
      this.key('contributors', owner, repo),
      TTL.CONTRIBUTORS,
      async () => {
        const raw = await this.fetch<Array<{ login: string; avatar_url: string; contributions: number }>>(
          `/repos/${owner}/${repo}/contributors`,
        );
        return raw.map(({ login, avatar_url, contributions }) => ({
          login,
          avatar_url,
          contributions,
        }));
      },
    );
  }

  async getRepoReadme(owner: string, repo: string): Promise<string> {
    return this.cached(
      this.key('readme', owner, repo),
      TTL.README,
      async () => {
        const { content, encoding } = await this.fetch<{ content: string; encoding: string }>(
          `/repos/${owner}/${repo}/readme`,
        );
        if (encoding !== 'base64') return content;
        return Buffer.from(content.replace(/\n/g, ''), 'base64').toString('utf-8');
      },
    );
  }

  async getRepoIssues(
    owner: string,
    repo: string,
    page = 1,
    perPage = 100,
    since?: string,
  ): Promise<MappedIssue[]> {
    const sinceParam = since ? `&since=${encodeURIComponent(since)}` : '';
    // Skip cache for incremental syncs (since-based) so we always get fresh data
    if (since) {
      const raw = await this.fetch<GHIssue[]>(
        `/repos/${owner}/${repo}/issues?state=open&per_page=${perPage}&page=${page}${sinceParam}`,
      );
      return raw.filter((i) => !i.pull_request).map(mapIssue);
    }
    return this.cached(
      this.key('issues', owner, repo, page),
      TTL.ISSUES,
      async () => {
        const raw = await this.fetch<GHIssue[]>(
          `/repos/${owner}/${repo}/issues?state=open&per_page=${perPage}&page=${page}`,
        );
        // GitHub issues endpoint returns PRs too — exclude them
        return raw.filter((i) => !i.pull_request).map(mapIssue);
      },
    );
  }

  async getFileCommitHistory(
    owner: string,
    repo: string,
    filePath: string,
  ): Promise<number> {
    return this.cached(
      this.key('commits', owner, repo, filePath),
      TTL.COMMITS,
      async () => {
        const commits = await this.fetch<unknown[]>(
          `/repos/${owner}/${repo}/commits?path=${encodeURIComponent(filePath)}&per_page=50`,
        );
        return commits.length;
      },
    );
  }

  async getRepoCommitActivity(owner: string, repo: string): Promise<CommitActivity[]> {
    return this.cached(
      this.key('commit_activity', owner, repo),
      TTL.COMMIT_ACTIVITY,
      async () => {
        const raw = await this.fetch<CommitActivity[]>(
          `/repos/${owner}/${repo}/stats/commit_activity`,
        );
        // GitHub returns 202 (computing) sometimes — raw will be empty array
        return raw ?? [];
      },
    );
  }

  async searchRepos(
    query: string,
    language?: string,
    page = 1,
  ): Promise<{ repos: MappedRepo[]; totalCount: number }> {
    const q = language ? `${query}+language:${language}` : query;

    return this.cached(
      this.key('search', q, page),
      TTL.SEARCH,
      async () => {
        const { items, total_count } = await this.fetch<GHSearchResult>(
          `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30&page=${page}`,
        );
        return { repos: items.map(mapRepo), totalCount: total_count };
      },
    );
  }

  async getPullRequest(
    owner: string,
    repo: string,
    pullNumber: number,
  ): Promise<{ author: string; merged: boolean; body: string | null; repoFullName: string }> {
    const raw = await this.fetch<{
      user: { login: string };
      merged: boolean;
      body: string | null;
      base: { repo: { full_name: string } };
    }>(`/repos/${owner}/${repo}/pulls/${pullNumber}`);
    return {
      author:       raw.user.login,
      merged:       raw.merged,
      body:         raw.body,
      repoFullName: raw.base.repo.full_name,
    };
  }

  // ── Rate limit status (for health checks / dashboards) ───────────────────

  async getRateLimitStatus(): Promise<{ remaining: number; reset: Date } | null> {
    try {
      const redis = await getRedis();
      const [remaining, reset] = await Promise.all([
        redis.get('github:rate_limit:remaining'),
        redis.get('github:rate_limit:reset'),
      ]);
      if (!remaining || !reset) return null;
      return {
        remaining: parseInt(remaining, 10),
        reset: new Date(parseInt(reset, 10) * 1000),
      };
    } catch {
      return null;
    }
  }
}

export const githubService = new GitHubService();
