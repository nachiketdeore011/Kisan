'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { type BusinessProfileRecord, businessApi } from '@/lib/business-api';

export default function AdminBusinessAccountsPage() {
  const [accounts, setAccounts] = useState<BusinessProfileRecord[]>([]);
  const [tiers, setTiers] = useState<Array<{ id: string; tierCode: string; tierName: string }>>([]);
  const [selectedTierByBiz, setSelectedTierByBiz] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('Administrative commercial control action');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [apps, tierList] = await Promise.all([
        businessApi.listAdminApplications(),
        businessApi.listPricingTiers(),
      ]);
      setAccounts(apps.items);
      setTiers(tierList);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleAssignTier = async (businessId: string) => {
    const tierId = selectedTierByBiz[businessId] ?? tiers[0]?.id;
    if (!tierId) return;
    setError(null);
    setNotice('');
    try {
      await businessApi.assignPricingTier(businessId, {
        pricingTierId: tierId,
        effectiveFrom: new Date().toISOString(),
        assignmentReason: reason,
      });
      setNotice('Wholesale pricing tier assigned.');
    } catch (err) {
      setError(err);
    }
  };

  const handleSuspend = async (businessId: string) => {
    setError(null);
    setNotice('');
    try {
      await businessApi.suspendBusiness(businessId, reason);
      setNotice('Business account suspended.');
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  const handleReactivate = async (businessId: string) => {
    setError(null);
    setNotice('');
    try {
      await businessApi.reactivateBusiness(businessId, reason);
      setNotice('Business account reactivated.');
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="admin"
      title="Business Accounts, Tier Assignments & Suspension"
      subtitle="Assign wholesale pricing tiers to approved businesses or suspend/reactivate purchasing privileges."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
          <label htmlFor="adminReason" className="block text-xs font-medium text-text-secondary">
            Audit Reason for Assignments / Suspension / Reactivation
          </label>
          <input
            id="adminReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-1 w-full max-w-xl rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
          />
        </div>

        <div className="space-y-4">
          {accounts.map((biz) => (
            <div
              key={biz.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
            >
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg font-semibold text-text-primary">
                    {biz.businessName}
                  </h2>
                  <StatusPill status={biz.verificationStatus} />
                  <StatusPill status={biz.accountStatus} />
                </div>
                <p className="mt-1 text-xs text-text-secondary">
                  {biz.businessType} • {biz.city}, {biz.pinCode} • GSTIN: {biz.gstin || 'N/A'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {tiers.length > 0 && (
                  <>
                    <select
                      aria-label={`Select pricing tier for ${biz.businessName}`}
                      value={selectedTierByBiz[biz.id] ?? tiers[0]?.id ?? ''}
                      onChange={(e) =>
                        setSelectedTierByBiz({ ...selectedTierByBiz, [biz.id]: e.target.value })
                      }
                      className="rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-xs"
                    >
                      {tiers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.tierCode}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleAssignTier(biz.id)}
                      className="rounded-md border border-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary hover:bg-surface-cream"
                    >
                      Assign Tier
                    </button>
                  </>
                )}

                {biz.accountStatus === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => void handleSuspend(biz.id)}
                    className="rounded-md border border-error/40 px-3 py-1.5 text-xs font-medium text-error hover:bg-error-surface"
                  >
                    Suspend
                  </button>
                )}
                {biz.accountStatus === 'SUSPENDED' && (
                  <button
                    type="button"
                    onClick={() => void handleReactivate(biz.id)}
                    className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                  >
                    Reactivate
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </B2bPortalShell>
  );
}
