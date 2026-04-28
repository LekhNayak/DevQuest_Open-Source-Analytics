export function SkeletonRepoCard() {
  return (
    <div className="bg-white border-[3px] border-[#000000] rounded-xl neo-shadow p-4 animate-pulse">
      <div className="h-4 bg-gray-200 rounded w-2/3 mb-3" />
      <div className="h-3 bg-gray-200 rounded w-full mb-2" />
      <div className="h-3 bg-gray-200 rounded w-4/5 mb-4" />
      <div className="flex gap-2">
        <div className="h-5 w-16 bg-gray-200 rounded-full" />
        <div className="h-5 w-12 bg-gray-200 rounded-full" />
      </div>
    </div>
  );
}

export function SkeletonIssueRow() {
  return (
    <div className="flex items-start gap-3 px-4 py-4 border-b-2 border-[#000000] animate-pulse bg-white">
      <div className="h-4 w-4 rounded-full bg-gray-200 mt-0.5 flex-shrink-0" />
      <div className="flex-1">
        <div className="h-4 bg-gray-200 rounded w-3/4 mb-2" />
        <div className="h-3 bg-gray-200 rounded w-1/3" />
      </div>
    </div>
  );
}

export function SkeletonLeaderboardRow() {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b-2 border-[#000000] animate-pulse bg-white">
      <div className="h-6 w-6 rounded bg-gray-200" />
      <div className="h-8 w-8 rounded-full bg-gray-200" />
      <div className="flex-1">
        <div className="h-4 bg-gray-200 rounded w-1/3 mb-1" />
        <div className="h-3 bg-gray-200 rounded w-1/4" />
      </div>
      <div className="h-6 w-16 bg-gray-200 rounded" />
    </div>
  );
}

export function SkeletonRepoBanner() {
  return (
    <div className="bg-white border-[3px] border-[#000000] rounded-xl neo-shadow p-5 mb-4 animate-pulse">
      <div className="flex items-center gap-3 mb-4">
        <div className="h-12 w-12 rounded-xl bg-gray-200" />
        <div>
          <div className="h-5 w-48 bg-gray-200 rounded mb-2" />
          <div className="h-3 w-64 bg-gray-200 rounded" />
        </div>
      </div>
      <div className="flex gap-4">
        <div className="h-4 w-16 bg-gray-200 rounded" />
        <div className="h-4 w-16 bg-gray-200 rounded" />
        <div className="h-4 w-24 bg-gray-200 rounded" />
      </div>
    </div>
  );
}
