// Builds compact, quality-gated, phone-friendly fact packs for Pop Culture and Classic
// from the cached Wikidata SPARQL dumps in scripts/data/wikidata/{pop,classic}/.
// Usage: npx tsx scripts/build-generated-packs.ts
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  type CompactPack,
  type FactTuple,
  type FactType,
  type PackManifest,
  type PackManifestEntry,
  type PackTopic,
  factMetaOf,
  isCleanAnswer,
  isCleanLabel,
  pickPackDistractors,
  renderFactClue,
  validateGeneratedClue,
} from '../game/generatedPacks';
import { normalizeAnswer, sanitizeAnswerChoice } from '../triviaEngine';

const WD_BASE = join(process.cwd(), 'scripts', 'data', 'wikidata');
const OUT_BASE = join(process.cwd(), 'public', 'questions', 'packs');

interface RawCandidate {
  qid: string;
  type: FactType;
  subject: string;
  answer: string;
  ctx: string;
  sitelinks: number;
  facet: string;
}

function readWd(mode: 'pop' | 'classic', file: string): Record<string, string>[] {
  const p = join(WD_BASE, mode, file);
  if (!existsSync(p)) return [];
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return [];
  }
}

function parseYear(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/^-?(\d{3,4})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  if (raw.startsWith('-') || y < 1000 || y > 2025) return null;
  return y;
}

function decadeFacet(y: number): string {
  if (y < 1950) return 'Classic Era';
  if (y < 1960) return "'50s";
  if (y < 1970) return "'60s";
  if (y < 1980) return "'70s";
  if (y < 1990) return "'80s";
  if (y < 2000) return "'90s";
  if (y < 2010) return '2000s';
  if (y < 2020) return '2010s';
  return '2020s';
}

function centuryFacet(y: number): string {
  if (y < 1600) return 'Early History';
  if (y < 1800) return '17th & 18th Century';
  if (y < 1900) return '19th Century';
  if (y < 1950) return 'Early 20th Century';
  if (y < 2000) return 'Late 20th Century';
  return '21st Century';
}

function capFirst(s: string): string {
  if (!s) return s;
  return s[0].toUpperCase() + s.slice(1);
}

/** Looks like a real person's name (at least 2 capitalized words, no numbers/corp words). */
const BAD_PLACE_RE = /\b(hospital|medical|clinic|center|centre|county|district|subdistrict|region|arrondissement|borough|ward|parish|township|prefecture|province|oblast|colony|empire|kingdom|duchy|sultanate|dynasty|statelessness|soviet|prussia|bavaria|cisleithania)\b/i;

function isCleanPlace(s: string): boolean {
  return isCleanLabel(s, 42) && !BAD_PLACE_RE.test(s) && !/^\d/.test(s);
}

const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function looksLikePerson(s: string): boolean {
  if (!isCleanLabel(s, 48)) return false;
  if (/\d/.test(s)) return false;
  if (/\b(inc|corp|ltd|llc|company|city|university|state|bank|ministry|government|republic|kingdom|church|party)\b/i.test(s)) return false;
  const parts = s.trim().split(/\s+/);
  return parts.length >= 2 && parts.length <= 4 && /^[A-Z]/.test(parts[0]) && /^[A-Z]/.test(parts[parts.length - 1]);
}

/** Group raw rows by item QID to detect multi-valued properties and keep only 1-to-1 unambiguous facts. */
function groupByItem(rows: Record<string, string>[], valueField: string): Map<string, { rows: Record<string, string>[]; values: Set<string> }> {
  const map = new Map<string, { rows: Record<string, string>[]; values: Set<string> }>();
  for (const r of rows) {
    const qid = r.item;
    const val = (r[valueField] ?? '').trim();
    if (!qid || !val) continue;
    let g = map.get(qid);
    if (!g) {
      g = { rows: [], values: new Set() };
      map.set(qid, g);
    }
    g.rows.push(r);
    g.values.add(val);
  }
  return map;
}

// ===========================================================================
// POP CULTURE CANDIDATE EXTRACTION
// ===========================================================================

