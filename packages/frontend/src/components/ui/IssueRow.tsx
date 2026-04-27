import { Link } from 'react-router-dom';
import { CircleDot, CircleCheck, MessageSquare } from 'lucide-react';
import { cn } from '../../utils/cn';
import Badge from './Badge';
import DifficultyBadge from './DifficultyBadge';
import { formatRelative } from '../../utils/format';
import type { Issue } from '../../types';

interface IssueRowProps {
  issue: Issue;
  repoOwner: string;
  repoName: string;
  className?: string;
}

const SOURCE_COLORS = { github: '#8b949e', sonarqube: '#a97bff' };

export default function IssueRow({ issue, repoOwner, repoName, className }: IssueRowProps) {
  const isOpen = issue.state === 'open';

  return (
    <Link to={`/repos/${repoOwner}/${repoName}/issues/${issue.id}`} className="block group">
      <div
        className={cn(
          'flex items-start gap-3 px-4 py-3 border-b border-gh-border',
          'hover:bg-gh-overlay transition-colors',
          className,
        )}
      >
        {/* State icon */}
        <div className="mt-0.5 flex-shrink-0">
          {isOpen ? (
            <CircleDot className="h-4 w-4 text-gh-green" />
          ) : (
            <CircleCheck className="h-4 w-4 text-gh-muted" />
          )}
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-gh-text group-hover:text-gh-blue transition-colors truncate">
              {issue.title}
            </span>

            {/* GitHub issue labels */}
            {issue.labels.map((l) => (
              <Badge
                key={l.name}
                label={l.name}
                color={l.color.startsWith('#') ? l.color : `#${l.color}`}
                size="sm"
              />
            ))}

            {/* Difficulty */}
            {issue.difficulty_label && (
              <DifficultyBadge label={issue.difficulty_label} showPoints />
            )}

            {/* Source */}
            <Badge
              label={issue.source}
              color={SOURCE_COLORS[issue.source]}
              size="sm"
            />
          </div>

          <div className="flex items-center gap-3 mt-1 text-xs text-gh-muted">
            <span>#{issue.external_id}</span>
            <span>opened {formatRelative(issue.created_at)}</span>
            {issue.author_username && <span>by {issue.author_username}</span>}
            {issue.sonarqube_file && (
              <code className="font-mono text-gh-muted">{issue.sonarqube_file}</code>
            )}
          </div>
        </div>

        {/* Comment count */}
        {issue.comment_count > 0 && (
          <div className="flex items-center gap-1 text-xs text-gh-muted flex-shrink-0 mt-0.5">
            <MessageSquare className="h-3.5 w-3.5" />
            {issue.comment_count}
          </div>
        )}
      </div>
    </Link>
  );
}
