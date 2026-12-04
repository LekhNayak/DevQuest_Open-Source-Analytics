import { forwardRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ListFilter, Tag, X } from 'lucide-react';
import { getIssueFacets, listIssues } from '../../api/issues';
import { EmptyState, ErrorState, IssueRow, SkeletonIssueRow } from '../ui';
import { normaliseHex, readableTextOn } from '../ui/Badge';
import { cn } from '../../utils/cn';
import type { DifficultyLabel, IssueSort } from '../../types';

const PAGE_SIZE = 20;
const LABELS_COLLAPSED = 12;
const DIFFICULTIES: DifficultyLabel[] = ['easy', 'medium', 'hard', 'expert'];
const SORTS: { value: IssueSort; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'newest',      label: 'Newest' },
  { value: 'easiest',     label: 'Easiest' },
  { value: 'discussed',   label: 'Most discussed' },
];

/** Filter state lives in the URL (?labels=a,b&difficulty=easy&...) so a filtered view can be shared. */
function useIssueFilters() {
  const [params, setParams] = useSearchParams();
  const labels = (params.get('labels') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const difficultyRaw = params.get('difficulty');
  const sortRaw = params.get('sort');
  const filters = {
    labels,
    difficulty: DIFFICULTIES.includes(difficultyRaw as DifficultyLabel) ? (difficultyRaw as DifficultyLabel) : undefined,
    language: params.get('lang') ?? undefined,
    repo: params.get('repo') ?? undefined,
    beginner: params.get('beginner') === '1',
    unassigned: params.get('unassigned') === '1',
    sort: (SORTS.some((s) => s.value === sortRaw) ? sortRaw : 'recommended') as IssueSort,
    page: Math.max(1, Number(params.get('page')) || 1),
  };

  /** Sets (or clears, with null/'') URL params. Any change but a page change goes back to page 1. */
  const update = (changes: Record<string, string | null>) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) {
        if (v === null || v === '') next.delete(k);
        else next.set(k, v);
      }
      if (!('page' in changes)) next.delete('page');
      return next;
    }, { replace: true, preventScrollReset: true });
  };

  const active =
    labels.length > 0 || !!filters.difficulty || !!filters.language || !!filters.repo || filters.beginner || filters.unassigned;

  return { filters, update, active };
}

function Chip({
  active, onClick, children, style, className, title,
}: {
  active: boolean; onClick: () => void; children: React.ReactNode;
  style?: React.CSSProperties; className?: string; title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      style={style}
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border-2 border-black font-bold transition-all whitespace-nowrap',
        active ? 'neo-shadow-sm -translate-x-px -translate-y-px ring-2 ring-black ring-offset-1' : 'hover:bg-surface',
        !style && (active ? 'bg-brand text-black' : 'bg-white text-black'),
        className,
      )}
    >
      {children}
    </button>
  );
}

function FilterRow({ icon, label, children }: { icon?: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 flex-col sm:flex-row">
      <span className="text-xs text-gray-500 font-bold flex items-center gap-1 sm:w-24 sm:pt-1.5 flex-shrink-0">
        {icon}{label}
      </span>
      <div className="flex items-center gap-2 flex-wrap">{children}</div>
    </div>
  );
}