function extractPopCandidates(): RawCandidate[] {
  const out: RawCandidate[] = [];

  // 1. Films (films.json + films_extra.json)
  const filmRows = [...readWd('pop', 'films.json'), ...readWd('pop', 'films_extra.json')];
  const filmsByItem = groupByItem(filmRows, 'dirLabel');
  const dirYearCount = new Map<string, number>();
  const cleanFilms: { qid: string; title: string; dir: string; year: number; sl: number }[] = [];

  for (const [qid, g] of filmsByItem) {
    if (g.values.size !== 1) continue; // skip multi-director films to avoid ambiguity
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const dir = (r.dirLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1920 || !isCleanLabel(title, 56) || !looksLikePerson(dir)) continue;
    cleanFilms.push({ qid, title, dir, year, sl });
    const dyKey = `${dir.toLowerCase()}|${year}`;
    dirYearCount.set(dyKey, (dirYearCount.get(dyKey) ?? 0) + 1);
  }

  for (const f of cleanFilms) {
    const dec = decadeFacet(f.year);
    out.push({ qid: f.qid, type: 'pop_film_dir', subject: f.title, answer: f.dir, ctx: String(f.year), sitelinks: f.sl, facet: dec });
    if (dirYearCount.get(`${f.dir.toLowerCase()}|${f.year}`) === 1) {
      out.push({ qid: f.qid, type: 'pop_film_title', subject: f.dir, answer: f.title, ctx: String(f.year), sitelinks: f.sl, facet: dec });
    }
    if (f.sl >= 16) {
      out.push({ qid: f.qid, type: 'pop_film_year', subject: f.title, answer: String(f.year), ctx: f.dir, sitelinks: f.sl, facet: dec });
    }
  }

  // 2. TV Networks
  const tvNetMap = groupByItem(readWd('pop', 'tv_net.json'), 'netLabel');
  for (const [qid, g] of tvNetMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const net = (r.netLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1950 || !isCleanLabel(title, 56) || !isCleanLabel(net, 44)) continue;
    const dec = decadeFacet(year);
    out.push({ qid, type: 'pop_tv_net', subject: title, answer: net, ctx: String(year), sitelinks: sl, facet: dec });
    if (sl >= 16) {
      out.push({ qid, type: 'pop_tv_year', subject: title, answer: String(year), ctx: net, sitelinks: sl, facet: dec });
    }
  }

  // 3. TV Creators
  const tvCrMap = groupByItem(readWd('pop', 'tv_creator.json'), 'creatorLabel');
  const crYearCount = new Map<string, number>();
  const cleanTvCr: { qid: string; title: string; cr: string; year: number; sl: number }[] = [];
  for (const [qid, g] of tvCrMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const cr = (r.creatorLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1950 || !isCleanLabel(title, 56) || !looksLikePerson(cr)) continue;
    cleanTvCr.push({ qid, title, cr, year, sl });
    const k = `${cr.toLowerCase()}|${year}`;
    crYearCount.set(k, (crYearCount.get(k) ?? 0) + 1);
  }
  for (const t of cleanTvCr) {
    const dec = decadeFacet(t.year);
    out.push({ qid: t.qid, type: 'pop_tv_creator', subject: t.title, answer: t.cr, ctx: String(t.year), sitelinks: t.sl, facet: dec });
    if (crYearCount.get(`${t.cr.toLowerCase()}|${t.year}`) === 1) {
      out.push({ qid: t.qid, type: 'pop_tv_title', subject: t.cr, answer: t.title, ctx: String(t.year), sitelinks: t.sl, facet: dec });
    }
  }

  // 4. Albums
  const albMap = groupByItem(readWd('pop', 'albums.json'), 'artLabel');
  const albArtYear = new Map<string, number>();
  const cleanAlbs: { qid: string; title: string; art: string; year: number; sl: number }[] = [];
  for (const [qid, g] of albMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const art = (r.artLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1955 || !isCleanLabel(title, 56) || !isCleanLabel(art, 48)) continue;
    if (normalizeAnswer(title) === normalizeAnswer(art)) continue; // skip self-titled albums!
    cleanAlbs.push({ qid, title, art, year, sl });
    const k = `${art.toLowerCase()}|${year}`;
    albArtYear.set(k, (albArtYear.get(k) ?? 0) + 1);
  }
  for (const a of cleanAlbs) {
    const dec = decadeFacet(a.year);
    out.push({ qid: a.qid, type: 'pop_album_art', subject: a.title, answer: a.art, ctx: String(a.year), sitelinks: a.sl, facet: dec });
    if (albArtYear.get(`${a.art.toLowerCase()}|${a.year}`) === 1) {
      out.push({ qid: a.qid, type: 'pop_album_title', subject: a.art, answer: a.title, ctx: String(a.year), sitelinks: a.sl, facet: dec });
    }
    if (a.sl >= 15) {
      out.push({ qid: a.qid, type: 'pop_album_year', subject: a.title, answer: String(a.year), ctx: a.art, sitelinks: a.sl, facet: dec });
    }
  }

  // 5. Songs
  const songMap = groupByItem(readWd('pop', 'songs.json'), 'artLabel');
  const songArtYear = new Map<string, number>();
  const cleanSongs: { qid: string; title: string; art: string; year: number; sl: number }[] = [];
  for (const [qid, g] of songMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const art = (r.artLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1950 || !isCleanLabel(title, 56) || !isCleanLabel(art, 48)) continue;
    cleanSongs.push({ qid, title, art, year, sl });
    const k = `${art.toLowerCase()}|${year}`;
    songArtYear.set(k, (songArtYear.get(k) ?? 0) + 1);
  }
  for (const s of cleanSongs) {
    const dec = decadeFacet(s.year);
    out.push({ qid: s.qid, type: 'pop_song_art', subject: s.title, answer: s.art, ctx: String(s.year), sitelinks: s.sl, facet: dec });
    if (songArtYear.get(`${s.art.toLowerCase()}|${s.year}`) === 1) {
      out.push({ qid: s.qid, type: 'pop_song_title', subject: s.art, answer: s.title, ctx: String(s.year), sitelinks: s.sl, facet: dec });
    }
    if (s.sl >= 15) {
      out.push({ qid: s.qid, type: 'pop_song_year', subject: s.title, answer: String(s.year), ctx: s.art, sitelinks: s.sl, facet: dec });
    }
  }

  // 6. Video Games (developers + publishers)
  const gameMap = groupByItem(readWd('pop', 'games.json'), 'devLabel');
  const devYearCount = new Map<string, number>();
  const cleanGames: { qid: string; title: string; dev: string; year: number; sl: number }[] = [];
  for (const [qid, g] of gameMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const dev = (r.devLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1975 || !isCleanLabel(title, 56) || !isCleanLabel(dev, 48)) continue;
    cleanGames.push({ qid, title, dev, year, sl });
    const k = `${dev.toLowerCase()}|${year}`;
    devYearCount.set(k, (devYearCount.get(k) ?? 0) + 1);
  }
  for (const g of cleanGames) {
    const dec = decadeFacet(g.year);
    out.push({ qid: g.qid, type: 'pop_game_dev', subject: g.title, answer: g.dev, ctx: String(g.year), sitelinks: g.sl, facet: dec });
    if (devYearCount.get(`${g.dev.toLowerCase()}|${g.year}`) === 1) {
      out.push({ qid: g.qid, type: 'pop_game_title', subject: g.dev, answer: g.title, ctx: String(g.year), sitelinks: g.sl, facet: dec });
    }
    if (g.sl >= 16) {
      out.push({ qid: g.qid, type: 'pop_game_year', subject: g.title, answer: String(g.year), ctx: g.dev, sitelinks: g.sl, facet: dec });
    }
  }

  const gpubMap = groupByItem(readWd('pop', 'games_pub.json'), 'pubLabel');
  for (const [qid, g] of gpubMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const pub = (r.pubLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1975 || !isCleanLabel(title, 56) || !isCleanLabel(pub, 48)) continue;
    out.push({ qid, type: 'pop_game_pub', subject: title, answer: pub, ctx: String(year), sitelinks: sl, facet: decadeFacet(year) });
  }

  // 7. Bands
  const bandMap = groupByItem(readWd('pop', 'bands.json'), 'origLabel');
  for (const [qid, g] of bandMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const orig = (r.origLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1950 || !isCleanLabel(title, 48) || !isCleanPlace(orig)) continue;
    out.push({ qid, type: 'pop_band_orig', subject: title, answer: orig, ctx: String(year), sitelinks: sl, facet: decadeFacet(year) });
    if (sl >= 22) {
      out.push({ qid, type: 'pop_band_year', subject: title, answer: String(year), ctx: orig, sitelinks: sl, facet: decadeFacet(year) });
    }
  }

  // 8. Celebrities (stage names & birthplaces)
  const seenStage = new Set<string>();
  const seenBirth = new Set<string>();
  for (const r of readWd('pop', 'celebs.json')) {
    const qid = r.item;
    const name = (r.itemLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!qid || !isCleanLabel(name, 44)) continue;
    if (r.birthName && !seenStage.has(qid)) {
      const bn = r.birthName.trim();
      if (isCleanLabel(bn, 54) && normalizeAnswer(bn) !== normalizeAnswer(name)) {
        // Must genuinely be a stage name (no 4+ letter word shared between birth name and stage name)
        const nWords = stripAccents(name).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length >= 4);
        const bFlat = stripAccents(bn).replace(/[^a-z0-9]+/g, ' ');
        const sharesWord = nWords.some((w) => ` ${bFlat} `.includes(` ${w} `));
        if (!sharesWord && normalizeAnswer(bn) !== normalizeAnswer(name)) {
          seenStage.add(qid);
          out.push({ qid, type: 'pop_celeb_stage', subject: bn, answer: name, ctx: '', sitelinks: sl, facet: 'All' });
        }
      }
    }
    if (r.bpLabel && r.dob && !seenBirth.has(qid)) {
      const bp = r.bpLabel.trim();
      const y = parseYear(r.dob);
      if (y && y >= 1900 && y <= 2010 && isCleanPlace(bp) && looksLikePerson(name)) {
        seenBirth.add(qid);
        out.push({ qid, type: 'pop_celeb_birth', subject: name, answer: bp, ctx: String(y), sitelinks: sl, facet: decadeFacet(y) });
      }
    }
  }

  // 9. Fandom (characters & comics/manga)
  const fandomRows = readWd('pop', 'fandom.json');
  // Skip pop_fandom_char: Wikidata P1441 mixes main franchises with crossover video games.
  const comicMap = groupByItem(fandomRows.filter((r) => r.authLabel), 'authLabel');
  for (const [qid, g] of comicMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const auth = (r.authLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(title, 54) || !looksLikePerson(auth)) continue;
    out.push({ qid, type: 'pop_fandom_comic', subject: title, answer: auth, ctx: '', sitelinks: sl, facet: 'All' });
  }

  // 10. Brands & Tech
  const brandRows = readWd('pop', 'brands_tech.json');
  const fMap = groupByItem(brandRows.filter((r) => r.founderLabel), 'founderLabel');
  for (const [qid, g] of fMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const fnd = (r.founderLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || y < 1850 || !isCleanLabel(name, 48) || !looksLikePerson(fnd)) continue;
    out.push({ qid, type: 'pop_brand_founder', subject: name, answer: fnd, ctx: String(y), sitelinks: sl, facet: decadeFacet(y) });
  }
  const hqMap = groupByItem(brandRows.filter((r) => r.hqLabel), 'hqLabel');
  for (const [qid, g] of hqMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const hq = (r.hqLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || y < 1850 || !isCleanLabel(name, 48) || !isCleanPlace(hq)) continue;
    out.push({ qid, type: 'pop_brand_hq', subject: name, answer: hq, ctx: String(y), sitelinks: sl, facet: 'All' });
    if (sl >= 35) {
      out.push({ qid, type: 'pop_brand_year', subject: name, answer: String(y), ctx: hq, sitelinks: sl, facet: 'All' });
    }
  }

  // 11. Entertainment Awards (only unique award+year winners!)
  const awardRows = readWd('pop', 'awards.json');
  const awYearCount = new Map<string, number>();
  const cleanAw: { qid: string; winner: string; award: string; year: number; sl: number }[] = [];
  for (const r of awardRows) {
    const qid = r.item;
    const winner = (r.itemLabel ?? '').trim();
    const award = (r.awardLabel ?? '').trim();
    const year = parseYear(r.pt);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!qid || !year || year < 1929 || !isCleanLabel(winner, 50) || !isCleanLabel(award, 58)) continue;
    cleanAw.push({ qid, winner, award, year, sl });
    const k = `${award.toLowerCase()}|${year}`;
    awYearCount.set(k, (awYearCount.get(k) ?? 0) + 1);
  }
  const PERSON_AWARDS = /Best (Director|Actor|Actress|Supporting Actor|Supporting Actress)/i;
  for (const a of cleanAw) {
    if (!PERSON_AWARDS.test(a.award) || !looksLikePerson(a.winner)) continue;
    if (awYearCount.get(`${a.award.toLowerCase()}|${a.year}`) !== 1) continue;
    out.push({ qid: `${a.qid}_${a.year}`, type: 'pop_award_winner', subject: a.award, answer: a.winner, ctx: String(a.year), sitelinks: a.sl, facet: 'Oscar' });
  }

  return out;
}

