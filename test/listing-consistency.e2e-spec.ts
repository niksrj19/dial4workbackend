import { SearchIndexer } from '../src/modules/search/search-indexer.service';
import { api, createTestApp, ids, onboardWorker, TestContext } from './helpers';

/**
 * A worker must never be in search while their profile says "not listed" (or the reverse),
 * even when several profile changes arrive at the same moment.
 */
describe('Listing and search stay consistent (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  const state = async (workerId: string) => {
    const [row] = await ctx.db.query(
      `SELECT w.is_listed AS listed, (SELECT count(*)::int FROM worker_search s WHERE s.worker_id = w.user_id) AS rows
       FROM worker_profiles w WHERE w.user_id = $1`,
      [workerId],
    );
    return row as { listed: boolean; rows: number };
  };

  it('overlapping changes end with search rows only when the profile is listed', async () => {
    const workers = await Promise.all(
      [0, 1, 2].map((i) => onboardWorker(ctx, { name: `Race Worker ${i}`, skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId })),
    );
    for (let round = 0; round < 4; round++) {
      await Promise.all(
        workers.flatMap((w) => [
          ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: false }] }),
          ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }),
          ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ areaId: round % 2 ? ref.vaishaliId : ref.panchsheelId }),
          ctx.http().patch(api('/workers/me/availability')).set(w.auth).send({ isAvailable: true }),
          ctx.http().put(api('/workers/me/skills')).set(w.auth).send({ skillIds: [ref.plumberId] }),
        ]),
      );
    }
    for (const w of workers) {
      const s = await state(w.userId);
      const [{ granted }] = await ctx.db.query(`SELECT granted FROM consents WHERE user_id = $1 AND purpose = 'show_phone'`, [w.userId]);
      expect({ listed: s.listed, inSearch: s.rows > 0 }).toEqual({ listed: granted, inSearch: granted });
    }
  });

  it('re-checks running at the same time never leave a worker in search but not listed', async () => {
    const indexer = ctx.app.get(SearchIndexer);
    const w = await onboardWorker(ctx, { name: 'Race Direct', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const setConsent = (granted: boolean) =>
      ctx.db.query(`UPDATE consents SET granted = $2 WHERE user_id = $1 AND purpose = 'show_phone'`, [w.userId, granted]);
    for (let round = 0; round < 15; round++) {
      // The profile flips incomplete -> complete while several re-checks are in flight.
      await setConsent(false);
      const early = [indexer.reindex(w.userId), indexer.reindex(w.userId)];
      await setConsent(true);
      const late = [indexer.reindex(w.userId), indexer.reindex(w.userId)];
      await Promise.all([...early, ...late]);
      await indexer.reindex(w.userId); // the final, settled re-check
      const s = await state(w.userId);
      expect({ round, listed: s.listed, inSearch: s.rows > 0 }).toEqual({ round, listed: true, inSearch: true });
    }
  });

  it('search shows a worker only while their profile is listed', async () => {
    const w = await onboardWorker(ctx, { name: 'Unlisted Ghost', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    await ctx.db.query(`UPDATE worker_profiles SET is_listed = false WHERE user_id = $1`, [w.userId]);
    const res = await ctx.http().get(api(`/search/workers?skillId=${ref.plumberId}&cityId=${ref.ajmerCityId}&limit=50`)).expect(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).not.toContain(w.userId);
  });
});
