'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import {
  type BusinessMembershipRecord,
  type BusinessProfileRecord,
  businessApi,
} from '@/lib/business-api';

export default function BusinessProfilePage() {
  const [profile, setProfile] = useState<BusinessProfileRecord | null>(null);
  const [memberships, setMemberships] = useState<BusinessMembershipRecord[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [memberUserId, setMemberUserId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [p, m] = await Promise.all([
        businessApi.getOwnProfile(),
        businessApi.listMemberships(),
      ]);
      setProfile(p);
      setDisplayName(p.displayName ?? '');
      setContactPhone(p.contactPhone);
      setMemberships(m);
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

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    try {
      const updated = await businessApi.updateOwnProfile({
        displayName,
        contactPhone,
      });
      setProfile(updated);
      setNotice('Business profile updated.');
    } catch (err) {
      setError(err);
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberUserId.trim()) return;
    setError(null);
    setNotice('');
    try {
      await businessApi.addMembership({
        userId: memberUserId.trim(),
        membershipRole: 'BUYER',
        grantedPermissions: ['catalogue.read', 'orders.manage', 'orders.read'],
      });
      setMemberUserId('');
      setNotice('Authorized team buyer added.');
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  const handleRevoke = async (membershipId: string) => {
    setError(null);
    try {
      await businessApi.revokeMembership(membershipId);
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="Business Profile & Authorized Buyers"
      subtitle="Update business contact details and manage team members authorized to place wholesale orders."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        {profile && (
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={handleSaveProfile}
              className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-text-primary">
                  Account Details
                </h2>
                <StatusPill status={profile.verificationStatus} />
              </div>

              <div className="text-sm text-text-secondary">
                <p className="font-medium text-text-primary">{profile.businessName}</p>
                <p>
                  {profile.businessAddressLine1}, {profile.city}, {profile.state} —{' '}
                  {profile.pinCode}
                </p>
                <p className="mt-1 font-mono text-xs">
                  GSTIN: {profile.gstin || 'N/A'} (
                  {profile.gstinVerified ? 'Verified' : 'Unverified'})
                </p>
              </div>

              <div>
                <label htmlFor="disp" className="block text-sm font-medium text-text-primary">
                  Display Name
                </label>
                <input
                  id="disp"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="phone" className="block text-sm font-medium text-text-primary">
                  Contact Phone
                </label>
                <input
                  id="phone"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                Save Changes
              </button>
            </form>

            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h2 className="font-display text-lg font-semibold text-text-primary">
                Authorized Business Users
              </h2>

              <form onSubmit={handleAddMember} className="flex gap-2">
                <label htmlFor="business-member-user-id" className="sr-only">
                  User ID to authorize
                </label>
                <input
                  id="business-member-user-id"
                  value={memberUserId}
                  onChange={(e) => setMemberUserId(e.target.value)}
                  placeholder="User UUID to authorize"
                  className="flex-1 rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                >
                  Add Buyer
                </button>
              </form>

              <ul className="divide-y divide-border text-sm">
                {memberships.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-mono text-xs text-text-primary">{m.userId}</div>
                      <div className="text-xs text-text-secondary">
                        Role: {m.membershipRole} • Permissions: {m.grantedPermissions.join(', ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill status={m.membershipStatus} />
                      {m.membershipStatus === 'ACTIVE' && m.membershipRole !== 'OWNER' && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(m.id)}
                          className="rounded border border-error/40 px-2 py-1 text-xs text-error hover:bg-error-surface"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
