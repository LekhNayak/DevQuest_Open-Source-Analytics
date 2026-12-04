import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { BookOpen, ChevronRight, Flame, GitMerge, Star, Trophy } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { getMyContributions, getMyStats, getMySync, type ContributionsPage } from '../api/users';
import { getWatchedRepos } from '../api/repos';
import GithubConnectCard from '../components/GithubConnectCard';
import { Avatar, Button, ErrorState, RepoCard, Spinner } from '../components/ui';
import {
  ContributionList,
  RankList,
  StatTile,
  SyncNowButton,
  SyncStatusChip,
} from '../components/stats';
import { pluralize, timeAgo, timeUntil } from '../components/stats/statsFormat';
import type { Repo, SyncInfo, UserStats } from '../types';

const RECENT_LIMIT = 5;
// While the first / a manual sync runs, poll the sync status every few seconds, for a bounded time.
const SYNC_POLL_MS = 5_000;
const SYNC_POLL_WINDOW_MS = 5 * 60_000;

type GroupRank = UserStats['ranks'][number];

export default function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const qc = useQueryClient();
  const pollUntil = useRef(0);

  useEffect(() => {
    document.title = 'Dashboard — DevQuest';
    pollUntil.current = Date.now() + SYNC_POLL_WINDOW_MS;
  }, []);

  // Whether GitHub is connected comes from the API (sync state), not from the auth store.
  const sync = useQuery({
    queryKey: ['me', 'sync'],
    queryFn: getMySync,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      const running = state === 'pending' || state === 'syncing';
      return running && Date.now() < pollUntil.current ? SYNC_POLL_MS : false;
    },
  });
  const connected = !!sync.data && sync.data.state !== 'not_connected';

  const stats = useQuery({
    queryKey: ['me', 'stats'],
    queryFn: () => getMyStats(),
    enabled: connected,
  });
  const recent = useQuery({
    queryKey: ['me', 'contributions', 'recent', RECENT_LIMIT],
    queryFn: () => getMyContributions({ limit: RECENT_LIMIT }),
    enabled: connected,
  });
  const watched = useQuery({
    queryKey: ['repos', 'watched'],
    queryFn: getWatchedRepos,
    enabled: isAuthenticated,
  });

  // A finished sync (new lastSyncedAt) means fresh numbers everywhere.
  const lastSynced = sync.data?.lastSyncedAt;
  const prevSynced = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const prev = prevSynced.current;
    prevSynced.current = lastSynced;
    if (prev !== undefined && lastSynced && lastSynced !== prev) {
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['user'] });
      void qc.invalidateQueries({ queryKey: ['leaderboard'] });
    }
  }, [lastSynced, qc]);

  const username = stats.data?.user.username ?? user?.github_username ?? null;
  const displayName = user?.full_name ?? stats.data?.user.fullName ?? username ?? 'there';
  const branch = user?.branch ?? stats.data?.user.branch;
  const year = user?.year ?? stats.data?.user.year;

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Greeting */}
      <div className="flex items-center gap-4 flex-wrap">
        <Avatar
          src={user?.github_avatar_url ?? stats.data?.user.avatarUrl}
          username={username ?? 'User'}
          size="lg"
        />
        <div className="flex-1 min-w-[12rem]">
          <h1 className="text-2xl font-black text-black font-display">Hey, {displayName}</h1>
          <p className="text-sm font-bold text-[#666666]">
            {[branch, year, user?.uid ? `UID ${user.uid}` : null].filter(Boolean).join(' · ') || 'Your DevQuest dashboard'}
          </p>
        </div>
        {username && (
          <Link to={`/profile/${username}`}>
            <Button variant="white" size="sm">View public profile</Button>
          </Link>
        )}
      </div>

      {sync.isPending ? (
        <div className="flex justify-center py-16"><Spinner size="lg" /></div>
      ) : sync.isError && !sync.data ? (
        <ErrorState
          title="Could not load your dashboard"
          error={sync.error}
          onRetry={() => void sync.refetch()}
          retrying={sync.isFetching}
          className="py-16"
        />
      ) : !connected ? (
        <NotConnected />
      ) : (
        <ConnectedStats
          stats={stats}
          recent={recent}
          sync={sync.data}
          onSyncQueued={() => {
            pollUntil.current = Date.now() + SYNC_POLL_WINDOW_MS;
          }}
        />
      )}

      {/* Watched repositories */}
      <section aria-labelledby="watched-heading">
        <h2 id="watched-heading" className="text-sm font-black text-black font-display mb-3 flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-brand" aria-hidden="true" />
          Watched repositories
        </h2>

        {watched.isPending ? (
          <div className="flex justify-center py-8"><Spinner /></div>
        ) : watched.isError ? (
          <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow">
            <ErrorState
              title="Could not load your watched repositories"
              error={watched.error}
              onRetry={() => void watched.refetch()}
              retrying={watched.isFetching}
              className="py-8"
            />
          </div>
        ) : watched.data.length === 0 ? (
          <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-6 text-center">
            <p className="text-sm font-bold text-gray-500 mb-2">No watched repos yet.</p>
            <Link to="/" className="text-sm font-black text-brand hover:underline">
              Explore repositories →
            </Link>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {watched.data.map((repo: Repo) => (
              <RepoCard key={repo.id} repo={repo} />
            ))}
          </div>
        )}
      </section>

      {/* GitHub account: connect prompt when disconnected, a slim row with Disconnect otherwise */}
      {connected && (
        <section aria-label="GitHub account">
          <GithubConnectCard compact />
        </section>
      )}
    </main>
  );
}

