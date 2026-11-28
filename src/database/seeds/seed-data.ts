/**
 * Starter data. Area coordinates are approximate locality centres — good enough for
 * "distance from area" sorting; refine them from the admin panel later.
 */
export const COUNTRY = { code: 'IN', nameEn: 'India', nameHi: 'भारत' };

export const STATES = [
  { code: 'RJ', nameEn: 'Rajasthan', nameHi: 'राजस्थान' },
  { code: 'DL', nameEn: 'Delhi', nameHi: 'दिल्ली' },
  { code: 'HR', nameEn: 'Haryana', nameHi: 'हरियाणा' },
];

export const CITIES: { state: string; nameEn: string; nameHi: string; areas: [string, string, number, number][] }[] = [
  {
    state: 'RJ',
    nameEn: 'Ajmer',
    nameHi: 'अजमेर',
    areas: [
      ['Vaishali Nagar', 'वैशाली नगर', 26.4795, 74.626],
      ['Panchsheel Nagar', 'पंचशील नगर', 26.487, 74.617],
      ['Ajay Nagar', 'अजय नगर', 26.438, 74.656],
      ['Shastri Nagar', 'शास्त्री नगर', 26.472, 74.644],
      ['Kishanpura', 'किशनपुरा', 26.452, 74.628],
    ],
  },
  {
    state: 'RJ',
    nameEn: 'Jaipur',
    nameHi: 'जयपुर',
    areas: [
      ['Malviya Nagar', 'मालवीय नगर', 26.853, 75.805],
      ['Vaishali Nagar', 'वैशाली नगर', 26.911, 75.743],
      ['Mansarovar', 'मानसरोवर', 26.858, 75.765],
    ],
  },
  { state: 'DL', nameEn: 'New Delhi', nameHi: 'नई दिल्ली', areas: [['Laxmi Nagar', 'लक्ष्मी नगर', 28.631, 77.277]] },
  {
    state: 'HR',
    nameEn: 'Gurugram',
    nameHi: 'गुरुग्राम',
    areas: [
      ['DLF Phase 3', 'डीएलएफ फेज़ 3', 28.495, 77.093],
      ['Sector 56', 'सेक्टर 56', 28.423, 77.105],
    ],
  },
];

export const CATEGORIES: {
  slug: string;
  nameEn: string;
  nameHi: string;
  icon: string;
  skills: { slug: string; nameEn: string; nameHi: string; synonyms: string[] }[];
}[] = [
  {
    slug: 'plumbing', nameEn: 'Plumbing', nameHi: 'प्लंबिंग', icon: 'droplet',
    skills: [
      { slug: 'plumber', nameEn: 'Plumber', nameHi: 'प्लंबर', synonyms: ['nal wala', 'nal', 'नल वाला', 'नल', 'pipe fitter', 'plumbr'] },
      { slug: 'tank-fitting', nameEn: 'Tank fitting', nameHi: 'टंकी फिटिंग', synonyms: ['tanki', 'टंकी', 'water tank'] },
    ],
  },
  {
    slug: 'electrical', nameEn: 'Electrical', nameHi: 'बिजली', icon: 'bolt',
    skills: [
      { slug: 'electrician', nameEn: 'Electrician', nameHi: 'इलेक्ट्रीशियन', synonyms: ['bijli wala', 'बिजली वाला', 'wiring', 'वायरिंग'] },
      { slug: 'ac-repair', nameEn: 'AC repair', nameHi: 'AC रिपेयर', synonyms: ['ac', 'एसी', 'cooler repair', 'कूलर'] },
    ],
  },
  {
    slug: 'construction', nameEn: 'Construction', nameHi: 'निर्माण', icon: 'building',
    skills: [
      { slug: 'mason', nameEn: 'Mason', nameHi: 'मिस्त्री', synonyms: ['mistri', 'raj mistri', 'राज मिस्त्री'] },
      { slug: 'tiling', nameEn: 'Tiling', nameHi: 'टाइल', synonyms: ['tile', 'टाइल वाला', 'marble'] },
      { slug: 'painter', nameEn: 'Painter', nameHi: 'पेंटर', synonyms: ['rang', 'रंग', 'putai', 'पुताई', 'paint'] },
    ],
  },
  {
    slug: 'woodwork', nameEn: 'Woodwork', nameHi: 'लकड़ी का काम', icon: 'hammer',
    skills: [{ slug: 'carpenter', nameEn: 'Carpenter', nameHi: 'बढ़ई', synonyms: ['badhai', 'carpentar', 'खाती', 'furniture'] }],
  },
  {
    slug: 'home-services', nameEn: 'Home services', nameHi: 'घरेलू सेवाएँ', icon: 'home',
    skills: [{ slug: 'cleaning', nameEn: 'Cleaning', nameHi: 'सफ़ाई', synonyms: ['safai', 'सफाई', 'deep cleaning'] }],
  },
];

export const WORKER_AGREEMENT = {
  version: '1.0',
  hi: {
    summary: [
      'आपका मोबाइल नंबर ग्राहकों को दिखेगा',
      'आप हमारे कर्मचारी नहीं हैं, आप खुद अपना काम करते हैं',
      'ग्राहक आपको रेटिंग देंगे, आप रेटिंग हटा नहीं सकते',
      'गलत काम या धोखे पर प्रोफ़ाइल बंद हो सकती है',
      'आप कभी भी नंबर दिखाना बंद कर सकते हैं',
    ],
    content: '[ड्राफ़्ट — वकील से जाँच ज़रूरी] कारीगर साझेदारी समझौता। यह पाठ केवल परीक्षण के लिए है। अंतिम कानूनी पाठ वकील द्वारा तैयार किया जाएगा।',
  },
  en: {
    summary: [
      'Your mobile number will be shown to customers',
      'You are not our employee; you run your own work',
      'Customers will rate you; you cannot delete ratings',
      'Fraud or misconduct can lead to your profile being closed',
      'You can stop showing your number at any time',
    ],
    content: '[DRAFT — needs legal review] Worker Partner Agreement. This text is a placeholder for testing only. The final legal text will be drafted by a lawyer.',
  },
};
