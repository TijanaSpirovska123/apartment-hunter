import { MAX_MESSAGE_CHARS, fillOwnMessage, startingMessage, writeApplicationMessage, type MessageListing, type MessageProfile } from './message.js';

const profile: MessageProfile = {
  displayName: 'Anna Beispiel',
  householdSize: 2,
  occupation: 'Softwareentwicklerin',
  netIncomeEur: 4200,
  moveInDate: '2027-01-01',
  pets: false,
  smoker: false,
  aboutText: 'Wir sind ruhig, zuverlässig und suchen ein langfristiges Zuhause in Freiburg.',
  members: [
    { fullName: 'Anna Beispiel', role: 'ich' },
    { fullName: 'Jonas Beispiel', role: 'Partner' },
  ],
};
const listing: MessageListing = { title: 'Helle 2-Zimmer-Wohnung mit Balkon', city: 'Freiburg', landlordType: 'commercial' };

describe('writeApplicationMessage (F4.1)', () => {
  it('writes a polite German message from the profile and the listing', () => {
    const message = writeApplicationMessage(profile, listing, ['schufa', 'self_disclosure', 'income', 'other']);
    expect(message).toBe(
      [
        'Sehr geehrte Damen und Herren,',
        'mit großem Interesse habe ich Ihre Anzeige „Helle 2-Zimmer-Wohnung mit Balkon“ in Freiburg gelesen und bewerbe mich gern um die Wohnung.',
        'Mein Name ist Anna Beispiel. Wir sind ein 2-Personen-Haushalt (Jonas Beispiel – Partner). ' +
          'Beruflich bin ich als Softwareentwicklerin tätig. Das monatliche Nettoeinkommen des Haushalts beträgt rund 4.200 €. ' +
          'Ein Einzug wäre ab dem 01.01.2027 möglich. Im Haushalt wird nicht geraucht, und wir haben keine Haustiere.',
        'Wir sind ruhig, zuverlässig und suchen ein langfristiges Zuhause in Freiburg.',
        'Folgende Unterlagen liegen bereit und sende ich Ihnen gern zu: Mieterselbstauskunft, Einkommensnachweise und SCHUFA-Auskunft.',
        'Über eine Einladung zu einer Besichtigung würde ich mich sehr freuen.',
        'Mit freundlichen Grüßen\nAnna Beispiel',
      ].join('\n\n'),
    );
    expect(message.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(message).not.toMatch(/https?:\/\//);
  });

  it('works with an empty profile and a private landlord', () => {
    const empty: MessageProfile = {
      displayName: null,
      householdSize: null,
      occupation: null,
      netIncomeEur: null,
      moveInDate: null,
      pets: true,
      smoker: true,
      aboutText: null,
      members: [],
    };
    const message = writeApplicationMessage(empty, { title: 'Wohnung', city: null, landlordType: 'private' });
    expect(message.startsWith('Guten Tag,\n\nmit großem Interesse habe ich Ihre Anzeige „Wohnung“ gelesen')).toBe(true);
    expect(message).toContain('Beim Einzugstermin bin ich flexibel.');
    expect(message).toContain('Die üblichen Unterlagen (Selbstauskunft, Einkommensnachweise, SCHUFA) reiche ich gern nach.');
    expect(message).not.toContain('geraucht');
    expect(message.endsWith('Mit freundlichen Grüßen')).toBe(true);
  });

  it('a single person', () => {
    const message = writeApplicationMessage({ ...profile, householdSize: 1, members: [], pets: true }, listing);
    expect(message).toContain('Ich ziehe allein ein.');
    expect(message).toContain('Im Haushalt wird nicht geraucht.');
  });

  it(`shortens the owner's own text to stay within ${MAX_MESSAGE_CHARS} characters`, () => {
    const long = 'Wir sind ruhig und zuverlässig. '.repeat(60);
    const message = writeApplicationMessage({ ...profile, aboutText: long }, listing, ['schufa']);
    expect(message.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(message).toMatch(/\S…\n\nFolgende Unterlagen/); // cut at a word boundary
    expect(message.endsWith('Anna Beispiel')).toBe(true);
  });
});

describe('own message (F4.7)', () => {
  it('starts from the own message when the profile has one, with {title} and {town} filled in', () => {
    const own = 'Hallo,\n\nich interessiere mich für „{title}“ in {town}.\n\nViele Grüße\nAnna';
    expect(startingMessage({ ...profile, ownMessage: own }, listing)).toBe(
      'Hallo,\n\nich interessiere mich für „Helle 2-Zimmer-Wohnung mit Balkon“ in Freiburg.\n\nViele Grüße\nAnna',
    );
  });

  it('leaves no double space when the town is unknown', () => {
    expect(fillOwnMessage('Ihre Wohnung {town} gefällt mir.', { ...listing, city: null })).toBe('Ihre Wohnung gefällt mir.');
  });

  it('uses the template when the own message is empty', () => {
    expect(startingMessage({ ...profile, ownMessage: '  ' }, listing, ['schufa'])).toBe(writeApplicationMessage(profile, listing, ['schufa']));
  });
});
