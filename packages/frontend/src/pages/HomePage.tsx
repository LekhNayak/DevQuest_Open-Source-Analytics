import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { useDebounce } from '../hooks/useDebounce';
import { useAuthStore } from '../stores/authStore';
import { getIssueFacets } from '../api/issues';
import Button from '../components/ui/Button';
import GoodFirstIssues from '../components/home/GoodFirstIssues';
import IssueBrowser from '../components/home/IssueBrowser';
import RepoCatalog from '../components/home/RepoCatalog';

function Stat({ value, label }: { value: number | undefined; label: string }) {
  return (
    <div className="bg-white border-2 border-black rounded-neo neo-shadow-sm px-4 py-2 text-left min-w-[120px]">
      <div className="text-xl font-black font-display text-black tabular-nums">{value === undefined ? '…' : value.toLocaleString()}</div>
      <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">{label}</div>
    </div>
  );
}

/**
 * Home: good first issues, then every open issue filterable by tag, then the repository catalog.
 * A navbar search (?q=) switches the page to GitHub repository search results.
 */
export default function HomePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const loggedIn = useAuthStore((s) => !!s.token);
  const q = searchParams.get('q') ?? '';
  const debouncedQ = useDebounce(q);
  const issuesRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    document.title = debouncedQ ? `"${debouncedQ}" — DevQuest` : 'DevQuest — Find an open-source issue to work on';
  }, [debouncedQ]);

  const facetsQuery = useQuery({ queryKey: ['issues', 'facets'], queryFn: () => getIssueFacets(40), staleTime: 5 * 60_000, enabled: !debouncedQ });
  const totals = facetsQuery.data?.totals;

  const scrollToIssues = () => issuesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (debouncedQ) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
        <RepoCatalog query={debouncedQ} />
      </main>
    );
  }

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <section className="py-8 sm:py-10 mb-8 text-center">
        <motion.h1
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="text-4xl sm:text-5xl font-black text-black font-display leading-tight mb-4"
        >
          Find an open-source issue<br />
          <span className="text-brand">you can actually ship</span>
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.1 }}
          className="text-gray-500 text-lg font-body mb-6 max-w-xl mx-auto"
        >
          Start with a good first issue, filter by the tags you care about, and earn points when your PR is merged.
        </motion.p>
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.2 }}
          className="flex flex-col items-center gap-6"
        >
          <div className="flex items-center justify-center gap-4 flex-wrap">
            <Button variant="primary" size="lg" onClick={scrollToIssues}>Browse issues ↓</Button>
            {!loggedIn && (
              <Button variant="white" size="lg" onClick={() => navigate('/login')}>Start contributing →</Button>
            )}
          </div>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <Stat value={totals?.open} label="Open issues" />
            <Stat value={totals?.beginner} label="Good first issues" />
            <Stat value={totals?.repos} label="Repositories" />
          </div>
        </motion.div>
      </section>

      <GoodFirstIssues
        onBrowseAll={() => {
          navigate('/?beginner=1#issues', { preventScrollReset: true });
          scrollToIssues();
        }}
      />
      <IssueBrowser ref={issuesRef} />
      <RepoCatalog query="" />
    </main>
  );
}
