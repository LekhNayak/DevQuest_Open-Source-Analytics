import { Link } from 'react-router-dom';
import { Star, GitFork, ChevronRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '../../utils/cn';
import { LANGUAGE_COLORS } from './LanguageBar';
import { formatNumber } from '../../utils/format';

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

interface RepoCardProps { repo: RepoCardData; className?: string; }

export default function RepoCard({ repo, className }: RepoCardProps) {
  const langColor = repo.language ? (LANGUAGE_COLORS[repo.language] ?? '#000000') : null;

  return (
    <Link to={`/repos/${repo.owner}/${repo.name}`} className="block">
      <motion.div
        whileHover={{ y: -4, boxShadow: '6px 6px 0px #000000' }}
        transition={{ duration: 0.15 }}
        className={cn(
          'bg-white border-[3px] border-[#000000] rounded-xl neo-shadow p-4 h-full flex flex-col',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <h3 className="text-sm font-bold text-[#000000] truncate">{repo.full_name}</h3>
          <ChevronRight className="h-4 w-4 text-gray-400 flex-shrink-0 mt-0.5" />
        </div>

        {repo.description && (
          <p className="text-xs text-gray-600 leading-relaxed mb-3 line-clamp-2 flex-1">{repo.description}</p>
        )}

        {repo.topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {repo.topics.slice(0, 3).map((t) => (
              <span key={t} className="px-2 py-0.5 text-[10px] font-bold bg-gray-50 border border-[#000000] rounded-full">{t}</span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-black mt-auto pt-3 border-t-2 border-black flex-wrap">
          {langColor && (
            <span className="flex items-center gap-1.5 font-bold px-2 py-1 border-2 border-black rounded-full neo-shadow-sm bg-white">
              <span className="h-2.5 w-2.5 rounded-full border border-black" style={{ backgroundColor: langColor }} />
              {repo.language}
            </span>
          )}
          <span className="flex items-center gap-1 font-bold px-2 py-1 border-2 border-black rounded-full neo-shadow-sm bg-white">
            <Star className="h-3 w-3" />{formatNumber(repo.stars)}
          </span>
          <span className="flex items-center gap-1 font-bold px-2 py-1 border-2 border-black rounded-full neo-shadow-sm bg-white">
            <GitFork className="h-3 w-3" />{formatNumber(repo.forks)}
          </span>
          <span className="ml-auto font-bold px-2 py-1 border-2 border-black rounded-full neo-shadow-sm bg-brand text-black">
            {repo.open_issues_count} issues
          </span>
        </div>
      </motion.div>
    </Link>
  );
}
