import { FulfilmentVerificationService } from '../fulfilment-verification.service';

describe('FulfilmentVerificationService', () => {
  const service = new FulfilmentVerificationService();

  it('generates and verifies salted cryptographic OTP hashes without storing plaintext', () => {
    const { plaintextOtp, codeHash } = service.generateOtpSecret();
    expect(plaintextOtp).toMatch(/^\d{6}$/);
    expect(codeHash).not.toContain(plaintextOtp);
    expect(service.verifyOtpSecret(plaintextOtp, codeHash)).toBe(true);
    expect(service.verifyOtpSecret('000000', codeHash)).toBe(false);
    expect(service.verifyOtpSecret(plaintextOtp, 'malformed')).toBe(false);
  });

  it('generates and verifies opaque QR tokens with SHA-256 hashes', () => {
    const { opaqueToken, codeHash } = service.generateQrTokenSecret();
    expect(opaqueToken.startsWith('kfqr_')).toBe(true);
    expect(codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(service.verifyQrTokenSecret(opaqueToken, codeHash)).toBe(true);
    expect(service.verifyQrTokenSecret('kfqr_wrong', codeHash)).toBe(false);
  });
});
