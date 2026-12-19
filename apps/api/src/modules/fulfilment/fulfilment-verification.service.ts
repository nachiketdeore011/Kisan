import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

@Injectable()
export class FulfilmentVerificationService {
  generateOtpSecret(): { plaintextOtp: string; codeHash: string } {
    const plaintextOtp = String(randomInt(100000, 1000000));
    const salt = randomBytes(16).toString('hex');
    const digest = createHash('sha256').update(`${salt}:${plaintextOtp}`).digest('hex');
    return {
      plaintextOtp,
      codeHash: `${salt}:${digest}`,
    };
  }

  verifyOtpSecret(candidateOtp: string, storedCodeHash: string): boolean {
    const trimmed = candidateOtp.trim();
    const parts = storedCodeHash.split(':');
    if (parts.length !== 2) {
      return false;
    }
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
      return false;
    }
    const computedHex = createHash('sha256').update(`${salt}:${trimmed}`).digest('hex');
    return timingSafeEqual(Buffer.from(computedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  }

  generateQrTokenSecret(): { opaqueToken: string; codeHash: string } {
    const opaqueToken = `kfqr_${randomBytes(24).toString('base64url')}`;
    const codeHash = createHash('sha256').update(opaqueToken).digest('hex');
    return { opaqueToken, codeHash };
  }

  verifyQrTokenSecret(candidateToken: string, storedCodeHash: string): boolean {
    const trimmed = candidateToken.trim();
    if (!trimmed || !/^[0-9a-f]{64}$/i.test(storedCodeHash)) {
      return false;
    }
    const computedHex = createHash('sha256').update(trimmed).digest('hex');
    return timingSafeEqual(Buffer.from(computedHex, 'hex'), Buffer.from(storedCodeHash, 'hex'));
  }
}
