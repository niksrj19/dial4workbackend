/**
 * DEV ONLY — fills the database with realistic demo activity so the admin analytics
 * dashboard can be evaluated: ~70 workers spread unevenly over areas and skills, ~150
 * customers, and N days (default 30) of searches, profile views, number reveals,
 * call taps, outcomes and signups. Then it recomputes the daily rollups for those days.
 *
 *   npm run seed:demo               # 30 days
 *   npm run seed:demo -- --days=60
 *   npm run seed:demo -- --clear    # remove demo data only
 *
 * Demo users have phones starting with +917000, so they are easy to find and remove.
 * Deterministic (same data every run). Refuses to run when NODE_ENV=production.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { AnalyticsService } from '../../modules/analytics/analytics.service';
import dataSource from '../data-source';

export const DEMO_PHONE_PREFIX = '+917000';
const TZ_OFFSET_MS = 5.5 * 3600_000;

// ------------------------------------------------------------ deterministic random
let seedState = 42;
const rand = () => {
  seedState = (seedState * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seedState / 2_147_483_648;
};
const chance = (p: number) => rand() < p;
const int = (min: number, max: number) => Math.floor(min + rand() * (max - min + 1));
function weighted<T>(items: T[], weight: (x: T) => number): T {
  const total = items.reduce((s, x) => s + weight(x), 0);
  let r = rand() * total;
  for (const x of items) {
    r -= weight(x);
    if (r <= 0) return x;
  }
  return items[items.length - 1];
}

const FIRST = ['Ramesh', 'Suresh', 'Mahesh', 'Rajesh', 'Mukesh', 'Dinesh', 'Ganesh', 'Prakash', 'Sanjay', 'Vijay', 'Anil', 'Sunil', 'Raju', 'Shankar', 'Gopal', 'Mohan', 'Sohan', 'Kishan', 'Lalit', 'Deepak', 'Pappu', 'Bablu', 'Imran', 'Salim', 'Arif'];
const LAST = ['Kumar', 'Sharma', 'Meena', 'Saini', 'Jangid', 'Prajapat', 'Gurjar', 'Verma', 'Khan', 'Singh', 'Yadav', 'Rawat'];
const CUSTOMER_FIRST = ['Sunita', 'Anita', 'Pooja', 'Neha', 'Priya', 'Kavita', 'Rekha', 'Amit', 'Rohit', 'Vikas', 'Nitin', 'Kartik', 'Ankit', 'Meera', 'Seema'];

/** Typed searches. The last group has no matching skill → zero results (unmet demand). */
const TERMS_BY_SLUG: Record<string, string[]> = {
  plumber: ['nal wala', 'नल', 'plumber', 'pipe leak'],
  'tank-fitting': ['tanki', 'टंकी'],
  electrician: ['bijli wala', 'wiring', 'बिजली वाला'],
  'ac-repair': ['ac', 'एसी', 'cooler repair', 'कूलर'],
  mason: ['mistri', 'राज मिस्त्री'],
  tiling: ['tile', 'marble'],
  painter: ['paint', 'पुताई'],
  carpenter: ['badhai', 'furniture'],
  cleaning: ['safai', 'deep cleaning'],
};
const UNMET_TERMS = ['cctv', 'inverter', 'गैस चूल्हा', 'pest control', 'ro repair', 'washing machine', 'मोटर वाइंडिंग', 'welder'];

/** Relative demand per skill slug (AC repair peaks, cleaning is steady, etc.). */
const SKILL_DEMAND: Record<string, number> = {
  'ac-repair': 9, plumber: 8, electrician: 7, cleaning: 5, painter: 4, carpenter: 4, mason: 3, 'tank-fitting': 2, tiling: 2,
};
/** Relative supply per skill slug — deliberately not matching demand, so gaps show up. */
const SKILL_SUPPLY: Record<string, number> = {
  plumber: 8, electrician: 6, mason: 6, painter: 6, carpenter: 4, tiling: 3, cleaning: 2, 'ac-repair': 2, 'tank-fitting': 2,
};
/** Demand by hour of day (IST): morning and evening peaks. */
const HOUR_WEIGHT = [0.2, 0.1, 0.1, 0.1, 0.2, 0.4, 1, 2.5, 4, 4.5, 4, 3.2, 2.6, 2.2, 2, 2.1, 2.6, 3.4, 4.2, 4.6, 3.8, 2.4, 1.2, 0.5];

