import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, Sprout, UserX } from 'lucide-react';
import { listIssues } from '../../api/issues';
import { Badge, DifficultyBadge, ErrorState } from '../ui';
import { BEGINNER_LABEL, GoodFirstIssueTag } from '../ui/IssueRow';
import { formatRelative } from '../../utils/format';
import type { CatalogIssue } from '../../types';

const CARDS = 6;

function IssueCard({ issue }: { issue: CatalogIssue }) {
  const labels = (issue.labels ?? []).filter((l) => !(issue.is_beginner && BEGINNER_LABEL.test(l.name))).slice(0, 2);
  const unassigned = (issue.assignees ?? []).length === 0;
  return (
    <Link
      to={`/repos/${issue.repo_owner}/${issue.repo_name}/issues/${issue.id}`}
      className="group flex flex-col bg-white border-2 border-black rounded-neo neo-shadow p-4 transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-neo-lg"
    >
      <div className="flex items-center gap-2 mb-3 min-w-0">
        <img
          src={`https://github.com/${issue.repo_owner}.png?size=40`}
          alt=""
          className="h-5 w-5 rounded-full border border-black flex-shrink-0 bg-surface"
          loading="lazy"
        />
        <span className="text-xs font-bold text-black truncate">{issue.repo_full_name}</span>
        <span className="text-xs text-gray-500 flex-shrink-0">#{issue.external_id}</span>
      </div>

      <h3 className="font-display font-bold text-black leading-snug line-clamp-2 mb-3 group-hover:underline decoration-2 underline-offset-2">
        {issue.title}
      </h3>

      <div className="flex flex-wrap items-center gap-1.5 mb-4">
        {issue.is_beginner && <GoodFirstIssueTag />}
        {labels.map((l) => <Badge key={l.name} label={l.name} color={l.color} size="sm" />)}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 text-xs text-gray-500">
        <div className="flex items-center gap-3 min-w-0">
          <span className="truncate">{formatRelative(issue.created_at)}</span>
          {issue.comment_count > 0 && (
            <span className="flex items-center gap-1"><MessageSquare className="h-3.5 w-3.5" />{issue.comment_count}</span>
          )}
          {unassigned && (
            <span className="flex items-center gap-1" title="Nobody is assigned"><UserX className="h-3.5 w-3.5" />Open to claim</span>
          )}
        </div>
        {issue.difficulty_label && <DifficultyBadge label={issue.difficulty_label} showPoints className="flex-shrink-0" />}
      </div>
    </Link>
  );
}

function SkeletonCard() {
  return (
    <div className="bg-white border-2 border-black rounded-neo neo-shadow p-4 animate-pulse">
      <div className="h-3 bg-gray-200 rounded w-1/2 mb-4" />
      <div className="h-4 bg-gray-200 rounded w-full mb-2" />
      <div className="h-4 bg-gray-200 rounded w-2/3 mb-5" />
      <div className="h-3 bg-gray-200 rounded w-1/3" />
    </div>
  );
}

/**
 * Issues labelled for newcomers ("good first issue" and similar), newest first. When the catalog has
 * fewer than six, the rest of the grid is topped up with the newest unassigned issues, marked as such.
 */
export default function GoodFirstIssues({ onBrowseAll }: { onBrowseAll: () => void }) {
  const beginnerQuery = useQuery({
    queryKey: ['issues', 'good-first'],
    queryFn: () => listIssues({ beginner: true, sort: 'newest', limit: CARDS }),
    staleTime: 60_000,
  });
  const beginner = beginnerQuery.data?.issues ?? [];
  const needTopUp = beginnerQuery.isSuccess && beginner.length < CARDS;

  const topUpQuery = useQuery({
    queryKey: ['issues', 'good-first-topup'],
    queryFn: () => listIssues({ unassigned: true, sort: 'newest', limit: CARDS * 2 }),
    enabled: needTopUp,
    staleTime: 60_000,
  });
  const seen = new Set(beginner.map((i) => i.id));
  const topUp = (topUpQuery.data?.issues ?? []).filter((i) => !seen.has(i.id)).slice(0, CARDS - beginner.length);

  const loading = beginnerQuery.isLoading || (needTopUp && topUpQuery.isLoading);
  const total = beginnerQuery.data?.pagination.total ?? 0;

  return (
    <section aria-labelledby="gfi-heading" className="mb-14">
      <div className="flex items-end justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h2 id="gfi-heading" className="text-2xl font-black text-black font-display flex items-center gap-2">
            <span className="h-8 w-8 rounded-[10px] border-2 border-black bg-success neo-shadow-sm flex items-center justify-center">
              <Sprout className="h-4 w-4" aria-hidden />
            </span>
            Good first issues
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Issues maintainers have marked for newcomers. Close one with a merged PR to earn its bonus.
          </p>
        </div>
        {total > CARDS && (
          <button onClick={onBrowseAll} className="text-sm font-bold text-black underline decoration-2 underline-offset-4 hover:text-brand">
            See all {total} →
          </button>
        )}
      </div>

      {beginnerQuery.isError ? (
        <ErrorState title="Could not load issues" error={beginnerQuery.error} onRetry={() => void beginnerQuery.refetch()} />
      ) : loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: CARDS }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {beginner.map((issue) => <IssueCard key={issue.id} issue={issue} />)}
          </div>
          {topUp.length > 0 && (
            <>
              <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mt-8 mb-3">
                {beginner.length === 0 ? 'No good first issues right now. ' : ''}Fresh and unassigned
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {topUp.map((issue) => <IssueCard key={issue.id} issue={issue} />)}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
