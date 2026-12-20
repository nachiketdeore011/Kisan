'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { logoutSession, onSessionExpired, setStoredToken } from '@/lib/auth-session';
import { commerceRequest } from '@/lib/commerce-api';

interface MeProfile {
  id: string;
  userType: string;
  mobileNumber: string;
  email: string | null;
  customerProfile: { id: string; fullName: string; preferredLanguage: string } | null;
}

interface AddressRow {
  id: string;
  addressName: string;
  recipientName: string;
  recipientPhone: string;
  addressLine1: string;
  city: string;
  state: string;
  pinCode: string;
  isDefault: boolean;
}

export default function AccountPage() {
  const [mobile, setMobile] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [fullName, setFullName] = useState('');
  const [profile, setProfile] = useState<MeProfile | null>(null);
  const [addresses, setAddresses] = useState<AddressRow[]>([]);
  const [addrName, setAddrName] = useState('Home');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [line1, setLine1] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAccount = useCallback(async () => {
    try {
      const me = await commerceRequest<MeProfile>('/api/v1/me');
      setProfile(me);
      if (me.customerProfile) {
        const list = await commerceRequest<AddressRow[]>('/api/v1/me/addresses');
        setAddresses(list);
      }
      setError(null);
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAccount();
    }, 0);
    const unsubscribe = onSessionExpired((scope) => {
      if (scope === 'customer') {
        setProfile(null);
        setAddresses([]);
        setError('Your session expired. Please sign in again. Your cart is preserved.');
      }
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [loadAccount]);

  async function handleSendOtp() {
    setError(null);
    setMessage(null);
    try {
      const res = await commerceRequest<{ challengeId: string; devOtp?: string }>(
        '/api/v1/auth/customer/send-otp',
        { method: 'POST', body: JSON.stringify({ mobileNumber: mobile }) },
      );
      setChallengeId(res.challengeId);
      setMessage(
        res.devOtp
          ? `OTP challenge created (dev code: ${res.devOtp}).`
          : 'OTP sent to your mobile number.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to send OTP');
    }
  }

  async function handleVerifyOtp() {
    if (!challengeId) return;
    setError(null);
    setMessage(null);
    try {
      const res = await commerceRequest<{ accessToken: string }>(
        '/api/v1/auth/customer/verify-otp',
        {
          method: 'POST',
          body: JSON.stringify({
            challengeId,
            mobileNumber: mobile,
            otp,
            fullName: fullName || undefined,
          }),
        },
      );
      setStoredToken('customer', res.accessToken);
      setChallengeId(null);
      setOtp('');
      setMessage('Signed in successfully.');
      await loadAccount();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP verification failed');
    }
  }

  async function handleAddAddress() {
    setError(null);
    try {
      await commerceRequest('/api/v1/me/addresses', {
        method: 'POST',
        body: JSON.stringify({
          addressName: addrName,
          recipientName,
          recipientPhone,
          addressLine1: line1,
          city,
          state: stateName,
          pinCode,
        }),
      });
      setLine1('');
      setMessage('Address saved.');
      await loadAccount();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save address');
    }
  }

  async function handleLogout() {
    await logoutSession('customer');
    setProfile(null);
    setAddresses([]);
    setMessage('Signed out.');
  }

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Account &amp; Addresses</h1>
          <p className="text-sm text-stone-600">
            OTP authentication, profile, and saved delivery addresses.
          </p>
        </div>
        <div className="flex gap-3 text-sm">
          <Link href="/products" className="underline text-stone-700">
            Catalogue
          </Link>
          <Link href="/cart" className="underline text-stone-700">
            Cart
          </Link>
          <Link href="/orders" className="underline text-stone-700">
            Orders
          </Link>
        </div>
      </div>

      {message && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {!profile ? (
        <section className="rounded-xl border border-stone-200 bg-white p-6 space-y-4">
          <h2 className="text-lg font-medium text-stone-900">Sign in / Register with Mobile OTP</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="account-mobile" className="sr-only">
              Mobile number
            </label>
            <input
              id="account-mobile"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="+91 9876543210"
              className="rounded-md border border-stone-300 px-3 py-2 text-sm"
            />
            <label htmlFor="account-full-name" className="sr-only">
              Full name
            </label>
            <input
              id="account-full-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name (for new accounts)"
              className="rounded-md border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
          {!challengeId ? (
            <button
              onClick={() => void handleSendOtp()}
              className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white"
            >
              Send OTP
            </button>
          ) : (
            <div className="flex flex-wrap gap-3">
              <label htmlFor="account-otp" className="sr-only">
                One-time password
              </label>
              <input
                id="account-otp"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="6-digit OTP"
                className="rounded-md border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                onClick={() => void handleVerifyOtp()}
                className="rounded-md bg-emerald-700 px-4 py-2 text-sm text-white"
              >
                Verify &amp; Sign In
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-6">
          <section className="rounded-xl border border-stone-200 bg-white p-6 flex items-center justify-between">
            <div>
              <p className="font-medium text-stone-900">
                {profile.customerProfile?.fullName ?? profile.mobileNumber}
              </p>
              <p className="text-sm text-stone-600">
                {profile.mobileNumber} · {profile.email ?? 'No email added'}
              </p>
            </div>
            <button
              onClick={() => void handleLogout()}
              className="rounded-md border border-stone-300 px-3 py-1.5 text-sm"
            >
              Sign out
            </button>
          </section>

          <section className="rounded-xl border border-stone-200 bg-white p-6 space-y-4">
            <h2 className="text-lg font-medium text-stone-900">Saved Addresses</h2>
            <div className="grid gap-3">
              {addresses.map((addr) => (
                <div key={addr.id} className="rounded-lg border border-stone-200 p-4 text-sm">
                  <div className="font-medium">
                    {addr.addressName}{' '}
                    {addr.isDefault && (
                      <span className="ml-2 text-xs text-emerald-700">(Default)</span>
                    )}
                  </div>
                  <div className="text-stone-600">
                    {addr.recipientName}, {addr.recipientPhone} — {addr.addressLine1}, {addr.city},{' '}
                    {addr.state} {addr.pinCode}
                  </div>
                </div>
              ))}
              {addresses.length === 0 && (
                <p className="text-sm text-stone-500">No saved addresses yet.</p>
              )}
            </div>

            <div className="border-t border-stone-100 pt-4 space-y-3">
              <h3 className="text-sm font-medium text-stone-800">Add New Address</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="address-name" className="sr-only">
                  Address label
                </label>
                <input
                  id="address-name"
                  value={addrName}
                  onChange={(e) => setAddrName(e.target.value)}
                  placeholder="Label (Home/Office)"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="recipient-name" className="sr-only">
                  Recipient name
                </label>
                <input
                  id="recipient-name"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Recipient name"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="recipient-phone" className="sr-only">
                  Recipient phone
                </label>
                <input
                  id="recipient-phone"
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.target.value)}
                  placeholder="Recipient phone"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="address-line1" className="sr-only">
                  Address line 1
                </label>
                <input
                  id="address-line1"
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="Address line 1"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="address-city" className="sr-only">
                  City
                </label>
                <input
                  id="address-city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="address-state" className="sr-only">
                  State
                </label>
                <input
                  id="address-state"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  placeholder="State"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
                <label htmlFor="address-pin-code" className="sr-only">
                  PIN code
                </label>
                <input
                  id="address-pin-code"
                  value={pinCode}
                  onChange={(e) => setPinCode(e.target.value)}
                  placeholder="6-digit PIN code"
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                onClick={() => void handleAddAddress()}
                className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white"
              >
                Save Address
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
