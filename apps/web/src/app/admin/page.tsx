'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { logoutSession, onSessionExpired, setStoredToken } from '@/lib/auth-session';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface OverviewSummary {
  generatedAt: string;
  roles: string[];
  permissions: string[];
  metrics: {
    orders: { totalOrders: number; pendingOrders: number; confirmedSalesPaise: number } | null;
    payments: { pendingPayments: number } | null;
    refunds: { pendingRefundApprovals: number } | null;
    inventory: { openInventoryAlerts: number } | null;
    business: { pendingBusinessApplications: number } | null;
    support: { openSupportTickets: number } | null;
    reviews: { pendingReviews: number } | null;
    promotions: { activeCampaigns: number } | null;
  };
}

export default function AdminOverviewPage() {
  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [employeeRef, setEmployeeRef] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const data = await commerceRequest<OverviewSummary>(
        '/api/v1/admin/overview/summary',
        {},
        { scope: 'admin' },
      );
      setSummary(data);
      setError(null);
    } catch {
      setSummary(null);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSummary();
    }, 0);
    const unsubscribe = onSessionExpired((scope) => {
      if (scope === 'admin') {
        setSummary(null);
        setError('Your staff session expired. Please sign in again.');
      }
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [loadSummary]);

  async function handleStaffLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await commerceRequest<{ accessToken: string }>('/api/v1/auth/staff/login', {
        method: 'POST',
        body: JSON.stringify({ employeeRef: employeeRef.trim(), password }),
      });
      setStoredToken('admin', res.accessToken);
      setPassword('');
      await loadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Staff login failed');
    }
  }

  if (!summary) {
    return (
      <div className="mx-auto max-w-md space-y-6 rounded-xl border border-border bg-surface p-8">
        <div>
          <h1 className="font-display text-2xl font-medium text-text-primary">Staff Sign In</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Sign in with your authorized staff credentials to load your permission-scoped console.
          </p>
        </div>
        {error && (
          <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>
        )}
        <form onSubmit={(e) => void handleStaffLogin(e)} className="space-y-4">
          <label htmlFor="employee-reference" className="sr-only">
            Employee reference
          </label>
          <input
            id="employee-reference"
            required
            value={employeeRef}
            onChange={(e) => setEmployeeRef(e.target.value)}
            placeholder="Employee Reference (e.g. EMP-001)"
            className="w-full rounded-md border border-border-strong bg-background px-3 py-2.5 text-sm"
          />
          <label htmlFor="staff-password" className="sr-only">
            Password
          </label>
          <input
            id="staff-password"
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-md border border-border-strong bg-background px-3 py-2.5 text-sm"
          />
          <button
            type="submit"
            className="w-full rounded-full bg-brand-primary px-5 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  const m = summary.metrics;
  const cards: Array<{ label: string; value: string; href: string }> = [];
  if (m.orders) {
    cards.push({
      label: 'Total Orders',
      value: String(m.orders.totalOrders),
      href: '/admin/orders',
    });
    cards.push({
      label: 'Pending Payment Orders',
      value: String(m.orders.pendingOrders),
      href: '/admin/orders',
    });
    cards.push({
      label: 'Confirmed Sales',
      value: formatRupees(m.orders.confirmedSalesPaise),
      href: '/admin/orders',
    });
  }
  if (m.inventory) {
    cards.push({
      label: 'Open Inventory Alerts',
      value: String(m.inventory.openInventoryAlerts),
      href: '/admin/inventory',
    });
  }
  if (m.business) {
    cards.push({
      label: 'Pending B2B Applications',
      value: String(m.business.pendingBusinessApplications),
      href: '/admin/business/applications',
    });
  }
  if (m.promotions) {
    cards.push({
      label: 'Active Campaigns',
      value: String(m.promotions.activeCampaigns),
      href: '/admin/promotions',
    });
  }
  if (m.reviews) {
    cards.push({
      label: 'Pending Review Moderation',
      value: String(m.reviews.pendingReviews),
      href: '/admin/reviews',
    });
  }
  if (m.refunds) {
    cards.push({
      label: 'Pending Refund Approvals',
      value: String(m.refunds.pendingRefundApprovals),
      href: '/admin/orders',
    });
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium text-text-primary">
            Operations Overview
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Roles: {summary.roles.join(', ') || 'None'} · Updated{' '}
            {new Date(summary.generatedAt).toLocaleTimeString()}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void logoutSession('admin').then(() => {
              setSummary(null);
            });
          }}
          className="rounded-md border border-border-strong px-3.5 py-1.5 text-xs font-medium hover:bg-surface-cream"
        >
          Sign Out
        </button>
      </div>

      {cards.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <Link
              key={card.label}
              href={card.href}
              className="rounded-xl border border-border bg-surface p-6 transition-colors hover:border-brand-primary"
            >
              <p className="text-xs font-medium tracking-wider text-text-secondary uppercase">
                {card.label}
              </p>
              <p className="mt-2 font-display text-3xl font-medium text-brand-primary">
                {card.value}
              </p>
            </Link>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-sm text-text-secondary">
          Your staff account does not currently have summary metric permissions assigned.
        </div>
      )}
    </div>
  );
}
