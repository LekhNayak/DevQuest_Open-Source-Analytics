import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CheckCircle2, ExternalLink, Gauge, GitPullRequest, Replace, XCircle } from 'lucide-react';
import { cn } from '../../utils/cn';
import { useMeta } from '../../hooks/useMeta';
import Avatar from '../ui/Avatar';
import DifficultyBadge from '../ui/DifficultyBadge';
import ErrorState from '../ui/ErrorState';
import EmptyState from '../ui/EmptyState';
import type { Contribution, ContributionStatus, Meta, Pagination, PublicUser } from '../../types';
import PageNav from './PageNav';
import { formatDay, formatInt, pluralize, timeAgo } from './statsFormat';

export type ContributionListItem = Contribution & { user?: PublicUser };

interface ContributionListProps {
  items: ContributionListItem[] | undefined;
  title?: string;
  subtitle?: ReactNode;
  pagination?: Pagination;
  onPageChange?: (page: number) => void;
  /** Status filter chips; omit `onStatusChange` to hide them. */
  statusFilter?: ContributionStatus | 'all';
  onStatusChange?: (status: ContributionStatus | 'all') => void;
  /** Per-status totals (UserStats.breakdown.byStatus); filters with zero are hidden. */
  statusCounts?: Record<ContributionStatus, number>;
  /** Shows who made each contribution (repo feeds). */
  showUser?: boolean;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  /** True while a page/filter change is loading; the list keeps its previous rows. */
  dimmed?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  className?: string;
}

// ─── Status ───────────────────────────────────────────────────────────────────

interface StatusStyle {
  label: string;
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  bg: string;
}

export const STATUS_STYLES: Record<ContributionStatus, StatusStyle> = {
  counted:    { label: 'Counted',    Icon: CheckCircle2, bg: 'bg-green-100' },
  excluded:   { label: 'Excluded',   Icon: Ban,          bg: 'bg-gray-200' },
  capped:     { label: 'Capped',     Icon: Gauge,        bg: 'bg-yellow-200' },
  revoked:    { label: 'Revoked',    Icon: XCircle,      bg: 'bg-red-100' },
  superseded: { label: 'Superseded', Icon: Replace,      bg: 'bg-indigo-100' },
};

const STATUS_ORDER: ContributionStatus[] = ['counted', 'excluded', 'capped', 'revoked', 'superseded'];

const EXCLUSION_TEXT: Record<string, string> = {
  own_repo: 'This is your own repository, so it earns no points.',
  fork_repo: 'Merged into a fork. Only upstream repositories earn points.',
  self_merged: 'You merged your own PR on a repository with fewer than 100 stars.',
  legacy_unverified: "This manually claimed PR couldn't be verified against your GitHub account.",
};

/** Plain-language reason a contribution earned nothing; null for counted rows. */
export function statusReason(c: Pick<Contribution, 'status' | 'exclusionReason'>, scoring?: Meta['scoring']): string | null {
  switch (c.status) {
    case 'counted':
      return null;
    case 'excluded': {
      const code = c.exclusionReason ?? '';
      if (code === 'low_stars') {
        return `The repository has fewer than ${scoring?.minRepoStars ?? 10} stars, so it earns no points.`;
      }
      return EXCLUSION_TEXT[code] ?? (code || 'This PR does not meet the scoring rules.');
    }
    case 'capped': {
      const perRepo = scoring?.perRepoDailyCap ?? 2;
      const perDay = scoring?.dailyCap ?? 5;
      return `Daily limit reached: at most ${perRepo} PRs per repository and ${perDay} PRs per day earn points.`;
    }
    case 'revoked':
      return EXCLUSION_TEXT[c.exclusionReason ?? ''] ?? c.exclusionReason ?? 'Points for this PR were revoked.';
    case 'superseded':
      return 'Replaced by a synced pull request that earned these points.';
  }
}

export function StatusBadge({ status, title, className }: { status: ContributionStatus; title?: string; className?: string }) {
  const s = STATUS_STYLES[status];
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-black border-2 border-black rounded-full',
        s.bg,
        className,
      )}
    >
      <s.Icon className="h-3 w-3" aria-hidden="true" />
      {s.label}
    </span>
  );
}

// ─── List ─────────────────────────────────────────────────────────────────────

