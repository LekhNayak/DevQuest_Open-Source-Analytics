import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trophy, Medal } from 'lucide-react';
import { getOverall, getBranch, getYear, getBranchYear } from '../api/leaderboard';
import { Avatar, Badge, EmptyState, SkeletonLeaderboardRow } from '../components/ui';
import type { LeaderboardEntry, PaginatedLeaderboard } from '../types';

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE']  as const;
type BranchVal = typeof BRANCHES[number];
type YearVal   = typeof YEARS[number];

const RANK_ICON_COLORS = ['#d29922', '#8b949e', '#f0883e'];
type TabMode = 'overall' | 'branch' | 'year' | 'branch-year';

function EntryRow({ entry }: { entry: LeaderboardEntry }) {
  const iconColor = RANK_ICON_COLORS[entry.rank - 1];
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-gh-border hover:bg-gh-overlay transition-colors last:border-b-0">
      {/* Rank */}
      <div className="w-8 flex-shrink-0 text-center">
        {entry.rank <= 3 ? (
          <Medal className="h-4 w-4 mx-auto" style={{ color: iconColor }} />
        ) : (
          <span className="text-xs font-mono text-gh-muted">{entry.rank}</span>
        )}
      </div>

      {/* Avatar + name */}
      <Avatar src={entry.github_avatar_url} username={entry.github_username} size="sm" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-gh-text truncate">
          {entry.full_name ?? entry.github_username}
        </p>
        <p className="text-xs text-gh-muted">@{entry.github_username}</p>
      </div>

      {/* Branch / Year */}
      <div className="hidden sm:flex items-center gap-1.5">
        {entry.branch && <Badge label={entry.branch} color="#8b949e" size="sm" />}
        {entry.year   && <Badge label={entry.year}   color="#8b949e" size="sm" />}
      </div>

      {/* Score */}
      <div className="text-right flex-shrink-0">
        <p className="text-sm font-bold text-gh-blue">{entry.total_points}</p>
        <p className="text-xs text-gh-muted">{entry.issues_resolved} solved</p>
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
      className={`px-3 py-1 text-xs rounded-md border transition-colors ${
        active
          ? 'bg-gh-blue border-gh-blue text-white'
          : 'border-gh-border text-gh-muted hover:text-gh-text hover:border-[#8b949e]'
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
        <Trophy className="h-6 w-6 text-gh-yellow" />
        <h1 className="text-xl font-semibold text-gh-text">Leaderboard</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-0 border-b border-gh-border mb-4 overflow-x-auto">
        {(['overall', 'branch', 'year', 'branch-year'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
              mode === m
                ? 'border-gh-orange text-gh-text'
                : 'border-transparent text-gh-muted hover:text-gh-text'
            }`}
          >
            {m === 'branch-year' ? 'Branch + Year' : m.charAt(0).toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>

      {/* Filters */}
      {(mode === 'branch' || mode === 'branch-year') && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="text-xs text-gh-muted">Branch:</span>
          {BRANCHES.map((b) => (
            <FilterPill key={b} label={b} active={branch === b} onClick={() => setBranch(b)} />
          ))}
        </div>
      )}
      {(mode === 'year' || mode === 'branch-year') && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="text-xs text-gh-muted">Year:</span>
          {YEARS.map((y) => (
            <FilterPill key={y} label={y} active={year === y} onClick={() => setYear(y)} />
          ))}
        </div>
      )}

      <div className="bg-gh-canvas border border-gh-border rounded-md overflow-hidden">
        <LeaderboardTable data={activeData} isLoading={activeLoading} />
      </div>

      {activeData && (
        <p className="text-center text-xs text-gh-muted mt-3">
          {activeData.total.toLocaleString()} participant{activeData.total !== 1 ? 's' : ''}
        </p>
      )}
    </main>
  );
}
