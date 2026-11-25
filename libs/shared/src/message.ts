/**
 * F4.1: the German application message, written from the owner's profile and the listing with a fixed
 * template. No AI needed (owner's decision, 2026-11-19: Claude is optional); the owner can edit every
 * message before it is sent. Never contains links to documents: they are attached or sent on request.
 */

/** Portal contact forms cut longer messages; keep a margin under the shortest limit we know. */
export const MAX_MESSAGE_CHARS = 1200;
/** F4.7: the own message may be longer while it is written; the editor warns above `MAX_MESSAGE_CHARS`. */
export const MAX_OWN_MESSAGE_CHARS = 3000;

export interface MessageProfile {
  displayName: string | null;
  householdSize: number | null;
  occupation: string | null;
  netIncomeEur: number | null;
  /** YYYY-MM-DD */
  moveInDate: string | null;
  pets: boolean;
  smoker: boolean;
  aboutText: string | null;
  /** F4.7: the owner's own message (Profile page). When set, it replaces the template. */
  ownMessage?: string | null;
  members: { fullName: string; role: string }[];
}

export interface MessageListing {
  title: string;
  city: string | null;
  /** private | commercial */
  landlordType: string | null;
}

/** Document kinds (Profile page) as they are named in the message. `other` is not listed. */
export const DOCUMENT_NAMES_DE: Record<string, string> = {
  self_disclosure: 'Mieterselbstauskunft',
  income: 'Einkommensnachweise',
  schufa: 'SCHUFA-Auskunft',
  id: 'Ausweiskopie',
  cv: 'Lebenslauf',
};

const ORDER = Object.keys(DOCUMENT_NAMES_DE);

const euro = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;

function germanDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** "A", "A und B", "A, B und C" */
function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} und ${items.at(-1)}`;
}

function household(p: MessageProfile): string | null {
  const size = p.householdSize ?? (p.members.length > 0 ? p.members.length : null);
  if (size === null) return null;
  if (size === 1) return 'Ich ziehe allein ein.';
  const others = p.members.filter((m) => m.fullName.trim() && m.fullName.trim() !== p.displayName?.trim());
  const withWhom = others.length > 0 ? ` (${list(others.map((m) => (m.role.trim() ? `${m.fullName} – ${m.role}` : m.fullName)))})` : '';
  return `Wir sind ein ${size}-Personen-Haushalt${withWhom}.`;
}

function lifestyle(p: MessageProfile): string {
  if (!p.smoker && !p.pets) return 'Im Haushalt wird nicht geraucht, und wir haben keine Haustiere.';
  if (!p.smoker) return 'Im Haushalt wird nicht geraucht.';
  if (!p.pets) return 'Haustiere haben wir keine.';
  return '';
}

/**
 * Writes the message. `documentKinds` are the kinds of the documents chosen for this application; they are
 * named ("liegen vor und sende ich Ihnen gern zu"), never linked. The owner's own text is shortened first
 * when the message would exceed `MAX_MESSAGE_CHARS`.
 */
export function writeApplicationMessage(
  profile: MessageProfile,
  listing: MessageListing,
  documentKinds: string[] = [],
): string {
  const name = profile.displayName?.trim() || null;
  const greeting = listing.landlordType === 'private' ? 'Guten Tag,' : 'Sehr geehrte Damen und Herren,';
  const where = listing.city?.trim() ? ` in ${listing.city.trim()}` : '';
  const intro =
    `mit großem Interesse habe ich Ihre Anzeige „${listing.title.trim()}“${where} gelesen ` +
    'und bewerbe mich gern um die Wohnung.';

  const facts = [
    name ? `Mein Name ist ${name}.` : null,
    household(profile),
    profile.occupation?.trim() ? `Beruflich bin ich als ${profile.occupation.trim()} tätig.` : null,
    profile.netIncomeEur ? `Das monatliche Nettoeinkommen des Haushalts beträgt rund ${euro(profile.netIncomeEur)}.` : null,
    profile.moveInDate ? `Ein Einzug wäre ab dem ${germanDate(profile.moveInDate)} möglich.` : 'Beim Einzugstermin bin ich flexibel.',
    lifestyle(profile) || null,
  ]
    .filter(Boolean)
    .join(' ');

  const docs = [...new Set(documentKinds)]
    .filter((k) => k in DOCUMENT_NAMES_DE)
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .map((k) => DOCUMENT_NAMES_DE[k]!);
  const documents =
    docs.length > 0
      ? `Folgende Unterlagen liegen bereit und sende ich Ihnen gern zu: ${list(docs)}.`
      : 'Die üblichen Unterlagen (Selbstauskunft, Einkommensnachweise, SCHUFA) reiche ich gern nach.';
  const closing = 'Über eine Einladung zu einer Besichtigung würde ich mich sehr freuen.';
  const signature = `Mit freundlichen Grüßen${name ? `\n${name}` : ''}`;

  const build = (about: string) =>
    [greeting, intro, facts, about, documents, closing, signature].filter((part) => part.trim()).join('\n\n');

  const about = profile.aboutText?.trim() ?? '';
  const full = build(about);
  if (full.length <= MAX_MESSAGE_CHARS) return full;

  // Too long: shorten the owner's own text at a word boundary, then (if still too long) drop it.
  const room = MAX_MESSAGE_CHARS - build('').length - 2 - 1; // the paragraph break and the ellipsis
  if (room > 40) {
    const cut = about.slice(0, room);
    const shortened = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trimEnd()}…`;
    return build(shortened);
  }
  return build('').slice(0, MAX_MESSAGE_CHARS);
}

/** Placeholders the owner can put in their own message (F4.7); filled per flat. */
export const OWN_MESSAGE_PLACEHOLDERS = ['{title}', '{town}'] as const;

/** F4.7: the owner's own message with `{title}` and `{town}` filled in for this flat. */
export function fillOwnMessage(text: string, listing: MessageListing): string {
  const town = listing.city?.trim() ?? '';
  return text
    .replaceAll('{title}', listing.title.trim())
    .replaceAll('{town}', town)
    // A placeholder left empty (no town known) must not leave "in ," or a double space behind.
    .replace(/ +([,.!?])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * The message a new application starts with: the owner's own message when the profile has one (F4.7),
 * otherwise the template (`writeApplicationMessage`).
 */
export function startingMessage(profile: MessageProfile, listing: MessageListing, documentKinds: string[] = []): string {
  const own = profile.ownMessage?.trim();
  return own ? fillOwnMessage(own, listing) : writeApplicationMessage(profile, listing, documentKinds);
}
