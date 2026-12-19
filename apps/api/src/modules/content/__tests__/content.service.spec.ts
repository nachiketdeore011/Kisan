import { verifyImageMagicBytes } from '../content.service';

describe('verifyImageMagicBytes', () => {
  it('accepts valid JPEG, PNG, and WebP signatures and rejects spoofed HTML', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
    const html = Buffer.from('<html><script>alert(1)</script></html>');

    expect(verifyImageMagicBytes(jpeg, 'image/jpeg')).toBe(true);
    expect(verifyImageMagicBytes(png, 'image/png')).toBe(true);
    expect(verifyImageMagicBytes(webp, 'image/webp')).toBe(true);
    expect(verifyImageMagicBytes(html, 'image/jpeg')).toBe(false);
  });
});
