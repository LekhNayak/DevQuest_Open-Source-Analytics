import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import { isBeginnerLabel } from '../lib/beginnerLabels';

// ─── Errors ──────────────────────────────────────────────────────────────────

/**
 * Thrown when GitHub says we are rate limited, or when our own Redis-backed
 * guard decides not to send a request because the bucket is nearly exhausted.
 *
 * `retryAfter` (whole seconds) is the original field read by routes/repos.ts and is kept.
 */
export class RateLimitError extends Error {
  readonly retryAfter: number;
  readonly retryAfterMs: number;
  readonly resetAt: Date;
  readonly bucket: string;

  constructor(
    retryAfterSeconds: number,
    opts: { bucket?: string; resetAt?: Date; retryAfterMs?: number } = {},
  ) {
    const retryAfterMs = opts.retryAfterMs ?? Math.max(0, Math.round(retryAfterSeconds * 1000));
    const retryAfter = Math.ceil(retryAfterMs / 1000);
    super(`GitHub API rate limit exceeded. Retry after ${retryAfter}s.`);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
    this.retryAfterMs = retryAfterMs;
    this.resetAt = opts.resetAt ?? new Date(Date.now() + retryAfterMs);
    this.bucket = opts.bucket ?? 'server';
  }
}

/** HTTP 401: the token is missing, revoked or expired. */
export class BadCredentialsError extends Error {
  readonly bucket: string;

  constructor(message = 'GitHub rejected the supplied credentials', bucket = 'server') {
    super(message);
    this.name = 'BadCredentialsError';
    this.bucket = bucket;
  }
}

/** HTTP 404 / 410 / 451: the resource does not exist (or is not available to us). */
export class GithubNotFoundError extends Error {
  readonly status: number;

  constructor(message = 'GitHub resource not found', status = 404) {
    super(message);
    this.name = 'GithubNotFoundError';
    this.status = status;
  }
}

/** Any other non-success response (including GraphQL `errors` and network failures with status 0). */
export class GithubHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GithubHttpError';
    this.status = status;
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
  BEGINNER_LABELS: 6 * 60 * 60,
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

/** One page of a GraphQL issue listing. */
export interface IssuePage {
  issues: MappedIssue[];
  hasNextPage: boolean;
  endCursor: string | null;
  /** Issues matching the query's filter across all pages; for the plain OPEN query GitHub's exact open-issue count. */
  totalCount: number;
}

export interface CommitActivity {
  week: number;
  days: number[];
  total: number;
}

export interface MergedPR {
  nodeId: string;
  number: number;
  url: string;
  title: string;
  createdAt: string;
  mergedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  authorAssociation: string;
  authorLogin: string | null;
  mergedByLogin: string | null;
  repo: {
    databaseId: number | null;
    nameWithOwner: string;
    owner: string;
    isFork: boolean;
    isPrivate: boolean;
    stars: number;
    primaryLanguage: string | null;
  };
  closingIssues: { number: number; repoNameWithOwner: string }[];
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
  labels: Array<{ name: string; color: string } | string>;
  assignees: Array<{ login: string; avatar_url: string }> | null;
  user: { login: string; avatar_url: string } | null;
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
    labels:           (i.labels ?? []).map((l) =>
      typeof l === 'string' ? { name: l, color: '' } : { name: l.name, color: l.color },
    ),
    assignees:        (i.assignees ?? []).map(({ login, avatar_url }) => ({ login, avatar_url })),
    author_username:  i.user?.login ?? 'ghost',
    author_avatar_url: i.user?.avatar_url ?? '',
    github_url:       i.html_url,
    comment_count:    i.comments,
    created_at:       i.created_at,
    updated_at:       i.updated_at,
    closed_at:        i.closed_at ?? null,
  };
}

// ─── Redis helpers (never let Redis break a GitHub call) ──────────────────────

type RedisClient = Awaited<ReturnType<typeof getRedis>>;

const REDIS_OP_TIMEOUT_MS = 1_500;
const REDIS_BYPASS_MS     = 15_000;
let redisBypassUntil = 0;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Redis operation timed out after ${ms}ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Runs a Redis operation, resolving `undefined` on any failure. After a failure Redis is skipped
 * for a few seconds so an outage does not add latency to every GitHub call.
 */
