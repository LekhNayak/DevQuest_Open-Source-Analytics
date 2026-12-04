import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '../../utils/cn';
import type { UserStats } from '../../types';
import { formatInt } from './statsFormat';

type GroupRankRow = UserStats['ranks'][number];

interface RankListProps {
  ranks: UserStats['ranks'] | undefined;
  title?: string;
  /** Shown when the user is in no group at all. */
  emptyHint?: ReactNode;
  /** Shown under an unranked ("—") row. */
  unrankedHint?: string;
  loading?: boolean;
  className?: string;
}

export const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

/** The group's rank for a user: medal for 1-3, "#n" otherwise, "—" when unranked. */
export function RankValue({ rank, className }: { rank: number | null; className?: string }) {
  if (rank === null) {
    return <span className={cn('font-black text-black/40', className)} aria-label="Unranked">—</span>;
  }
  const medal = MEDALS[rank];
  return (
    <span className={cn('font-black text-black', className)} aria-label={`Rank ${rank}`}>
      {medal && <span className="mr-1" aria-hidden="true">{medal}</span>}#{formatInt(rank)}
    </span>
  );
}

/** Standing in every group the user belongs to (college, branch, year, branch x year, rooms). */
export default function RankList({ ranks, title = 'Rankings', emptyHint, unrankedHint, loading, className }: RankListProps) {
  return (
    <section
      aria-label={title}
      className={cn('bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden min-w-0', className)}
    >
      <div className="px-4 sm:px-5 pt-4 pb-3">
        <h2 className="text-sm font-black text-black font-display">{title}</h2>
        <p className="text-xs font-bold text-[#666666] mt-0.5">All-time, among members who connected GitHub</p>
      </div>

      {loading ? (
        <div className="px-4 sm:px-5 pb-5 space-y-3" role="status" aria-label="Loading rankings">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-8 bg-gray-100 rounded animate-pulse" />
          ))}
        </div>
      ) : !ranks || ranks.length === 0 ? (
        <p className="px-4 sm:px-5 pb-5 text-sm font-bold text-[#666666]">
          {emptyHint ?? 'Not in any group yet.'}
        </p>
      ) : (
        <ul className="border-t-2 border-black">
          {ranks.map((r) => (
            <RankRow key={r.group.slug} row={r} unrankedHint={unrankedHint} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RankRow({ row, unrankedHint }: { row: GroupRankRow; unrankedHint?: string }) {
  const unranked = row.rank === null;
  const topPercent = row.rank !== null && row.total >= 5 ? Math.max(1, Math.ceil((row.rank / row.total) * 100)) : null;

  return (
    <li className="border-b-2 border-black last:border-b-0">
      <Link
        to={`/leaderboard?group=${encodeURIComponent(row.group.slug)}`}
        className="flex items-center gap-3 px-4 sm:px-5 py-3 hover:bg-surface focus:outline-none focus-visible:bg-surface focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-brand transition-colors"
      >
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-black truncate">{row.group.name}</p>
          <p className="text-xs font-bold text-[#666666]">
            {unranked
              ? (unrankedHint ?? 'No points yet')
              : topPercent !== null
                ? `${formatInt(row.points)} pts · top ${topPercent}% of ${formatInt(row.total)}`
                : `${formatInt(row.points)} pts · of ${formatInt(row.total)} competing`}
          </p>
        </div>
        <RankValue rank={row.rank} className="text-xl font-display" />
        <ChevronRight className="h-4 w-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
      </Link>
    </li>
  );
}
