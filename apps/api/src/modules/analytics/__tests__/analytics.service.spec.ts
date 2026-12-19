import { calculateNetSalesPaise, resolveIstDateRange } from '../analytics.service';

describe('analytics.service helpers', () => {
  it('computes net sales without going negative', () => {
    expect(calculateNetSalesPaise(100000, 25000)).toBe(75000);
    expect(calculateNetSalesPaise(10000, 25000)).toBe(0);
  });

  it('resolves Indian financial year boundaries accurately in Asia/Kolkata', () => {
    const now = new Date('2026-12-19T12:00:00.000Z');
    const fy = resolveIstDateRange('fy', undefined, undefined, now);
    expect(fy.periodKey).toBe('FY2026-27');
    expect(fy.from.toISOString()).toBe('2026-03-31T18:30:00.000Z');

    const prev = resolveIstDateRange('prev_month', undefined, undefined, now);
    expect(prev.periodKey).toBe('prev_month');
    expect(prev.from.getTime()).toBeLessThan(prev.to.getTime());
  });
});
