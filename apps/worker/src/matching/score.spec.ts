import { createClaudeScorer, FALLBACK_SCORE, scorePrompt, scoreWithFallback, type ScoreListing, type ScoreSearch } from './score.js';

const listing: ScoreListing = {
  title: 'Helle 3-Zimmer-Wohnung mit Balkon',
  portal: 'immoscout24',
  address: 'Talstraße 5',
  zip: '79102',
  city: 'Freiburg',
  rooms: 3,
  m2: 72.5,
  coldRentEur: 980,
  warmRentEur: null,
  depositEur: 2940,
  availableFrom: new Date('2027-01-01T00:00:00Z'),
  landlordType: 'private',
  description: 'Ruhige Lage, Südbalkon.',
};
const search: ScoreSearch = {
  name: 'Freiburg + Denzlingen',
  description: 'Balkon, ruhig, nahe S-Bahn',
  minRooms: 2,
  maxRooms: null,
  minM2: 50,
  maxM2: 90,
  minRentEur: null,
  maxRentEur: 1200,
  areaPlaces: ['Freiburg', 'Denzlingen'],
};

describe('scorePrompt (F3.2)', () => {
  it('gives Claude the listing facts and the search wishes', () => {
    const prompt = scorePrompt(listing, search);
    expect(prompt).toContain('Title: Helle 3-Zimmer-Wohnung mit Balkon');
    expect(prompt).toContain('Where: Talstraße 5, 79102, Freiburg');
    expect(prompt).toContain('Size: 72,5 m²');
    expect(prompt).toContain('Warm rent: unknown; cold rent: 980 €');
    expect(prompt).toContain('Available from: 2027-01-01');
    expect(prompt).toContain('Wishes: Balkon, ruhig, nahe S-Bahn');
    expect(prompt).toContain('Rent: … – 1200 €; rooms: 2 – … ; size: 50 – 90 m²');
  });

  it('says so when there are no wishes or no description', () => {
    const prompt = scorePrompt({ ...listing, description: null }, { ...search, description: '  ' });
    expect(prompt).toContain('Description: (none on the search page)');
    expect(prompt).toContain('Wishes: (none)');
  });
});

describe('scoreWithFallback (F3.2)', () => {
  const answer = { score: 87.6, must_haves_met: ['balcony'], deal_breakers_hit: [], one_line_reason: 'Quiet, balcony.' };

  it('rounds and clamps the score to 0–100', async () => {
    expect((await scoreWithFallback(async () => answer, listing, search)).score).toBe(88);
    expect((await scoreWithFallback(async () => ({ ...answer, score: 140 }), listing, search)).score).toBe(100);
    expect((await scoreWithFallback(async () => ({ ...answer, score: -5 }), listing, search)).score).toBe(0);
  });

  it('retries once, then falls back to 50 and logs each failure', async () => {
    const lines: string[] = [];
    let calls = 0;
    const result = await scoreWithFallback(
      async () => {
        calls++;
        throw new Error('529 overloaded');
      },
      listing,
      search,
      (l) => lines.push(l),
    );
    expect(calls).toBe(2);
    expect(result).toMatchObject({ score: FALLBACK_SCORE, fallback: true });
    expect(result.one_line_reason).toContain('529 overloaded');
    expect(lines).toHaveLength(2);
  });
});

describe('createClaudeScorer', () => {
  it('is null without an API key: AI scoring is off and passed matches are notified unscored', () => {
    expect(createClaudeScorer('')).toBeNull();
    expect(createClaudeScorer(undefined)).toBeNull();
  });
});
