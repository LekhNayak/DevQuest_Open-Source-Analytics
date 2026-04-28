import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { getOverall, getBranch, getYear, getBranchYear } from '../api/leaderboard';
import { Avatar, Badge, EmptyState, SkeletonLeaderboardRow } from '../components/ui';
import type { LeaderboardEntry, PaginatedLeaderboard } from '../types';

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE']  as const;
type BranchVal = typeof BRANCHES[number];
type YearVal   = typeof YEARS[number];

type TabMode = 'overall' | 'branch' | 'year' | 'branch-year';

const MEDALS = ['🥇', '🥈', '🥉'];

function EntryRow({ entry }: { entry: LeaderboardEntry }) {
  const isTop3 = entry.rank <= 3;

  if (isTop3) {
    return (
      <div className="flex items-center gap-4 px-5 py-4 border-b-2 border-black bg-white hover:bg-surface transition-colors last:border-b-0">
        <div className="w-10 flex-shrink-0 text-center">
          <span className="text-3xl">{MEDALS[entry.rank - 1]}</span>
        </div>
        <Avatar src={entry.github_avatar_url} username={entry.github_username} size="md" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-black text-black font-display truncate">
            {entry.full_name ?? entry.github_username}
          </p>
          <p className="text-xs text-gray-500 font-body">@{entry.github_username}</p>
        </div>
        <div className="hidden sm:flex items-center gap-1.5">
          {entry.branch && <Badge label={entry.branch} size="sm" />}
          {entry.year   && <Badge label={entry.year}   size="sm" />}
        </div>
        <div className="text-right flex-shrink-0">
          <p className="text-xl font-black text-brand">{entry.total_points}</p>
          <p className="text-xs text-gray-500 font-body">{entry.issues_resolved} solved</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b-2 border-black bg-white hover:bg-surface transition-colors last:border-b-0">
      <div className="w-8 flex-shrink-0 text-center">
        <span className="text-xs font-black text-gray-400 font-mono">{entry.rank}</span>
      </div>
      <Avatar src={entry.github_avatar_url} username={entry.github_username} size="sm" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-black truncate">
          {entry.full_name ?? entry.github_username}
        </p>
        <p className="text-xs text-gray-500">@{entry.github_username}</p>
      </div>
      <div className="hidden sm:flex items-center gap-1.5">
        {entry.branch && <Badge label={entry.branch} size="sm" />}
        {entry.year   && <Badge label={entry.year}   size="sm" />}
      </div>
      <div className="text-right flex-shrink-0">
        <p className="text-sm font-black text-brand">{entry.total_points}</p>
        <p className="text-xs text-gray-500">{entry.issues_resolved} solved</p>
      </div>
    </div>
  );
}

function LeaderboardTable({ data, isLoading }: { data?: PaginatedLeaderboard; isLoading: boolean }) {
  if (isLoading) {
    return (
      <div>
        {Array.from({ length: 8 }).map((_, i) => <SkeletonLeaderboardRow key={i} />)}
      </div>
    );
  }
  if (!data || data.entries.length === 0) {
    return (
      <EmptyState
        icon={<Trophy className="h-5 w-5" />}
        title="No entries yet"
        description="Be the first to resolve an issue and claim a spot."
      />
    );
  }
  return (
    <div>
      {data.entries.map((entry) => (
        <EntryRow key={entry.github_username} entry={entry} />
      ))}
    </div>
  );
}

function FilterPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-1.5 text-xs rounded-full border-2 font-bold neo-shadow-sm transition-colors ${
        active
          ? 'bg-brand text-black border-black'
          : 'bg-white text-black border-black hover:bg-surface'
      }`}
    >
      {label}
    </button>
  );
}

export default function LeaderboardPage() {
  const [mode, setMode]     = useState<TabMode>('overall');
  const [branch, setBranch] = useState<BranchVal>('CSE');
  const [year, setYear]     = useState<YearVal>('SE');

  useEffect(() => {
    document.title = 'Leaderboard — DevQuest';
  }, []);

  const { data: overall,    isLoading: l1 } = useQuery({ queryKey: ['leaderboard', 'overall'],               queryFn: () => getOverall(),                  enabled: mode === 'overall'      });
  const { data: branchData, isLoading: l2 } = useQuery({ queryKey: ['leaderboard', 'branch', branch],        queryFn: () => getBranch(branch),             enabled: mode === 'branch'       });
  const { data: yearData,   isLoading: l3 } = useQuery({ queryKey: ['leaderboard', 'year', year],            queryFn: () => getYear(year),                 enabled: mode === 'year'         });
  const { data: byData,     isLoading: l4 } = useQuery({ queryKey: ['leaderboard', 'by', branch, year],      queryFn: () => getBranchYear(branch, year),   enabled: mode === 'branch-year'  });

  const activeData    = { overall, branch: branchData, year: yearData, 'branch-year': byData }[mode];
  const activeLoading = { overall: l1, branch: l2, year: l3, 'branch-year': l4 }[mode];

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 rounded-[12px] border-2 border-black bg-warning neo-shadow flex items-center justify-center">
          <Trophy className="h-5 w-5 text-black" />
        </div>
        <h1 className="text-2xl font-black text-black font-display">Leaderboard</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-0 border-b-2 border-black mb-4 overflow-x-auto">
        {(['overall', 'branch', 'year', 'branch-year'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            role="tab"
            aria-selected={mode === m}
            className={`px-4 py-2.5 text-sm whitespace-nowrap border-b-4 -mb-px transition-colors ${
              mode === m
                ? 'border-brand text-brand font-black bg-white'
                : 'border-transparent text-gray-500 font-bold hover:text-black'
            }`}
          >
            {m === 'branch-year' ? 'Branch + Year' : m.charAt(0).toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>

      {/* Filters */}
      {(mode === 'branch' || mode === 'branch-year') && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="text-xs font-bold text-gray-500">Branch:</span>
          {BRANCHES.map((b) => (
            <FilterPill key={b} label={b} active={branch === b} onClick={() => setBranch(b)} />
          ))}
        </div>
      )}
      {(mode === 'year' || mode === 'branch-year') && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="text-xs font-bold text-gray-500">Year:</span>
          {YEARS.map((y) => (
            <FilterPill key={y} label={y} active={year === y} onClick={() => setYear(y)} />
          ))}
        </div>
      )}

      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden">
        <LeaderboardTable data={activeData} isLoading={activeLoading} />
      </div>

      {activeData && (
        <p className="text-center text-xs font-bold text-gray-400 mt-3">
          {activeData.total.toLocaleString()} participant{activeData.total !== 1 ? 's' : ''}
        </p>
      )}
    </main>
  );
}
