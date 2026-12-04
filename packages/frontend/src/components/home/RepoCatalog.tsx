import { forwardRef, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Search, SlidersHorizontal, ChevronLeft, ChevronRight } from 'lucide-react';
import { listRepos, searchReposV2 } from '../../api/repos';
import { RepoCard, EmptyState, ErrorState, SkeletonRepoCard } from '../ui';
import type { RepoCardRepo } from '../ui/RepoCard';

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

/**
 * The repository catalog (browse mode), or GitHub repository search results when `query` is set
 * (the navbar search box writes ?q=).
 */
const RepoCatalog = forwardRef<HTMLElement, { query: string }>(function RepoCatalog({ query }, ref) {
  const [language, setLanguage] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('stars');

  // Search page is tied to the query it was chosen for, so a new query always starts at page 1
  // without an extra fetch of (newQuery, oldPage).
  const [pageState, setPageState] = useState({ q: '', page: 1 });
  const searchPage = pageState.q === query ? pageState.page : 1;
  const goToSearchPage = (page: number) => setPageState({ q: query, page });

  const listQuery = useQuery({
    queryKey: ['repos', 'list', language],
    queryFn: () => listRepos({ language: language || undefined, limit: 50 }),
    enabled: !query,
    placeholderData: keepPreviousData,
  });

  const searchQuery = useQuery({
    queryKey: ['repos', 'search', query, searchPage],
    queryFn: () => searchReposV2(query, searchPage),
    enabled: !!query,
    // Keep the previous page while paging, but never show results of a different search term.
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[2] === query ? keepPreviousData(prev) : undefined,
  });

  const active = query ? searchQuery : listQuery;
  const isLoading = active.isLoading;
  const isError = active.isError && !active.data;

  const searchData = searchQuery.data;
  const totalCount = searchData?.totalCount ?? 0;

  const repos: RepoCardRepo[] = query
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

  const pill = (on: boolean) =>
    `px-4 py-1.5 text-xs rounded-full border-2 font-bold neo-shadow-sm transition-colors ${
      on ? 'bg-brand text-black border-black' : 'bg-white text-black border-black hover:bg-surface'
    }`;

  return (
    <section ref={ref} id="repos" className="scroll-mt-24">
      {query ? (
        <div className="mb-6">
          <h1 className="text-2xl font-black text-black font-display">Results for &ldquo;{query}&rdquo;</h1>
          {!searchQuery.isError && (
            <p className="text-gray-500 text-sm font-body mt-1">
              {searchData ? totalCount.toLocaleString() : '…'} {totalCount === 1 ? 'repository' : 'repositories'} found
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="mb-5">
            <h2 className="text-2xl font-black text-black font-display">Repositories</h2>
            <p className="text-sm text-gray-500 mt-1">
              The projects DevQuest tracks. Open one to see its issues ranked by difficulty, or search GitHub from the top bar.
            </p>
          </div>
          <div className="mb-5 flex flex-col gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-gray-500 flex items-center gap-1 font-bold">
                <SlidersHorizontal className="h-3.5 w-3.5" /> Language:
              </span>
              <button onClick={() => setLanguage('')} className={pill(language === '')}>All</button>
              {LANGUAGES.map((lang) => (
                <button key={lang} onClick={() => setLanguage(lang === language ? '' : lang)} className={pill(language === lang)}>
                  {lang}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-gray-500 font-bold">Sort by:</span>
              <div className="flex gap-1 flex-wrap">
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => setSortBy(opt.value)}
                    className={`px-3 py-1.5 text-xs rounded-[12px] border-2 font-bold neo-shadow-sm transition-colors ${
                      sortBy === opt.value ? 'bg-brand text-black border-black' : 'bg-white text-black border-black hover:bg-surface'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => <SkeletonRepoCard key={i} />)}
        </div>
      )}

      {isError && (
        <ErrorState
          title={query ? 'Search failed' : 'Could not load repositories'}
          error={active.error}
          onRetry={() => void active.refetch()}
          retrying={active.isFetching}
        />
      )}

      {!isLoading && !isError && repos.length === 0 && (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title={query ? 'No repositories found' : 'No repositories synced yet'}
          description={query ? 'Try a different search term.' : 'Use the search bar to find repositories on GitHub.'}
        />
      )}

      {!isLoading && !isError && repos.length > 0 && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 transition-opacity ${active.isPlaceholderData ? 'opacity-60' : ''}`}
          >
            {repos.map((repo) => <RepoCard key={`${repo.owner}/${repo.name}`} repo={repo} />)}
          </motion.div>

          {query && (searchPage > 1 || hasNextSearchPage) && (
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
  );
});

export default RepoCatalog;
