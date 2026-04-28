import { cn } from '../../utils/cn';

function Pulse({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-gh-overlay', className)} />;
}

export function SkeletonRepoCard() {
  return (
    <div className="bg-gh-canvas border border-gh-border rounded-md p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Pulse className="h-5 w-5 rounded-full flex-shrink-0" />
        <Pulse className="h-4 w-40" />
      </div>
      <Pulse className="h-3 w-full" />
      <Pulse className="h-3 w-4/5" />
      <div className="flex gap-4 pt-1">
        <Pulse className="h-3 w-12" />
        <Pulse className="h-3 w-12" />
        <Pulse className="h-3 w-16" />
      </div>
    </div>
  );
}

export function SkeletonIssueRow() {
  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b border-gh-border last:border-b-0">
      <Pulse className="h-4 w-4 rounded-full mt-0.5 flex-shrink-0" />
      <div className="flex-1 space-y-2 min-w-0">
        <Pulse className="h-4 w-3/4" />
        <Pulse className="h-3 w-1/2" />
      </div>
      <Pulse className="h-5 w-16 rounded-full flex-shrink-0" />
    </div>
  );
}

export function SkeletonLeaderboardRow() {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-gh-border last:border-b-0">
      <Pulse className="h-4 w-8 flex-shrink-0" />
      <Pulse className="h-8 w-8 rounded-full flex-shrink-0" />
      <div className="flex-1 space-y-1.5 min-w-0">
        <Pulse className="h-3.5 w-32" />
        <Pulse className="h-3 w-20" />
      </div>
      <Pulse className="h-5 w-16 flex-shrink-0" />
    </div>
  );
}

export function SkeletonRepoBanner() {
  return (
    <div className="bg-gh-canvas border border-gh-border rounded-md p-5 mb-4 space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <Pulse className="h-10 w-10 rounded-full flex-shrink-0" />
          <div className="space-y-2">
            <Pulse className="h-5 w-48" />
            <Pulse className="h-3 w-72 max-w-full" />
          </div>
        </div>
        <div className="flex gap-2">
          <Pulse className="h-7 w-20 rounded-md" />
          <Pulse className="h-7 w-28 rounded-md" />
        </div>
      </div>
      <div className="flex gap-4 pt-2">
        <Pulse className="h-3 w-20" />
        <Pulse className="h-3 w-16" />
        <Pulse className="h-3 w-16" />
      </div>
    </div>
  );
}
