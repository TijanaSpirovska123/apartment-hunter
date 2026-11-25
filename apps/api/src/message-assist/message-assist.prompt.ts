import type { MessageProfile } from '@apartment-hunter/shared';

/**
 * F4.7: prompts for the "My message" helper on the Profile page. Pure functions so they can be tested
 * without calling Claude.
 */

export const ASSIST_LANGUAGES = {
  de: 'German',
  en: 'English',
  fr: 'French',
  it: 'Italian',
  es: 'Spanish',
  pl: 'Polish',
  tr: 'Turkish',
} as const;
export type AssistLanguage = keyof typeof ASSIST_LANGUAGES;

/** correct: fix spelling and grammar, keep the wording. write: turn notes (any language) into a message. */
export type AssistMode = 'correct' | 'write';

export const ASSIST_SYSTEM = `You help one person who is looking for a rental flat in Germany with the message they send to
landlords on rental portals (ImmoScout24, Kleinanzeigen, WG-Gesucht and similar). They reuse the same message for
many flats, so it must not name a particular flat. Two placeholders are filled in per flat by the app: {title} (the
listing's title) and {town} (its town). Keep any placeholder the text already has exactly as written, braces included.

Reply with the message text only: no preface, no explanation, no quotation marks around it, no Markdown.
Never invent facts (names, jobs, income, dates, pets, documents) that the person did not give you.`;

function profileFacts(p: MessageProfile): string {
  const facts = [
    p.displayName ? `Name: ${p.displayName}` : null,
    p.householdSize ? `People in the household: ${p.householdSize}` : null,
    p.members.length ? `Household members: ${p.members.map((m) => `${m.fullName} (${m.role})`).join(', ')}` : null,
    p.occupation ? `Occupation: ${p.occupation}` : null,
    p.netIncomeEur ? `Net household income: ${p.netIncomeEur} € per month` : null,
    p.moveInDate ? `Can move in from: ${p.moveInDate}` : null,
    `Smoker: ${p.smoker ? 'yes' : 'no'}; pets: ${p.pets ? 'yes' : 'no'}`,
    p.aboutText?.trim() ? `About them, in their words: ${p.aboutText.trim()}` : null,
  ];
  return facts.filter(Boolean).join('\n');
}

export function assistPrompt(mode: AssistMode, text: string, language: AssistLanguage, profile: MessageProfile): string {
  const lang = ASSIST_LANGUAGES[language];
  if (mode === 'correct') {
    return [
      `Correct the spelling, grammar and punctuation of this message and make it read naturally in ${lang}.`,
      `If it is written in another language, translate it into ${lang}.`,
      'Keep the meaning, the tone, the structure and the length; change as little as needed. Keep line breaks.',
      '',
      '<message>',
      text.trim(),
      '</message>',
    ].join('\n');
  }
  return [
    `Write a polite, warm application message in ${lang} for a rental flat, from the person's notes below.`,
    'The notes say what they want to say; they may be in any language and may be rough.',
    `Use formal address${language === 'de' ? ' (Sie)' : ''}. Start with a greeting suitable for an unknown landlord,`,
    'mention their interest in "{title}" in {town} once, include what the notes ask for, ask for a viewing, and sign',
    'with their name if it is known. At most 1,100 characters. Use the profile facts only where they fit the notes.',
    '',
    '<notes>',
    text.trim(),
    '</notes>',
    '',
    '<profile>',
    profileFacts(profile),
    '</profile>',
  ].join('\n');
}
