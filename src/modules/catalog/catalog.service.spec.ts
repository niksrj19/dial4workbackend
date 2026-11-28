import { CatalogService } from './catalog.service';

/** In-memory fake repositories: the "database" can change after the service has started. */
function setup() {
  const db = {
    categories: [] as { id: number; isActive: boolean }[],
    skills: [] as { id: number; categoryId: number; nameEn: string; nameHi: string; isActive: boolean }[],
  };
  const repo = (rows: () => unknown[]) => ({ find: jest.fn(async () => rows()) });
  const service = new CatalogService(
    repo(() => db.categories) as never,
    repo(() => db.skills.filter((s) => s.isActive)) as never,
    repo(() => []) as never,
    { record: jest.fn() } as never,
    { wrap: (_k: string, _t: number, load: () => unknown) => load(), clear: jest.fn() } as never,
    { changed: jest.fn() } as never,
  );
  const seed = () => {
    db.categories.push({ id: 1, isActive: true });
    db.skills.push({ id: 10, categoryId: 1, nameEn: 'Plumber', nameHi: 'प्लंबर', isActive: true });
  };
  return { service, seed };
}

describe('CatalogService memory refresh', () => {
  afterEach(() => jest.useRealTimers());

  it('API started BEFORE seeding: categories come back with their skills, no restart needed', async () => {
    const { service, seed } = setup();
    await service.onModuleInit(); // database empty at start
    seed(); // seed runs afterwards (docker compose exec api npm run seed:prod)

    const cats = await service.listCategoriesWithSkills();
    expect(cats[0].skills.map((s) => s.nameEn)).toEqual(['Plumber']);
    expect(service.getSkill(10)?.nameHi).toBe('प्लंबर');
    service.onModuleDestroy();
  });

  it('picks up changes made outside this instance within the refresh interval', async () => {
    jest.useFakeTimers();
    const { service, seed } = setup();
    seed();
    await service.onModuleInit();
    expect(service.getSkill(11)).toBeUndefined();

    // another instance / direct DB edit adds a skill
    (service as unknown as { skills: { find: jest.Mock } }).skills.find.mockResolvedValueOnce([
      { id: 10, categoryId: 1, nameEn: 'Plumber', nameHi: 'प्लंबर', isActive: true },
      { id: 11, categoryId: 1, nameEn: 'Tank fitting', nameHi: 'टंकी फिटिंग', isActive: true },
    ]);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(service.getSkill(11)?.nameEn).toBe('Tank fitting');
    service.onModuleDestroy();
  });
});
