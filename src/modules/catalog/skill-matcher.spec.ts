import { SkillMatcher } from './skill-matcher';

describe('SkillMatcher', () => {
  const matcher = new SkillMatcher();
  matcher.load([
    { id: 1, nameEn: 'Plumber', nameHi: 'प्लंबर', terms: ['nal wala', 'नल'] },
    { id: 2, nameEn: 'Painter', nameHi: 'पेंटर', terms: ['putai'] },
    { id: 3, nameEn: 'Electrician', nameHi: 'इलेक्ट्रीशियन', terms: ['bijli wala'] },
  ]);

  it('matches English prefixes', () => {
    expect(matcher.match('plu')[0].skillId).toBe(1);
  });

  it('matches Hindi', () => {
    expect(matcher.match('पेंटर')[0].skillId).toBe(2);
  });

  it('matches Hinglish synonyms and words inside phrases', () => {
    expect(matcher.match('nal')[0].skillId).toBe(1);
    expect(matcher.match('wala').map((m) => m.skillId).sort()).toEqual([1, 3]);
  });

  it('is case-insensitive and ranks exact matches first', () => {
    const results = matcher.match('PAINTER');
    expect(results[0]).toMatchObject({ skillId: 2, score: 100 });
  });

  it('returns nothing for unrelated text', () => {
    expect(matcher.match('zzz')).toEqual([]);
  });
});
