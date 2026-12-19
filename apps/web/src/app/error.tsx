'use client';

import Link from 'next/link';
import { useEffect } from 'react';

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorBoundary({ error, reset }: ErrorBoundaryProps) {
  useEffect(() => {
    console.error('Unhandled storefront route error:', error);
  }, [error]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <div
        role="alert"
        className="rounded-lg border border-error/25 bg-error-surface p-6 text-text-primary sm:p-8"
      >
        <p className="text-xs font-semibold tracking-widest text-error uppercase">
          Something went wrong
        </p>
        <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">We could not load this page</h1>
        <p className="mt-3 text-sm text-text-secondary sm:text-base">
          An unexpected error occurred while rendering this view. You can try again or return to the
          storefront home page.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-xs text-text-secondary">Reference: {error.digest}</p>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="cursor-pointer rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground transition-colors hover:bg-brand-primary-hover"
          >
            Try again
          </button>
          <Link
            href="/"
            className="rounded-md border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-cream"
          >
            Return home
          </Link>
        </div>
      </div>
    </div>
  );
}
