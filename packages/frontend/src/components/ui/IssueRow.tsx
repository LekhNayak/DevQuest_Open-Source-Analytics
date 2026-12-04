import { Link } from 'react-router-dom';
import { CircleDot, MessageSquare, Sprout } from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '../../utils/cn';
import Badge from './Badge';
import DifficultyBadge from './DifficultyBadge';
import { formatRelative } from '../../utils/format';
import type { Issue } from '../../types';

interface IssueRowProps {
  issue: Issue;
  repoOwner: string;
  repoName: string;
  /** Show "owner/name" in the meta line, for lists that mix repositories. */
  showRepo?: boolean;
  /** Mark the issue as beginner-friendly (it has a label such as "good first issue"). */
  beginner?: boolean;
  className?: string;
}

/** Labels the "Good first issue" tag stands in for, so they are not shown twice. */
export const BEGINNER_LABEL = /good[ _-]?first|beginner|first[ _-]?timers?/i;

export function GoodFirstIssueTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold border border-black rounded-full bg-success text-black neo-shadow-sm whitespace-nowrap',
        className,
      )}
    >
      <Sprout className="h-3 w-3" aria-hidden /> Good first issue
    </span>
  );
}

export default function IssueRow({ issue, repoOwner, repoName, showRepo, beginner, className }: IssueRowProps) {
  return (
    <Link to={`/repos/${repoOwner}/${repoName}/issues/${issue.id}`} className="block">
      <motion.div
        whileHover={{ x: 3 }}
        transition={{ duration: 0.1 }}
        className={cn(
          'flex items-start gap-3 px-4 py-4 border-b-2 border-[#000000] bg-white hover:bg-gray-50 transition-colors',
          className,
        )}
      >
        <CircleDot
          className={cn('h-4 w-4 mt-0.5 flex-shrink-0', issue.state === 'closed' ? 'text-purple-500' : 'text-green-500')}
          aria-label={issue.state === 'closed' ? 'Closed' : 'Open'}
        />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-sm font-bold text-[#000000] break-words">{issue.title}</span>
            {beginner && <GoodFirstIssueTag />}
            {(issue.labels ?? []).filter((l) => !(beginner && BEGINNER_LABEL.test(l.name))).map((l) => (
              <Badge key={l.name} label={l.name} color={l.color} size="sm" />
            ))}
            {issue.difficulty_label && <DifficultyBadge label={issue.difficulty_label} showPoints />}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
            {showRepo && <span className="font-bold text-black">{repoOwner}/{repoName}</span>}
            <span>#{issue.external_id}</span>
            <span>opened {formatRelative(issue.created_at)}</span>
            {issue.author_username && <span>by {issue.author_username}</span>}
          </div>
        </div>
        {issue.comment_count > 0 && (
          <div className="flex items-center gap-1 text-xs text-gray-500 flex-shrink-0 mt-0.5">
            <MessageSquare className="h-3.5 w-3.5" />
            {issue.comment_count}
          </div>
        )}
      </motion.div>
    </Link>
  );
}