export default function ContributionList({
  items,
  title = 'Contributions',
  subtitle,
  pagination,
  onPageChange,
  statusFilter = 'all',
  onStatusChange,
  statusCounts,
  showUser,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  dimmed,
  emptyTitle = 'No merged PRs yet',
  emptyDescription = 'Merge a pull request to an open source project and it will show up here.',
  emptyAction,
  className,
}: ContributionListProps) {
  const { data: meta } = useMeta();
  const rows = items ?? [];

  return (
    <section
      aria-label={title}
      className={cn('bg-white border-[3px] border-black rounded-[12px] neo-shadow overflow-hidden min-w-0', className)}
    >
      <div className="px-4 sm:px-5 pt-4 pb-3 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-black text-black font-display">{title}</h2>
          {subtitle && <p className="text-xs font-bold text-[#666666] mt-0.5">{subtitle}</p>}
        </div>
        {onStatusChange && (
          <StatusFilter value={statusFilter} onChange={onStatusChange} counts={statusCounts} />
        )}
      </div>

      <div className={cn('border-t-2 border-black transition-opacity', dimmed && 'opacity-60')}>
        {isError && !items ? (
          <ErrorState
            title="Could not load contributions"
            error={error}
            onRetry={onRetry}
            retrying={retrying}
            className="py-10"
          />
        ) : isLoading ? (
          <div className="divide-y-2 divide-black" role="status" aria-label="Loading contributions">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="px-4 sm:px-5 py-4 animate-pulse">
                <div className="h-4 bg-gray-200 rounded w-2/3 mb-2" />
                <div className="h-3 bg-gray-100 rounded w-1/3" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<GitPullRequest className="h-5 w-5" />}
            title={statusFilter === 'all' ? emptyTitle : `No ${STATUS_STYLES[statusFilter].label.toLowerCase()} PRs`}
            description={statusFilter === 'all' ? emptyDescription : 'Try another filter.'}
            action={statusFilter === 'all' ? emptyAction : undefined}
            className="py-10"
          />
        ) : (
          <ul>
            {rows.map((c) => (
              <ContributionRow key={c.id} c={c} showUser={showUser} scoring={meta?.scoring} />
            ))}
          </ul>
        )}
      </div>

      {pagination && onPageChange && pagination.totalPages > 1 && rows.length > 0 && (
        <PageNav
          page={pagination.page}
          totalPages={pagination.totalPages}
          onChange={onPageChange}
          summary={`Page ${pagination.page} of ${pagination.totalPages} · ${formatInt(pagination.total)} ${pluralize(pagination.total, 'PR')}`}
          className="px-4 sm:px-5 py-3 border-t-2 border-black bg-surface"
        />
      )}
    </section>
  );
}

function StatusFilter({
  value,
  onChange,
  counts,
}: {
  value: ContributionStatus | 'all';
  onChange: (s: ContributionStatus | 'all') => void;
  counts?: Record<ContributionStatus, number>;
}) {
  const options: { key: ContributionStatus | 'all'; label: string }[] = [{ key: 'all', label: 'All' }];
  for (const s of STATUS_ORDER) {
    // Always offer the active filter, even at zero, so it can be switched off.
    if (!counts || counts[s] > 0 || s === value) options.push({ key: s, label: STATUS_STYLES[s].label });
  }

  return (
    <div role="group" aria-label="Filter by status" className="flex items-center gap-1.5 flex-wrap">
      {options.map((o) => {
        const on = o.key === value;
        const count = o.key !== 'all' && counts ? counts[o.key] : undefined;
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.key)}
            className={cn(
              'px-2.5 py-1 text-xs font-bold border-2 border-black rounded-full neo-shadow-sm transition-colors',
              'focus:outline-none focus-visible:ring-4 focus-visible:ring-brand',
              on ? 'bg-brand text-black' : 'bg-white text-black hover:bg-surface',
            )}
          >
            {o.label}
            {count !== undefined && <span className="ml-1 text-black/60">{formatInt(count)}</span>}
          </button>
        );
      })}
    </div>
  );
}

