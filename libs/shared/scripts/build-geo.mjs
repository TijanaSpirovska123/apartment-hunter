// F1.7: builds the place data in libs/shared/data from downloaded raw files. Run by hand when the sources change:
//
//   node libs/shared/scripts/build-geo.mjs <raw-dir>
//
// <raw-dir> holds:
//   DE.txt              GeoNames postcodes, https://download.geonames.org/export/zip/DE.zip (CC BY 4.0)
//   wg-lists.xml        gunzipped https://www.wg-gesucht.de/sitemaps/offer_list_views/offer_lists_DE.xml.gz
//   ism-districts.xml   https://www.immosuchmaschine.de/sitemap_district.xml
//   om-lists.txt        F2.10: every `<loc>` of https://www.ohne-makler.net/sitemap-immobilien-search.xml?p=1…20
//                       that contains /immobilien/wohnung-mieten/, one per line
//
// Writes de-places.json (postcode → place, district, coordinates), wg-cities.json (WG-Gesucht towns with their
// id and coordinates), ism-districts.json (district name in the postcode data → immosuchmaschine.de slug) and
// om-towns.json (ohne-makler.net town pages with coordinates). DE.txt is needed; the other outputs are only
// rebuilt when their raw file is there.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const raw = process.argv[2];
if (!raw) {
  console.error('Usage: node libs/shared/scripts/build-geo.mjs <raw-dir>');
  process.exit(1);
}
const out = new URL('../data/', import.meta.url);

