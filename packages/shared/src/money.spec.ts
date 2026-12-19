import { formatInr, rupeesToPaise } from './money.js';

describe('money helpers', () => {
  it('converts rupees to exact integer paise', () => {
    expect(rupeesToPaise(420)).toBe(42000);
    expect(rupeesToPaise(185.5)).toBe(18550);
  });

  it('rejects negative or non-finite rupee values', () => {
    expect(() => rupeesToPaise(-1)).toThrow(RangeError);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
  });

  it('formats paise into INR currency strings', () => {
    expect(formatInr(42000)).toBe('₹420');
    expect(formatInr(18550)).toBe('₹185.50');
  });
});