// ===========================================================================
// CLASSIC CANDIDATE EXTRACTION
// ===========================================================================

function extractClassicCandidates(): RawCandidate[] {
  const out: RawCandidate[] = [];

  // 1. Geography
  const boostRows = readWd('classic', 'classic_boost.json');
  const geoRows = [...readWd('classic', 'geography.json'), ...readWd('classic', 'geography_extra.json'), ...boostRows.filter((r) => r._tag === 'cities_more' || r._tag === 'us_cities_more')];

  // Build strict set of modern sovereign countries from the countries query
  const modernCountries = new Set<string>(['United States', 'United Kingdom', 'France', 'Germany', 'Italy', 'Spain', 'Japan', 'China', 'India', 'Brazil', 'Canada', 'Australia', 'Russia', 'Mexico', 'Netherlands']);
  for (const r of geoRows.filter((x) => x._tag === 'countries')) {
    const co = (r.itemLabel ?? '').trim().replace(/^Kingdom of the /, '');
    if (isCleanPlace(co)) modernCountries.add(co);
  }
  const isModernCountry = (co: string) => modernCountries.has(co);

  // Countries & Capitals
  const capMap = groupByItem(geoRows.filter((r) => r._tag === 'countries'), 'capLabel');
  for (const [qid, g] of capMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    let country = (r.itemLabel ?? '').trim().replace(/^Kingdom of the /, '');
    const cap = (r.capLabel ?? '').trim();
    const cont = (r.contLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(country, 44) || !isCleanLabel(cap, 44) || !isCleanLabel(cont, 30)) continue;
    if (normalizeAnswer(country) === normalizeAnswer(cap)) continue; // e.g. Singapore, Monaco
    out.push({ qid, type: 'cls_country_cap', subject: country, answer: cap, ctx: cont, sitelinks: sl, facet: cont });
    out.push({ qid, type: 'cls_cap_country', subject: cap, answer: country, ctx: cont, sitelinks: sl, facet: cont });
  }

  // World Cities -> Country (only cities whose name is unique across countries!)
  const cityRows = geoRows.filter((r) => r._tag === 'sl_50plus' || r._tag === 'sl_28_50' || r._tag === 'big_cities' || r._tag === 'sl_18_28' || r._tag === 'sl_12_18' || r._tag === 'cities_more');
  const cityNameCountries = new Map<string, Set<string>>();
  for (const r of cityRows) {
    const nm = (r.itemLabel ?? '').trim().toLowerCase();
    const co = (r.countryLabel ?? '').trim();
    if (!nm || !co) continue;
    if (!cityNameCountries.has(nm)) cityNameCountries.set(nm, new Set());
    cityNameCountries.get(nm)!.add(co);
  }
  const cityMap = groupByItem(cityRows, 'countryLabel');
  for (const [qid, g] of cityMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const city = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanPlace(city) || !isModernCountry(co)) continue;
    if ((cityNameCountries.get(city.toLowerCase())?.size ?? 0) !== 1) continue;
    out.push({ qid, type: 'cls_city_country', subject: city, answer: co, ctx: '', sitelinks: sl, facet: 'All' });
  }

  // US Cities -> State
  const usCityRows = geoRows.filter((r) => r._tag === 'us_cities');
  const usCityNames = new Map<string, Set<string>>();
  for (const r of usCityRows) {
    const nm = (r.itemLabel ?? '').trim().toLowerCase();
    const st = (r.stateLabel ?? '').trim();
    if (!nm || !st) continue;
    if (!usCityNames.has(nm)) usCityNames.set(nm, new Set());
    usCityNames.get(nm)!.add(st);
  }
  const usCityMap = groupByItem(usCityRows, 'stateLabel');
  for (const [qid, g] of usCityMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const city = (r.itemLabel ?? '').trim();
    const st = (r.stateLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (sl < 40 || !isCleanPlace(city) || !isCleanLabel(st, 30)) continue;
    if ((usCityNames.get(city.toLowerCase())?.size ?? 0) !== 1) continue;
    out.push({ qid, type: 'cls_us_city_state', subject: city, answer: st, ctx: '', sitelinks: sl, facet: 'All' });
  }

  // Rivers -> Country (only single-country rivers!)
  const riverMap = groupByItem(geoRows.filter((r) => r._tag === 'rivers'), 'countryLabel');
  for (const [qid, g] of riverMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 48) || !isModernCountry(co)) continue;
    const label = /river/i.test(name) ? name : `${name} River`;
    out.push({ qid, type: 'cls_river_country', subject: label, answer: co, ctx: '', sitelinks: sl, facet: 'All' });
  }

  // Mountains, Lakes, Islands, Deserts, Volcanoes -> Country
  const landMap = groupByItem(geoRows.filter((r) => r._tag === 'mountains_lakes_islands'), 'countryLabel');
  for (const [qid, g] of landMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const t = (r.typeLabel ?? '').trim().toLowerCase();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 48) || !isModernCountry(co) || !isCleanLabel(t, 24)) continue;
    const facet = t === 'mountain' ? 'Mountains' : t === 'lake' ? 'Lakes' : t === 'island' ? 'Islands' : t === 'volcano' ? 'Volcanoes' : 'Landforms';
    out.push({ qid, type: 'cls_geo_country', subject: name, answer: co, ctx: t, sitelinks: sl, facet });
  }

  // Currencies
  const currMap = groupByItem(geoRows.filter((r) => r._tag === 'currencies'), 'currLabel');
  for (const [qid, g] of currMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const co = (r.itemLabel ?? '').trim();
    const curr = (r.currLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isModernCountry(co) || !isCleanLabel(curr, 44)) continue;
    out.push({ qid, type: 'cls_country_curr', subject: co, answer: curr, ctx: '', sitelinks: sl, facet: 'All' });
  }

  // 2. Literature
  const litMap = groupByItem(readWd('classic', 'literature.json'), 'authLabel');
  const authYearCount = new Map<string, number>();
  const cleanBooks: { qid: string; title: string; auth: string; year: number; sl: number }[] = [];
  for (const [qid, g] of litMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const auth = (r.authLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!year || year < 1400 || !isCleanLabel(title, 56) || !looksLikePerson(auth)) continue;
    cleanBooks.push({ qid, title, auth, year, sl });
    const k = `${auth.toLowerCase()}|${year}`;
    authYearCount.set(k, (authYearCount.get(k) ?? 0) + 1);
  }
  for (const b of cleanBooks) {
    const era = centuryFacet(b.year);
    out.push({ qid: b.qid, type: 'cls_book_auth', subject: b.title, answer: b.auth, ctx: String(b.year), sitelinks: b.sl, facet: era });
    if (authYearCount.get(`${b.auth.toLowerCase()}|${b.year}`) === 1) {
      out.push({ qid: b.qid, type: 'cls_book_title', subject: b.auth, answer: b.title, ctx: String(b.year), sitelinks: b.sl, facet: era });
    }
    if (b.sl >= 16) {
      out.push({ qid: b.qid, type: 'cls_book_year', subject: b.title, answer: String(b.year), ctx: b.auth, sitelinks: b.sl, facet: era });
    }
  }

  // 3. Arts & Architecture
  const artRows = [...readWd('classic', 'arts.json'), ...readWd('classic', 'arts_extra.json'), ...boostRows.filter((r) => r._tag === 'paintings_more')];
  const paintMap = groupByItem(artRows.filter((r) => r._tag === 'sl_25plus' || r._tag === 'sl_10_25' || r._tag === 'paintings_nodate' || r._tag === 'paintings_more'), 'crLabel');
  for (const [qid, g] of paintMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const cr = (r.crLabel ?? '').trim();
    const year = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(title, 56) || !looksLikePerson(cr)) continue;
    const era = year ? centuryFacet(year) : 'All';
    out.push({ qid, type: 'cls_paint_artist', subject: title, answer: cr, ctx: year ? String(year) : '', sitelinks: sl, facet: era });
    if (year && sl >= 14) {
      out.push({ qid, type: 'cls_paint_year', subject: title, answer: String(year), ctx: cr, sitelinks: sl, facet: era });
    }
  }
  const sculpMap = groupByItem(artRows.filter((r) => r._tag === 'sculptures'), 'crLabel');
  for (const [qid, g] of sculpMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const title = (r.itemLabel ?? '').trim();
    const cr = (r.crLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(title, 56) || !looksLikePerson(cr)) continue;
    out.push({ qid, type: 'cls_sculp_artist', subject: title, answer: cr, ctx: '', sitelinks: sl, facet: 'All' });
  }
  const movMap = groupByItem(artRows.filter((r) => r._tag === 'artists_movement'), 'movLabel');
  for (const [qid, g] of movMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const mov = (r.movLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!looksLikePerson(name) || !isCleanLabel(mov, 40) || !isCleanLabel(co, 40)) continue;
    out.push({ qid, type: 'cls_artist_mov', subject: name, answer: capFirst(mov), ctx: co, sitelinks: sl, facet: 'All' });
  }
  const archRows = artRows.filter((r) => r._tag === 'buildings_architects');
  const archMap = groupByItem(archRows, 'archLabel');
  for (const [qid, g] of archMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const arch = (r.archLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 56) || !looksLikePerson(arch) || !isModernCountry(co)) continue;
    out.push({ qid, type: 'cls_arch_who', subject: name, answer: arch, ctx: co, sitelinks: sl, facet: 'All' });
    out.push({ qid, type: 'cls_arch_country', subject: name, answer: co, ctx: arch, sitelinks: sl, facet: 'All' });
  }

  // 4. Science & Technology
  const sciRows = [...readWd('classic', 'science.json'), ...readWd('classic', 'science_extra.json')];
  const seenElem = new Set<string>();
  for (const r of sciRows.filter((x) => x._tag === 'elements')) {
    const qid = r.item;
    if (!qid || seenElem.has(qid)) continue;
    seenElem.add(qid);
    const name = capFirst((r.itemLabel ?? '').trim());
    const sym = (r.sym ?? '').trim();
    const num = Math.round(parseFloat(r.num ?? '0'));
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!num || num < 1 || num > 118 || !isCleanLabel(name, 30) || !/^[A-Z][a-z]?$/.test(sym)) continue;
    out.push({ qid, type: 'cls_elem_name', subject: sym, answer: name, ctx: String(num), sitelinks: sl, facet: 'All' });
    out.push({ qid, type: 'cls_elem_sym', subject: name, answer: sym, ctx: String(num), sitelinks: sl, facet: 'All' });
  }

  // Nobel Laureates
  const nobelRows = sciRows.filter((x) => x._tag === 'nobel');
  const nobelAwYear = new Map<string, number>();
  const cleanNobel: { qid: string; who: string; award: string; year: number; sl: number }[] = [];
  for (const r of nobelRows) {
    const qid = r.item;
    const who = (r.itemLabel ?? '').trim();
    const award = (r.awardLabel ?? '').trim();
    const year = parseYear(r.pt);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!qid || !year || year < 1901 || !looksLikePerson(who) || !isCleanLabel(award, 58)) continue;
    cleanNobel.push({ qid, who, award, year, sl });
    const k = `${award.toLowerCase()}|${year}`;
    nobelAwYear.set(k, (nobelAwYear.get(k) ?? 0) + 1);
  }
  for (const n of cleanNobel) {
    const facet = n.award.includes('Physics') ? 'Physics' : n.award.includes('Chemistry') ? 'Chemistry' : n.award.includes('Literature') ? 'Literature' : n.award.includes('Peace') ? 'Peace' : 'Medicine & Econ';
    if (nobelAwYear.get(`${n.award.toLowerCase()}|${n.year}`) === 1) {
      out.push({ qid: `${n.qid}_${n.year}`, type: 'cls_nobel_who', subject: n.award, answer: n.who, ctx: String(n.year), sitelinks: n.sl, facet });
    }
    out.push({ qid: `${n.qid}_${n.year}`, type: 'cls_nobel_year', subject: n.who, answer: String(n.year), ctx: n.award, sitelinks: n.sl, facet });
  }

  // Scientists -> Country
  const sciPeopleMap = groupByItem(sciRows.filter((x) => x._tag === 'scientists' || x._tag === 'scientists_more'), 'countryLabel');
  for (const [qid, g] of sciPeopleMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const y = parseYear(r.dob);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || !looksLikePerson(name) || !isModernCountry(co)) continue;
    out.push({ qid, type: 'cls_sci_country', subject: name, answer: co, ctx: String(y), sitelinks: sl, facet: centuryFacet(y) });
  }

  // Spacecraft
  const spaceMap = groupByItem(sciRows.filter((x) => x._tag === 'spacecraft'), 'opLabel');
  for (const [qid, g] of spaceMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const op = (r.opLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || y < 1957 || y > 2025 || !isCleanLabel(name, 48) || !isCleanLabel(op, 48)) continue;
    out.push({ qid, type: 'cls_space_op', subject: name, answer: op, ctx: String(y), sitelinks: sl, facet: 'All' });
  }

  // 5. History (World & US)
  const histRows = [...readWd('classic', 'history.json'), ...readWd('classic', 'history_extra.json'), ...boostRows.filter((r) => r._tag === 'battles_low')];
  const battleMap = groupByItem(histRows.filter((x) => x._tag === 'battles' || x._tag === 'battles_more' || x._tag === 'battles_low'), 'conflictLabel');
  for (const [qid, g] of battleMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const cf = (r.conflictLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || !isCleanLabel(name, 54) || !isCleanLabel(cf, 50)) continue;
    out.push({ qid, type: 'cls_battle_conf', subject: name, answer: cf, ctx: String(y), sitelinks: sl, facet: centuryFacet(y) });
    out.push({ qid, type: 'cls_battle_year', subject: name, answer: String(y), ctx: cf, sitelinks: sl, facet: centuryFacet(y) });
  }
  const seenWar = new Set<string>();
  for (const r of histRows.filter((x) => x._tag === 'wars')) {
    const qid = r.item;
    if (!qid || seenWar.has(qid)) continue;
    const name = (r.itemLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || !isCleanLabel(name, 54)) continue;
    seenWar.add(qid);
    out.push({ qid, type: 'cls_war_year', subject: name, answer: String(y), ctx: '', sitelinks: sl, facet: centuryFacet(y) });
  }
  const seenTreaty = new Set<string>();
  for (const r of histRows.filter((x) => x._tag === 'treaties')) {
    const qid = r.item;
    if (!qid || seenTreaty.has(qid)) continue;
    const name = (r.itemLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || !isCleanLabel(name, 54)) continue;
    seenTreaty.add(qid);
    out.push({ qid, type: 'cls_treaty_year', subject: name, answer: String(y), ctx: '', sitelinks: sl, facet: centuryFacet(y) });
  }
  for (const r of histRows.filter((x) => x._tag === 'us_states')) {
    const qid = r.item;
    const st = (r.itemLabel ?? '').trim();
    const cap = (r.capLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!qid || !isCleanLabel(st, 30) || !isCleanLabel(cap, 30)) continue;
    out.push({ qid, type: 'cls_state_cap', subject: st, answer: cap, ctx: '', sitelinks: sl, facet: 'All' });
    if (y && y >= 1776 && y <= 1960) {
      out.push({ qid, type: 'cls_state_year', subject: st, answer: String(y), ctx: cap, sitelinks: sl, facet: 'All' });
    }
  }
  for (const r of histRows.filter((x) => x._tag === 'us_presidents')) {
    const qid = r.item;
    const name = (r.itemLabel ?? '').trim();
    const bp = (r.bpLabel ?? '').trim();
    const y = parseYear(r.dob);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!qid || !y || !looksLikePerson(name) || !isCleanPlace(bp)) continue;
    out.push({ qid, type: 'cls_pres_birth', subject: name, answer: bp, ctx: String(y), sitelinks: sl, facet: 'All' });
  }
  const histPeopleMap = groupByItem(histRows.filter((x) => x._tag === 'monarchs_philosophers'), 'countryLabel');
  for (const [qid, g] of histPeopleMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const y = parseYear(r.dob);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!y || !looksLikePerson(name) || !isModernCountry(co)) continue;
    out.push({ qid, type: 'cls_hist_country', subject: name, answer: co, ctx: String(y), sitelinks: sl, facet: centuryFacet(y) });
  }

  // 6. Nature & Species (nature_extra.json)
  const seenSp = new Set<string>();
  const spRows = [...readWd('classic', 'nature_extra.json'), ...boostRows.filter((r) => r._tag === 'species_more')];
  for (const r of spRows) {
    const qid = r.item;
    if (!qid || seenSp.has(qid)) continue;
    const common = capFirst((r.itemLabel ?? '').trim());
    const taxon = (r.taxonName ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(common, 44) || !isCleanLabel(taxon, 48)) continue;
    // Only keep species where common English name is genuinely different from Latin binomial!
    if (normalizeAnswer(common) === normalizeAnswer(taxon)) continue;
    const parts = taxon.split(/\s+/);
    if (parts.length !== 2) continue;
    const genus = parts[0];
    if (!/^[A-Z][a-z]{2,}$/.test(genus)) continue;
    seenSp.add(qid);
    const letterFacet = /^[A-G]/i.test(common) ? 'A–G' : /^[H-N]/i.test(common) ? 'H–N' : /^[O-T]/i.test(common) ? 'O–T' : 'U–Z';
    out.push({ qid, type: 'cls_species_common', subject: taxon, answer: common, ctx: '', sitelinks: sl, facet: letterFacet });
    if (sl >= 28) {
      out.push({ qid, type: 'cls_species_genus', subject: common, answer: genus, ctx: '', sitelinks: sl, facet: letterFacet });
    }
  }

  // 7. Culture, Food, Universities, Museums, Languages
  const cultRows = [...readWd('classic', 'culture_misc.json'), ...readWd('classic', 'culture_extra.json'), ...boostRows.filter((r) => r._tag === 'universities_more' || r._tag === 'museums_more')];
  const dishMap = groupByItem(cultRows.filter((x) => x._tag === 'dishes_drinks'), 'countryLabel');
  for (const [qid, g] of dishMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = capFirst((r.itemLabel ?? '').trim());
    const co = (r.countryLabel ?? '').trim();
    const t = (r.typeLabel ?? 'dish').trim().toLowerCase();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 48) || !isModernCountry(co) || !isCleanLabel(t, 24)) continue;
    out.push({ qid, type: 'cls_dish_country', subject: name, answer: co, ctx: t, sitelinks: sl, facet: 'All' });
  }

  const uniCityRows = cultRows.filter((x) => x._tag === 'universities_city' || x._tag === 'universities_more');
  const uniMap = groupByItem(uniCityRows, 'countryLabel');
  for (const [qid, g] of uniMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const ci = (r.cityLabel ?? '').trim();
    const y = parseYear(r.date);
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 56) || !isModernCountry(co)) continue;
    out.push({ qid, type: 'cls_uni_country', subject: name, answer: co, ctx: y ? String(y) : '', sitelinks: sl, facet: 'All' });
    if (isCleanPlace(ci) && !name.toLowerCase().includes(ci.toLowerCase())) {
      out.push({ qid, type: 'cls_uni_city', subject: name, answer: ci, ctx: co, sitelinks: sl, facet: 'All' });
    }
    if (y && y >= 1088 && y <= 2010 && sl >= 28) {
      out.push({ qid, type: 'cls_uni_year', subject: name, answer: String(y), ctx: co, sitelinks: sl, facet: 'All' });
    }
  }

  const umMap = groupByItem(cultRows.filter((x) => x._tag === 'universities_museums'), 'countryLabel');
  for (const [qid, g] of umMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const t = (r.typeLabel ?? '').trim().toLowerCase();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 56) || !isModernCountry(co)) continue;
    if (t === 'museum') {
      out.push({ qid, type: 'cls_museum_country', subject: name, answer: co, ctx: '', sitelinks: sl, facet: 'All' });
    } else if (t === 'university') {
      out.push({ qid, type: 'cls_uni_country', subject: name, answer: co, ctx: '', sitelinks: sl, facet: 'All' });
    }
  }

  const musCityMap = groupByItem(cultRows.filter((x) => x._tag === 'museums_city' || x._tag === 'museums_more'), 'cityLabel');
  for (const [qid, g] of musCityMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const ci = (r.cityLabel ?? '').trim();
    const co = (r.countryLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 56) || !isCleanPlace(ci) || !isModernCountry(co)) continue;
    out.push({ qid, type: 'cls_museum_city', subject: name, answer: ci, ctx: co, sitelinks: sl, facet: 'All' });
  }

  const langMap = groupByItem(cultRows.filter((x) => x._tag === 'languages'), 'famLabel');
  for (const [qid, g] of langMap) {
    if (g.values.size !== 1) continue;
    const r = g.rows[0];
    const name = (r.itemLabel ?? '').trim();
    const fam = (r.famLabel ?? '').trim();
    const sl = parseInt(r.sl ?? '0', 10) || 0;
    if (!isCleanLabel(name, 40) || !isCleanLabel(fam, 44)) continue;
    if (/language/i.test(fam) && fam.toLowerCase() === 'language') continue;
    out.push({ qid, type: 'cls_lang_family', subject: name, answer: fam, ctx: '', sitelinks: sl, facet: 'All' });
  }

  return out;
}

