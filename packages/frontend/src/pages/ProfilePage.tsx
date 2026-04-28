import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getOverall } from '../api/leaderboard';
import { Avatar, Badge, Spinner } from '../components/ui';
import { DifficultyBadge } from '../components/ui';
import type { LeaderboardEntry } from '../types';
import type { DifficultyLabel } from '../types';

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-4 text-center">
      <p className="text-4xl font-black text-black font-display">{value}</p>
      <p className="text-xs font-bold text-gray-500 mt-1 font-body">{label}</p>
    </div>
  );
}

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();

  useEffect(() => {
    document.title = username ? `@${username} — DevQuest` : 'Profile — DevQuest';
  }, [username]);

  const { data, isLoading } = useQuery({
    queryKey: ['leaderboard', 'overall', 'all'],
    queryFn: () => getOverall({ limit: 100 }),
  });

  const entry: LeaderboardEntry | undefined = data?.entries.find(
    (e) => e.github_username.toLowerCase() === username?.toLowerCase(),
  );

  if (isLoading) {
    return <div className="flex justify-center py-24"><Spinner size="lg" /></div>;
  }

  if (!entry) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center">
        <p className="text-gray-500 text-sm font-body">
          @{username} hasn&apos;t completed their profile or hasn&apos;t resolved any issues yet.
        </p>
      </div>
    );
  }

  const difficulties: DifficultyLabel[] = ['easy', 'medium', 'hard', 'expert'];

  return (
    <main className="max-w-2xl mx-auto px-4 sm:px-6 py-8">
      {/* Profile header */}
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-6 mb-4">
        <div className="flex items-center gap-4">
          <Avatar src={entry.github_avatar_url} username={entry.github_username} size="lg" />
          <div>
            <h1 className="text-2xl font-black text-black font-display">{entry.full_name ?? entry.github_username}</h1>
            <p className="text-sm text-gray-500 font-body">@{entry.github_username}</p>
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              {entry.branch && <Badge label={entry.branch} />}
              {entry.year   && <Badge label={entry.year}   />}
              {entry.uid    && <span className="text-xs text-gray-500 font-mono font-bold">UID: {entry.uid}</span>}
            </div>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <StatCard label="Rank"           value={`#${entry.rank}`}         />
        <StatCard label="Total Points"   value={entry.total_points}       />
        <StatCard label="Issues Solved"  value={entry.issues_resolved}    />
      </div>

      {/* Breakdown */}
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5">
        <h2 className="text-sm font-black text-black font-display mb-4">Issues by difficulty</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {difficulties.map((diff) => (
            <div key={diff} className="flex flex-col items-center gap-2">
              <p className="text-4xl font-black text-black font-display">{entry.breakdown[diff]}</p>
              <DifficultyBadge label={diff} />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
