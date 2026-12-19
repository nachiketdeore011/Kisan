import {
  generateNumericOtp,
  hashOtpValue,
  hashPassword,
  normalizeIndianMobile,
  sha256Hex,
  verifyOtpHash,
  verifyPassword,
} from '../auth-crypto.util';

describe('auth-crypto.util', () => {
  it('normalizes valid Indian mobile numbers consistently', () => {
    expect(normalizeIndianMobile('9876543210')).toBe('+919876543210');
    expect(normalizeIndianMobile('91 98765-43210')).toBe('+919876543210');
    expect(normalizeIndianMobile('+91 (98765) 43210')).toBe('+919876543210');
    expect(normalizeIndianMobile('12345')).toBeNull();
  });

  it('generates 6-digit OTPs and verifies HMAC hash in constant time', () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);
    const hash = hashOtpValue(otp, 'challenge-1', 'unit-test-secret-key-32-chars-min');
    expect(verifyOtpHash(otp, 'challenge-1', hash, 'unit-test-secret-key-32-chars-min')).toBe(true);
    expect(verifyOtpHash('000000', 'challenge-2', hash, 'unit-test-secret-key-32-chars-min')).toBe(
      false,
    );
  });

  it('hashes and verifies staff passwords using scrypt', async () => {
    const hash = await hashPassword('StrongP@ssword123!');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('StrongP@ssword123!', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('hashes opaque refresh tokens deterministically with SHA-256', () => {
    expect(sha256Hex('token-a')).toBe(sha256Hex('token-a'));
    expect(sha256Hex('token-a')).not.toBe(sha256Hex('token-b'));
  });
});