// ===========================================================================
// CALIBRATION, QUALITY GATE & PACK CHUNKING
// ===========================================================================

/** Calibrates difficulty 1..5 per (type, facet) using sitelinks quantiles so every bucket has a real easy->hard ladder. */
function assignDifficulties(candidates: RawCandidate[]): { c: RawCandidate; diff: number }[] {
  const byBucket = new Map<string, RawCandidate[]>();
  for (const c of candidates) {
    const k = `${c.type}|${c.facet}`;
    let arr = byBucket.get(k);
    if (!arr) {
      arr = [];
      byBucket.set(k, arr);
    }
    arr.push(c);
  }
  const out: { c: RawCandidate; diff: number }[] = [];
  for (const arr of byBucket.values()) {
    // Sort descending by sitelinks (most famous first -> difficulty 1)
    arr.sort((a, b) => b.sitelinks - a.sitelinks || a.qid.localeCompare(b.qid));
    const n = arr.length;
    for (let i = 0; i < n; i++) {
      const rank = n <= 1 ? 0.5 : i / (n - 1);
      const diff = rank < 0.2 ? 1 : rank < 0.4 ? 2 : rank < 0.6 ? 3 : rank < 0.8 ? 4 : 5;
      out.push({ c: arr[i], diff });
    }
  }
  return out;
}

