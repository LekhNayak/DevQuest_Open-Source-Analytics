import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Info, Trophy } from 'lucide-react';
import { getGroups, getLeaderboardV2, getStatsOverview } from '../api/groups';
import { getApiErrorCode, getApiErrorStatus } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { useMeta } from '../hooks/useMeta';
import { Button, EmptyState, ErrorState } from '../components/ui';
import { LeaderboardTable, PageNav, PeriodTabs, StatTile } from '../components/stats';
import { PERIOD_LABELS } from '../components/stats/PeriodTabs';
import { DIFFICULTIES, DIFFICULTY_LABEL, FALLBACK_POINTS } from '../components/stats/chartTheme';
import { formatBucketLong, formatInt, pluralize } from '../components/stats/statsFormat';
import { cn } from '../utils/cn';
import type { GroupSummary, LeaderboardResponse, Period } from '../types';

const COLLEGE = 'college';
const PAGE_SIZE = 25;
const PERIODS: readonly Period[] = ['week', 'month', 'all'];

// ─── Group slugs (fixed by the backend contract) ──────────────────────────────

interface CollegeSlot {
  branch: string | null;
  year: string | null;
}

/** college | college-branch-<b> | college-year-<y> | college-<b>-<y>; null for any other group (rooms). */
function parseCollegeSlug(slug: string): CollegeSlot | null {
  if (slug === COLLEGE) return { branch: null, year: null };
  const branch = /^college-branch-([a-z0-9]+)$/.exec(slug);
  if (branch) return { branch: branch[1]!, year: null };
  const year = /^college-year-([a-z0-9]+)$/.exec(slug);
  if (year) return { branch: null, year: year[1]! };
  const combo = /^college-([a-z0-9]+)-([a-z0-9]+)$/.exec(slug);
  if (combo) return { branch: combo[1]!, year: combo[2]! };
  return null;
}

function collegeSlug({ branch, year }: CollegeSlot): string {
  if (branch && year) return `${COLLEGE}-${branch}-${year}`;
  if (branch) return `${COLLEGE}-branch-${branch}`;
  if (year) return `${COLLEGE}-year-${year}`;
  return COLLEGE;
}

