export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading storefront content"
      className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8"
    >
      <div className="animate-pulse rounded-lg border border-border bg-surface p-6 sm:p-10">
        <div className="h-3 w-32 rounded-sm bg-surface-cream" />
        <div className="mt-4 h-9 w-2/3 max-w-md rounded-sm bg-surface-cream" />
        <div className="mt-4 h-4 w-full max-w-xl rounded-sm bg-surface-cream" />
        <div className="mt-2 h-4 w-4/5 max-w-lg rounded-sm bg-surface-cream" />
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-28 rounded-md bg-surface-cream" />
          <div className="h-28 rounded-md bg-surface-cream" />
          <div className="h-28 rounded-md bg-surface-cream" />
          <div className="h-28 rounded-md bg-surface-cream" />
        </div>
      </div>
    </div>
  );
}
