import { classifyExclusion } from './exclusion.js';

const title = (t: string, description: string | null = null) => classifyExclusion({ title: t, description });

describe('classifyExclusion (F3.1, flagged at ingest)', () => {
  it('flags swap offers (real titles from Kleinanzeigen and ImmoScout24)', () => {
    expect(title('TAUSCHWOHNUNG Schöne 1-Zimmer-Wohnung direkt an der Dreisam')).toBe('swap');
    expect(title('Tauschwohnung: Tausche 3-Zimmerwohnung in Ebringen gegen 1-2 Zimmer in Fr')).toBe('swap');
    expect(title('Wohnungstausch in Freiburg: 3-Zi gegen 4 oder 5-Zi gesucht')).toBe('swap');
    expect(title('Biete 2 Zi. in Herdern, suche 3 Zi. in der Wiehre')).toBe('swap');
    expect(title('Helle 2-Zimmer-Wohnung', 'Es handelt sich hierbei um ein Tauschangebot.')).toBe('swap');
  });

  it('does not take "Austausch" or a normal "biete" for a swap', () => {
    expect(title('Renovierte Wohnung', 'Austausch der Fenster 2025, neue Küche.')).toBeNull();
    expect(title('Wir bieten eine helle 3-Zimmer-Wohnung')).toBeNull();
  });

  it('flags short-term lets', () => {
    expect(title('Zwischenmiete von 11.12.2026 bis 23.01.2027')).toBe('short_term');
    expect(title('3-Zimmer-Wohnung in Freiburg-Oberau für zwei Jahre zur Zwischenmiete')).toBe('short_term');
    expect(title('Wunderschöne Wohnung saniert in Freiburg-Herdern, Befristung!')).toBe('short_term');
    expect(title('Möbliertes Apartment – Wohnen auf Zeit')).toBe('short_term');
    expect(title('Zimmer in Untermiete')).toBe('short_term');
    expect(title('2-Zimmer-Wohnung in Freiburg', 'Genießen Sie Ihren Aufenthalt in einer hellen Ferienwohnung')).toBe('short_term');
  });

  it('flags a WG-Gesucht card whose dates span a year or less, not an open-ended one', () => {
    const card = (text: string) => classifyExclusion({ title: '2-Raum Wohnung', description: null, raw: { text } });
    expect(card('1130 € /Monat 53 m² 2-Raum Wohnung Wiehre Schützenallee 15.12.2026 - 15.01.2027 Privat')).toBe('short_term');
    expect(card('900 € 58 m² Wiehre 01.12.2026–28.12.2026')).toBe('short_term');
    expect(card('553 € /Monat 47 m² 2-Zimmer-Wohnung Altstadt Herrenstraße 01.12.2026 A. K Privat')).toBeNull();
    expect(card('800 € 50 m² 01.12.2026 - 30.11.2029')).toBeNull(); // three years
  });

  it('does not take "unbefristet" for "befristet"', () => {
    expect(title('Schöne Wohnung, unbefristeter Mietvertrag')).toBeNull();
    expect(title('Wohnung in Herdern', 'Der Mietvertrag ist nicht befristet.')).toBeNull();
  });

  it('flags wanted ads, but not landlords looking for a tenant', () => {
    expect(title('Wohnung gesucht')).toBe('wanted');
    expect(title('Suche Wohnung 2 Zimmer Freiburg')).toBe('wanted');
    expect(title('Nachmieter gesucht für 3-Zimmer-Wohnung')).toBeNull();
    expect(title('Suche Nachmieterin ab Januar')).toBeNull();
  });

  it('leaves a normal offer alone', () => {
    expect(title('Hundefreundliche 3-Zi-Wohnung in Endingen', 'Hunde willkommen! Frei ab 01.01.2027')).toBeNull();
  });
});
