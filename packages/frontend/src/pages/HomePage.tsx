import { useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { useDebounce } from '../hooks/useDebounce';
import { listRepos, searchReposV2 } from '../api/repos';
import { RepoCard, EmptyState, ErrorState, SkeletonRepoCard } from '../components/ui';
import type { RepoCardRepo } from '../components/ui/RepoCard';
import Button from '../components/ui/Button';
import { Search, SlidersHorizontal, ChevronLeft, ChevronRight } from 'lucide-react';

const LANGUAGES = ['JavaScript', 'TypeScript', 'Python', 'Go', 'Rust', 'Java', 'C++', 'Ruby', 'PHP', 'C'];
const SORT_OPTIONS = [
  { value: 'stars', label: 'Most Stars' },
  { value: 'forks', label: 'Most Forks' },
  { value: 'issues', label: 'Most Issues' },
  { value: 'updated', label: 'Recently Updated' },
] as const;
type SortOption = typeof SORT_OPTIONS[number]['value'];

// GitHub search returns 30 per page and only exposes the first 1000 results.
const SEARCH_PAGE_SIZE = 30;
const SEARCH_MAX_RESULTS = 1000;

function openIssuesOf(r: RepoCardRepo): number {
  return r.open_issues ?? r.open_issues_count ?? 0;
}

export default function HomePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = searchParams.get('q') ?? '';
  const debouncedQ = useDebounce(q);
  const [language, setLanguage] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('stars');
  const listSectionRef = useRef<HTMLElement | null>(null);

  // Search page is tied to the query it was chosen for, so a new query always starts at page 1
  // without an extra fetch of (newQuery, oldPage).
  const [pageState, setPageState] = useState({ q: '', page: 1 });
  const searchPage = pageState.q === debouncedQ ? pageState.page : 1;
  const goToSearchPage = (page: number) => setPageState({ q: debouncedQ, page });

  useEffect(() => {
    document.title = debouncedQ
      ? `"${debouncedQ}" — DevQuest`
      : 'Explore Repositories — DevQuest';
  }, [debouncedQ]);

  const listQuery = useQuery({
    queryKey: ['repos', 'list', language],
    queryFn: () => listRepos({ language: language || undefined, limit: 50 }),
    enabled: !debouncedQ,
    placeholderData: keepPreviousData,
  });

  const searchQuery = useQuery({
    queryKey: ['repos', 'search', debouncedQ, searchPage],
    queryFn: () => searchReposV2(debouncedQ, searchPage),
    enabled: !!debouncedQ,
    // Keep the previous page while paging, but never show results of a different search term.
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[2] === debouncedQ ? keepPreviousData(prev) : undefined,
  });

  const active = debouncedQ ? searchQuery : listQuery;
  const isLoading = active.isLoading;
  const isError = active.isError && !active.data;

  const searchData = searchQuery.data;
  const totalCount = searchData?.totalCount ?? 0;

  const repos: RepoCardRepo[] = debouncedQ
    ? (searchData?.repos ?? [])
    : [...(listQuery.data?.repos ?? [])].sort((a, b) => {
        if (sortBy === 'stars')   return b.stars - a.stars;
        if (sortBy === 'forks')   return (b.forks ?? 0) - (a.forks ?? 0);
        if (sortBy === 'issues')  return openIssuesOf(b) - openIssuesOf(a);
        if (sortBy === 'updated') return new Date(b.updated_at ?? 0).getTime() - new Date(a.updated_at ?? 0).getTime();
        return 0;
      });

  const hasNextSearchPage =
    searchPage * SEARCH_PAGE_SIZE < Math.min(totalCount, SEARCH_MAX_RESULTS);

  function scrollToRepos() {
    listSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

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
            <Button variant="primary" size="lg" onClick={scrollToRepos}>Browse Repos ↓</Button>
            <Button variant="white" size="lg" onClick={() => navigate('/login')}>Start Contributing →</Button>
          </motion.div>
        </section>
      )}

      <section ref={listSectionRef} id="repos" className="scroll-mt-24">
      {/* Search results heading */}
      {debouncedQ && (
        <div className="mb-6">
          <h1 className="text-2xl font-black text-black font-display">Results for &ldquo;{debouncedQ}&rdquo;</h1>
          {!searchQuery.isError && (
            <p className="text-gray-500 text-sm font-body mt-1">
              {searchData ? totalCount.toLocaleString() : '…'} {totalCount === 1 ? 'repository' : 'repositories'} found
            </p>
          )}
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

      {isError && (
        <ErrorState
          title={debouncedQ ? 'Search failed' : 'Could not load repositories'}
          error={active.error}
          onRetry={() => void active.refetch()}
          retrying={active.isFetching}
        />
      )}

      {!isLoading && !isError && repos.length === 0 && (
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

      {!isLoading && !isError && repos.length > 0 && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 transition-opacity ${
              active.isPlaceholderData ? 'opacity-60' : ''
            }`}
          >
            {repos.map((repo) => (
              <RepoCard key={`${repo.owner}/${repo.name}`} repo={repo} />
            ))}
          </motion.div>

          {debouncedQ && (searchPage > 1 || hasNextSearchPage) && (
            <div className="flex items-center justify-between mt-6">
              <span className="text-xs font-bold text-gray-500">Page {searchPage}</span>
              <div className="flex items-center gap-2">
                <button
                  disabled={searchPage <= 1}
                  onClick={() => goToSearchPage(searchPage - 1)}
                  className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  disabled={!hasNextSearchPage}
                  onClick={() => goToSearchPage(searchPage + 1)}
                  className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      </section>
    </main>
  );
}
