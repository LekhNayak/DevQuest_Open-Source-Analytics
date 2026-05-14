import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { useDebounce } from '../hooks/useDebounce';
import { listRepos, searchRepos } from '../api/repos';
import { RepoCard, EmptyState, SkeletonRepoCard } from '../components/ui';
import Button from '../components/ui/Button';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { Repo } from '../types';

const LANGUAGES = ['JavaScript', 'TypeScript', 'Python', 'Go', 'Rust', 'Java', 'C++', 'Ruby', 'PHP', 'C'];
const SORT_OPTIONS = [
  { value: 'stars', label: 'Most Stars' },
  { value: 'forks', label: 'Most Forks' },
  { value: 'issues', label: 'Most Issues' },
  { value: 'updated', label: 'Recently Updated' },
] as const;
type SortOption = typeof SORT_OPTIONS[number]['value'];

type RepoCardData = {
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  open_issues_count: number;
  topics: string[];
  updated_at: string;
};

function adaptSearchRepo(r: {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  topics: string[];
  pushed_at?: string;
  updated_at?: string;
}): RepoCardData {
  return {
    owner: r.owner.login,
    name: r.name,
    full_name: r.full_name,
    description: r.description,
    language: r.language,
    stars: r.stargazers_count,
    forks: r.forks_count,
    open_issues_count: r.open_issues_count,
    topics: r.topics ?? [],
    updated_at: r.pushed_at ?? r.updated_at ?? new Date().toISOString(),
  };
}

export default function HomePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = searchParams.get('q') ?? '';
  const debouncedQ = useDebounce(q);
  const [language, setLanguage] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('stars');

  useEffect(() => {
    document.title = debouncedQ
      ? `"${debouncedQ}" — DevQuest`
      : 'Explore Repositories — DevQuest';
  }, [debouncedQ]);

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['repos', 'list', language],
    queryFn: () => listRepos({ language: language || undefined, limit: 50 }),
    enabled: !debouncedQ,
  });

  const { data: searchData, isLoading: searchLoading } = useQuery({
    queryKey: ['repos', 'search', debouncedQ],
    queryFn: () => searchRepos(debouncedQ),
    enabled: !!debouncedQ,
  });

  const isLoading = debouncedQ ? searchLoading : listLoading;

  const rawRepos: RepoCardData[] = debouncedQ
    ? (searchData?.items ?? []).map(adaptSearchRepo)
    : (listData?.repos ?? []).map((r: Repo) => ({
        owner: r.owner,
        name: r.name,
        full_name: r.full_name,
        description: r.description,
        language: r.language,
        stars: r.stars,
        forks: r.forks,
        open_issues_count: r.open_issues_count,
        topics: r.topics,
        updated_at: r.updated_at,
      }));

  const repos = [...rawRepos].sort((a, b) => {
    if (sortBy === 'stars')   return b.stars - a.stars;
    if (sortBy === 'forks')   return b.forks - a.forks;
    if (sortBy === 'issues')  return b.open_issues_count - a.open_issues_count;
    if (sortBy === 'updated') return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    return 0;
  });

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      {/* Hero section — only show when not searching */}
      {!debouncedQ && (
        <section className="py-12 mb-8 text-center">
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="text-5xl font-black text-black font-display leading-tight mb-4"
          >
            Find Open Source Issues<br />
            <span className="text-brand">That Match Your Skill Level & Interest</span>
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.1 }}
            className="text-gray-500 text-lg font-body mb-8 max-w-xl mx-auto"
          >
            Discover beginner-friendly issues scored by difficulty. Contribute, earn points, and grow.
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.2 }}
            className="flex items-center justify-center gap-4 flex-wrap"
          >
            <Button variant="primary" size="lg" onClick={() => navigate('/leaderboard')}>Browse Repos ↓</Button>
            <Button variant="white" size="lg" onClick={() => navigate('/login')}>Start Contributing →</Button>
          </motion.div>
        </section>
      )}

      {/* Search results heading */}
      {debouncedQ && (
        <div className="mb-6">
          <h1 className="text-2xl font-black text-black font-display">Results for &ldquo;{debouncedQ}&rdquo;</h1>
          <p className="text-gray-500 text-sm font-body mt-1">{searchData?.total_count?.toLocaleString() ?? '…'} repositories found</p>
        </div>
      )}

      {/* Filters — only shown in browse mode */}
      {!debouncedQ && (
        <div className="mb-5 flex flex-col gap-3">
          {/* Language pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-gray-500 flex items-center gap-1 font-bold">
              <SlidersHorizontal className="h-3.5 w-3.5" /> Language:
            </span>
            <button
              onClick={() => setLanguage('')}
              className={`px-4 py-1.5 text-xs rounded-full border-2 font-bold neo-shadow-sm transition-colors ${
                language === ''
                  ? 'bg-brand text-black border-black'
                  : 'bg-white text-black border-black hover:bg-surface'
              }`}
            >
              All
            </button>
            {LANGUAGES.map((lang) => (
              <button
                key={lang}
                onClick={() => setLanguage(lang === language ? '' : lang)}
                className={`px-4 py-1.5 text-xs rounded-full border-2 font-bold neo-shadow-sm transition-colors ${
                  language === lang
                    ? 'bg-brand text-black border-black'
                    : 'bg-white text-black border-black hover:bg-surface'
                }`}
              >
                {lang}
              </button>
            ))}
          </div>

          {/* Sort */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-gray-500 font-bold">Sort by:</span>
            <div className="flex gap-1 flex-wrap">
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setSortBy(opt.value)}
                  className={`px-3 py-1.5 text-xs rounded-[12px] border-2 font-bold neo-shadow-sm transition-colors ${
                    sortBy === opt.value
                      ? 'bg-brand text-black border-black'
                      : 'bg-white text-black border-black hover:bg-surface'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <SkeletonRepoCard key={i} />
          ))}
        </div>
      )}

      {!isLoading && repos.length === 0 && (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title={debouncedQ ? 'No repositories found' : 'No repositories synced yet'}
          description={
            debouncedQ
              ? 'Try a different search term.'
              : 'Use the search bar to find repositories on GitHub.'
          }
        />
      )}

      {!isLoading && repos.length > 0 && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {repos.map((repo) => (
            <RepoCard key={`${repo.owner}/${repo.name}`} repo={repo} />
          ))}
        </motion.div>
      )}
    </main>
  );
}
