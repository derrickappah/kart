export default function Loading() {
  return (
    <div className="min-h-[calc(100dvh-130px)] bg-white dark:bg-[#242428] px-5 sm:px-6 lg:px-8 py-6">
      <div className="mx-auto w-full max-w-7xl">
        <div className="h-9 w-56 rounded-full bg-gray-100 dark:bg-[#2f2f35] animate-pulse" />
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-[116px] sm:h-32 lg:h-36 rounded-2xl bg-gray-100 dark:bg-[#2f2f35] animate-pulse"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
