import { SUPPORTED_LOCALES } from '../localization.service';

describe('localization supported locales', () => {
  it('supports English (default), Marathi, and Hindi', () => {
    expect(SUPPORTED_LOCALES.map((l) => l.code)).toEqual(['en', 'mr', 'hi']);
    expect(SUPPORTED_LOCALES.find((l) => l.isDefault)?.code).toBe('en');
  });
});