/** Every open issue in the catalog, filterable by label (tag), difficulty, language and repo. */
const IssueBrowser = forwardRef<HTMLElement>(function IssueBrowser(_props, ref) {
  const { filters, update, active } = useIssueFilters();
  const [showAllLabels, setShowAllLabels] = useState(false);

  const facetsQuery = useQuery({ queryKey: ['issues', 'facets'], queryFn: () => getIssueFacets(40), staleTime: 5 * 60_000 });
  const facets = facetsQuery.data;

  const listQuery = useQuery({
    queryKey: ['issues', 'browse', filters],
    queryFn: () => listIssues({ ...filters, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const issues = listQuery.data?.issues ?? [];
  const pagination = listQuery.data?.pagination;
  const totalPages = pagination?.totalPages ?? 0;

  // Selected labels stay visible even when they are not among the most used ones.
  const labelFacets = facets?.labels ?? [];
  const selected = new Set(filters.labels.map((l) => l.toLowerCase()));
  const visibleLabels = showAllLabels
    ? labelFacets
    : [
        ...labelFacets.slice(0, LABELS_COLLAPSED),
        ...labelFacets.slice(LABELS_COLLAPSED).filter((l) => selected.has(l.name.toLowerCase())),
      ];

  const toggleLabel = (name: string) => {
    const key = name.toLowerCase();
    const next = selected.has(key)
      ? filters.labels.filter((l) => l.toLowerCase() !== key)
      : [...filters.labels, name];
    update({ labels: next.join(',') || null });
  };

  const goToPage = (page: number) => {
    update({ page: page > 1 ? String(page) : null });
    (ref as React.RefObject<HTMLElement>)?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section ref={ref} id="issues" aria-labelledby="issues-heading" className="mb-14 scroll-mt-24">
      <div className="flex items-end justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h2 id="issues-heading" className="text-2xl font-black text-black font-display">Browse issues</h2>
          <p className="text-sm text-gray-500 mt-1">
            {facets
              ? `${facets.totals.open.toLocaleString()} open issues across ${facets.totals.repos} repositories.`
              : 'Open issues from every repository in the catalog.'}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold text-gray-500">
          Sort
          <select
            value={filters.sort}
            onChange={(e) => update({ sort: e.target.value === 'recommended' ? null : e.target.value })}
            className="bg-white border-2 border-black rounded-[12px] neo-shadow-sm px-3 py-1.5 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-brand"
          >
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>

      {/* Filters */}
      <div className="bg-white border-2 border-black rounded-neo neo-shadow p-4 mb-5 flex flex-col gap-3">
        <FilterRow label="Show" icon={<ListFilter className="h-3.5 w-3.5" />}>
          <Chip active={filters.beginner} onClick={() => update({ beginner: filters.beginner ? null : '1' })}>
            Good first issues{facets ? ` · ${facets.totals.beginner}` : ''}
          </Chip>
          <Chip active={filters.unassigned} onClick={() => update({ unassigned: filters.unassigned ? null : '1' })}>
            Unassigned{facets ? ` · ${facets.totals.unassigned}` : ''}
          </Chip>
        </FilterRow>

        <FilterRow label="Difficulty">
          {DIFFICULTIES.map((d) => (
            <Chip key={d} active={filters.difficulty === d} onClick={() => update({ difficulty: filters.difficulty === d ? null : d })}>
              {d.charAt(0).toUpperCase() + d.slice(1)}
            </Chip>
          ))}
        </FilterRow>

        {(facets?.languages.length ?? 0) > 1 && (
          <FilterRow label="Language">
            {facets!.languages.map((l) => (
              <Chip key={l.name} active={filters.language === l.name} onClick={() => update({ lang: filters.language === l.name ? null : l.name })}>
                {l.name} <span className="opacity-60">{l.count}</span>
              </Chip>
            ))}
          </FilterRow>
        )}

        {(facets?.repos.length ?? 0) > 1 && (
          <FilterRow label="Repository">
            <select
              value={filters.repo ?? ''}
              onChange={(e) => update({ repo: e.target.value || null })}
              className="bg-white border-2 border-black rounded-[12px] px-3 py-1.5 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-brand max-w-full"
            >
              <option value="">All repositories</option>
              {facets!.repos.map((r) => (
                <option key={r.full_name} value={r.full_name}>{r.full_name} ({r.count})</option>
              ))}
            </select>
          </FilterRow>
        )}

        <FilterRow label="Tags" icon={<Tag className="h-3.5 w-3.5" />}>
          {facetsQuery.isLoading && <span className="text-xs text-gray-400">Loading tags…</span>}
          {visibleLabels.map((l) => {
            const hex = normaliseHex(l.color);
            const on = selected.has(l.name.toLowerCase());
            return (
              <Chip
                key={l.name}
                active={on}
                onClick={() => toggleLabel(l.name)}
                style={hex ? { backgroundColor: hex, color: readableTextOn(hex) } : undefined}
                title={`${l.count} open issues`}
              >
                {l.name} <span className="opacity-70">{l.count}</span>
                {on && <X className="h-3 w-3" aria-label="remove" />}
              </Chip>
            );
          })}
          {labelFacets.length > LABELS_COLLAPSED && (
            <button
              type="button"
              onClick={() => setShowAllLabels((v) => !v)}
              className="text-xs font-bold text-black underline decoration-2 underline-offset-4 hover:text-brand px-1"
            >
              {showAllLabels ? 'Fewer tags' : `+${labelFacets.length - LABELS_COLLAPSED} more`}
            </button>
          )}
        </FilterRow>

        {active && (
          <div className="flex items-center justify-between border-t-2 border-dashed border-black/20 pt-3">
            <span className="text-xs font-bold text-gray-500">
              {pagination ? `${pagination.total.toLocaleString()} matching ${pagination.total === 1 ? 'issue' : 'issues'}` : '…'}
              {filters.labels.length > 1 && ' (any of the selected tags)'}
            </span>
            <button
              type="button"
              onClick={() => update({ labels: null, difficulty: null, lang: null, repo: null, beginner: null, unassigned: null })}
              className="text-xs font-bold text-black underline decoration-2 underline-offset-4 hover:text-brand"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>

      {/* Results */}
      <div className="bg-white border-[3px] border-black rounded-neo overflow-hidden">
        {listQuery.isLoading ? (
          Array.from({ length: 6 }).map((_, i) => <SkeletonIssueRow key={i} />)
        ) : listQuery.isError && !listQuery.data ? (
          <ErrorState title="Could not load issues" error={listQuery.error} onRetry={() => void listQuery.refetch()} retrying={listQuery.isFetching} className="py-12" />
        ) : issues.length === 0 ? (
          <EmptyState
            icon={<ListFilter className="h-5 w-5" />}
            title="No issues match these filters"
            description="Try removing a tag or choosing a different difficulty."
          />
        ) : (
          <>
            <div className={listQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              {issues.map((issue) => (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  repoOwner={issue.repo_owner}
                  repoName={issue.repo_name}
                  showRepo
                  beginner={issue.is_beginner}
                />
              ))}
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t-2 border-black bg-surface -mt-[2px]">
                <span className="text-xs font-bold text-gray-500">
                  Page {pagination!.page} of {totalPages} · {pagination!.total.toLocaleString()} issues
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={filters.page <= 1}
                    onClick={() => goToPage(filters.page - 1)}
                    className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    disabled={filters.page >= totalPages}
                    onClick={() => goToPage(filters.page + 1)}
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
      </div>
    </section>
  );
});

export default IssueBrowser;