async function redisTry<T>(fn: (redis: RedisClient) => Promise<T>): Promise<T | undefined> {
  if (Date.now() < redisBypassUntil) return undefined;
  try {
    const redis = await withTimeout(getRedis(), REDIS_OP_TIMEOUT_MS);
    return await withTimeout(fn(redis), REDIS_OP_TIMEOUT_MS);
  } catch (err) {
    redisBypassUntil = Date.now() + REDIS_BYPASS_MS;
    log.warn('GITHUB', `Redis unavailable, bypassing for ${REDIS_BYPASS_MS / 1000}s: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

// ─── Rate-limit state ─────────────────────────────────────────────────────────

/**
 * GitHub tracks separate limits per resource. `core` (REST) uses the contract keys
 * `github:rl:<bucket>:remaining|reset`; `search` and `graphql` get their own keys so the 30/min
 * search budget can never block core calls (and vice versa).
 */
type RlResource = 'core' | 'search' | 'graphql';

const RL_TTL_SECONDS = 60 * 60;
const RL_MIN_REMAINING: Record<RlResource, number> = { core: 25, graphql: 25, search: 2 };
const RL_LOW_WARN_BELOW = 100;
const RL_DEFAULT_RETRY_MS = 60_000;

function resourceFor(path: string): RlResource {
  const p = path.replace(/^https?:\/\/[^/]+/, '');
  if (p.startsWith('/graphql')) return 'graphql';
  if (p.startsWith('/search/')) return 'search';
  return 'core';
}

function rlKeys(bucket: string, resource: RlResource): { remaining: string; reset: string } {
  const base = resource === 'core' ? `github:rl:${bucket}` : `github:rl:${bucket}:${resource}`;
  return { remaining: `${base}:remaining`, reset: `${base}:reset` };
}

const lastLowWarnAt = new Map<string, number>();

async function recordRateLimit(
  bucket: string,
  resource: RlResource,
  headers: Record<string, string>,
  forceExhaustedUntilMs?: number,
): Promise<void> {
  let remaining = parseInt(headers['x-ratelimit-remaining'] ?? '', 10);
  let resetSec  = parseInt(headers['x-ratelimit-reset'] ?? '', 10);

  if (forceExhaustedUntilMs !== undefined && (Number.isNaN(remaining) || Number.isNaN(resetSec))) {
    // Secondary rate limits carry retry-after but no x-ratelimit-* headers
    remaining = 0;
    resetSec  = Math.ceil(forceExhaustedUntilMs / 1000);
  }
  if (Number.isNaN(remaining) || Number.isNaN(resetSec)) return;

  const keys = rlKeys(bucket, resource);
  await redisTry((r) => Promise.all([
    r.set(keys.remaining, String(remaining), { EX: RL_TTL_SECONDS }),
    r.set(keys.reset,     String(resetSec),  { EX: RL_TTL_SECONDS }),
  ]));

  if (remaining < RL_LOW_WARN_BELOW) {
    const warnKey = `${bucket}:${resource}`;
    const now = Date.now();
    if (now - (lastLowWarnAt.get(warnKey) ?? 0) > 60_000) {
      lastLowWarnAt.set(warnKey, now);
      log.warn('GITHUB', `Rate limit low (${bucket}/${resource}): ${remaining} left, resets at ${new Date(resetSec * 1000).toISOString()}`);
    }
  }
}

/** Throws RateLimitError (without making a request) when the bucket is nearly exhausted. */
async function guard(bucket: string, resource: RlResource): Promise<void> {
  const keys = rlKeys(bucket, resource);
  const state = await redisTry((r) => Promise.all([r.get(keys.remaining), r.get(keys.reset)]));
  if (!state) return;

  const [remainingRaw, resetRaw] = state;
  if (remainingRaw === null || resetRaw === null) return;

  const remaining = parseInt(remainingRaw, 10);
  const resetMs   = parseInt(resetRaw, 10) * 1000;
  if (Number.isNaN(remaining) || Number.isNaN(resetMs)) return;

  if (remaining < RL_MIN_REMAINING[resource] && resetMs > Date.now()) {
    throw new RateLimitError(0, {
      bucket,
      resetAt: new Date(resetMs),
      retryAfterMs: Math.max(resetMs - Date.now(), 1_000),
    });
  }
}

function buildRateLimitError(headers: Record<string, string>, bucket: string): RateLimitError {
  const now = Date.now();
  const retryAfterSec = parseInt(headers['retry-after'] ?? '', 10);
  const resetSec      = parseInt(headers['x-ratelimit-reset'] ?? '', 10);

  let retryAfterMs: number;
  if (!Number.isNaN(retryAfterSec)) {
    retryAfterMs = Math.max(retryAfterSec * 1000, 1_000);
  } else if (!Number.isNaN(resetSec) && resetSec * 1000 > now) {
    retryAfterMs = Math.max(resetSec * 1000 - now, 1_000);
  } else {
    retryAfterMs = RL_DEFAULT_RETRY_MS;
  }
  return new RateLimitError(0, { bucket, retryAfterMs, resetAt: new Date(now + retryAfterMs) });
}

// ─── HTTP client ──────────────────────────────────────────────────────────────

export interface GithubClient {
  bucket: string;
  /**
   * Single REST request. The client itself never caches, so `fresh` is accepted for callers that want
   * to state intent (it also sends `Cache-Control: no-cache`); caching lives in githubService.
   */
  get<T>(
    path: string,
    params?: Record<string, unknown>,
    opts?: { fresh?: boolean },
  ): Promise<{ data: T; headers: Record<string, string>; status: number }>;
  /** Follows `Link: rel="next"` until exhausted or `maxPages` (default 10) is reached. */
  getAllPages<T>(path: string, params?: Record<string, unknown>, maxPages?: number): Promise<T[]>;
  /**
   * With `allowPartial`, a response that carries `data` plus only FORBIDDEN / NOT_FOUND errors (e.g. nodes
   * hidden by an organisation's SAML enforcement) resolves with that data and logs the errors. Without it,
   * any GraphQL error throws. RATE_LIMITED always throws RateLimitError.
   */
  graphql<T>(query: string, variables?: Record<string, unknown>, opts?: { allowPartial?: boolean }): Promise<T>;
}

const API_BASE = 'https://api.github.com';
const DEFAULT_MAX_PAGES = 10;

function normalizeHeaders(raw: unknown): Record<string, string> {
  const source: Record<string, unknown> =
    raw && typeof (raw as { toJSON?: unknown }).toJSON === 'function'
      ? (raw as { toJSON: () => Record<string, unknown> }).toJSON()
      : ((raw ?? {}) as Record<string, unknown>);

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined || v === null) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

function errorMessageOf(body: unknown): string {
  if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') {
    return (body as { message: string }).message;
  }
  return typeof body === 'string' ? body.slice(0, 200) : '';
}

/** Maps a non-2xx response to the error taxonomy. */
function classifyError(
  status: number,
  headers: Record<string, string>,
  body: unknown,
  bucket: string,
  path: string,
): Error {
  const message = errorMessageOf(body);

  const rateLimited =
    status === 429 ||
    (status === 403 && (
      headers['x-ratelimit-remaining'] === '0' ||
      headers['retry-after'] !== undefined ||
      /rate limit/i.test(message)
    ));
  if (rateLimited) return buildRateLimitError(headers, bucket);

  if (status === 401) return new BadCredentialsError(`GitHub rejected the credentials for bucket "${bucket}"`, bucket);
  if (status === 404 || status === 410 || status === 451) {
    return new GithubNotFoundError(`GitHub ${status}: ${path} not found`, status);
  }
  return new GithubHttpError(status, `GitHub API ${status} for ${path}${message ? `: ${message}` : ''}`);
}

function parseNextLink(linkHeader: string | undefined): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (match) {
      const url = match[1];
      // Never follow a pagination link off GitHub's API host (the token would go with it)
      return url.startsWith(`${API_BASE}/`) ? url : null;
    }
  }
  return null;
}

async function fetchPages<T>(
  client: GithubClient,
  path: string,
  params: Record<string, unknown> = {},
  maxPages = DEFAULT_MAX_PAGES,
): Promise<{ items: T[]; truncated: boolean }> {
  const limit = Math.max(1, maxPages);
  const items: T[] = [];
  let url: string | null = path;
  let query: Record<string, unknown> | undefined = { per_page: 100, ...params };
  let pages = 0;

  while (url) {
    const res: { data: unknown; headers: Record<string, string> } = await client.get<unknown>(url, query);
    // 204 No Content (e.g. contributors of an empty repo) arrives as an empty string
    if (Array.isArray(res.data)) items.push(...(res.data as T[]));
    pages++;

    const next = parseNextLink(res.headers['link']);
    if (next && pages >= limit) return { items, truncated: true };
    url = next;
    query = undefined; // the next URL already carries its query string
  }
  return { items, truncated: false };
}

export function createGithubClient(opts: { token?: string; bucket: string }): GithubClient {
  const isServer = opts.token === undefined;
  const bucket   = isServer ? 'server' : opts.bucket;
  let warnedNoToken = false;

  const resolveToken = (): string | undefined => {
    const token = isServer ? process.env.GITHUB_API_TOKEN : opts.token;
    if (!token && !warnedNoToken) {
      warnedNoToken = true;
      log.warn('GITHUB', `No token configured for bucket "${bucket}"; sending unauthenticated requests (60/hr)`);
    }
    return token || undefined;
  };

  const http: AxiosInstance = axios.create({
    baseURL: API_BASE,
    timeout: 15_000,
    validateStatus: () => true, // statuses are classified by hand (202/204 are meaningful)
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'devquest-backend',
    },
  });

  const authHeaders = (): Record<string, string> => {
    const token = resolveToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const send = async (
    resource: RlResource,
    path: string,
    exec: () => Promise<AxiosResponse>,
  ): Promise<{ res: AxiosResponse; headers: Record<string, string> }> => {
    await guard(bucket, resource);

    let res: AxiosResponse;
    try {
      res = await exec();
    } catch (err) {
      const reason = axios.isAxiosError(err) ? (err.code ?? err.message) : String(err);
      throw new GithubHttpError(0, `GitHub request to ${path} failed: ${reason}`, { cause: err });
    }

    const headers = normalizeHeaders(res.headers);
    const limited = res.status === 429 || res.status === 403;
    const retryAfterSec = parseInt(headers['retry-after'] ?? '', 10);
    await recordRateLimit(
      bucket,
      resource,
      headers,
      limited && !Number.isNaN(retryAfterSec) ? Date.now() + retryAfterSec * 1000 : undefined,
    );
    return { res, headers };
  };

  const client: GithubClient = {
    bucket,

    async get<T>(path: string, params?: Record<string, unknown>, o?: { fresh?: boolean }) {
      const resource = resourceFor(path);
      const { res, headers } = await send(resource, path, () =>
        http.get(path, {
          params,
          headers: { ...authHeaders(), ...(o?.fresh ? { 'Cache-Control': 'no-cache' } : {}) },
        }),
      );
      if (res.status >= 400) throw classifyError(res.status, headers, res.data, bucket, path.replace(API_BASE, ''));
      return { data: res.data as T, headers, status: res.status };
    },

    async getAllPages<T>(path: string, params?: Record<string, unknown>, maxPages = DEFAULT_MAX_PAGES) {
      const { items, truncated } = await fetchPages<T>(client, path, params, maxPages);
      if (truncated) log.warn('GITHUB', `getAllPages(${path}) stopped at ${maxPages} pages; results are truncated`);
      return items;
    },

    async graphql<T>(query: string, variables?: Record<string, unknown>, o?: { allowPartial?: boolean }) {
      const { res, headers } = await send('graphql', '/graphql', () =>
        http.post('/graphql', { query, variables }, { headers: authHeaders(), timeout: 30_000 }),
      );
      if (res.status >= 400) throw classifyError(res.status, headers, res.data, bucket, '/graphql');

      const body = res.data as {
        data?: T;
        errors?: Array<{ type?: string; message?: string }>;
      } | undefined;

      if (body?.errors && body.errors.length > 0) {
        if (body.errors.some((e) => e.type === 'RATE_LIMITED')) {
          throw buildRateLimitError(headers, bucket);
        }
        const messages = body.errors.map((e) => e.message ?? e.type ?? 'unknown error').join('; ');
        const onlyInaccessible = body.errors.every((e) => e.type === 'FORBIDDEN' || e.type === 'NOT_FOUND');
        if (o?.allowPartial && onlyInaccessible && body.data !== undefined && body.data !== null) {
          log.warn('GITHUB', `GraphQL partial result (${body.errors.length} inaccessible): ${messages.slice(0, 300)}`);
          return body.data;
        }
        throw new GithubHttpError(res.status, `GitHub GraphQL error: ${messages}`);
      }
      if (!body || body.data === undefined || body.data === null) {
        throw new GithubHttpError(res.status, 'GitHub GraphQL returned no data');
      }
      return body.data;
    },
  };

  return client;
}

/** Shared client authenticated with GITHUB_API_TOKEN. */
export const serverClient: GithubClient = createGithubClient({ bucket: 'server' });

// ─── GraphQL: merged pull requests + viewer ───────────────────────────────────

const SEARCH_MERGED_PRS_QUERY = /* GraphQL */ `
  query SearchMergedPullRequests($q: String!, $after: String) {
    search(type: ISSUE, first: 50, after: $after, query: $q) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          id
          number
          url
          title
          createdAt
          mergedAt
          additions
          deletions
          changedFiles
          authorAssociation
          author { login }
          mergedBy { login }
          baseRepository {
            databaseId
            nameWithOwner
            isFork
            isPrivate
            stargazerCount
            primaryLanguage { name }
            owner { login }
          }
          closingIssuesReferences(first: 10) {
            nodes { number repository { nameWithOwner } }
          }
        }
      }
    }
  }