interface Area { id: number; cityId: number; stateId: number; lat: number; lng: number; cityWeight: number; areaWeight: number }
interface Skill { id: number; slug: string; categoryId: number }
interface Worker { id: string; area: Area; skills: Skill[]; popularity: number; available: boolean }

type EventRow = {
  occurred_at: string; event_name: string; user_id: string | null; role: string | null; state_id: number | null;
  city_id: number | null; area_id: number | null; skill_id: number | null; worker_id: string | null; props: Record<string, unknown>;
};

export async function clearDemo(db: DataSource) {
  const demo = `SELECT id FROM users WHERE phone LIKE '${DEMO_PHONE_PREFIX}%'`;
  await db.query(`DELETE FROM events WHERE user_id IN (${demo}) OR worker_id IN (${demo})`);
  await db.query(`DELETE FROM contact_leads WHERE customer_id IN (${demo}) OR worker_id IN (${demo})`);
  await db.query(`DELETE FROM worker_daily_stats WHERE worker_id IN (${demo})`);
  await db.query(`DELETE FROM users WHERE phone LIKE '${DEMO_PHONE_PREFIX}%'`); // cascades to profiles, skills, worker_search
}

export async function generateDemo(db: DataSource, days = 30) {
  seedState = 42;
  const areas: Area[] = (
    await db.query(
      `SELECT a.id, a.city_id AS "cityId", c.state_id AS "stateId", ST_Y(a.location::geometry) AS lat, ST_X(a.location::geometry) AS lng, c.name_en AS city
       FROM areas a JOIN cities c ON c.id = a.city_id ORDER BY a.id`,
    )
  ).map((a: Area & { city: string }) => ({
    ...a,
    cityWeight: { Jaipur: 5, Gurugram: 4, Ajmer: 3, 'New Delhi': 2 }[a.city] ?? 1,
    areaWeight: 0.5 + rand() * 1.5,
  }));
  const skills: Skill[] = await db.query(`SELECT id, slug, category_id AS "categoryId" FROM skills WHERE is_active ORDER BY id`);
  if (!areas.length || !skills.length) throw new Error('Run the normal seed first (npm run seed).');

  await clearDemo(db);
  const now = Date.now();
  const start = now - days * 86_400_000;
  const at = (dayIndex: number, hour: number) => {
    // IST midnight of that day + hour + random minutes, stored as UTC
    const istMidnight = Math.floor((start + TZ_OFFSET_MS) / 86_400_000) * 86_400_000 + dayIndex * 86_400_000;
    const ts = istMidnight - TZ_OFFSET_MS + hour * 3600_000 + int(0, 3599) * 1000;
    return new Date(Math.min(ts, now - 60_000)).toISOString();
  };
  let phoneSeq = 10_000;
  const phone = () => `${DEMO_PHONE_PREFIX}${phoneSeq++}`;
  const events: EventRow[] = [];

  // ---------------------------------------------------------------- workers (supply)
  const workers: Worker[] = [];
  for (let i = 0; i < 70; i++) {
    const area = weighted(areas, (a) => a.cityWeight * a.areaWeight);
    const first = weighted(skills, (s) => SKILL_SUPPLY[s.slug] ?? 1);
    const second = chance(0.35) ? weighted(skills, (s) => (s.categoryId === first.categoryId && s.id !== first.id ? 3 : 0.2)) : null;
    const w: Worker = { id: randomUUID(), area, skills: second && second.id !== first.id ? [first, second] : [first], popularity: 0.3 + rand() ** 2 * 3, available: chance(0.82) };
    workers.push(w);
    const listedDay = int(-60, days - 2);
    const listedAt = listedDay < 0 ? new Date(start + listedDay * 86_400_000).toISOString() : at(listedDay, int(8, 20));
    await db.query(
      `INSERT INTO users (id, name, phone, phone_verified_at, roles, created_at) VALUES ($1, $2, $3, $4, '{worker}', $4)`,
      [w.id, `${FIRST[int(0, FIRST.length - 1)]} ${LAST[int(0, LAST.length - 1)]}`, phone(), listedAt],
    );
    await db.query(
      `INSERT INTO worker_profiles (user_id, experience_band, state_id, city_id, area_id, location, is_available, is_listed, listed_at, created_at)
       VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography, $8, true, $9, $9)`,
      [w.id, ['1-3', '3-5', '5-10', '10+'][int(0, 3)], area.stateId, area.cityId, area.id, area.lat, area.lng, w.available, listedAt],
    );
    for (const s of w.skills) await db.query(`INSERT INTO worker_skills (worker_id, skill_id) VALUES ($1, $2)`, [w.id, s.id]);
    const rating = Math.round((3.4 + rand() * 1.6) * 100) / 100;
    const reviews = int(0, 40);
    await db.query(
      `INSERT INTO worker_search (worker_id, skill_id, category_id, state_id, city_id, area_id, location, name, experience_band, avg_rating, review_count, verified_jobs, rating_score, is_available)
       SELECT wp.user_id, k.skill_id, s.category_id, wp.state_id, wp.city_id, wp.area_id, wp.location, u.name, wp.experience_band, $2, $3, $4, $5, wp.is_available
       FROM worker_profiles wp JOIN users u ON u.id = wp.user_id JOIN worker_skills k ON k.worker_id = wp.user_id JOIN skills s ON s.id = k.skill_id
       WHERE wp.user_id = $1`,
      [w.id, reviews ? rating : 0, reviews, Math.floor(reviews * 0.6), reviews ? (rating / 5) * Math.min(1, reviews / 20) : 0],
    );
    if (listedDay >= 0) {
      events.push({ occurred_at: listedAt, event_name: 'signup', user_id: w.id, role: 'worker', state_id: null, city_id: null, area_id: null, skill_id: null, worker_id: null, props: {} });
      events.push({ occurred_at: listedAt, event_name: 'worker_listed', user_id: w.id, role: 'worker', state_id: area.stateId, city_id: area.cityId, area_id: area.id, skill_id: null, worker_id: w.id, props: {} });
    }
  }

  // ---------------------------------------------------------------- customers
  const customers: string[] = [];
  for (let i = 0; i < 150; i++) {
    const id = randomUUID();
    const day = int(-20, days - 1);
    const created = day < 0 ? new Date(start + day * 86_400_000).toISOString() : at(day, weighted([...HOUR_WEIGHT.keys()], (h) => HOUR_WEIGHT[h]));
    await db.query(`INSERT INTO users (id, name, phone, phone_verified_at, roles, created_at) VALUES ($1, $2, $3, $4, '{customer}', $4)`, [
      id, `${CUSTOMER_FIRST[int(0, CUSTOMER_FIRST.length - 1)]} ${LAST[int(0, LAST.length - 1)]}`, phone(), created,
    ]);
    customers.push(id);
    if (day >= 0) events.push({ occurred_at: created, event_name: 'signup', user_id: id, role: 'customer', state_id: null, city_id: null, area_id: null, skill_id: null, worker_id: null, props: {} });
  }

  // ---------------------------------------------------------------- daily activity (demand)
  const leads: { id: string; customer_id: string; worker_id: string; skill_id: number; area_id: number | null; revealed_at: string; customer_outcome: string | null; outcome_at: string | null }[] = [];
  const supplyAt = (skillId: number, area: Area, wholeCity: boolean) =>
    workers.filter((w) => w.available && w.skills.some((s) => s.id === skillId) && (wholeCity ? w.area.cityId === area.cityId : w.area.id === area.id));

  for (let d = 0; d < days; d++) {
    const weekday = new Date(start + d * 86_400_000 + TZ_OFFSET_MS).getUTCDay();
    const volume = Math.round((45 + d * 2.2) * (weekday === 0 || weekday === 6 ? 1.35 : 1) * (0.85 + rand() * 0.3));
    for (let i = 0; i < volume; i++) {
      const hour = weighted([...HOUR_WEIGHT.keys()], (h) => HOUR_WEIGHT[h]);
      const ts = at(d, hour);
      const area = weighted(areas, (a) => a.cityWeight * a.areaWeight);
      const customer = customers[int(0, customers.length - 1)];
      const unmet = chance(0.06);
      const skill = unmet ? null : weighted(skills, (s) => (SKILL_DEMAND[s.slug] ?? 1) * (s.slug === 'ac-repair' && area.cityWeight >= 4 ? 1.6 : 1));
      const wholeCity = chance(0.3);
      const term = unmet ? UNMET_TERMS[int(0, UNMET_TERMS.length - 1)] : chance(0.35) ? TERMS_BY_SLUG[skill!.slug]?.[int(0, 1)] : undefined;
      const found = skill ? supplyAt(skill.id, area, wholeCity) : [];
      const base = { user_id: customer, role: 'customer', state_id: area.stateId, city_id: area.cityId, area_id: wholeCity ? null : area.id, skill_id: skill?.id ?? null };
      events.push({ ...base, occurred_at: ts, event_name: 'search_performed', worker_id: null, props: { term, workerIds: found.slice(0, 20).map((w) => w.id), resultCount: found.length } });
      if (!found.length) {
        events.push({ ...base, occurred_at: ts, event_name: 'search_zero_results', worker_id: null, props: { term } });
        continue;
      }
      if (!chance(0.55)) continue;
      const worker = weighted(found, (w) => w.popularity);
      const t2 = new Date(Date.parse(ts) + int(10, 300) * 1000).toISOString();
      events.push({ ...base, occurred_at: t2, event_name: 'worker_profile_viewed', worker_id: worker.id, props: {} });
      if (!chance(0.42 + Math.min(worker.popularity, 3) * 0.06)) continue;
      const leadId = randomUUID();
      const t3 = new Date(Date.parse(t2) + int(5, 120) * 1000).toISOString();
      events.push({ ...base, city_id: worker.area.cityId, occurred_at: t3, event_name: 'number_revealed', worker_id: worker.id, props: { leadId } });
      if (chance(0.7)) events.push({ ...base, occurred_at: t3, event_name: 'call_tapped', worker_id: worker.id, props: {} });
      let outcome: string | null = null;
      let outcomeAt: string | null = null;
      if (chance(0.55) && Date.parse(t3) < now - 6 * 3600_000) {
        outcome = weighted(['hired', 'not_hired', 'not_reached'], (o) => ({ hired: 5.5, not_hired: 3, not_reached: 1.5 })[o]!);
        outcomeAt = new Date(Math.min(Date.parse(t3) + int(2, 30) * 3600_000, now - 60_000)).toISOString();
        events.push({ ...base, occurred_at: outcomeAt, event_name: 'lead_outcome', worker_id: worker.id, props: { outcome, leadId } });
        if (outcome === 'hired' && chance(0.5)) events.push({ ...base, occurred_at: outcomeAt, event_name: 'review_submitted', worker_id: worker.id, props: { leadId } });
      }
      leads.push({ id: leadId, customer_id: customer, worker_id: worker.id, skill_id: skill!.id, area_id: base.area_id, revealed_at: t3, customer_outcome: outcome, outcome_at: outcomeAt });
    }
  }

  // ---------------------------------------------------------------- bulk insert
  for (let i = 0; i < leads.length; i += 500) {
    await db.query(
      `INSERT INTO contact_leads (id, customer_id, worker_id, skill_id, area_id, revealed_at, customer_outcome, outcome_at)
       SELECT * FROM json_to_recordset($1) AS x(id uuid, customer_id uuid, worker_id uuid, skill_id int, area_id int, revealed_at timestamptz, customer_outcome varchar, outcome_at timestamptz)`,
      [JSON.stringify(leads.slice(i, i + 500))],
    );
  }
  for (let i = 0; i < events.length; i += 1000) {
    await db.query(
      `INSERT INTO events (occurred_at, event_name, user_id, role, state_id, city_id, area_id, skill_id, worker_id, props)
       SELECT * FROM json_to_recordset($1) AS x(occurred_at timestamptz, event_name varchar, user_id uuid, role varchar, state_id int, city_id int, area_id int, skill_id int, worker_id uuid, props jsonb)`,
      [JSON.stringify(events.slice(i, i + 1000))],
    );
  }

  // ---------------------------------------------------------------- rollups for every day
  const firstDay = new Date(start + TZ_OFFSET_MS).toISOString().slice(0, 10);
  for (const t of ['daily_metrics', 'worker_daily_stats', 'area_demand', 'search_terms_daily', 'hourly_activity']) {
    await db.query(`DELETE FROM ${t} WHERE date >= $1`, [firstDay]); // derived data: rebuilt below
  }
  const analytics = new AnalyticsService(null as never, db, null as never);
  for (let d = 0; d <= days; d++) {
    await analytics.rollupDay(new Date(start + d * 86_400_000 + TZ_OFFSET_MS).toISOString().slice(0, 10));
  }
  return { workers: workers.length, customers: customers.length, leads: leads.length, events: events.length, days };
}

if (require.main === module) {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to create demo data with NODE_ENV=production.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const days = Number(args.find((a) => a.startsWith('--days='))?.split('=')[1] ?? 30);
  dataSource
    .initialize()
    .then(async (db) => {
      if (args.includes('--clear')) {
        await clearDemo(db);
        console.log('Demo data removed (rollups are rebuilt by the hourly job, or POST /admin/analytics/rollup).');
      } else {
        const r = await generateDemo(db, Math.min(Math.max(days, 1), 120));
        console.log(`Demo data: ${r.workers} workers, ${r.customers} customers, ${r.leads} calls, ${r.events} events over ${r.days} days`);
      }
      await db.destroy();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
