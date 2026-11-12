export default function Loading() {
  return (
    <div className="min-h-[calc(100dvh-130px)] w-full bg-white dark:bg-[#242428] px-4 lg:px-8 py-6">
      <div className="mx-auto w-full max-w-3xl">
        <div className="flex items-center gap-4">
          <div className="size-20 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
          <div className="space-y-2">
            <div className="h-6 w-40 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
            <div className="h-4 w-28 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
          </div>
        </div>
        <div className="mt-6 grid grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 rounded-2xl bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
          ))}
        </div>
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2">
              <div className="w-full aspect-[4/5] rounded-xl bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
              <div className="h-3.5 w-3/4 rounded bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