`;

interface GqlPullRequestNode {
  id?: string;
  number: number;
  url: string;
  title: string;
  createdAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  authorAssociation: string;
  author: { login: string } | null;
  mergedBy: { login: string } | null;
  baseRepository: {
    databaseId: number | null;
    nameWithOwner: string;
    isFork: boolean;
    isPrivate: boolean;
    stargazerCount: number;
    primaryLanguage: { name: string } | null;
    owner: { login: string };
  } | null;
  closingIssuesReferences: {
    nodes: Array<{ number: number; repository: { nameWithOwner: string } } | null> | null;
  } | null;
}

interface GqlSearchMergedPRsData {
  search: {
    issueCount: number;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<GqlPullRequestNode | Record<string, never> | null>;
  };
}

/** GitHub search wants `YYYY-MM-DDTHH:MM:SSZ` (no milliseconds). */
function toSearchTimestamp(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export async function searchMergedPullRequests(
  client: GithubClient,
  q: { login: string; from: Date; to: Date; after?: string | null },
): Promise<{ prs: MergedPR[]; hasNextPage: boolean; endCursor: string | null; issueCount: number }> {
  // The login is interpolated into a search query: refuse anything that could add qualifiers
  if (!GITHUB_LOGIN_RE.test(q.login)) {
    throw new Error(`Invalid GitHub login: ${JSON.stringify(q.login)}`);
  }

  const searchQuery =
    `is:pr is:merged is:public author:${q.login} -user:${q.login} ` +
    `merged:${toSearchTimestamp(q.from)}..${toSearchTimestamp(q.to)} sort:updated-asc`;

  // allowPartial: a SAML-protected org's PRs come back as null nodes plus FORBIDDEN errors; the rest is still usable
  const data = await client.graphql<GqlSearchMergedPRsData>(
    SEARCH_MERGED_PRS_QUERY,
    { q: searchQuery, after: q.after ?? null },
    { allowPartial: true },
  );
  const { issueCount, pageInfo, nodes } = data.search;

  if (issueCount > 1000) {
    log.warn('GITHUB', `Search for merged PRs by ${q.login} matched ${issueCount} results; GitHub only returns the first 1000. Use a narrower window.`);
  }

  const prs: MergedPR[] = [];
  for (const node of nodes) {
    const n = node as GqlPullRequestNode | null;
    // Non-PR search hits come back as `{}`; PRs whose base repo was deleted have no baseRepository
    if (!n || !n.id || !n.mergedAt || !n.baseRepository) continue;

    const repo = n.baseRepository;
    prs.push({
      nodeId:            n.id,
      number:            n.number,
      url:               n.url,
      title:             n.title,
      createdAt:         n.createdAt,
      mergedAt:          n.mergedAt,
      additions:         n.additions,
      deletions:         n.deletions,
      changedFiles:      n.changedFiles,
      authorAssociation: n.authorAssociation,
      authorLogin:       n.author?.login ?? null,
      mergedByLogin:     n.mergedBy?.login ?? null,
      repo: {
        databaseId:      repo.databaseId ?? null,
        nameWithOwner:   repo.nameWithOwner,
        owner:           repo.owner.login,
        isFork:          repo.isFork,
        isPrivate:       repo.isPrivate,
        stars:           repo.stargazerCount,
        primaryLanguage: repo.primaryLanguage?.name ?? null,
      },
      closingIssues: (n.closingIssuesReferences?.nodes ?? [])
        .filter((i): i is { number: number; repository: { nameWithOwner: string } } => i !== null && !!i.repository)
        .map((i) => ({ number: i.number, repoNameWithOwner: i.repository.nameWithOwner })),
    });
  }

  return {
    prs,
    hasNextPage: pageInfo.hasNextPage,
    endCursor:   pageInfo.endCursor ?? null,
    issueCount,
  };
}

export async function getViewer(
  client: GithubClient,
): Promise<{ login: string; databaseId: number; avatarUrl: string }> {
  const data = await client.graphql<{
    viewer: { login: string; databaseId: number; avatarUrl: string };
  }>(`query Viewer { viewer { login databaseId avatarUrl } }`);
  return {
    login:      data.viewer.login,
    databaseId: data.viewer.databaseId,
    avatarUrl:  data.viewer.avatarUrl,
  };
}

// ─── GraphQL: repository issues ───────────────────────────────────────────────
// Unlike REST `GET /repos/{o}/{r}/issues` these return issues only (no pull requests taking up pages)
// and carry `totalCount`, GitHub's exact count for the filter. A 100-issue page costs ~2 of the 5000
// hourly GraphQL points.

const ISSUE_FIELDS = /* GraphQL */ `
  fragment IssueFields on Issue {
    number
    title
    body
    state
    url
    createdAt
    updatedAt
    closedAt
    comments { totalCount }
    author { login avatarUrl }
    labels(first: 30) { nodes { name color } }
    assignees(first: 10) { nodes { login avatarUrl } }
  }