// ─── Not connected ────────────────────────────────────────────────────────────

function NotConnected() {
  return (
    <section aria-label="Connect GitHub" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      <GithubConnectCard />
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5">
        <h2 className="text-sm font-black text-black font-display mb-3">What you get</h2>
        <ul className="space-y-2 text-sm font-bold text-[#444] list-disc pl-5">
          <li>Every PR you merge to an open source project is tracked automatically. No links to paste.</li>
          <li>Points on the college leaderboard, plus bonus points for closing catalog issues.</li>
          <li>A public profile with your streaks, activity calendar and top repositories.</li>
        </ul>
      </div>
    </section>
  );
}

// ─── Connected ────────────────────────────────────────────────────────────────

function ConnectedStats({
  stats,
  recent,
  sync,
  onSyncQueued,
}: {
  stats: UseQueryResult<UserStats>;
  recent: UseQueryResult<ContributionsPage>;
  sync: SyncInfo;
  onSyncQueued: () => void;
}) {
  const data = stats.data;

  if (stats.isError && !data) {
    return (
      <ErrorState
        title="Could not load your stats"
        error={stats.error}
        onRetry={() => void stats.refetch()}
        retrying={stats.isFetching}
        className="py-12"
      />
    );
  }

  const ranks = data?.ranks ?? [];
  const college = ranks.find((r) => r.group.slug === 'college');
  const comboSlug = data?.user.branch && data.user.year ? `college-${data.user.branch.toLowerCase()}-${data.user.year.toLowerCase()}` : null;
  const combo = comboSlug ? ranks.find((r) => r.group.slug === comboSlug) : undefined;
  const firstSyncRunning = (sync.state === 'pending' || sync.state === 'syncing') && (data?.totals.mergedPrs ?? 0) === 0;

  return (
    <>
      {/* Sync status */}
      <section
        aria-label="GitHub sync"
        className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-4 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-3 flex-wrap">
          <SyncStatusChip sync={sync} showError />
          <p className="text-xs font-bold text-[#666666]">
            {sync.lastSyncedAt ? `Last synced ${timeAgo(sync.lastSyncedAt)}` : 'Not synced yet'}
            {sync.nextSyncAt && sync.state === 'ok' ? ` · next automatic sync ${timeUntil(sync.nextSyncAt)}` : ''}
          </p>
        </div>
        <SyncNowButton state={sync.state} onQueued={onSyncQueued} />
      </section>

      {firstSyncRunning && (
        <div role="status" className="bg-yellow-100 border-[3px] border-black rounded-[12px] neo-shadow-sm px-4 py-3 text-sm font-bold text-black">
          We&apos;re pulling your merged PRs from GitHub for the first time. This can take a minute, and your stats will
          appear here automatically.
        </div>
      )}

      {/* Tiles */}
      <div className={`grid grid-cols-2 sm:grid-cols-3 gap-3 ${combo ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        <StatTile
          accent
          label="Points"
          value={data?.totals.points ?? 0}
          loading={stats.isPending}
          icon={<Star className="h-3.5 w-3.5" />}
          hint="all time"
        />
        <StatTile
          label="Merged PRs"
          value={data?.totals.mergedPrs ?? 0}
          loading={stats.isPending}
          icon={<GitMerge className="h-3.5 w-3.5" />}
          hint={data?.totals.lastAt ? `Last ${timeAgo(data.totals.lastAt)}` : 'none yet'}
        />
        <RankTile label="College rank" rank={college} loading={stats.isPending} hasGroups={ranks.length > 0} />
        {combo && (
          <RankTile
            label={`${data?.user.branch ?? ''} ${data?.user.year ?? ''} rank`.trim()}
            rank={combo}
            loading={stats.isPending}
            hasGroups
          />
        )}
        <StatTile
          label="Current streak"
          value={data?.streak.current ?? 0}
          loading={stats.isPending}
          icon={<Flame className="h-3.5 w-3.5" />}
          hint={`${pluralize(data?.streak.current ?? 0, 'day')} · best ${data?.streak.longest ?? 0}`}
          muted={(data?.streak.current ?? 0) === 0}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
        {/* Recent contributions */}
        <div>
          <ContributionList
            title="Recent contributions"
            subtitle={`Your ${RECENT_LIMIT} latest merged PRs`}
            items={recent.data?.items}
            isLoading={recent.isPending}
            isError={recent.isError}
            error={recent.error}
            onRetry={() => void recent.refetch()}
            retrying={recent.isFetching}
            emptyTitle="No merged PRs yet"
            emptyDescription="Pick an issue from the catalog, open a PR that closes it, and it will appear here after your next sync."
            emptyAction={
              <Link to="/">
                <Button variant="primary" size="sm">Browse issues</Button>
              </Link>
            }
          />
          {data?.user.username && (
            <Link
              to={`/profile/${data.user.username}`}
              className="inline-flex items-center gap-1 mt-3 text-xs font-bold text-gray-600 hover:text-black transition-colors"
            >
              All contributions, charts and streaks on your profile
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>

        {/* Ranks across groups */}
        <div>
          <RankList
            ranks={data?.ranks}
            loading={stats.isPending}
            emptyHint={
              <>
                You&apos;re not in any group yet.{' '}
                <Link to="/onboarding" className="underline hover:text-brand-dark">Finish onboarding</Link> to join your college leaderboard.
              </>
            }
            unrankedHint="Earn points to get ranked"
          />
          <Link
            to="/leaderboard"
            className="inline-flex items-center gap-1 mt-3 text-xs font-bold text-gray-600 hover:text-black transition-colors"
          >
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            View the full leaderboard
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </>
  );
}

function RankTile({
  label,
  rank,
  loading,
  hasGroups,
}: {
  label: string;
  rank: GroupRank | undefined;
  loading: boolean;
  hasGroups: boolean;
}) {
  const position = rank?.rank ?? null;

  let hint: React.ReactNode;
  if (!rank) {
    hint = hasGroups ? 'Not a member' : <Link to="/onboarding" className="underline">Finish onboarding to join</Link>;
  } else if (position !== null) {
    hint = `of ${rank.total} competing`;
  } else {
    hint = 'Earn points to get ranked';
  }

  return (
    <StatTile
      label={label}
      value={position !== null ? `#${position}` : '—'}
      loading={loading}
      muted={position === null}
      icon={<Trophy className="h-3.5 w-3.5" />}
      hint={hint}
    />
  );
}