function isPeriod(v: string | null): v is Period {
  return v !== null && (PERIODS as readonly string[]).includes(v);
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function LeaderboardPage() {
  const [params, setParams] = useSearchParams();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authUsername = useAuthStore((s) => s.user?.github_username);
  const [showZero, setShowZero] = useState(false);

  const group = (params.get('group') ?? COLLEGE).toLowerCase();
  const periodParam = params.get('period');
  const period: Period = isPeriod(periodParam) ? periodParam : 'all';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  useEffect(() => {
    document.title = 'Leaderboard — DevQuest';
  }, []);

  function update(next: { group?: string; period?: Period; page?: number }) {
    const p = new URLSearchParams(params);
    const g = next.group ?? group;
    const per = next.period ?? period;
    const pg = next.page ?? 1; // any filter change goes back to page 1
    if (g === COLLEGE) p.delete('group'); else p.set('group', g);
    if (per === 'all') p.delete('period'); else p.set('period', per);
    if (pg === 1) p.delete('page'); else p.set('page', String(pg));
    setParams(p, { replace: true });
  }

  const groupsQ = useQuery({
    queryKey: ['leaderboard', 'groups', isAuthenticated],
    queryFn: getGroups,
    staleTime: 5 * 60_000,
  });

  const boardQ = useQuery({
    queryKey: ['leaderboard', group, period, page, isAuthenticated],
    queryFn: () => getLeaderboardV2({ group, period, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    retry: (count, err) => {
      const status = getApiErrorStatus(err);
      return status !== 404 && status !== 403 && count < 1;
    },
  });

  const overviewQ = useQuery({
    queryKey: ['stats', 'overview', group],
    queryFn: () => getStatsOverview(group),
    retry: false,
  });

  const board = boardQ.data;
  const refreshing = boardQ.isPlaceholderData;

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex items-center gap-3 mb-1">
        <div className="h-10 w-10 rounded-[12px] border-2 border-black bg-warning neo-shadow flex items-center justify-center flex-shrink-0">
          <Trophy className="h-5 w-5 text-black" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-black text-black font-display">Leaderboard</h1>
      </div>
      <p className="text-sm font-bold text-[#666666] mb-5">
        Ranked by points from merged pull requests. Ties share a rank; members without points are unranked.
      </p>

      {/* One filter row above everything it scopes */}
      <div className="space-y-3 mb-5">
        <GroupSelector
          group={group}
          groups={groupsQ.data}
          isError={groupsQ.isError}
          onRetry={() => void groupsQ.refetch()}
          onSelect={(slug) => update({ group: slug })}
        />
        <div className="flex items-center gap-3 flex-wrap">
          <PeriodTabs value={period} onChange={(p) => update({ period: p })} label="Leaderboard period" />
          {board && (
            <span className="text-xs font-bold text-[#666666]">
              {board.window.from ? `Since ${formatBucketLong(board.window.from.slice(0, 10))} (UTC)` : 'Since the beginning'}
            </span>
          )}
        </div>
      </div>

      {boardQ.isPending ? (
        <LeaderboardTable entries={undefined} isLoading className="bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden" />
      ) : boardQ.isError && !board ? (
        <BoardError
          error={boardQ.error}
          onRetry={() => void boardQ.refetch()}
          retrying={boardQ.isFetching}
          onReset={() => update({ group: COLLEGE })}
        />
      ) : board ? (
        <>
          <OverviewTiles overview={overviewQ.data} loading={overviewQ.isPending} groupName={board.group.name} />
          <BoardCard
            board={board}
            groups={groupsQ.data}
            period={period}
            refreshing={refreshing}
            showZero={showZero}
            onToggleZero={setShowZero}
            onPage={(p) => update({ page: p })}
            authUsername={authUsername}
            isAuthenticated={isAuthenticated}
          />
        </>
      ) : null}

      <ScoringNote />
    </main>
  );
}

// ─── Group selector ───────────────────────────────────────────────────────────

const chipBase =
  'px-3.5 py-1.5 text-xs font-bold border-2 border-black rounded-full neo-shadow-sm transition-colors ' +
  'focus:outline-none focus-visible:ring-4 focus-visible:ring-brand disabled:opacity-40 disabled:cursor-not-allowed';

function Chip({
  label,
  active,
  disabled,
  title,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(chipBase, active ? 'bg-brand text-black' : 'bg-white text-black hover:bg-surface')}
    >
      {label}
    </button>
  );
}

function GroupSelector({
  group,
  groups,
  isError,
  onRetry,
  onSelect,
}: {
  group: string;
  groups: GroupSummary[] | undefined;
  isError: boolean;
  onRetry: () => void;
  onSelect: (slug: string) => void;
}) {
  const slot = parseCollegeSlug(group);
  const model = useMemo(() => {
    const slugs = new Set((groups ?? []).map((g) => g.slug));
    const branches: string[] = [];
    const years: string[] = [];
    const rooms: GroupSummary[] = [];
    for (const g of groups ?? []) {
      const parsed = parseCollegeSlug(g.slug);
      if (!parsed) rooms.push(g);
      else if (parsed.branch && !parsed.year) branches.push(parsed.branch);
      else if (parsed.year && !parsed.branch) years.push(parsed.year);
    }
    return { slugs, branches, years, rooms };
  }, [groups]);

  if (isError && !groups) {
    return (
      <div role="alert" className="flex items-center gap-3 text-xs font-bold text-red-700 flex-wrap">
        Could not load the group list.
        <button type="button" onClick={onRetry} className="underline text-black hover:text-brand-dark">Try again</button>
      </div>
    );
  }
  if (!groups) {
    return <div className="h-8 w-64 bg-white/60 border-2 border-black rounded-full animate-pulse" aria-hidden="true" />;
  }

  const base: CollegeSlot = slot ?? { branch: null, year: null };
  const target = (patch: Partial<CollegeSlot>): string => collegeSlug({ ...base, ...patch });
  const exists = (slug: string) => model.slugs.has(slug);
  const label = (code: string) => code.toUpperCase();

  return (
    <div className="space-y-2">
      {model.branches.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Branch">
          <span className="text-xs font-black text-black w-14">Branch</span>
          <Chip
            label="All"
            active={slot !== null && slot.branch === null}
            onClick={() => onSelect(target({ branch: null }))}
          />
          {model.branches.map((b) => {
            const slug = target({ branch: b });
            return (
              <Chip
                key={b}
                label={label(b)}
                active={slot?.branch === b}
                disabled={!exists(slug)}
                title={exists(slug) ? undefined : 'No group for this combination'}
                onClick={() => onSelect(slug)}
              />
            );
          })}
        </div>
      )}
      {model.years.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Year">
          <span className="text-xs font-black text-black w-14">Year</span>
          <Chip
            label="All"
            active={slot !== null && slot.year === null}
            onClick={() => onSelect(target({ year: null }))}
          />
          {model.years.map((y) => {
            const slug = target({ year: y });
            return (
              <Chip
                key={y}
                label={label(y)}
                active={slot?.year === y}
                disabled={!exists(slug)}
                title={exists(slug) ? undefined : 'No group for this combination'}
                onClick={() => onSelect(slug)}
              />
            );
          })}
        </div>
      )}
      {model.rooms.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Rooms">
          <span className="text-xs font-black text-black w-14">Rooms</span>
          {model.rooms.map((r) => (
            <Chip key={r.slug} label={r.name} active={group === r.slug} onClick={() => onSelect(r.slug)} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Overview ─────────────────────────────────────────────────────────────────

function OverviewTiles({
  overview,
  loading,
  groupName,
}: {
  overview: Awaited<ReturnType<typeof getStatsOverview>> | undefined;
  loading: boolean;
  groupName: string;
}) {
  if (!loading && !overview) return null;
  return (
    <section aria-label={`${groupName} overview, all time`} className="mb-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Competing members"
          value={overview?.competing ?? 0}
          loading={loading}
          hint={overview ? `of ${formatInt(overview.members)} in ${groupName}` : undefined}
        />
        <StatTile label="Merged PRs" value={overview?.mergedPrs ?? 0} loading={loading} hint="all time" />
        <StatTile label="Points awarded" value={overview?.pointsAwarded ?? 0} loading={loading} hint="all time" />
        <StatTile label="Repositories" value={overview?.reposContributed ?? 0} loading={loading} hint="contributed to" />
      </div>
      {overview && overview.topLanguages.length > 0 && (
        <p className="mt-3 text-xs font-bold text-[#666666] flex items-center gap-2 flex-wrap">
          <span>Top languages by merged PRs</span>
          {overview.topLanguages.map((l) => (
            <span key={l.language} className="px-2 py-0.5 text-black bg-white border-2 border-black rounded-full">
              {l.language} <span className="text-[#666666]">{formatInt(l.prs)}</span>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

// ─── Board ────────────────────────────────────────────────────────────────────

function BoardCard({
  board,
  groups,
  period,
  refreshing,
  showZero,
  onToggleZero,
  onPage,
  authUsername,
  isAuthenticated,
}: {
  board: LeaderboardResponse;
  groups: GroupSummary[] | undefined;
  period: Period;
  refreshing: boolean;
  showZero: boolean;
  onToggleZero: (v: boolean) => void;
  onPage: (page: number) => void;
  authUsername: string | null | undefined;
  isAuthenticated: boolean;
}) {
  const { entries, pagination, me } = board;
  const visible = showZero ? entries : entries.filter((e) => e.rank !== null);
  const hidden = entries.length - visible.length;

  const meEntry = me?.entry ?? null;
  const meOnPage = meEntry
    ? entries.some((e) => e.user.username.toLowerCase() === meEntry.user.username.toLowerCase())
    : false;
  const highlight = meEntry?.user.username ?? authUsername ?? null;
  const memberOfGroup = groups?.find((g) => g.slug === board.group.slug)?.isMember;

  return (
    <section
      aria-label={`${board.group.name} leaderboard, ${PERIOD_LABELS[period]}`}
      className="bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 flex-wrap border-b-2 border-black">
        <div>
          <h2 className="text-sm font-black text-black font-display">
            {board.group.name} <span className="text-[#666666]">· {PERIOD_LABELS[period]}</span>
          </h2>
          <p className="text-xs font-bold text-[#666666]">
            {formatInt(pagination.total)} competing {pluralize(pagination.total, 'member')}
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-bold text-black cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showZero}
            onChange={(e) => onToggleZero(e.target.checked)}
            className="h-4 w-4 accent-[#4F8DF5] border-2 border-black"
          />
          Show members with 0 points
        </label>
      </div>

      <MeHint
        me={me}
        groupSlug={board.group.slug}
        groupName={board.group.name}
        isAuthenticated={isAuthenticated}
        memberOfGroup={memberOfGroup}
      />

      <LeaderboardTable
        entries={visible}
        pinned={meEntry && !meOnPage ? meEntry : null}
        highlightUsername={highlight}
        dimmed={refreshing}
        emptyTitle={entries.length > 0 ? 'No one on this page has points' : 'No one is ranked yet'}
        emptyDescription={
          entries.length > 0
            ? 'Everyone here has 0 points. Show members with 0 points to see them.'
            : period === 'all'
              ? 'Merge a pull request to an open source project to claim the first spot.'
              : `No merged PRs ${period === 'week' ? 'this week' : 'this month'} yet. Be the first.`
        }
      />

      <div className="px-4 sm:px-5 py-3 border-t-2 border-black bg-surface space-y-2">
        {hidden > 0 && (
          <p className="text-xs font-bold text-[#666666]">
            {formatInt(hidden)} {pluralize(hidden, 'member')} with 0 points hidden on this page.{' '}
            <Button variant="white" size="sm" className="ml-1 !px-2 !py-0.5" onClick={() => onToggleZero(true)}>
              Show
            </Button>
          </p>
        )}
        <PageNav
          page={pagination.page}
          totalPages={pagination.totalPages}
          onChange={onPage}
          summary={`Page ${pagination.page} of ${Math.max(1, pagination.totalPages)} · ${formatInt(pagination.total)} ${pluralize(pagination.total, 'member')}`}
        />
      </div>
    </section>
  );
}

function MeHint({
  me,
  groupSlug,
  groupName,
  isAuthenticated,
  memberOfGroup,
}: {
  me: LeaderboardResponse['me'];
  groupSlug: string;
  groupName: string;
  isAuthenticated: boolean;
  memberOfGroup: boolean | undefined;
}) {
  const link = 'underline text-black hover:text-brand-dark';
  let content: React.ReactNode = null;

  if (me === null) {
    if (!isAuthenticated) {
      content = (
        <>
          <Link to="/login" className={link}>Sign in</Link> and connect GitHub to see where you rank.
        </>
      );
    }
  } else if (me.reason === 'github_not_connected') {
    content = (
      <>
        You&apos;re not on the leaderboard yet.{' '}
        <Link to="/dashboard" className={link}>Connect GitHub on your dashboard</Link> to start competing.
      </>
    );
  } else if (me.reason === 'not_a_member') {
    content =
      groupSlug === COLLEGE || memberOfGroup === undefined ? (
        <>
          <Link to="/onboarding" className={link}>Complete onboarding</Link> to join the college leaderboard.
        </>
      ) : (
        <>You&apos;re not a member of {groupName}, so you don&apos;t appear here.</>
      );
  } else if (me.reason === 'no_points') {
    content = (
      <>
        You&apos;re in this group but unranked. <Link to="/" className={link}>Merge a PR</Link> to get ranked.
      </>
    );
  }

  if (!content) return null;
  return (
    <div role="note" className="flex items-start gap-2 px-4 sm:px-5 py-2.5 bg-yellow-100 border-b-2 border-black text-xs font-bold text-black">
      <Info className="h-4 w-4 flex-shrink-0 mt-px" aria-hidden="true" />
      <p>{content}</p>
    </div>
  );
}

function BoardError({
  error,
  onRetry,
  retrying,
  onReset,
}: {
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
  onReset: () => void;
}) {
  const status = getApiErrorStatus(error);
  if (status === 404 || status === 403) {
    const isPrivate = getApiErrorCode(error) === 'group_private' || status === 403;
    return (
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow">
        <EmptyState
          icon={<Trophy className="h-5 w-5" />}
          title={isPrivate ? 'This group is private' : 'Group not found'}
          description={
            isPrivate
              ? 'Join the group to see its leaderboard.'
              : 'That group does not exist. Pick another one above or go back to the college leaderboard.'
          }
          action={<Button variant="primary" size="sm" onClick={onReset}>Back to the college leaderboard</Button>}
        />
      </div>
    );
  }
  return (
    <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow">
      <ErrorState title="Could not load the leaderboard" error={error} onRetry={onRetry} retrying={retrying} />
    </div>
  );
}

// ─── Scoring explainer ────────────────────────────────────────────────────────

function ScoringNote() {
  const { data: meta } = useMeta();
  const points = meta?.points ?? FALLBACK_POINTS;
  const scoring = meta?.scoring ?? { minRepoStars: 10, perRepoDailyCap: 2, dailyCap: 5 };

  return (
    <details className="mt-6 bg-white border-[3px] border-black rounded-[12px] neo-shadow-sm px-4 py-3 text-sm font-body">
      <summary className="cursor-pointer font-black text-black font-display focus:outline-none focus-visible:ring-4 focus-visible:ring-brand rounded">
        How points work
      </summary>
      <ul className="mt-3 space-y-2 text-xs font-bold text-[#444] list-disc pl-5">
        <li>
          Every merged pull request to a public repository you don&apos;t own earns 3 to 30 base points, depending on its
          size and the repository&apos;s stars.
        </li>
        <li>
          A PR that closes a catalog issue also earns a difficulty bonus:{' '}
          {DIFFICULTIES.map((d, i) => (
            <span key={d}>
              {DIFFICULTY_LABEL[d]} +{points[d]}
              {i < DIFFICULTIES.length - 1 ? ', ' : ''}
            </span>
          ))}
          .
        </li>
        <li>Repositories need at least {scoring.minRepoStars} stars. Forks and your own repositories don&apos;t count.</li>
        <li>
          To keep things fair, at most {scoring.perRepoDailyCap} PRs per repository and {scoring.dailyCap} PRs per day earn
          points.
        </li>
      </ul>
    </details>
  );
}
