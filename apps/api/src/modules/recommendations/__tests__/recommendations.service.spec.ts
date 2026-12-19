import {
  computeForecastMetrics,
  forecastWeightedMovingAverage,
} from '../recommendations.service';

describe('forecasting baselines', () => {
  it('computes weighted moving average and zero-safe bounds', () => {
    const fc = forecastWeightedMovingAverage([2, 4, 6, 8], 7);
    expect(fc.forecastedQty).toBeGreaterThan(0);
    expect(fc.upperBoundQty).toBeGreaterThanOrEqual(fc.forecastedQty);
    expect(fc.lowerBoundQty).toBeLessThanOrEqual(fc.forecastedQty);
  });

  it('computes MAE, RMSE, and WAPE accurately', () => {
    const m = computeForecastMetrics([10, 20], [12, 18]);
    expect(m.mae).toBe(2);
    expect(m.rmse).toBe(2);
    expect(m.wape).toBeCloseTo(13.33, 1);
    expect(computeForecastMetrics([0, 0], [0, 0]).wape).toBeNull();
  });
});
