import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-10">
        <p className="text-xs font-semibold tracking-widest text-brand-secondary uppercase">404</p>
        <h1 className="mt-2 text-2xl font-semibold text-text-primary sm:text-3xl">
          Page not found
        </h1>
        <p className="mt-3 text-sm text-text-secondary sm:text-base">
          The page you requested does not exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="inline-flex items-center rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground transition-colors hover:bg-brand-primary-hover"
          >
            Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
