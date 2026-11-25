export interface MatchableSkill {
  id: number;
  nameEn: string;
  nameHi: string;
  terms: string[];
}

export interface SkillMatch {
  skillId: number;
  score: number;
  matched: string;
}

const norm = (s: string) => s.toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * In-memory matcher for the search box. The catalogue is small (a few thousand terms),
 * so matching in the app process is faster and cheaper than a database query.
 * Hindi, English and Hinglish all resolve to the same skill id.
 */
export class SkillMatcher {
  private entries: { skillId: number; term: string }[] = [];

  load(skills: MatchableSkill[]) {
    this.entries = skills.flatMap((s) =>
      [s.nameEn, s.nameHi, ...s.terms].filter(Boolean).map((t) => ({ skillId: s.id, term: norm(t) })),
    );
  }

  match(query: string, limit = 8): SkillMatch[] {
    const q = norm(query);
    if (q.length < 1) return [];
    const best = new Map<number, SkillMatch>();
    for (const { skillId, term } of this.entries) {
      let score = 0;
      if (term === q) score = 100;
      else if (term.startsWith(q)) score = 80 - Math.min(term.length - q.length, 30);
      else if (term.split(' ').some((w) => w.startsWith(q))) score = 60;
      else if (q.length >= 3 && term.includes(q)) score = 40;
      if (score > (best.get(skillId)?.score ?? 0)) best.set(skillId, { skillId, score, matched: term });
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
