/**
 * Instant skeleton for dashboard navigation. Matches the shell rhythm
 * (page title + card rows) so switching tabs feels immediate.
 */
export default function Loading() {
  return (
    <div className="min-h-[calc(100dvh-130px)] w-full bg-white dark:bg-[#242428] px-4 lg:px-8 py-6">
      <div className="mx-auto w-full max-w-5xl">
        <div className="h-8 w-52 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
        <div className="mt-2 h-4 w-72 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
        <div className="mt-6 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-4 rounded-2xl border border-gray-100 dark:border-gray-800 p-4"
            >
              <div className="size-14 shrink-0 rounded-xl bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 rounded bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
                <div className="h-3 w-1/3 rounded bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
              </div>
              <div className="h-8 w-20 rounded-lg bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
