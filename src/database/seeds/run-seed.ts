import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import dataSource from '../data-source';
import { CATEGORIES, CITIES, COUNTRY, STATES, WORKER_AGREEMENT } from './seed-data';

/** Idempotent: safe to run on every deploy. Existing rows are left untouched. */
export async function seed(db: DataSource) {
  await db.query(`INSERT INTO countries (code, name_en, name_hi) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING`, [COUNTRY.code, COUNTRY.nameEn, COUNTRY.nameHi]);
  const [{ id: countryId }] = await db.query(`SELECT id FROM countries WHERE code = $1`, [COUNTRY.code]);
  for (const s of STATES) {
    await db.query(`INSERT INTO states (country_id, code, name_en, name_hi) VALUES ($1, $2, $3, $4) ON CONFLICT (country_id, code) DO NOTHING`, [countryId, s.code, s.nameEn, s.nameHi]);
  }
  for (const c of CITIES) {
    const [{ id: stateId }] = await db.query(`SELECT id FROM states WHERE country_id = $1 AND code = $2`, [countryId, c.state]);
    await db.query(`INSERT INTO cities (state_id, name_en, name_hi) VALUES ($1, $2, $3) ON CONFLICT (state_id, name_en) DO NOTHING`, [stateId, c.nameEn, c.nameHi]);
    const [{ id: cityId }] = await db.query(`SELECT id FROM cities WHERE state_id = $1 AND name_en = $2`, [stateId, c.nameEn]);
    for (const [nameEn, nameHi, lat, lng] of c.areas) {
      await db.query(
        `INSERT INTO areas (city_id, name_en, name_hi, location) VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography)
         ON CONFLICT (city_id, name_en) DO NOTHING`,
        [cityId, nameEn, nameHi, lat, lng],
      );
    }
  }

  let order = 0;
  for (const cat of CATEGORIES) {
    await db.query(
      `INSERT INTO categories (slug, name_en, name_hi, icon, sort_order) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (slug) DO NOTHING`,
      [cat.slug, cat.nameEn, cat.nameHi, cat.icon, order++],
    );
    const [{ id: categoryId }] = await db.query(`SELECT id FROM categories WHERE slug = $1`, [cat.slug]);
    for (const sk of cat.skills) {
      await db.query(
        `INSERT INTO skills (category_id, slug, name_en, name_hi) VALUES ($1, $2, $3, $4) ON CONFLICT (slug) DO NOTHING`,
        [categoryId, sk.slug, sk.nameEn, sk.nameHi],
      );
      const [{ id: skillId }] = await db.query(`SELECT id FROM skills WHERE slug = $1`, [sk.slug]);
      for (const term of sk.synonyms) {
        await db.query(`INSERT INTO skill_synonyms (skill_id, term) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [skillId, term.toLowerCase()]);
      }
    }
  }

  for (const lang of ['hi', 'en'] as const) {
    const a = WORKER_AGREEMENT[lang];
    const hash = createHash('sha256').update(a.content).digest('hex');
    await db.query(
      `INSERT INTO agreements (type, version, language, summary, content, content_hash, is_current)
       SELECT 'worker_partner', $1, $2::varchar, $3::jsonb, $4, $5, NOT EXISTS (SELECT 1 FROM agreements WHERE type = 'worker_partner' AND language = $2::varchar AND is_current)
       ON CONFLICT (type, version, language) DO NOTHING`,
      [WORKER_AGREEMENT.version, lang, JSON.stringify(a.summary), a.content, hash],
    );
  }

  // The two plans (also created by the PaymentsV2 migration). Never overwrites prices changed in admin.
  await db.query(
    `INSERT INTO plans (code, name_en, name_hi, price_paise, duration_days, lead_credits, is_active) VALUES
       ('monthly', 'Monthly', 'मासिक', 2500, 30, NULL, true),
       ('yearly', 'Yearly', 'वार्षिक', 25000, 365, NULL, true)
     ON CONFLICT (code) DO NOTHING`,
  );

  // Let a running API (and the frontend) drop cached lists.
  await db.query(`INSERT INTO public_data_changes (tag) VALUES ('locations'), ('catalog'), ('agreements')`);
}

if (require.main === module) {
  dataSource
    .initialize()
    .then(async (db) => {
      await seed(db);
      await db.destroy();
      console.log('Seed complete');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
