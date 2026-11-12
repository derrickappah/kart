/**
 * Root fallback shown while a route segment loads.
 *
 * Deliberately dependency-free (no Lottie, no client JS) so it paints on the
 * very first frame of a navigation and matches the general page rhythm,
 * instead of making the app look like it is booting from scratch.
 */
export default function Loading() {
  return (
    <div className="min-h-[calc(100dvh-130px)] w-full bg-white dark:bg-[#242428] px-4 lg:px-8 py-6">
      <div className="mx-auto w-full max-w-7xl">
        <div className="h-7 w-48 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-4 lg:gap-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2">
              <div className="w-full aspect-[4/5] rounded-xl bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
              <div className="h-3.5 w-3/4 rounded bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
              <div className="h-4 w-1/2 rounded bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