`;

/** Open issues, newest first: the order of GitHub's Issues tab. */
const OPEN_ISSUES_QUERY = /* GraphQL */ `
  query OpenIssues($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(states: [OPEN], first: 100, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { ...IssueFields }
      }
    }
  }
  ${ISSUE_FIELDS}
`;

/** Open AND closed issues updated since a point in time, oldest-updated first so a cut-off run can resume. */
const UPDATED_ISSUES_QUERY = /* GraphQL */ `
  query UpdatedIssues($owner: String!, $name: String!, $since: DateTime!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(
        states: [OPEN, CLOSED]
        first: 100
        after: $after
        filterBy: { since: $since }
        orderBy: { field: UPDATED_AT, direction: ASC }
      ) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { ...IssueFields }
      }
    }
  }
  ${ISSUE_FIELDS}
`;

/** Open issues carrying ANY of the given labels (verified: `filterBy.labels` is OR, not AND). */
const LABELED_ISSUES_QUERY = /* GraphQL */ `
  query LabeledIssues($owner: String!, $name: String!, $labels: [String!], $after: String) {
    repository(owner: $owner, name: $name) {
      issues(
        states: [OPEN]
        first: 100
        after: $after
        filterBy: { labels: $labels }
        orderBy: { field: CREATED_AT, direction: DESC }
      ) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { ...IssueFields }
      }
    }
  }
  ${ISSUE_FIELDS}