function buildTopicPacks(topic: PackTopic, rawCandidates: RawCandidate[]) {
  const slug = topic.toLowerCase();
  const outDir = join(OUT_BASE, slug);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // Deduplicate by (type, qid)
  const dedup = new Map<string, RawCandidate>();
  for (const c of rawCandidates) {
    const k = `${c.type}|${c.qid}`;
    if (!dedup.has(k)) dedup.set(k, c);
  }
  const unique = [...dedup.values()];

  // Build global peer pools per poolName (top 400 clean answers by frequency/sitelinks)
  const poolFreq = new Map<string, Map<string, number>>();
  for (const c of unique) {
    const meta = factMetaOf(c.type);
    if (meta.kind === 'year') continue;
    const ans = sanitizeAnswerChoice(c.answer);
    if (!isCleanAnswer(ans, meta.kind)) continue;
    let m = poolFreq.get(meta.pool);
    if (!m) {
      m = new Map();
      poolFreq.set(meta.pool, m);
    }
    m.set(ans, Math.max(m.get(ans) ?? 0, c.sitelinks));
  }
  const globalPools: Record<string, string[]> = {};
  for (const [poolName, freq] of poolFreq) {
    const sorted = [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([a]) => a);
    // Deduplicate normalized
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const a of sorted) {
      const n = normalizeAnswer(a);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      clean.push(a);
      if (clean.length >= 450) break;
    }
    globalPools[poolName] = clean;
  }

  // Run strict quality gate on EVERY SINGLE candidate clue!
  const calibrated = assignDifficulties(unique);
  const rejected: Record<string, number> = {};
  const accepted: { c: RawCandidate; diff: number }[] = [];

  for (const item of calibrated) {
    const { c } = item;
    const meta = factMetaOf(c.type);
    const ans = sanitizeAnswerChoice(c.answer);
    if (!isCleanAnswer(ans, meta.kind)) {
      rejected['dirty answer'] = (rejected['dirty answer'] ?? 0) + 1;
      continue;
    }
    const clue = renderFactClue(c.type, c.qid, c.subject, c.ctx);
    const distractors = pickPackDistractors(c.type, c.qid, clue, ans, globalPools);
    const err = validateGeneratedClue(clue, ans, distractors, meta.kind);
    if (err) {
      rejected[err] = (rejected[err] ?? 0) + 1;
      continue;
    }
    accepted.push(item);
  }

  // Group accepted clues by family, then chunk into files of max ~3,500 rows (~250-350 KB raw, ~70-100 KB gzipped)
  const byFamily = new Map<string, { c: RawCandidate; diff: number }[]>();
  for (const item of accepted) {
    const fam = factMetaOf(item.c.type).family;
    let arr = byFamily.get(fam);
    if (!arr) {
      arr = [];
      byFamily.set(fam, arr);
    }
    arr.push(item);
  }

  const MAX_ROWS_PER_PACK = 3500;
  const manifestEntries: PackManifestEntry[] = [];
  let totalRaw = 0;
  let totalGz = 0;

  for (const [family, items] of [...byFamily.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    // Keep same (type, facet) together in the same chunk when possible so buckets stay full!
    items.sort((a, b) => a.c.type.localeCompare(b.c.type) || a.c.facet.localeCompare(b.c.facet) || a.diff - b.diff);
    const chunks: typeof items[] = [];
    for (let i = 0; i < items.length; i += MAX_ROWS_PER_PACK) {
      chunks.push(items.slice(i, i + MAX_ROWS_PER_PACK));
    }

    chunks.forEach((chunk, ci) => {
      const packId = chunks.length === 1 ? family : `${family}_${ci + 1}`;
      const types: FactType[] = [];
      const typeIdx = new Map<FactType, number>();
      const facets: string[] = [];
      const facetIdx = new Map<string, number>();
      const neededPools = new Set<string>();

      const rows: FactTuple[] = chunk.map(({ c, diff }) => {
        let ti = typeIdx.get(c.type);
        if (ti === undefined) {
          ti = types.length;
          types.push(c.type);
          typeIdx.set(c.type, ti);
        }
        let fi = facetIdx.get(c.facet);
        if (fi === undefined) {
          fi = facets.length;
          facets.push(c.facet);
          facetIdx.set(c.facet, fi);
        }
        const meta = factMetaOf(c.type);
        if (meta.kind !== 'year') neededPools.add(meta.pool);
        return [c.qid, ti, c.subject, sanitizeAnswerChoice(c.answer), c.ctx, diff, fi];
      });

      const pack: CompactPack = {
        version: 1,
        topic,
        family,
        packId,
        types,
        facets,
        rows,
      };
      const file = `${packId}.json`;
      const json = JSON.stringify(pack);
      const buf = Buffer.from(json, 'utf8');
      const gz = gzipSync(buf);
      writeFileSync(join(outDir, file), buf);
      totalRaw += buf.length;
      totalGz += gz.length;
      manifestEntries.push({ packId, family, file, clueCount: rows.length, bytes: buf.length });
    });
  }

  const poolsBuf = Buffer.from(JSON.stringify(globalPools), 'utf8');
  writeFileSync(join(outDir, 'pools.json'), poolsBuf);
  totalRaw += poolsBuf.length;
  totalGz += gzipSync(poolsBuf).length;

  const manifest: PackManifest = {
    version: 1,
    topic,
    generatedAt: new Date().toISOString(),
    source: 'Wikidata (SPARQL build-time extract)',
    license: 'CC0 1.0 Universal',
    totalClues: accepted.length,
    packs: manifestEntries,
  };
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log(`\n=== ${topic} GENERATED PACKS ===`);
  console.log(`  Raw candidates: ${unique.length} -> Accepted: ${accepted.length} (Rejected: ${unique.length - accepted.length})`);
  console.log(`  Rejection reasons:`, rejected);
  console.log(`  Packs: ${manifestEntries.length}, Total raw: ${(totalRaw / 1024).toFixed(0)} KB, Total gzip: ${(totalGz / 1024).toFixed(0)} KB`);
  for (const e of manifestEntries) {
    const gz = gzipSync(readFileSync(join(outDir, e.file))).length;
    console.log(`    ${e.file.padEnd(26)} ${String(e.clueCount).padStart(5)} clues | raw ${(e.bytes / 1024).toFixed(0).padStart(4)} KB | gz ${(gz / 1024).toFixed(0).padStart(3)} KB`);
  }
}

buildTopicPacks('POP', extractPopCandidates());
buildTopicPacks('CLASSIC', extractClassicCandidates());