function ContributionRow({
  c,
  showUser,
  scoring,
}: {
  c: ContributionListItem;
  showUser?: boolean;
  scoring?: Meta['scoring'];
}) {
  const counted = c.status === 'counted';
  const reason = statusReason(c, scoring);
  const [owner, name] = c.repo.fullName.split('/');
  const repoLink = c.repo.inCatalog && owner && name ? `/repos/${owner}/${name}` : null;
  const issue = c.linkedIssue;
  const issueLink = issue && repoLink ? `${repoLink}/issues/${issue.id}` : null;
  const titleText = c.title ?? `Pull request #${c.prNumber}`;

  return (
    <li className="px-4 sm:px-5 py-4 border-b-2 border-black last:border-b-0">
      <div className="flex items-start gap-3">
        {showUser && c.user && (
          <Link to={`/profile/${c.user.username}`} className="flex-shrink-0 mt-0.5" title={`@${c.user.username}`}>
            <Avatar src={c.user.avatarUrl} username={c.user.username} size="md" />
          </Link>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2 flex-wrap">
            {c.prUrl ? (
              <a
                href={c.prUrl}
                target="_blank"
                rel="noreferrer noopener"
                className={cn(
                  'group inline-flex items-start gap-1 min-w-0 text-sm font-bold hover:underline',
                  counted ? 'text-black' : 'text-black/70',
                )}
              >
                <span className="break-words">{titleText}</span>
                <ExternalLink className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 opacity-50 group-hover:opacity-100" aria-label="Opens pull request on GitHub" />
              </a>
            ) : (
              <span className={cn('text-sm font-bold break-words', counted ? 'text-black' : 'text-black/70')}>{titleText}</span>
            )}
            {!counted && <StatusBadge status={c.status} title={reason ?? undefined} />}
          </div>

          <p className="mt-1 text-xs font-bold text-[#666666] flex items-center gap-x-2 gap-y-1 flex-wrap">
            {showUser && c.user && (
              <>
                <Link to={`/profile/${c.user.username}`} className="text-black hover:underline">
                  @{c.user.username}
                </Link>
                <span aria-hidden="true">·</span>
              </>
            )}
            {repoLink ? (
              <Link to={repoLink} className="text-black hover:underline">{c.repo.fullName}</Link>
            ) : (
              <a
                href={`https://github.com/${c.repo.fullName}`}
                target="_blank"
                rel="noreferrer noopener"
                className="text-black hover:underline"
              >
                {c.repo.fullName}
              </a>
            )}
            <span>#{c.prNumber}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={c.mergedAt} title={formatDay(c.mergedAt)}>merged {timeAgo(c.mergedAt)}</time>
            {(c.additions > 0 || c.deletions > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span title="Lines added and removed">
                  <span className="text-green-700">+{formatInt(c.additions)}</span>{' '}
                  <span className="text-red-700">&minus;{formatInt(c.deletions)}</span>
                </span>
              </>
            )}
            {c.source === 'legacy_resolve' && (
              <>
                <span aria-hidden="true">·</span>
                <span title="Claimed manually before automatic syncing">manual claim</span>
              </>
            )}
          </p>

          {issue && (
            <p className="mt-1.5 flex items-center gap-1.5 flex-wrap text-xs font-bold text-[#666666]">
              <span>Closes catalog issue</span>
              {issueLink ? (
                <Link to={issueLink} className="text-black hover:underline">
                  {issue.number > 0 ? `#${issue.number} ` : ''}{issue.title}
                </Link>
              ) : (
                <span className="text-black">{issue.number > 0 ? `#${issue.number} ` : ''}{issue.title}</span>
              )}
              {issue.difficulty && <DifficultyBadge label={issue.difficulty} />}
            </p>
          )}

          {reason && <p className="mt-1.5 text-xs font-bold text-[#666666]">{reason}</p>}
        </div>

        <div className="flex-shrink-0 text-right">
          <p className={cn('text-lg font-black font-display leading-none', counted ? 'text-black' : 'text-black/40')}>
            {counted ? '+' : ''}{formatInt(c.points)}
          </p>
          <p className="text-[11px] font-bold text-[#666666] mt-1 whitespace-nowrap">
            {counted ? pointsSplit(c) : 'pts'}
          </p>
        </div>
      </div>
    </li>
  );
}

/** "10 base + 25 bonus", or just "10 base" / "25 bonus" when one part is zero. */
function pointsSplit(c: Contribution): string {
  const parts: string[] = [];
  if (c.basePoints > 0) parts.push(`${formatInt(c.basePoints)} base`);
  if (c.bonusPoints > 0) parts.push(`${formatInt(c.bonusPoints)} bonus`);
  return parts.length > 0 ? parts.join(' + ') : 'pts';
}
