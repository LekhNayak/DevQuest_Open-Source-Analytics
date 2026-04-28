import { useEffect } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Trophy, BookOpen, ChevronRight } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { getMe } from '../api/auth';
import { getWatchedRepos } from '../api/repos';
import { getMyRank } from '../api/leaderboard';
import { Avatar, RepoCard, Spinner } from '../components/ui';
import type { Repo } from '../types';

export default function DashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { setToken, setUser, user } = useAuthStore();

  useEffect(() => {
    document.title = 'Dashboard — DevQuest';
  }, []);

  // Capture JWT from OAuth redirect
  useEffect(() => {
    const urlToken = searchParams.get('token');
    if (!urlToken) return;
    setToken(urlToken);
    setSearchParams({}, { replace: true });
    getMe()
      .then((userData) => setUser(userData))
      .catch(() => { /* auth store already has the token */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: watched, isLoading: watchedLoading } = useQuery({
    queryKey: ['repos', 'watched'],
    queryFn: getWatchedRepos,
    enabled: !!user,
  });

  const { data: ranks, isLoading: ranksLoading } = useQuery({
    queryKey: ['leaderboard', 'my-rank'],
    queryFn: getMyRank,
    enabled: !!user,
  });

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      {/* Greeting */}
      <div className="flex items-center gap-4 mb-8">
        <Avatar src={user?.github_avatar_url} username={user?.github_username ?? 'User'} size="lg" />
        <div>
          <h1 className="text-2xl font-black text-black font-display">
            Hey, {user?.full_name ?? user?.github_username ?? 'there'} 👋
          </h1>
          <p className="text-sm text-gray-500 font-body">
            {[user?.branch, user?.year, user?.uid ? `UID ${user.uid}` : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        {/* Rank sidebar */}
        <div>
          <h2 className="text-sm font-black text-black font-display mb-3 flex items-center gap-2">
            <Trophy className="h-4 w-4 text-black" />
            My Rank
          </h2>

          {ranksLoading ? (
            <div className="flex justify-center py-8"><Spinner /></div>
          ) : ranks ? (
            <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden">
              {[
                { label: 'Overall',        rank: ranks.overall.rank,    total: ranks.overall.total    },
                { label: ranks.branch.branch ?? 'Branch', rank: ranks.branch.rank, total: ranks.branch.total },
                { label: ranks.year.year   ?? 'Year',    rank: ranks.year.rank,   total: ranks.year.total   },
                { label: 'Branch + Year',  rank: ranks.branchYear.rank, total: ranks.branchYear.total },
              ].map(({ label, rank, total }) => (
                <div key={label} className="flex items-center justify-between px-4 py-3 border-b-2 border-black last:border-b-0">
                  <span className="text-xs font-bold text-gray-500">{label}</span>
                  <span className="text-sm font-black text-brand">
                    #{rank}
                    <span className="text-xs font-normal text-gray-500"> / {total}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs font-bold text-gray-400">Could not load rank.</p>
          )}

          <Link
            to="/leaderboard"
            className="flex items-center gap-1 mt-3 text-xs font-bold text-gray-500 hover:text-black transition-colors"
          >
            View full leaderboard
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* Watched repos */}
        <div>
          <h2 className="text-sm font-black text-black font-display mb-3 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-brand" />
            Watched Repositories
          </h2>

          {watchedLoading ? (
            <div className="flex justify-center py-8"><Spinner /></div>
          ) : !watched || watched.length === 0 ? (
            <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-6 text-center">
              <p className="text-sm font-bold text-gray-500 mb-2">No watched repos yet.</p>
              <Link to="/" className="text-sm font-black text-brand hover:underline">
                Explore repositories →
              </Link>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {watched.map((repo: Repo) => (
                <RepoCard key={repo.id} repo={repo} />
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