`;

const REPO_LABELS_QUERY = /* GraphQL */ `
  query RepoLabels($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      labels(first: 100, after: $after, orderBy: { field: NAME, direction: ASC }) {
        pageInfo { hasNextPage endCursor }
        nodes { name }
      }
    }
  }
`;

interface GqlIssueNode {
  number: number;
  title: string;
  body: string | null;
  state: 'OPEN' | 'CLOSED';
  url: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  comments: { totalCount: number } | null;
  /** null for deleted ("ghost") accounts */
  author: { login: string; avatarUrl: string } | null;
  labels: { nodes: Array<{ name: string; color: string } | null> | null } | null;
  assignees: { nodes: Array<{ login: string; avatarUrl: string } | null> | null } | null;
}

interface GqlIssuesData {
  repository: {
    issues: {
      totalCount: number;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<GqlIssueNode | null> | null;
    };
  } | null;
}

interface GqlLabelsData {
  repository: {
    labels: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ name: string } | null> | null;
    } | null;
  } | null;
}

function mapGqlIssue(n: GqlIssueNode): MappedIssue {
  return {
    external_id:       String(n.number),
    source:            'github',
    title:             n.title,
    // GraphQL returns '' for an empty body where REST (and the webhook payload) return null
    body:              n.body === '' ? null : n.body,
    state:             n.state === 'OPEN' ? 'open' : 'closed',
    labels:            (n.labels?.nodes ?? [])
      .filter((l): l is { name: string; color: string } => l !== null)
      .map((l) => ({ name: l.name, color: l.color })),
    assignees:         (n.assignees?.nodes ?? [])
      .filter((a): a is { login: string; avatarUrl: string } => a !== null)
      .map((a) => ({ login: a.login, avatar_url: a.avatarUrl })),
    author_username:   n.author?.login ?? 'ghost',
    author_avatar_url: n.author?.avatarUrl ?? '',
    github_url:        n.url,
    comment_count:     n.comments?.totalCount ?? 0,
    created_at:        n.createdAt,
    updated_at:        n.updatedAt,
    closed_at:         n.closedAt ?? null,
  };
}

/** A missing or inaccessible repository is a GraphQL error, not an HTTP 404: translate it. */
function rethrowMissingRepo(err: unknown, owner: string, repo: string): never {
  if (err instanceof GithubHttpError && /Could not resolve to a Repository/i.test(err.message)) {
    throw new GithubNotFoundError(`GitHub: repository ${owner}/${repo} not found`, 404);
  }
  throw err;
}

async function fetchIssuePage(
  client: GithubClient,
  query: string,
  owner: string,
  repo: string,
  variables: Record<string, unknown>,
): Promise<IssuePage> {
  let data: GqlIssuesData;
  try {
    data = await client.graphql<GqlIssuesData>(query, { owner, name: repo, ...variables });
  } catch (err) {
    return rethrowMissingRepo(err, owner, repo);
  }

  const conn = data.repository?.issues;
  if (!conn) throw new GithubNotFoundError(`GitHub: repository ${owner}/${repo} not found`, 404);

  // A cursor-less "next page" would silently end a pass early and let the reconcile step close live issues
  if (conn.pageInfo.hasNextPage && !conn.pageInfo.endCursor) {
    throw new GithubHttpError(200, `GitHub GraphQL: ${owner}/${repo} has another issue page but no endCursor`);
  }

  return {
    issues:      (conn.nodes ?? []).filter((n): n is GqlIssueNode => n !== null).map(mapGqlIssue),
    hasNextPage: conn.pageInfo.hasNextPage,
    endCursor:   conn.pageInfo.endCursor ?? null,
    totalCount:  conn.totalCount,
  };
}

/** Labels are listed 100 per page; no repository comes close to this many. */
const LABEL_MAX_PAGES = 10;
/** More beginner label names than this is a sign something is off; the rest is ignored. */
const MAX_BEGINNER_LABELS = 20;

// ─── Service ──────────────────────────────────────────────────────────────────

interface CacheOpts<T> {
  /** Skip the cache read (the fresh result is still written back). */
  fresh?: boolean;
  /** Return false to keep a result out of the cache (e.g. GitHub's 202 "still computing"). */
  shouldCache?: (data: T) => boolean;
}

class GitHubService {
  constructor(private readonly client: GithubClient) {}

  // ── Cache helper ──────────────────────────────────────────────────────────
  // Only Redis get/set failures fall back to a live fetch. Errors thrown by the fetcher propagate
  // untouched and the fetcher is never run a second time.

  private async cached<T>(
    key: string,
    ttl: number,
    fetcher: () => Promise<T>,
    opts: CacheOpts<T> = {},
  ): Promise<T> {
    if (!opts.fresh) {
      const hit = await redisTry((r) => r.get(key));
      if (hit) {
        try {
          return JSON.parse(hit) as T;
        } catch {
          // corrupt cache entry: ignore and refetch
        }
      }
    }

    const data = await fetcher();

    if (!opts.shouldCache || opts.shouldCache(data)) {
      await redisTry((r) => r.setEx(key, ttl, JSON.stringify(data)));
    }
    return data;
  }

  private key(...parts: (string | number)[]): string {
    return `github:${parts.join(':')}`;
  }

  private repoPath(owner: string, repo: string): string {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Public methods
  // ─────────────────────────────────────────────────────────────────────────

  async getRepo(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<MappedRepo> {
    return this.cached(
      this.key('repo', owner, repo),
      TTL.REPO,
      async () => mapRepo((await this.client.get<GHRepo>(this.repoPath(owner, repo))).data),
      opts,
    );
  }

  async getRepoLanguages(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<RepoLanguage[]> {
    return this.cached(
      this.key('languages', owner, repo),
      TTL.LANGUAGES,
      async () => {
        const { data: raw } = await this.client.get<Record<string, number>>(`${this.repoPath(owner, repo)}/languages`);
        const total = Object.values(raw).reduce((sum, b) => sum + b, 0);
        return Object.entries(raw).map(([language, bytes]) => ({
          language,
          bytes,
          percentage: total > 0 ? Math.round((bytes / total) * 10000) / 100 : 0,
        }));
      },
      opts,
    );
  }

  async getRepoTopics(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<string[]> {
    return this.cached(
      this.key('topics', owner, repo),
      TTL.TOPICS,
      async () => {
        const { data } = await this.client.get<{ names: string[] }>(`${this.repoPath(owner, repo)}/topics`);
        return data.names ?? [];
      },
      opts,
    );
  }

  /** First page (up to 100) of contributors. Use getAllContributors for more. */
  async getRepoContributors(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<Contributor[]> {
    return this.cached(
      this.key('contributors', owner, repo),
      TTL.CONTRIBUTORS,
      async () => {
        const { data } = await this.client.get<unknown>(
          `${this.repoPath(owner, repo)}/contributors`,
          { per_page: 100 },
        );
        return mapContributors(data); // 204 (empty repo) arrives as ''
      },
      opts,
    );
  }

  async getRepoReadme(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<string> {
    return this.cached(
      this.key('readme', owner, repo),
      TTL.README,
      async () => {
        const { data } = await this.client.get<{ content: string; encoding: string }>(
          `${this.repoPath(owner, repo)}/readme`,
        );
        if (data.encoding !== 'base64') return data.content;
        return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf-8');
      },
      opts,
    );
  }

  async getRepoIssues(
    owner: string,
    repo: string,
    page = 1,
    perPage = 100,
    since?: string,
    state: 'open' | 'closed' | 'all' = 'open',
  ): Promise<MappedIssue[]> {
    const fetchPage = async (): Promise<MappedIssue[]> => {
      const { data } = await this.client.get<GHIssue[]>(`${this.repoPath(owner, repo)}/issues`, {
        state,
        per_page: perPage,
        page,
        since,
      });
      // The issues endpoint returns pull requests too: exclude them
      return (Array.isArray(data) ? data : []).filter((i) => !i.pull_request).map(mapIssue);
    };

    // Incremental (since-based) syncs must always see fresh data: caching one could drop issues
    // updated between the cached response and the next watermark.
    if (since) return fetchPage();

    return this.cached(
      this.key('issues', owner, repo, state, since ?? 'none', page, perPage),
      TTL.ISSUES,
      fetchPage,
    );
  }

  /** Single issue; null when it does not exist (404/410) or is actually a pull request. */
  async getIssue(owner: string, repo: string, number: number): Promise<MappedIssue | null> {
    try {
      const { data } = await this.client.get<GHIssue>(`${this.repoPath(owner, repo)}/issues/${number}`);
      if (!data || data.pull_request) return null;
      return mapIssue(data);
    } catch (err) {
      if (err instanceof GithubNotFoundError) return null;
      throw err;
    }
  }

  // ── GraphQL issue listing (used by the issue sync; never cached: syncs need fresh data) ──

  /** One page (100) of OPEN issues, newest first. `totalCount` is GitHub's exact open-issue count. */
  async getOpenIssuesPage(owner: string, repo: string, after: string | null = null): Promise<IssuePage> {
    return fetchIssuePage(this.client, OPEN_ISSUES_QUERY, owner, repo, { after });
  }

  /** One page (100) of OPEN and CLOSED issues updated at or after `since`, oldest-updated first. */
  async getIssuesUpdatedSincePage(
    owner: string,
    repo: string,
    since: string,
    after: string | null = null,
  ): Promise<IssuePage> {
    return fetchIssuePage(this.client, UPDATED_ISSUES_QUERY, owner, repo, { since, after });
  }

  /**
   * Issues updated since `since` (open and closed, oldest-updated first), at most `maxPages` pages.
   * When truncated, the last issue's `updated_at` is where the next run should resume.
   */
  async listIssuesUpdatedSince(
    owner: string,
    repo: string,
    since: string,
    maxPages: number,
  ): Promise<{ issues: MappedIssue[]; truncated: boolean }> {
    const issues: MappedIssue[] = [];
    let after: string | null = null;
    for (let page = 1; ; page++) {
      const p = await this.getIssuesUpdatedSincePage(owner, repo, since, after);
      issues.push(...p.issues);
      if (!p.hasNextPage) return { issues, truncated: false };
      if (page >= maxPages) return { issues, truncated: true };
      after = p.endCursor;
    }
  }

  /**
   * Names of the repository's labels that count as "beginner" (isBeginnerLabel), as GitHub spells them.
   * Cached for hours: labels rarely change and the sync asks on every run.
   */
  async getBeginnerLabelNames(owner: string, repo: string, opts?: { fresh?: boolean }): Promise<string[]> {
    return this.cached(
      this.key('beginner-labels', owner, repo),
      TTL.BEGINNER_LABELS,
      async () => {
        const names: string[] = [];
        let after: string | null = null;
        for (let page = 1; page <= LABEL_MAX_PAGES; page++) {
          let data: GqlLabelsData;
          try {
            data = await this.client.graphql<GqlLabelsData>(REPO_LABELS_QUERY, { owner, name: repo, after });
          } catch (err) {
            return rethrowMissingRepo(err, owner, repo);
          }
          if (!data.repository) throw new GithubNotFoundError(`GitHub: repository ${owner}/${repo} not found`, 404);
          const labels = data.repository.labels;
          if (!labels) break;

          for (const l of labels.nodes ?? []) if (l && isBeginnerLabel(l.name)) names.push(l.name);
          if (!labels.pageInfo.hasNextPage) break;
          if (page === LABEL_MAX_PAGES) {
            log.warn('GITHUB', `${owner}/${repo}: more than ${LABEL_MAX_PAGES * 100} labels; later ones are not checked for beginner labels`);
            break;
          }
          after = labels.pageInfo.endCursor;
        }
        if (names.length > MAX_BEGINNER_LABELS) {
          log.warn('GITHUB', `${owner}/${repo}: ${names.length} beginner labels; using the first ${MAX_BEGINNER_LABELS}`);
        }
        return names.slice(0, MAX_BEGINNER_LABELS);
      },
      opts,
    );
  }

  /**
   * Every OPEN issue carrying a beginner label (newest first), at most `maxPages` pages. A repo rarely
   * has more than one page of them, so this normally completes. `labels` are the names that matched.
   */
  async listOpenBeginnerIssues(
    owner: string,
    repo: string,
    maxPages: number,
  ): Promise<{ issues: MappedIssue[]; truncated: boolean; labels: string[] }> {
    const labels = await this.getBeginnerLabelNames(owner, repo);
    if (labels.length === 0) return { issues: [], truncated: false, labels };

    const issues: MappedIssue[] = [];
    let after: string | null = null;
    for (let page = 1; ; page++) {
      const p = await fetchIssuePage(this.client, LABELED_ISSUES_QUERY, owner, repo, { labels, after });
      issues.push(...p.issues);
      if (!p.hasNextPage) return { issues, truncated: false, labels };
      if (page >= maxPages) return { issues, truncated: true, labels };
      after = p.endCursor;
    }
  }

  /**
   * REST listing (issues and pull requests are mixed; PRs are filtered out after the fact, so a page can
   * hold far fewer than 100 issues). The sync now uses the GraphQL methods above; kept for other callers.
   * Not cached.
   */
  async listIssues(
    owner: string,
    repo: string,
    o: { state: 'open' | 'closed' | 'all'; since?: string; maxPages?: number },
  ): Promise<{ issues: MappedIssue[]; truncated: boolean }> {
    const params: Record<string, unknown> = { state: o.state, per_page: 100 };
    if (o.since) {
      params.since     = o.since;
      params.sort      = 'updated';
      params.direction = 'asc';
    }
    const { items, truncated } = await fetchPages<GHIssue>(
      this.client,
      `${this.repoPath(owner, repo)}/issues`,
      params,
      o.maxPages ?? DEFAULT_MAX_PAGES,
    );
    return { issues: items.filter((i) => !i.pull_request).map(mapIssue), truncated };
  }

  /** Up to `maxPages` x 100 contributors. An empty repository (204) yields []. Not cached. */
  async getAllContributors(owner: string, repo: string, maxPages = 5): Promise<Contributor[]> {
    const { items, truncated } = await fetchPages<unknown>(
      this.client,
      `${this.repoPath(owner, repo)}/contributors`,
      { per_page: 100 },
      maxPages,
    );
    if (truncated) log.warn('GITHUB', `${owner}/${repo}: contributors truncated at ${maxPages} pages`);
    return mapContributors(items);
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
        const { data } = await this.client.get<unknown[]>(`${this.repoPath(owner, repo)}/commits`, {
          path: filePath,
          per_page: 50,
        });
        return Array.isArray(data) ? data.length : 0;
      },
    );
  }

  async getRepoCommitActivity(owner: string, repo: string): Promise<CommitActivity[]> {
    return this.cached<CommitActivity[]>(
      this.key('commit_activity', owner, repo),
      TTL.COMMIT_ACTIVITY,
      async () => {
        // GitHub answers 202 with an empty body while it computes the stats
        const { data, status } = await this.client.get<CommitActivity[] | ''>(
          `${this.repoPath(owner, repo)}/stats/commit_activity`,
        );
        return status === 200 && Array.isArray(data) ? data : [];
      },
      { shouldCache: (activity) => activity.length > 0 },
    );
  }

  async searchRepos(
    query: string,
    language?: string,
    page = 1,
  ): Promise<{ repos: MappedRepo[]; totalCount: number }> {
    const q = language ? `${query} language:${language}` : query;

    return this.cached(
      this.key('search', q, page),
      TTL.SEARCH,
      async () => {
        const { data } = await this.client.get<GHSearchResult>('/search/repositories', {
          q,
          sort: 'stars',
          order: 'desc',
          per_page: 30,
          page,
        });
        return { repos: data.items.map(mapRepo), totalCount: data.total_count };
      },
    );
  }

  async getPullRequest(
    owner: string,
    repo: string,
    pullNumber: number,
  ): Promise<{ author: string; merged: boolean; body: string | null; repoFullName: string }> {
    const { data: raw } = await this.client.get<{
      user: { login: string } | null;
      merged: boolean;
      body: string | null;
      base: { repo: { full_name: string } };
    }>(`${this.repoPath(owner, repo)}/pulls/${pullNumber}`);
    return {
      author:       raw.user?.login ?? 'ghost',
      merged:       raw.merged,
      body:         raw.body,
      repoFullName: raw.base.repo.full_name,
    };
  }

  /** Author login and merged flag of a PR; null when the PR does not exist. */
  async getPullRequestAuthor(
    owner: string,
    repo: string,
    number: number,
  ): Promise<{ login: string | null; merged: boolean } | null> {
    try {
      const { data } = await this.client.get<{ user: { login: string } | null; merged?: boolean; merged_at?: string | null }>(
        `${this.repoPath(owner, repo)}/pulls/${number}`,
      );
      return { login: data.user?.login ?? null, merged: data.merged ?? !!data.merged_at };
    } catch (err) {
      if (err instanceof GithubNotFoundError) return null;
      throw err;
    }
  }

  // ── Rate limit status (for health checks / dashboards) ───────────────────

  async getRateLimitStatus(bucket = 'server'): Promise<{ remaining: number; reset: Date } | null> {
    const keys = rlKeys(bucket, 'core');
    const state = await redisTry((r) => Promise.all([r.get(keys.remaining), r.get(keys.reset)]));
    if (!state || !state[0] || !state[1]) return null;
    return {
      remaining: parseInt(state[0], 10),
      reset: new Date(parseInt(state[1], 10) * 1000),
    };
  }
}

function mapContributors(raw: unknown): Contributor[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<{ login?: string; avatar_url?: string; contributions?: number }>)
    .filter((c) => typeof c.login === 'string' && c.login.length > 0)
    .map((c) => ({
      login:         c.login as string,
      avatar_url:    c.avatar_url ?? '',
      contributions: c.contributions ?? 0,
    }));
}

export const githubService = new GitHubService(serverClient);
