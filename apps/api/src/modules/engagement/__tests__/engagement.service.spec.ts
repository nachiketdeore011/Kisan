import { computeReviewAggregate } from '../engagement.service';

describe('computeReviewAggregate', () => {
  it('returns zeroed aggregate for empty ratings', () => {
    expect(computeReviewAggregate([])).toEqual({
      averageRating: 0,
      totalReviews: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
  });

  it('aggregates ratings accurately with 1-decimal rounding', () => {
    expect(computeReviewAggregate([5, 4, 5, 3])).toEqual({
      averageRating: 4.3,
      totalReviews: 4,
      distribution: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 2 },
    });
  });
});
