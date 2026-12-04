import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ExternalLink, Flame, FolderGit2, GitMerge, Medal, Star, Target, UserX } from 'lucide-react';
import { getUserActivity, getUserContributions, getUserRepos, getUserStats } from '../api/users';
import { getApiErrorStatus } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { Badge, Button, EmptyState, ErrorState } from '../components/ui';
import {
  ContributionHeatmap,
  ContributionList,
  ContributionTimeline,
  DifficultyBreakdown,
  PeriodTabs,
  RankList,
  StatTile,
  SyncStatusChip,
  TopReposChart,
} from '../components/stats';
import { PERIOD_LABELS } from '../components/stats/PeriodTabs';
import { activityFrom, pluralize, timeAgo } from '../components/stats/statsFormat';
import type { ContributionStatus, Period } from '../types';

const PAGE_SIZE = 10;

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  if (!username) return null;
  // Keyed so period, page and filter state reset when navigating between profiles.
  return <ProfileContent key={username.toLowerCase()} username={username} />;
}

function retryUnlessMissing(count: number, err: unknown): boolean {
  return getApiErrorStatus(err) !== 404 && count < 1;
}

function ProfileContent({ username }: { username: string }) {
  const key = username.toLowerCase();
  const authUsername = useAuthStore((s) => s.user?.github_username);
  const isOwn = !!authUsername && authUsername.toLowerCase() === key;

  const [period, setPeriod] = useState<Period>('all');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ContributionStatus | 'all'>('all');
  // The activity window is fixed for the life of the page so query keys stay stable.
  const [from] = useState(() => activityFrom());

  useEffect(() => {
    document.title = `@${username} — DevQuest`;
  }, [username]);

  const stats = useQuery({
    queryKey: ['user', key, 'stats', period],
    queryFn: () => getUserStats(username, period),
    placeholderData: keepPreviousData,
    retry: retryUnlessMissing,
  });
  const weekly = useQuery({
    queryKey: ['user', key, 'activity', 'week', from],
    queryFn: () => getUserActivity(username, { bucket: 'week', from }),
    retry: retryUnlessMissing,
  });
  const daily = useQuery({
    queryKey: ['user', key, 'activity', 'day', from],
    queryFn: () => getUserActivity(username, { bucket: 'day', from }),
    retry: retryUnlessMissing,
  });
  const repos = useQuery({
    queryKey: ['user', key, 'repos'],
    queryFn: () => getUserRepos(username),
    retry: retryUnlessMissing,
  });
  const contributions = useQuery({
    queryKey: ['user', key, 'contributions', status, page],
    queryFn: () =>
      getUserContributions(username, { page, limit: PAGE_SIZE, status: status === 'all' ? undefined : status }),
    placeholderData: keepPreviousData,
    retry: retryUnlessMissing,
  });

  if (stats.isPending) return <ProfileSkeleton />;

  if (stats.isError && !stats.data) {
    if (getApiErrorStatus(stats.error) === 404) {
      return (
        <main className="max-w-2xl mx-auto px-4 py-16">
          <EmptyState
            icon={<UserX className="h-6 w-6" />}
            title="User not found"
            description={`We couldn't find @${username}. Check the spelling, or they may not have joined DevQuest yet.`}
            action={
              <Link to="/leaderboard">
                <Button variant="primary" size="sm">Browse the leaderboard</Button>
              </Link>
            }
          />
        </main>
      );
    }
    return (
      <ErrorState
        title="Could not load this profile"
        error={stats.error}
        onRetry={() => void stats.refetch()}
        retrying={stats.isFetching}
        className="py-24"
      />
    );
  }

  const data = stats.data;
  if (!data) return null;
  const { user, totals, streak, breakdown, ranks, sync } = data;
  const periodLabel = PERIOD_LABELS[period];
  const refreshingStats = stats.isPlaceholderData;
  const displayName = user.fullName ?? user.username;

  return (
    <main className="max-w-[1100px] mx-auto px-4 sm:px-6 py-8 space-y-4">
      {/* Header */}
      <header className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5 flex-wrap">
          <ProfileAvatar src={user.avatarUrl} username={user.username} />
          <div className="flex-1 min-w-[12rem]">
            <h1 className="text-2xl sm:text-3xl font-black text-black font-display break-words">{displayName}</h1>
            <p className="text-sm font-bold text-[#666666] mt-0.5">
              <a
                href={`https://github.com/${user.username}`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 hover:text-black hover:underline"
              >
                @{user.username}
                <ExternalLink className="h-3 w-3" aria-label="on GitHub" />
              </a>
            </p>
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              {user.branch && <Badge label={user.branch} />}
              {user.year && <Badge label={user.year} />}
              <SyncStatusChip sync={sync} showError={isOwn} />
            </div>
          </div>
          {isOwn && (
            <Link to="/dashboard">
              <Button variant="white" size="sm">Go to dashboard</Button>
            </Link>
          )}
        </div>
      </header>

      {sync.state === 'not_connected' && (
        <div role="note" className="bg-yellow-100 border-[3px] border-black rounded-[12px] neo-shadow-sm px-4 py-3 text-sm font-bold text-black">
          {isOwn ? (
            <>
              You haven&apos;t connected GitHub yet, so your merged PRs aren&apos;t being tracked.{' '}
              <Link to="/dashboard" className="underline hover:text-brand-dark">Connect GitHub on your dashboard</Link>.
            </>
          ) : (
            <>@{user.username} hasn&apos;t connected GitHub, so their merged PRs aren&apos;t being tracked.</>
          )}
        </div>
      )}

      {/* Period filter scopes the tiles and the difficulty breakdown below it */}
      <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
        <h2 className="text-lg font-black text-black font-display">Stats</h2>
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-xs font-bold text-[#666666]">Streaks, ranks and charts ignore this filter.</span>
          <PeriodTabs value={period} onChange={setPeriod} label="Stats period" />
        </div>
      </div>

      {/* Stat tiles */}
      <div
        className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 transition-opacity ${refreshingStats ? 'opacity-60' : ''}`}
      >
        <StatTile accent label="Points" value={totals.points} icon={<Star className="h-3.5 w-3.5" />} hint={periodLabel} />
        <StatTile
          label="Merged PRs"
          value={totals.mergedPrs}
          icon={<GitMerge className="h-3.5 w-3.5" />}
          hint={totals.lastAt ? `Last ${timeAgo(totals.lastAt)}` : periodLabel}
        />
        <StatTile label="Repositories" value={totals.reposContributed} icon={<FolderGit2 className="h-3.5 w-3.5" />} hint="contributed to" />
        <StatTile label="Catalog issues" value={totals.catalogIssuesSolved} icon={<Target className="h-3.5 w-3.5" />} hint="solved for a bonus" />
        <StatTile
          label="Current streak"
          value={streak.current}
          icon={<Flame className="h-3.5 w-3.5" />}
          hint={`${pluralize(streak.current, 'day')} in a row`}
          muted={streak.current === 0}
        />
        <StatTile
          label="Longest streak"
          value={streak.longest}
          icon={<Medal className="h-3.5 w-3.5" />}
          hint={`${pluralize(streak.longest, 'day')} · all time`}
          muted={streak.longest === 0}
        />
      </div>

      {/* Activity */}
      <ContributionTimeline
        points={weekly.data?.points}
        isLoading={weekly.isPending}
        isError={weekly.isError}
        error={weekly.error}
        onRetry={() => void weekly.refetch()}
        retrying={weekly.isFetching}
      />
      <ContributionHeatmap
        days={daily.data?.points}
        isLoading={daily.isPending}
        isError={daily.isError}
        error={daily.error}
        onRetry={() => void daily.refetch()}
        retrying={daily.isFetching}
      />

      {/* Standing, difficulty, repos */}
      <div className="grid gap-4 lg:grid-cols-3 items-start">
        <RankList
          ranks={ranks}
          emptyHint={
            isOwn ? (
              <>
                You&apos;re not in any group yet.{' '}
                <Link to="/onboarding" className="underline hover:text-brand-dark">Finish onboarding</Link> to join your college leaderboard.
              </>
            ) : undefined
          }
          unrankedHint="Earn points to get ranked"
        />
        <DifficultyBreakdown
          counts={breakdown.byDifficulty}
          dimmed={refreshingStats}
        />
        <TopReposChart
          repos={repos.data}
          isLoading={repos.isPending}
          isError={repos.isError}
          error={repos.error}
          onRetry={() => void repos.refetch()}
          retrying={repos.isFetching}
        />
      </div>

      {/* Contributions */}
      <ContributionList
        title="Merged pull requests"
        subtitle="Every merged PR, with how it was scored"
        items={contributions.data?.items}
        pagination={contributions.data?.pagination}
        onPageChange={setPage}
        statusFilter={status}
        onStatusChange={(s) => {
          setStatus(s);
          setPage(1);
        }}
        statusCounts={breakdown.byStatus}
        isLoading={contributions.isPending}
        isError={contributions.isError}
        error={contributions.error}
        onRetry={() => void contributions.refetch()}
        retrying={contributions.isFetching}
        dimmed={contributions.isPlaceholderData}
        emptyTitle="No merged PRs yet"
        emptyDescription={
          isOwn
            ? 'Pick an issue from the catalog, open a PR that closes it, and it will appear here after the next sync.'
            : `@${user.username} hasn't had a PR merged yet.`
        }
        emptyAction={
          isOwn ? (
            <Link to="/">
              <Button variant="primary" size="sm">Pick an issue from the catalog</Button>
            </Link>
          ) : undefined
        }
      />
    </main>
  );
}

function ProfileAvatar({ src, username }: { src: string | null; username: string }) {
  const cls = 'h-16 w-16 sm:h-20 sm:w-20 rounded-full border-[3px] border-black flex-shrink-0 object-cover';
  if (src) return <img src={src} alt={`${username}'s avatar`} className={cls} />;
  return (
    <div className={`${cls} flex items-center justify-center bg-surface text-2xl font-black font-display`} aria-hidden="true">
      {username.charAt(0).toUpperCase()}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <main className="max-w-[1100px] mx-auto px-4 sm:px-6 py-8 space-y-4" role="status" aria-label="Loading profile">
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-6 animate-pulse flex items-center gap-5">
        <div className="h-20 w-20 rounded-full bg-gray-200" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-48 bg-gray-200 rounded" />
          <div className="h-4 w-32 bg-gray-100 rounded" />
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <StatTile key={i} label="" value="" loading />
        ))}
      </div>
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow h-64 animate-pulse" />
    </main>
  );
}
