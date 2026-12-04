import { CircleDot, GitMerge, Star, Users } from 'lucide-react';
import type { RepoStats } from '../../types';
import ContributionList from './ContributionList';
import DifficultyBreakdown from './DifficultyBreakdown';
import StatTile from './StatTile';

interface RepoCommunityProps {
  stats: RepoStats | undefined;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
}

/**
 * "Community" view of a repository: what the catalog holds (open/closed issues, open issues by
 * difficulty) and what DevQuest members have done here (people, merged PRs, points, latest PRs).
 */
export default function RepoCommunity({ stats, isLoading, isError, error, onRetry, retrying }: RepoCommunityProps) {
  const community = stats?.community;
  const nobodyYet = !!community && community.prs === 0;

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatTile
          label="Open issues"
          value={stats?.issues.open ?? 0}
          loading={isLoading}
          icon={<CircleDot className="h-3.5 w-3.5" />}
          hint="in the catalog"
        />
        <StatTile
          label="Closed issues"
          value={stats?.issues.closed ?? 0}
          loading={isLoading}
          icon={<CircleDot className="h-3.5 w-3.5" />}
          hint="in the catalog"
        />
        <StatTile
          accent
          label="Members contributing"
          value={community?.members ?? 0}
          loading={isLoading}
          icon={<Users className="h-3.5 w-3.5" />}
          hint="DevQuest members"
        />
        <StatTile
          label="Merged PRs"
          value={community?.prs ?? 0}
          loading={isLoading}
          icon={<GitMerge className="h-3.5 w-3.5" />}
          hint="by members"
        />
        <StatTile
          label="Points earned"
          value={community?.points ?? 0}
          loading={isLoading}
          icon={<Star className="h-3.5 w-3.5" />}
          hint="in this repository"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
        <DifficultyBreakdown
          mode="available"
          title="Open issues by difficulty"
          counts={stats?.issues.byDifficulty}
          isLoading={isLoading}
          isError={isError}
          error={error}
          onRetry={onRetry}
          retrying={retrying}
          emptyText="No open catalog issues here right now."
        />
        <ContributionList
          title="Recent contributions"
          subtitle="Latest merged PRs by DevQuest members"
          items={stats?.recent}
          showUser
          isLoading={isLoading}
          isError={isError}
          error={error}
          onRetry={onRetry}
          retrying={retrying}
          emptyTitle={nobodyYet ? 'No member PRs here yet' : 'No contributions yet'}
          emptyDescription="Nobody from DevQuest has had a PR merged in this repository yet. Pick an open issue and be the first."
        />
      </div>
    </div>
  );
}
