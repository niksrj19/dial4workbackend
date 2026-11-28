import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import dataSource from '../data-source';

/**
 * Real reference data for production: India → Rajasthan → its cities, plus the worker agreement
 * if none is published yet. No demo users, workers or areas — areas are added from the admin portal.
 *
 * Safe to run any number of times: existing rows are never changed or duplicated.
 *
 *   local:      npm run reference
 *   production: docker compose exec api npm run reference:prod
 */

const COUNTRY = { code: 'IN', nameEn: 'India', nameHi: 'भारत' };
const STATE = { code: 'RJ', nameEn: 'Rajasthan', nameHi: 'राजस्थान' };

/** Main cities of Rajasthan (district headquarters and other large towns). */
export const RAJASTHAN_CITIES: [string, string][] = [
  ['Ajmer', 'अजमेर'],
  ['Alwar', 'अलवर'],
  ['Balotra', 'बालोतरा'],
  ['Banswara', 'बांसवाड़ा'],
  ['Baran', 'बारां'],
  ['Barmer', 'बाड़मेर'],
  ['Beawar', 'ब्यावर'],
  ['Bharatpur', 'भरतपुर'],
  ['Bhilwara', 'भीलवाड़ा'],
  ['Bhiwadi', 'भिवाड़ी'],
  ['Bikaner', 'बीकानेर'],
  ['Bundi', 'बूंदी'],
  ['Chittorgarh', 'चित्तौड़गढ़'],
  ['Churu', 'चूरू'],
  ['Dausa', 'दौसा'],
  ['Deedwana', 'डीडवाना'],
  ['Dholpur', 'धौलपुर'],
  ['Dungarpur', 'डूंगरपुर'],
  ['Hanumangarh', 'हनुमानगढ़'],
  ['Jaipur', 'जयपुर'],
  ['Jaisalmer', 'जैसलमेर'],
  ['Jalore', 'जालोर'],
  ['Jhalawar', 'झालावाड़'],
  ['Jhunjhunu', 'झुंझुनूं'],
  ['Jodhpur', 'जोधपुर'],
  ['Karauli', 'करौली'],
  ['Kishangarh', 'किशनगढ़'],
  ['Kota', 'कोटा'],
  ['Kotputli', 'कोटपूतली'],
  ['Nagaur', 'नागौर'],
  ['Pali', 'पाली'],
  ['Phalodi', 'फलोदी'],
  ['Pratapgarh', 'प्रतापगढ़'],
  ['Rajsamand', 'राजसमंद'],
  ['Salumbar', 'सलूम्बर'],
  ['Sawai Madhopur', 'सवाई माधोपुर'],
  ['Sikar', 'सीकर'],
  ['Sirohi', 'सिरोही'],
  ['Sri Ganganagar', 'श्रीगंगानगर'],
  ['Tonk', 'टोंक'],
  ['Udaipur', 'उदयपुर'],
];

