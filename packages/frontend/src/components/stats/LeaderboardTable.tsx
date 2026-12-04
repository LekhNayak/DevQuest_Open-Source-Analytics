import { Link } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import { cn } from '../../utils/cn';
import Avatar from '../ui/Avatar';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import { SkeletonLeaderboardRow } from '../ui/Skeleton';
import type { LeaderboardEntryV2 } from '../../types';
import { RankValue } from './RankList';
import { formatInt, pluralize, timeAgo } from './statsFormat';

interface LeaderboardTableProps {
  entries: LeaderboardEntryV2[] | undefined;
  /** The viewer's own standing, pinned above the page; null/undefined for none. */
  pinned?: LeaderboardEntryV2 | null;
  /** The row of this GitHub username is highlighted as "you". */
  highlightUsername?: string | null;
  isLoading?: boolean;
  /** Keeps the previous rows at reduced opacity while the next page loads. */
  dimmed?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

const th = 'px-3 py-2.5 text-xs font-black text-black whitespace-nowrap';

export default function LeaderboardTable({
  entries,
  pinned,
  highlightUsername,
  isLoading,
  dimmed,
  emptyTitle = 'No one is ranked yet',
  emptyDescription = 'Merge a pull request to an open source project to claim the first spot.',
  className,
}: LeaderboardTableProps) {
  if (isLoading) {
    return (
      <div className={className} role="status" aria-label="Loading leaderboard">
        {Array.from({ length: 8 }).map((_, i) => <SkeletonLeaderboardRow key={i} />)}
      </div>
    );
  }

  const rows = entries ?? [];
  if (rows.length === 0 && !pinned) {
    return (
      <EmptyState
        icon={<Trophy className="h-5 w-5" />}
        title={emptyTitle}
        description={emptyDescription}
        className={className}
      />
    );
  }

  const me = highlightUsername?.toLowerCase() ?? null;

  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className={cn('w-full text-sm font-body transition-opacity', dimmed && 'opacity-60')}>
        <caption className="sr-only">Leaderboard ranked by points</caption>
        <thead className="bg-surface border-b-2 border-black">
          <tr>
            <th scope="col" className={cn(th, 'text-center w-20')}>Rank</th>
            <th scope="col" className={cn(th, 'text-left')}>Member</th>
            <th scope="col" className={cn(th, 'text-right')}>Points</th>
            <th scope="col" className={cn(th, 'text-right hidden sm:table-cell')}>Merged PRs</th>
            <th scope="col" className={cn(th, 'text-right hidden md:table-cell')} title="PRs that closed a catalog issue">Catalog issues</th>
            <th scope="col" className={cn(th, 'text-right hidden md:table-cell')}>Last PR</th>
          </tr>
        </thead>

        {pinned && (
          <tbody aria-label="Your standing" className="border-b-[3px] border-black">
            <EntryRow entry={pinned} isYou />
          </tbody>
        )}

        <tbody>
          {rows.map((e) => (
            <EntryRow key={e.user.username} entry={e} isYou={me !== null && e.user.username.toLowerCase() === me} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EntryRow({ entry, isYou }: { entry: LeaderboardEntryV2; isYou?: boolean }) {
  const { user } = entry;
  const top3 = entry.rank !== null && entry.rank <= 3;
  const name = user.fullName ?? user.username;

  return (
    <tr
      className={cn(
        'border-b-2 border-black last:border-b-0 transition-colors',
        isYou ? 'bg-yellow-100' : 'bg-white hover:bg-surface',
      )}
    >
      <td className="px-3 py-3 text-center align-middle whitespace-nowrap">
        <RankValue rank={entry.rank} className={cn(top3 ? 'text-xl font-display' : 'text-sm font-mono text-black/70')} />
      </td>
      <td className="px-3 py-3 align-middle min-w-[10rem]">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar src={user.avatarUrl} username={user.username} size="md" />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 min-w-0">
              <Link
                to={`/profile/${user.username}`}
                className="text-sm font-black text-black font-display truncate hover:underline focus:outline-none focus-visible:underline"
              >
                {name}
              </Link>
              {isYou && (
                <span className="flex-shrink-0 px-1.5 py-0.5 text-[10px] font-black bg-black text-white rounded-full">
                  You
                </span>
              )}
            </p>
            <p className="text-xs font-bold text-[#666666] truncate">
              @{user.username}
              {user.branch && <span className="hidden sm:inline"> · {user.branch}{user.year ? ` ${user.year}` : ''}</span>}
            </p>
            {/* compact summary for narrow screens, where the stat columns are hidden */}
            <p className="sm:hidden text-xs font-bold text-[#666666]">
              {formatInt(entry.mergedPrs)} {pluralize(entry.mergedPrs, 'PR')}
              {entry.lastContributionAt ? ` · ${timeAgo(entry.lastContributionAt)}` : ''}
            </p>
          </div>
        </div>
      </td>
      <td className="px-3 py-3 text-right align-middle">
        <span className="text-base sm:text-lg font-black text-black font-display">{formatInt(entry.points)}</span>
      </td>
      <td className="hidden sm:table-cell px-3 py-3 text-right align-middle text-sm font-bold text-black tabular-nums">
        {formatInt(entry.mergedPrs)}
      </td>
      <td className="hidden md:table-cell px-3 py-3 text-right align-middle text-sm font-bold text-black tabular-nums">
        {entry.catalogIssues > 0 ? <Badge label={formatInt(entry.catalogIssues)} size="sm" /> : <span className="text-black/40">0</span>}
      </td>
      <td className="hidden md:table-cell px-3 py-3 text-right align-middle text-xs font-bold text-[#666666] whitespace-nowrap">
        {entry.lastContributionAt ? timeAgo(entry.lastContributionAt) : '—'}
      </td>
    </tr>
  );
}