export function slug(text) {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const round = (n) => Math.round(n * 10_000) / 10_000;

// ── Postcodes ──
const INSTITUTION =
  /\b(AG|GmbH|KG|e\.V\.|Deutsche|Agentur|Finanzamt|Amtsgericht|Landgericht|Oberlandesgericht|Verwaltung|Stadtverwaltung|Kreisverwaltung|Gemeindeverwaltung|AOK|Sparkasse|Landratsamt|Bank|Versicherung|Krankenkasse|Gesundheitskasse|Rentenversicherung|Universität|Hochschule|Klinikum|Ministerium|Polizei|Rathaus|Postfach|Niederlassung|IHK|Kammer|Stadt|Bundes\w*|Landes\w*)\b/;
const rows = readFileSync(join(raw, 'DE.txt'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split('\t'))
  .map((c) => ({ zip: c[1], place: c[2], state: c[4], district: c[7], lat: Number(c[9]), lng: Number(c[10]), accuracy: c[11]?.trim() }))
  .filter((r) => /^\d{5}$/.test(r.zip) && Number.isFinite(r.lat) && Number.isFinite(r.lng))
  // Postcodes of a single company or office ("Deutsche Post AG …", "Stadtverwaltung …"): not a place to live.
  .filter((r) => r.accuracy || !INSTITUTION.test(r.place));

const districts = [...new Set(rows.map((r) => r.district))].sort();
const districtIndex = new Map(districts.map((d, i) => [d, i]));
writeFileSync(
  new URL('de-places.json', out),
  JSON.stringify({
    source: 'GeoNames postal codes DE (CC BY 4.0), https://download.geonames.org/export/zip/',
    districts,
    // [zip, place, district index, lat, lng]
    places: rows.map((r) => [r.zip, r.place, districtIndex.get(r.district), round(r.lat), round(r.lng)]),
  }),
);

// Centre of every place name (mean of its postcodes); the biggest one wins when a name repeats (Neustadt …).
const byName = new Map();
for (const r of rows) {
  const key = slug(r.place);
  const list = byName.get(key) ?? [];
  list.push(r);
  byName.set(key, list);
}
function centre(key) {
  const list = byName.get(key);
  if (!list) return null;
  // Group by district, keep the district with the most postcodes.
  const groups = new Map();
  for (const r of list) groups.set(r.district, [...(groups.get(r.district) ?? []), r]);
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  return { lat: round(best.reduce((s, r) => s + r.lat, 0) / best.length), lng: round(best.reduce((s, r) => s + r.lng, 0) / best.length) };
}

// ── WG-Gesucht towns ──
if (existsSync(join(raw, 'wg-lists.xml'))) {
const wgLocs = [...readFileSync(join(raw, 'wg-lists.xml'), 'utf8').matchAll(/\/wohnungen-in-([^/<]+?)\.(\d+)\.2\.1\.0\.html/g)];
const wg = [];
const wgMissing = [];
for (const [, name, id] of new Map(wgLocs.map((m) => [m[2], m])).values()) {
  const label = name.replace(/-/g, ' ');
  // "Bad-Homburg-v-d--Hoehe": abbreviated suffixes; fall back to the longest place name the start matches.
  const head = slug(name.split('--')[0]);
  const c =
    centre(slug(name)) ??
    centre(head) ??
    centre([...byName.keys()].filter((k) => k.startsWith(`${head}-`)).sort((a, b) => a.length - b.length)[0]) ??
    centre(slug(name.split('-')[0]));
  if (c) wg.push([label, Number(id), c.lat, c.lng]);
  else wgMissing.push(name);
}
writeFileSync(
  new URL('wg-cities.json', out),
  JSON.stringify({ source: 'https://www.wg-gesucht.de/sitemaps/offer_list_views/offer_lists_DE.xml.gz', cities: wg }),
);

console.log(`wg-gesucht: ${wg.length} towns, ${wgMissing.length} without coordinates: ${wgMissing.slice(0, 15).join(', ')}`);
}

// ── immosuchmaschine.de districts ──
if (existsSync(join(raw, 'ism-districts.xml'))) {
const ismSlugs = new Set(
  [...readFileSync(join(raw, 'ism-districts.xml'), 'utf8').matchAll(/\/k\/([^/<]+)\/wohnung-mieten</g)].map((m) => m[1]),
);
const ism = {};
const ismMissing = [];
for (const d of districts) {
  const city = d.match(/^(Berlin|Hamburg)\b/)?.[1];
  if (city) {
    // The postcode data has the city as one district; the site splits it into boroughs: all of them.
    ism[d] = [...ismSlugs].filter((s) => s.startsWith(`${slug(city)}-`)).sort();
    continue;
  }
  const landkreis = /^(Landkreis|Kreis)\b/.test(d);
  const name = d
    .replace(/^(Landkreis|Kreisfreie Stadt|Landeshauptstadt|Stadtkreis|Kreis|Regionalverband|Region|Städteregion|Eifelkreis)\s+/, '')
    .replace(/,.*$/, '')
    .replace(/\s*\(.*\)$/, '');
  const base = name === 'Nuremberg' ? 'nuernberg' : slug(name);
  const candidates = landkreis ? [`${base}-landkreis`, base] : [base, `${base}-stadt`];
  if (/^Region\b/.test(d)) candidates.unshift(`region-${base}`);
  if (/^Regionalverband\b/.test(d)) candidates.unshift(`regionalverband-${base}`);
  if (/^Städteregion\b/.test(d)) candidates.unshift(`staedteregion-${base}`);
  // "Halle" → "halle-an-der-saale", "Lindau" → "lindau-bodensee": the only slug that starts with the name.
  const prefixed = [...ismSlugs].filter((s) => s.startsWith(`${base}-`) && !s.endsWith('-landkreis'));
  const found = candidates.find((s) => ismSlugs.has(s)) ?? (prefixed.length === 1 ? prefixed[0] : undefined);
  if (found) ism[d] = [found];
  else ismMissing.push(d);
}
writeFileSync(
  new URL('ism-districts.json', out),
  JSON.stringify({ source: 'https://www.immosuchmaschine.de/sitemap_district.xml', districts: ism }),
);

console.log(`immosuchmaschine: ${Object.keys(ism).length} districts mapped, ${ismMissing.length} not: ${ismMissing.slice(0, 15).join(' | ')}`);
}

// ── ohne-makler.net towns (F2.10) ──
if (existsSync(join(raw, 'om-lists.txt'))) {
  // The site's slugs drop umlaut dots ("munchen", "baden-wurttemberg") and short words ("frankfurt-main").
  const FILLER = new Set(['a', 'am', 'an', 'b', 'bei', 'd', 'dem', 'den', 'der', 'die', 'i', 'im', 'in', 'ob', 'unter', 'v', 'vor']);
  const omSlug = (text) =>
    text
      .toLowerCase()
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !FILLER.has(w))
      .join('-');
  // GeoNames names the states in English ("Saxony"); the site uses the German names.
  const STATES = {
    BW: 'baden-wurttemberg', BY: 'bayern', BE: 'berlin', BB: 'brandenburg', HB: 'bremen', HH: 'hamburg', HE: 'hessen',
    MV: 'mecklenburg-vorpommern', NI: 'niedersachsen', NW: 'nordrhein-westfalen', RP: 'rheinland-pfalz', SL: 'saarland',
    SN: 'sachsen', ST: 'sachsen-anhalt', SH: 'schleswig-holstein', TH: 'thuringen',
  };
  const byStateTown = new Map();
  for (const r of rows) {
    const key = `${STATES[r.state]}/${omSlug(r.place)}`;
    byStateTown.set(key, [...(byStateTown.get(key) ?? []), r]);
  }
  const omCentre = (list) => {
    const groups = new Map();
    for (const r of list) groups.set(r.district, [...(groups.get(r.district) ?? []), r]);
    const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
    return [round(best.reduce((s, r) => s + r.lat, 0) / best.length), round(best.reduce((s, r) => s + r.lng, 0) / best.length)];
  };
  const paths = [
    ...new Set(
      [...readFileSync(join(raw, 'om-lists.txt'), 'utf8').matchAll(/\/immobilien\/wohnung-mieten\/([a-z0-9-]+\/[a-z0-9-]+)\//g)].map(
        (m) => m[1],
      ),
    ),
  ].sort();
  const om = [];
  const omMissing = [];
  // Districts ("freiburg-breisgau-herdern" under "freiburg-breisgau", "kreis-…") are left out: the site ignores the
  // radius on them, and they would take the town's coordinates.
  // A page under another page's name is a district of that town ("stuttgart-feuerbach") when both lie in the same
  // Kreis; otherwise it is a town of its own ("wangen-allgau" next to "wangen").
  const rowsOf = (path) => {
    const [state, town] = path.split('/');
    return byStateTown.get(`${state}/${omSlug(town)}`);
  };
  const isPart = (path) => {
    if (/\/kreis-/.test(path)) return true;
    const own = rowsOf(path);
    return paths.some((other) => {
      if (other === path || !path.startsWith(`${other}-`)) return false;
      if (!own) return true;
      const parent = new Set((rowsOf(other) ?? []).map((r) => r.district));
      return own.some((r) => parent.has(r.district));
    });
  };
  for (const path of paths.filter((p) => !isPart(p))) {
    const [state, town] = path.split('/');
    const key = `${state}/${omSlug(town)}`;
    // "halle-saale" → "halle": fall back to the longest place name the start matches, then the first word.
    const list =
      byStateTown.get(key) ??
      [...byStateTown.keys()]
        .filter((k) => k.startsWith(`${key}-`))
        .sort((a, b) => a.length - b.length)
        .map((k) => byStateTown.get(k))[0] ??
      [...byStateTown.keys()]
        .filter((k) => key.startsWith(`${k}-`))
        .sort((a, b) => b.length - a.length)
        .map((k) => byStateTown.get(k))[0];
    if (list) om.push([path, ...omCentre(list)]);
    else omMissing.push(path);
  }
  writeFileSync(
    new URL('om-towns.json', out),
    JSON.stringify({ source: 'https://www.ohne-makler.net/sitemap-immobilien-search.xml', towns: om }),
  );
  console.log(`ohne-makler: ${om.length} towns placed, ${omMissing.length} not: ${omMissing.slice(0, 15).join(', ')}`);
}

console.log(`postcodes: ${rows.length}, districts: ${districts.length}`);