const AGREEMENT = {
  version: '1.0',
  hi: {
    summary: [
      'आपका मोबाइल नंबर ग्राहकों को दिखेगा',
      'आप हमारे कर्मचारी नहीं हैं, आप खुद अपना काम करते हैं',
      'ग्राहक आपको रेटिंग देंगे, आप रेटिंग हटा नहीं सकते',
      'गलत काम या धोखे पर प्रोफ़ाइल बंद हो सकती है',
      'आप कभी भी नंबर दिखाना बंद कर सकते हैं',
    ],
    content: [
      'कारीगर साझेदारी समझौता (संस्करण 1.0)',
      '',
      '1. dial4work ग्राहकों और कारीगरों को जोड़ने वाला प्लेटफ़ॉर्म है। आप dial4work के कर्मचारी नहीं हैं; आप अपना काम, समय और रेट खुद तय करते हैं।',
      '2. आपकी प्रोफ़ाइल, फ़ोटो और मोबाइल नंबर ग्राहकों को दिखाए जाते हैं ताकि वे आपसे सीधे संपर्क कर सकें। आप सेटिंग में नंबर दिखाना कभी भी बंद कर सकते हैं।',
      '3. काम की कीमत, भुगतान और गुणवत्ता आपके और ग्राहक के बीच तय होती है। dial4work इसके लिए ज़िम्मेदार नहीं है।',
      '4. ग्राहक आपको रेटिंग और रिव्यू दे सकते हैं। आप उन्हें हटा नहीं सकते, पर गलत रिव्यू की शिकायत कर सकते हैं।',
      '5. गलत जानकारी, धोखा, बदसलूकी या कानून के खिलाफ़ काम करने पर आपकी प्रोफ़ाइल बंद की जा सकती है।',
      '6. हम आपकी जानकारी केवल इस सेवा को चलाने के लिए उपयोग करते हैं, जैसा हमारी गोपनीयता नीति में लिखा है।',
      '7. यह समझौता बदल सकता है; बदलाव होने पर आपसे दोबारा स्वीकृति ली जाएगी।',
    ].join('\n'),
  },
  en: {
    summary: [
      'Your mobile number will be shown to customers',
      'You are not our employee; you run your own work',
      'Customers will rate you; you cannot delete ratings',
      'Fraud or misconduct can lead to your profile being closed',
      'You can stop showing your number at any time',
    ],
    content: [
      'Worker Partner Agreement (version 1.0)',
      '',
      '1. dial4work is a platform that connects customers with workers. You are not an employee of dial4work; you decide your own work, hours and rates.',
      '2. Your profile, photo and mobile number are shown to customers so they can contact you directly. You can stop showing your number at any time in settings.',
      '3. Price, payment and quality of work are agreed between you and the customer. dial4work is not responsible for them.',
      '4. Customers can rate and review you. You cannot delete reviews, but you can report a review you believe is false.',
      '5. False information, fraud, misbehaviour or unlawful work can lead to your profile being closed.',
      '6. We use your information only to run this service, as described in our privacy policy.',
      '7. This agreement may change; if it does, you will be asked to accept it again.',
    ].join('\n'),
  },
};

export async function loadReferenceData(db: DataSource) {
  const added = { countries: 0, states: 0, cities: 0, agreements: 0 };

  const c = await db.query(
    `INSERT INTO countries (code, name_en, name_hi) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING RETURNING id`,
    [COUNTRY.code, COUNTRY.nameEn, COUNTRY.nameHi],
  );
  added.countries += c.length;
  const [{ id: countryId }] = await db.query(`SELECT id FROM countries WHERE code = $1`, [COUNTRY.code]);

  const s = await db.query(
    `INSERT INTO states (country_id, code, name_en, name_hi) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
    [countryId, STATE.code, STATE.nameEn, STATE.nameHi],
  );
  added.states += s.length;
  const [{ id: stateId }] = await db.query(`SELECT id FROM states WHERE country_id = $1 AND code = $2`, [countryId, STATE.code]);

  for (const [nameEn, nameHi] of RAJASTHAN_CITIES) {
    const r = await db.query(
      `INSERT INTO cities (state_id, name_en, name_hi) VALUES ($1, $2, $3) ON CONFLICT (state_id, name_en) DO NOTHING RETURNING id`,
      [stateId, nameEn, nameHi],
    );
    added.cities += r.length;
  }

  // Only when no worker agreement is published for that language — never replaces yours.
  for (const lang of ['hi', 'en'] as const) {
    const a = AGREEMENT[lang];
    const r = await db.query(
      `INSERT INTO agreements (type, version, language, summary, content, content_hash, is_current)
       SELECT 'worker_partner', $1, $2::varchar, $3::jsonb, $4, $5, true
       WHERE NOT EXISTS (SELECT 1 FROM agreements WHERE type = 'worker_partner' AND language = $2::varchar AND is_current)
       ON CONFLICT (type, version, language) DO NOTHING
       RETURNING id`,
      [AGREEMENT.version, lang, JSON.stringify(a.summary), a.content, createHash('sha256').update(a.content).digest('hex')],
    );
    added.agreements += r.length;
  }

  // Outbox: the running API picks these up within a minute, clears its cache and the frontend's.
  if (added.countries + added.states + added.cities) await db.query(`INSERT INTO public_data_changes (tag) VALUES ('locations')`);
  if (added.agreements) await db.query(`INSERT INTO public_data_changes (tag) VALUES ('agreements')`);
  return added;
}

if (require.main === module) {
  dataSource
    .initialize()
    .then(async (db) => {
      const added = await loadReferenceData(db);
      await db.destroy();
      console.log('Reference data loaded. Newly added:', added);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
