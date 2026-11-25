export interface RatingInput {
  stars: number;
  /** 1.0 verified job (both sides confirmed), 0.6 one-sided. */
  weight: number;
  createdAt: Date;
}

export interface RatingPrior {
  /** Platform-wide average a new worker starts from (e.g. 4.2). */
  mean: number;
  /** How many "virtual reviews" the prior counts as (e.g. 10). */
  weight: number;
}

const HALF_LIFE_AFTER_DAYS = 180;

/**
 * Bayesian average used for ranking. One 5★ review does not beat 200 reviews at 4.7:
 * few reviews stay close to the platform mean until evidence builds up.
 * Reviews older than 180 days count half.
 *
 *   score = (C·m + Σ stars·w) / (C + Σ w)
 */
export function bayesianScore(reviews: RatingInput[], prior: RatingPrior, now = new Date()): number {
  let weightedStars = 0;
  let totalWeight = 0;
  for (const r of reviews) {
    const ageDays = (now.getTime() - r.createdAt.getTime()) / 86_400_000;
    const w = r.weight * (ageDays > HALF_LIFE_AFTER_DAYS ? 0.5 : 1);
    weightedStars += r.stars * w;
    totalWeight += w;
  }
  const score = (prior.weight * prior.mean + weightedStars) / (prior.weight + totalWeight);
  return Math.round(score * 1000) / 1000;
}

/** Plain average shown to people ("★ 4.8"). */
export function simpleAverage(reviews: Pick<RatingInput, 'stars'>[]): number {
  if (!reviews.length) return 0;
  return Math.round((reviews.reduce((s, r) => s + r.stars, 0) / reviews.length) * 100) / 100;
}
