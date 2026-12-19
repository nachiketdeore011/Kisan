import { normalizeSearchQuery } from '../search.service';

describe('search.service helpers', () => {
  it('normalizes whitespace, case, and length safely', () => {
    expect(normalizeSearchQuery('  Wood   Pressed   Oil ')).toBe('wood pressed oil');
    expect(normalizeSearchQuery('a'.repeat(300)).length).toBe(160);
  });
});
