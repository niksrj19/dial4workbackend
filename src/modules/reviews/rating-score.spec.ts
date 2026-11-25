import { bayesianScore, simpleAverage } from './rating-score';

const prior = { mean: 4.2, weight: 10 };
const now = new Date('2026-11-25T00:00:00Z');
const fresh = (stars: number, weight = 1) => ({ stars, weight, createdAt: new Date('2026-11-20T00:00:00Z') });

describe('bayesianScore', () => {
  it('returns the prior mean for a worker with no reviews', () => {
    expect(bayesianScore([], prior, now)).toBe(4.2);
  });

  it('does not let one 5★ review beat many 4.7★ reviews', () => {
    const newcomer = bayesianScore([fresh(5)], prior, now);
    const veteran = bayesianScore(Array.from({ length: 200 }, (_, i) => fresh(i % 10 < 7 ? 5 : 4)), prior, now);
    expect(veteran).toBeGreaterThan(newcomer);
  });

  it('gives verified reviews more influence than one-sided ones', () => {
    const verifiedLow = bayesianScore([fresh(1, 1)], prior, now);
    const unverifiedLow = bayesianScore([fresh(1, 0.6)], prior, now);
    expect(verifiedLow).toBeLessThan(unverifiedLow);
  });

  it('halves the weight of reviews older than 180 days', () => {
    const old = { stars: 1, weight: 1, createdAt: new Date('2025-01-01T00:00:00Z') };
    expect(bayesianScore([old], prior, now)).toBeGreaterThan(bayesianScore([fresh(1)], prior, now));
  });
});

describe('simpleAverage', () => {
  it('averages stars to two decimals', () => {
    expect(simpleAverage([{ stars: 5 }, { stars: 4 }, { stars: 4 }])).toBe(4.33);
    expect(simpleAverage([])).toBe(0);
  });
});
