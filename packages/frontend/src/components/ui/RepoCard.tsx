import { Link } from 'react-router-dom';
import { Star, GitFork, Clock } from 'lucide-react';
import { cn } from '../../utils/cn';
import Badge from './Badge';
import { LANGUAGE_COLORS } from './LanguageBar';
import { formatRelative, formatNumber } from '../../utils/format';

interface RepoCardData {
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
}

interface RepoCardProps {
  repo: RepoCardData;
  className?: string;
}

export default function RepoCard({ repo, className }: RepoCardProps) {
  const langColor = repo.language ? (LANGUAGE_COLORS[repo.language] ?? '#8b949e') : null;

  return (
    <Link to={`/repos/${repo.owner}/${repo.name}`} className="block group">
      <div
        className={cn(
          'bg-gh-canvas border border-gh-border rounded-md p-4',
          'hover:border-[#8b949e] transition-colors',
          className,
        )}
      >
        {/* Name */}
        <div className="flex items-start justify-between gap-2 mb-2">
          <h3 className="text-sm font-semibold text-gh-blue group-hover:underline truncate">
            {repo.full_name}
          </h3>
        </div>

        {/* Description */}
        {repo.description && (
          <p className="text-xs text-gh-muted leading-relaxed mb-3 line-clamp-2">
            {repo.description}
          </p>
        )}

        {/* Topics */}
        {repo.topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {repo.topics.slice(0, 3).map((t) => (
              <Badge key={t} label={t} color="#2f81f7" size="sm" />
            ))}
          </div>
        )}

        {/* Meta row */}
        <div className="flex items-center gap-4 text-xs text-gh-muted mt-auto">
          {langColor && (
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: langColor }} />
              {repo.language}
            </span>
          )}
          <span className="flex items-center gap-1">
            <Star className="h-3.5 w-3.5" />
            {formatNumber(repo.stars)}
          </span>
          <span className="flex items-center gap-1">
            <GitFork className="h-3.5 w-3.5" />
            {formatNumber(repo.forks)}
          </span>
          <span className="flex items-center gap-1 ml-auto">
            <Clock className="h-3.5 w-3.5" />
            {formatRelative(repo.updated_at)}
          </span>
        </div>
      </div>
    </Link>
  );
}
