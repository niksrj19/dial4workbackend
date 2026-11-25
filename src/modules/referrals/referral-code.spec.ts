import { buildWorkerCode } from './referrals.service';

describe('buildWorkerCode', () => {
  const fixed = () => 0; // always 'A'

  it('uses up to 6 Latin letters of the name plus 3 characters', () => {
    expect(buildWorkerCode('Ramesh Kumar', fixed)).toBe('RAMESHAAA');
    expect(buildWorkerCode('Om', fixed)).toBe('OMAAA');
  });

  it('falls back to KAAM for names without Latin letters', () => {
    expect(buildWorkerCode('रमेश कुमार', fixed)).toBe('KAAMAAA');
    expect(buildWorkerCode(null, fixed)).toBe('KAAMAAA');
  });

  it('never contains easily confused characters in the random part', () => {
    for (let i = 0; i < 200; i++) {
      expect(buildWorkerCode('X').slice(1)).not.toMatch(/[01OIL]/);
    }
  });
});
