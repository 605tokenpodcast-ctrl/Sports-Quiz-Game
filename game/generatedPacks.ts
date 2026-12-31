/**
 * Data-driven compact fact packs and on-the-fly themed category generator for
 * Pop Culture and Classic modes.
 *
 * Source data: Wikidata (CC0 1.0 Public Domain), pre-vetted at build time by
 * scripts/build-generated-packs.ts into small gzip-friendly JSON packs under
 * public/questions/packs/{pop,classic}/.
 *
 * Why compact packs instead of pre-expanded JSON?
 * - A 150 KB gzipped fact pack expands into 10,000+ unique clues without repeating
 *   7 distractor strings on every clue.
 * - On phones, only the 5 clues actually dealt for a game are materialized and
 *   tagged, keeping startup and memory fast while supporting 1,000+ games with
 *   virtually zero clue repeats.
 */

import type { GameTopic } from './topics';
import type { AnswerKind, QuestionClue, TriviaCategory } from '../triviaEngine';
import {
  answerAliases,
  createDeterministicHash,
  isSameChoice,
  normalizeAnswer,
  personKey,
  sanitizeAnswerChoice,
  sanitizeQuestionClue,
} from '../triviaEngine';

export type PackTopic = 'POP' | 'CLASSIC';

/**
 * Fact types stored in compact packs. Each fact type maps to natural game-show
 * clue templates, an AnswerKind, a peer pool for same-type distractors, and
 * themed category blueprints.
 */
export type FactType =
  // POP CULTURE
  | 'pop_film_dir'
  | 'pop_film_title'
  | 'pop_film_year'
  | 'pop_tv_net'
  | 'pop_tv_creator'
  | 'pop_tv_title'
  | 'pop_tv_year'
  | 'pop_album_art'
  | 'pop_album_title'
  | 'pop_album_year'
  | 'pop_song_art'
  | 'pop_song_title'
  | 'pop_song_year'
  | 'pop_game_dev'
  | 'pop_game_pub'
  | 'pop_game_title'
  | 'pop_game_year'
  | 'pop_band_orig'
  | 'pop_band_year'
  | 'pop_celeb_stage'
  | 'pop_celeb_birth'
  | 'pop_fandom_char'
  | 'pop_fandom_comic'
  | 'pop_brand_founder'
  | 'pop_brand_hq'
  | 'pop_brand_year'
  | 'pop_award_winner'
  // CLASSIC
  | 'cls_country_cap'
  | 'cls_cap_country'
  | 'cls_city_country'
  | 'cls_us_city_state'
  | 'cls_river_country'
  | 'cls_geo_country'
  | 'cls_country_curr'
  | 'cls_book_auth'
  | 'cls_book_title'
  | 'cls_book_year'
  | 'cls_paint_artist'
  | 'cls_paint_year'
  | 'cls_sculp_artist'
  | 'cls_music_comp'
  | 'cls_artist_mov'
  | 'cls_arch_who'
  | 'cls_arch_country'
  | 'cls_elem_name'
  | 'cls_elem_sym'
  | 'cls_nobel_who'
  | 'cls_nobel_year'
  | 'cls_sci_country'
  | 'cls_space_op'
  | 'cls_battle_conf'
  | 'cls_battle_year'
  | 'cls_war_year'
  | 'cls_treaty_year'
  | 'cls_state_cap'
  | 'cls_state_year'
  | 'cls_us_park_state'
  | 'cls_pres_birth'
  | 'cls_hist_country'
  | 'cls_species_common'
  | 'cls_species_genus'
  | 'cls_dish_country'
  | 'cls_myth_type'
  | 'cls_uni_country'
  | 'cls_uni_city'
  | 'cls_uni_year'
  | 'cls_museum_city'
  | 'cls_museum_country'
  | 'cls_lang_family';

/**
 * Compact tuple stored in pack JSON files:
 * [0] id suffix (short, e.g. "Q25188")
 * [1] fact type index into pack.types[]
 * [2] primary subject string (e.g. film title, country, species)
 * [3] answer string (e.g. director, capital, author, year)
 * [4] secondary context string (e.g. year, continent, award, work type; "" if unused)
 * [5] difficulty 1..5 (calibrated from Wikidata sitelinks)
 * [6] facet index into pack.facets[] (e.g. "1990s", "Europe", "19th Century")
 */
export type FactTuple = [string, number, string, string, string, number, number];

export interface CompactPack {
  version: 1;
  topic: PackTopic;
  family: string;
  packId: string;
  types: FactType[];
  facets: string[];
  /** Optional per-pack peer pools (when omitted, shared topic pools.json is used). */
  pools?: Record<string, string[]>;
  rows: FactTuple[];
}

export interface PackManifestEntry {
  packId: string;
  family: string;
  file: string;
  clueCount: number;
  bytes: number;
}

export interface PackManifest {
  version: 1;
  topic: PackTopic;
  generatedAt: string;
  source: string;
  license: string;
  totalClues: number;
  packs: PackManifestEntry[];
}

// ===========================================================================
// SAFETY & QUALITY GATES (shared between build-time and runtime/tests)
// ===========================================================================

const UNSAFE_RE =
  /\b(porn|porno|pornograph\w*|hentai|xxx|erotic\w*|prostitut\w*|rape|rapist|pedophil\w*|paedophil\w*|incest|nazi|holocaust denial|kkk|ku klux|white supremac|terrorist|massacre|serial killer|mass shooting|school shooting|genocide|suicide bombing|jihadist|al-qaeda|isis|beheading|lynching|nigger|faggot|cunt|whore|slut|cocksuck|motherfuck|fuck|shit|bitch|asshole|auschwitz|birkenau|treblinka|dachau|buchenwald|concentration camp|extermination camp)\b/i;

const BAD_LABEL_RE =
  /^(Q\d+|P\d+|List of |Category:|Template:|Wikipedia:|File:|Help:|Portal:|Index of |Outline of |Timeline of |History of |Deaths in |\d{4} in )/i;

/** Non-Latin scripts (Cyrillic, CJK, Arabic, Hebrew, Thai, Greek, Devanagari, etc.). */
const NON_LATIN_RE = /[\u0370-\u03ff\u0400-\u052f\u0590-\u06ff\u0900-\u0e7f\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af]/;

export function isSafeText(text: string): boolean {
  return !UNSAFE_RE.test(text);
}

export function isCleanLabel(label: string, maxLen = 64): boolean {
  if (!label) return false;
  const s = label.trim();
  if (s.length < 2 || s.length > maxLen) return false;
  if (BAD_LABEL_RE.test(s)) return false;
  if (NON_LATIN_RE.test(s)) return false;
  if (/[()<>{}\[\]|\\\t\r\n]/.test(s)) return false;
  if (/^[^a-zA-Z0-9]+$/.test(s)) return false;
  if (!isSafeText(s)) return false;
  return true;
}

export function isCleanAnswer(answer: string, kind: AnswerKind): boolean {
  if (!isCleanLabel(answer, 56)) return false;
  if (kind === 'year') return /^(1[0-9]{3}|20[0-2][0-9])$/.test(answer.trim());
  if (kind === 'number') return /^\d{1,5}$/.test(answer.trim());
  if (answer.trim().length < 2) return false;
  // Reject generic vague answers
  if (/^(unknown|various|none|other|untitled|anonymous|traditional|multiple|independent|self-released)$/i.test(answer.trim())) return false;
  return true;
}

/** True when the clue text leaks its own answer (or a person's last name). */
const stripDiacritics = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function clueLeaksAnswer(clue: string, answer: string, kind: AnswerKind): boolean {
  const normClue = stripDiacritics(clue).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const cleanAns = answer.replace(/^(the|a|an)\s+/i, '').trim();
  const normAns = stripDiacritics(cleanAns).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normAns) return true;
  // Exact phrase match on word boundaries
  const paddedClue = ` ${normClue} `;
  if (normAns.length >= 2 && paddedClue.includes(` ${normAns} `)) return true;
  // For multi-word person names, check last name leak (if >= 4 chars)
  if (kind === 'person') {
    const parts = normAns.split(' ').filter((w) => !/^(jr|sr|ii|iii|iv|v)$/.test(w));
    const last = parts[parts.length - 1] ?? '';
    if (last.length >= 4 && paddedClue.includes(` ${last} `)) return true;
  }
  return false;
}

export function validateGeneratedClue(clue: string, answer: string, distractors: string[], kind: AnswerKind): string | null {
  if (!clue || clue.length < 24 || clue.length > 220) return 'clue length out of range';
  if (!isSafeText(clue) || !isCleanAnswer(answer, kind)) return 'unsafe or dirty text';
  if (clueLeaksAnswer(clue, answer, kind)) return 'answer appears in clue';
  if (distractors.length < 7) return 'fewer than 7 distractors';
  const ansNorm = normalizeAnswer(answer);
  const seen = new Set<string>([ansNorm]);
  for (const d of distractors) {
    const dn = normalizeAnswer(d);
    if (!dn || seen.has(dn) || isSameChoice(d, answer)) return 'duplicate or matching distractor';
    if (!isCleanLabel(d, 58)) return 'dirty distractor';
    if (clueLeaksAnswer(clue, d, kind)) return 'distractor appears in clue';
    seen.add(dn);
  }
  return null;
}

// ===========================================================================
// FACT TYPE METADATA & NATURAL GAME-SHOW TEMPLATES
// ===========================================================================

interface FactMeta {
  kind: AnswerKind;
  pool: string;
  family: string;
  templates: ((s: string, ctx: string) => string)[];
}

const THE_COUNTRIES = new Set([
  'United States', 'United Kingdom', 'Netherlands', 'Philippines', 'Czech Republic',
  'United Arab Emirates', 'Bahamas', 'Gambia', 'Maldives', 'Seychelles', 'Comoros',
  'Dominican Republic', 'Central African Republic', 'Democratic Republic of the Congo',
  'Republic of the Congo', 'Marshall Islands', 'Solomon Islands',
]);
const theCo = (co: string) => (THE_COUNTRIES.has(co) ? `the ${co}` : co);
const CONT_ADJ: Record<string, string> = {
  Europe: 'European', Africa: 'African', Asia: 'Asian',
  'North America': 'North American', 'South America': 'South American', Oceania: 'Oceanian',
};
const contAdj = (c: string) => CONT_ADJ[c] ?? c;

const FACT_META: Record<FactType, FactMeta> = {
  // ---------------- POP CULTURE ----------------
  pop_film_dir: {
    kind: 'person',
    pool: 'directors',
    family: 'film_directors',
    templates: [
      (s, y) => `This filmmaker directed the ${y} movie "${s}".`,
      (s, y) => `Who sat in the director's chair for the ${y} film "${s}"?`,
      (s, y) => `The ${y} motion picture "${s}" was helmed by this director.`,
      (s, y) => `Name the director behind the ${y} release "${s}".`,
    ],
  },
  pop_film_title: {
    kind: 'other',
    pool: 'films',
    family: 'movies',
    templates: [
      (dir, y) => `${dir} directed this ${y} feature film.`,
      (dir, y) => `In ${y}, filmmaker ${dir} released this movie.`,
      (dir, y) => `Name the ${y} motion picture directed by ${dir}.`,
      (dir, y) => `This ${y} film was helmed by director ${dir}.`,
    ],
  },
  pop_film_year: {
    kind: 'year',
    pool: 'years',
    family: 'film_years',
    templates: [
      (s, dir) => `In what year did ${dir}'s film "${s}" hit theaters?`,
      (s, dir) => `Directed by ${dir}, the movie "${s}" debuted in this year.`,
      (s, dir) => `Moviegoers first saw ${dir}'s "${s}" in this release year.`,
      (s, dir) => `What year saw the release of the film "${s}", directed by ${dir}?`,
    ],
  },
  pop_tv_net: {
    kind: 'other',
    pool: 'networks',
    family: 'tv_drama_reality',
    templates: [
      (s, y) => `Which network originally aired the TV series "${s}", debuting in ${y}?`,
      (s, y) => `Premiering in ${y}, the television show "${s}" originally aired on this network.`,
      (s, y) => `Viewers first tuned in to "${s}" in ${y} on this TV network.`,
      (s, y) => `Name the original network home of the ${y} series "${s}".`,
    ],
  },
  pop_tv_creator: {
    kind: 'person',
    pool: 'tv_creators',
    family: 'tv_comedy',
    templates: [
      (s, y) => `Who created the television series "${s}", which premiered in ${y}?`,
      (s, y) => `The ${y} TV series "${s}" was created by this writer-producer.`,
      (s, y) => `Name the creator behind the ${y} television show "${s}".`,
      (s, y) => `Debuting in ${y}, the series "${s}" was the brainchild of this creator.`,
    ],
  },
  pop_tv_title: {
    kind: 'other',
    pool: 'tv_shows',
    family: 'tv_comedy',
    templates: [
      (cr, y) => `Creator ${cr} launched this television series in ${y}.`,
      (cr, y) => `Name the ${y} TV show created by ${cr}.`,
      (cr, y) => `This TV series from creator ${cr} premiered in ${y}.`,
      (cr, y) => `In ${y}, ${cr} debuted this television series.`,
    ],
  },
  pop_tv_year: {
    kind: 'year',
    pool: 'years',
    family: 'tv_drama_reality',
    templates: [
      (s, net) => `In what year did the TV series "${s}" premiere on ${net}?`,
      (s, net) => `The ${net} television series "${s}" first aired in this year.`,
      (s, net) => `Viewers on ${net} met the show "${s}" in this premiere year.`,
      (s, net) => `What year marked the debut of "${s}" on ${net}?`,
    ],
  },
  pop_album_art: {
    kind: 'other',
    pool: 'artists',
    family: 'music_makers',
    templates: [
      (s, y) => `Which artist or band released the ${y} album "${s}"?`,
      (s, y) => `The ${y} studio album "${s}" was recorded by this musical act.`,
      (s, y) => `Name the performer or group behind the ${y} album "${s}".`,
      (s, y) => `"${s}" was a ${y} album release from this artist or band.`,
    ],
  },
  pop_album_title: {
    kind: 'other',
    pool: 'albums',
    family: 'album_titles',
    templates: [
      (art, y) => `${art} released this album in ${y}.`,
      (art, y) => `Name the ${y} album recorded by ${art}.`,
      (art, y) => `In ${y}, ${art} dropped this record.`,
      (art, y) => `This ${y} album was a release by ${art}.`,
    ],
  },
  pop_album_year: {
    kind: 'year',
    pool: 'years',
    family: 'album_years',
    templates: [
      (s, art) => `In what year did ${art} release the album "${s}"?`,
      (s, art) => `The ${art} album "${s}" hit record stores in this year.`,
      (s, art) => `What year saw the release of "${s}" by ${art}?`,
      (s, art) => `${art} unveiled the album "${s}" in this year.`,
    ],
  },
  pop_song_art: {
    kind: 'other',
    pool: 'artists',
    family: 'music_hits',
    templates: [
      (s, y) => `Who recorded the ${y} single "${s}"?`,
      (s, y) => `The ${y} track "${s}" was performed by this musical act.`,
      (s, y) => `Name the artist or band behind the ${y} song "${s}".`,
      (s, y) => `Which performer or group released the ${y} single "${s}"?`,
    ],
  },
  pop_song_title: {
    kind: 'other',
    pool: 'songs',
    family: 'song_titles',
    templates: [
      (art, y) => `${art} released this single in ${y}.`,
      (art, y) => `Name the ${y} song performed by ${art}.`,
      (art, y) => `In ${y}, ${art} put out this track.`,
      (art, y) => `This ${y} single was recorded by ${art}.`,
    ],
  },
  pop_song_year: {
    kind: 'year',
    pool: 'years',
    family: 'music_hits',
    templates: [
      (s, art) => `In what year did ${art} release the single "${s}"?`,
      (s, art) => `The ${art} track "${s}" came out in this year.`,
      (s, art) => `Music fans first heard ${art}'s "${s}" in this year.`,
      (s, art) => `What year saw the debut of the ${art} song "${s}"?`,
    ],
  },
  pop_game_dev: {
    kind: 'other',
    pool: 'game_devs',
    family: 'games_toys',
    templates: [
      (s, y) => `Which studio developed the ${y} video game "${s}"?`,
      (s, y) => `Released in ${y}, the video game "${s}" was created by this developer.`,
      (s, y) => `Name the game studio behind the ${y} title "${s}".`,
      (s, y) => `The ${y} video game "${s}" was developed by this studio.`,
    ],
  },
  pop_game_pub: {
    kind: 'other',
    pool: 'game_pubs',
    family: 'game_publishers',
    templates: [
      (s, y) => `Which company published the ${y} video game "${s}"?`,
      (s, y) => `The ${y} video game "${s}" was published by this company.`,
      (s, y) => `Name the publisher behind the ${y} game "${s}".`,
      (s, y) => `In ${y}, this company published the video game "${s}".`,
    ],
  },
  pop_game_title: {
    kind: 'other',
    pool: 'games',
    family: 'game_titles',
    templates: [
      (dev, y) => `Studio ${dev} developed this ${y} video game.`,
      (dev, y) => `Name the ${y} video game created by ${dev}.`,
      (dev, y) => `In ${y}, developer ${dev} released this game.`,
      (dev, y) => `This ${y} video game was built by ${dev}.`,
    ],
  },
  pop_game_year: {
    kind: 'year',
    pool: 'years',
    family: 'games_toys',
    templates: [
      (s, dev) => `In what year did ${dev} release the video game "${s}"?`,
      (s, dev) => `Gamers first played ${dev}'s "${s}" in this release year.`,
      (s, dev) => `Developed by ${dev}, "${s}" originally launched in this year.`,
      (s, dev) => `What year marked the debut of ${dev}'s video game "${s}"?`,
    ],
  },
  pop_band_orig: {
    kind: 'other',
    pool: 'places',
    family: 'music_makers',
    templates: [
      (s, y) => `Formed in ${y}, the band ${s} originated in this place.`,
      (s, y) => `The musical group ${s} got its start in ${y} in this location.`,
      (s, y) => `Where was the band ${s} formed in ${y}?`,
      (s, y) => `In ${y}, the group ${s} came together in this city or region.`,
    ],
  },
  pop_band_year: {
    kind: 'year',
    pool: 'years',
    family: 'music_makers',
    templates: [
      (s, orig) => `In what year did the band ${s} form in ${orig}?`,
      (s, orig) => `The musical group ${s} was founded in ${orig} in this year.`,
      (s, orig) => `What year saw the formation of ${s} in ${orig}?`,
      (s, orig) => `Originating in ${orig}, the band ${s} got its start in this year.`,
    ],
  },
  pop_celeb_stage: {
    kind: 'person',
    pool: 'celebs',
    family: 'screen_stars',
    templates: [
      (bn) => `Born ${bn}, this entertainer is better known by what name?`,
      (bn) => `Before fame, this star was born under the name ${bn}.`,
      (bn) => `Which celebrity's birth name is ${bn}?`,
      (bn) => `This famous performer was born ${bn}.`,
    ],
  },
  pop_celeb_birth: {
    kind: 'other',
    pool: 'places',
    family: 'screen_stars',
    templates: [
      (s, y) => `Born in ${y}, entertainer ${s} was born in this city or place.`,
      (s, y) => `Where was ${s} (born ${y}) originally born?`,
      (s, y) => `Name the birthplace of star ${s}, who was born in ${y}.`,
      (s, y) => `Entertainer ${s}, born in ${y}, hails from this birthplace.`,
    ],
  },
  pop_fandom_char: {
    kind: 'other',
    pool: 'franchises',
    family: 'fandom_books',
    templates: [
      (s) => `The fictional character ${s} appears in which work or franchise?`,
      (s) => `In what fictional universe or series do fans meet ${s}?`,
      (s) => `Name the story, show, or franchise featuring the character ${s}.`,
      (s) => `Fans know the character ${s} from this work or series.`,
    ],
  },
  pop_fandom_comic: {
    kind: 'person',
    pool: 'comic_creators',
    family: 'fandom_books',
    templates: [
      (s) => `Who created or wrote the comic or manga series "${s}"?`,
      (s) => `The comic or manga "${s}" is the work of this creator.`,
      (s) => `Name the author or artist behind the series "${s}".`,
      (s) => `Which creator is credited with "${s}"?`,
    ],
  },
  pop_brand_founder: {
    kind: 'person',
    pool: 'founders',
    family: 'internet_brands',
    templates: [
      (s, y) => `Who founded ${s} in ${y}?`,
      (s, y) => `Launched in ${y}, ${s} was founded by this person.`,
      (s, y) => `Name the founder behind ${s}, established in ${y}.`,
      (s, y) => `In ${y}, this entrepreneur founded ${s}.`,
    ],
  },
  pop_brand_hq: {
    kind: 'other',
    pool: 'places',
    family: 'internet_brands',
    templates: [
      (s, y) => `Founded in ${y}, ${s} is headquartered in this city or place.`,
      (s, y) => `Where is ${s} (founded ${y}) headquartered?`,
      (s, y) => `Name the headquarters location of ${s}, established in ${y}.`,
      (s, y) => `The company ${s}, founded in ${y}, calls this place its headquarters.`,
    ],
  },
  pop_brand_year: {
    kind: 'year',
    pool: 'years',
    family: 'internet_brands',
    templates: [
      (s, ctx) => `In what year was ${s} (headquartered in ${ctx}) founded?`,
      (s, ctx) => `Based in ${ctx}, ${s} got its start in this year.`,
      (s, ctx) => `What year marked the founding of ${s}?`,
      (s, ctx) => `${s}, now based in ${ctx}, was established in this year.`,
    ],
  },
  pop_award_winner: {
    kind: 'other',
    pool: 'award_winners',
    family: 'life_and_times',
    templates: [
      (aw, y) => `In ${y}, who or what won the ${aw}?`,
      (aw, y) => `Name the ${y} recipient of the ${aw}.`,
      (aw, y) => `The ${aw} for ${y} went to this winner.`,
      (aw, y) => `Which honoree claimed the ${aw} in ${y}?`,
    ],
  },

  // ---------------- CLASSIC ----------------
  cls_country_cap: {
    kind: 'other',
    pool: 'capitals',
    family: 'geography',
    templates: [
      (s, cont) => `What is the capital city of ${s}?`,
      (s, cont) => `In ${cont}, this city serves as the capital of ${s}.`,
      (s, cont) => `Name the capital city of the ${contAdj(cont)} nation of ${s}.`,
      (s, cont) => `The government of ${s} is based in this capital city.`,
    ],
  },
  cls_cap_country: {
    kind: 'other',
    pool: 'countries',
    family: 'geography',
    templates: [
      (s, cont) => `${s} is the capital city of which ${contAdj(cont)} country?`,
      (s, cont) => `Name the country in ${cont} whose capital is ${s}.`,
      (s, cont) => `Which nation has ${s} as its capital city?`,
      (s, cont) => `Travelers visiting the capital city of ${s} are in this country.`,
    ],
  },
  cls_city_country: {
    kind: 'other',
    pool: 'countries',
    family: 'geography',
    templates: [
      (s) => `In which country is the city of ${s} located?`,
      (s) => `The city of ${s} lies within this nation.`,
      (s) => `Name the country that is home to the city of ${s}.`,
      (s) => `Travelers visiting ${s} are exploring this country.`,
    ],
  },
  cls_us_city_state: {
    kind: 'other',
    pool: 'us_states',
    family: 'us_history',
    templates: [
      (s) => `In which U.S. state is the city of ${s} located?`,
      (s) => `The American city of ${s} is part of this state.`,
      (s) => `Name the U.S. state that is home to ${s}.`,
      (s) => `A road trip to ${s} takes you into this U.S. state.`,
    ],
  },
  cls_river_country: {
    kind: 'other',
    pool: 'countries',
    family: 'rivers_water',
    templates: [
      (s) => `The ${s} flows through this country.`,
      (s) => `In which nation would you find the ${s}?`,
      (s) => `Name the country home to the ${s}.`,
      (s) => `Geographers place the ${s} in this country.`,
    ],
  },
  cls_geo_country: {
    kind: 'other',
    pool: 'countries',
    family: 'landforms',
    templates: [
      (s, t) => `The ${t} known as ${s} is located in which country?`,
      (s, t) => `In which nation would you find the ${t} ${s}?`,
      (s, t) => `Name the country that is home to ${s}, a notable ${t}.`,
      (s, t) => `${s} is a ${t} located within this nation.`,
    ],
  },
  cls_country_curr: {
    kind: 'other',
    pool: 'currencies',
    family: 'food_life',
    templates: [
      (s) => `What is the official currency of ${s}?`,
      (s) => `Shoppers in ${s} pay with this official currency.`,
      (s) => `Name the national currency used in ${s}.`,
      (s) => `The economy of ${s} uses this currency.`,
    ],
  },
  cls_book_auth: {
    kind: 'person',
    pool: 'authors',
    family: 'literature',
    templates: [
      (s, y) => `Who wrote the ${y} literary work "${s}"?`,
      (s, y) => `Published in ${y}, "${s}" was written by this author.`,
      (s, y) => `Name the writer behind the ${y} work "${s}".`,
      (s, y) => `This author penned "${s}", first published in ${y}.`,
    ],
  },
  cls_book_title: {
    kind: 'other',
    pool: 'books',
    family: 'book_titles',
    templates: [
      (auth, y) => `Author ${auth} published this literary work in ${y}.`,
      (auth, y) => `Name the ${y} work written by ${auth}.`,
      (auth, y) => `In ${y}, writer ${auth} released this book or work.`,
      (auth, y) => `This ${y} literary work was written by ${auth}.`,
    ],
  },
  cls_book_year: {
    kind: 'year',
    pool: 'years',
    family: 'book_years',
    templates: [
      (s, auth) => `In what year was ${auth}'s work "${s}" first published?`,
      (s, auth) => `${auth} published "${s}" in this year.`,
      (s, auth) => `Readers first saw ${auth}'s "${s}" in print in this year.`,
      (s, auth) => `What year marked the first publication of "${s}" by ${auth}?`,
    ],
  },
  cls_paint_artist: {
    kind: 'person',
    pool: 'painters',
    family: 'arts_stage',
    templates: [
      (s, y) => (y ? `Which artist painted "${s}" in ${y}?` : `Which artist created the painting "${s}"?`),
      (s, y) => (y ? `Created in ${y}, the painting "${s}" is a work by this artist.` : `The painting "${s}" is a work by this artist.`),
      (s, y) => (y ? `Name the painter behind the ${y} artwork "${s}".` : `Name the painter behind the artwork "${s}".`),
      (s, y) => (y ? `The ${y} canvas "${s}" was painted by this artist.` : `This artist painted the canvas titled "${s}".`),
    ],
  },
  cls_paint_year: {
    kind: 'year',
    pool: 'years',
    family: 'art_dates',
    templates: [
      (s, cr) => `In what year did ${cr} paint "${s}"?`,
      (s, cr) => `${cr} completed the painting "${s}" in this year.`,
      (s, cr) => `Art historians date ${cr}'s painting "${s}" to this year.`,
      (s, cr) => `What year saw ${cr} create the artwork "${s}"?`,
    ],
  },
  cls_sculp_artist: {
    kind: 'person',
    pool: 'painters',
    family: 'arts_stage',
    templates: [
      (s) => `Which sculptor created the work "${s}"?`,
      (s) => `The sculpture "${s}" was crafted by this artist.`,
      (s) => `Name the artist behind the sculpture "${s}".`,
      (s) => `This sculptor is credited with the work "${s}".`,
    ],
  },
  cls_music_comp: {
    kind: 'person',
    pool: 'composers',
    family: 'arts_stage',
    templates: [
      (s, t) => `Which composer wrote the ${t} "${s}"?`,
      (s, t) => `The ${t} "${s}" was composed by this musician.`,
      (s, t) => `Name the classical composer behind the ${t} "${s}".`,
      (s, t) => `This composer created the ${t} titled "${s}".`,
    ],
  },
  cls_artist_mov: {
    kind: 'other',
    pool: 'movements',
    family: 'arts_stage',
    templates: [
      (s, co) => `${s}, an artist associated with ${co}, worked in which art movement?`,
      (s, co) => `Which artistic movement is associated with ${s}?`,
      (s, co) => `Art historians link ${s} with this cultural or artistic movement.`,
      (s, co) => `Name the art movement connected to ${s}.`,
    ],
  },
  cls_arch_who: {
    kind: 'person',
    pool: 'architects',
    family: 'architecture',
    templates: [
      (s, co) => `Who designed the landmark "${s}" in ${co}?`,
      (s, co) => `Located in ${co}, "${s}" was designed by this architect.`,
      (s, co) => `Name the architect behind "${s}" in ${co}.`,
      (s, co) => `This architect drew up the plans for "${s}" in ${co}.`,
    ],
  },
  cls_arch_country: {
    kind: 'other',
    pool: 'countries',
    family: 'landmarks',
    templates: [
      (s, arch) => `Designed by ${arch}, the landmark "${s}" stands in which country?`,
      (s, arch) => `In which nation would you visit "${s}", designed by ${arch}?`,
      (s, arch) => `Architect ${arch}'s structure "${s}" is located in this country.`,
      (s, arch) => `Name the country where ${arch}'s "${s}" was built.`,
    ],
  },
  cls_elem_name: {
    kind: 'other',
    pool: 'elements',
    family: 'science_tech',
    templates: [
      (sym, num) => `Which chemical element has the symbol ${sym} and atomic number ${num}?`,
      (sym, num) => `On the periodic table, atomic number ${num} (${sym}) belongs to this element.`,
      (sym, num) => `Element #${num}, abbreviated ${sym}, is known by this name.`,
      (sym, num) => `Name the chemical element with symbol ${sym} and atomic number ${num}.`,
    ],
  },
  cls_elem_sym: {
    kind: 'other',
    pool: 'elem_syms',
    family: 'wordplay',
    templates: [
      (name, num) => `What is the chemical symbol for ${name} (atomic number ${num})?`,
      (name, num) => `On the periodic table, ${name} (#${num}) is represented by this symbol.`,
      (name, num) => `Chemists abbreviate the element ${name} (atomic number ${num}) with these letters.`,
      (name, num) => `Give the periodic table symbol for ${name} (#${num}).`,
    ],
  },
  cls_nobel_who: {
    kind: 'person',
    pool: 'nobel_laureates',
    family: 'science_tech',
    templates: [
      (aw, y) => `Who won the ${aw} in ${y}?`,
      (aw, y) => `The ${y} ${aw} was awarded to this laureate.`,
      (aw, y) => `Name the ${y} recipient of the ${aw}.`,
      (aw, y) => `In ${y}, the Nobel committee honored this winner with the ${aw}.`,
    ],
  },
  cls_nobel_year: {
    kind: 'year',
    pool: 'years',
    family: 'science_tech',
    templates: [
      (who, aw) => `In what year did ${who} win the ${aw}?`,
      (who, aw) => `${who} received the ${aw} in this year.`,
      (who, aw) => `What year saw ${who} honored with the ${aw}?`,
      (who, aw) => `The ${aw} was awarded to ${who} in this year.`,
    ],
  },
  cls_sci_country: {
    kind: 'other',
    pool: 'countries',
    family: 'scientists',
    templates: [
      (s, ctx) => `Born in ${ctx}, ${s} was associated with which country?`,
      (s, ctx) => `Which nation is associated with ${s} (born ${ctx})?`,
      (s, ctx) => `Name the country of citizenship of ${s}, born in ${ctx}.`,
      (s, ctx) => `Born in ${ctx}, notable figure ${s} hailed from this country.`,
    ],
  },
  cls_space_op: {
    kind: 'other',
    pool: 'space_ops',
    family: 'science_tech',
    templates: [
      (s, y) => `Launched in ${y}, the space mission "${s}" was operated by which agency?`,
      (s, y) => `Which space agency operated "${s}", launched in ${y}?`,
      (s, y) => `Name the agency behind the ${y} spacecraft "${s}".`,
      (s, y) => `The ${y} space mission "${s}" was run by this organization.`,
    ],
  },
  cls_battle_conf: {
    kind: 'other',
    pool: 'conflicts',
    family: 'world_history',
    templates: [
      (s, y) => `Fought in ${y}, the ${s} was part of which larger conflict?`,
      (s, y) => `The ${y} ${s} took place during this war or campaign.`,
      (s, y) => `Which war or conflict included the ${y} ${s}?`,
      (s, y) => `Historians place the ${y} ${s} within this conflict.`,
    ],
  },
  cls_battle_year: {
    kind: 'year',
    pool: 'years',
    family: 'history_dates',
    templates: [
      (s, cf) => `In what year was the ${s} fought during the ${cf}?`,
      (s, cf) => `Part of the ${cf}, the ${s} took place in this year.`,
      (s, cf) => `What year marked the ${s} in the ${cf}?`,
      (s, cf) => `During the ${cf}, forces clashed at the ${s} in this year.`,
    ],
  },
  cls_war_year: {
    kind: 'year',
    pool: 'years',
    family: 'world_history',
    templates: [
      (s) => `In what year did the ${s} begin?`,
      (s) => `The ${s} broke out in this starting year.`,
      (s) => `Historians date the start of the ${s} to this year.`,
      (s) => `What year marked the beginning of the ${s}?`,
    ],
  },
  cls_treaty_year: {
    kind: 'year',
    pool: 'years',
    family: 'world_history',
    templates: [
      (s) => `In what year was the ${s} signed?`,
      (s) => `Diplomats signed the ${s} in this year.`,
      (s) => `The historic ${s} dates to this year.`,
      (s) => `What year saw the signing of the ${s}?`,
    ],
  },
  cls_state_cap: {
    kind: 'other',
    pool: 'us_capitals',
    family: 'us_history',
    templates: [
      (s) => `What is the state capital of ${s}?`,
      (s) => `The state legislature of ${s} convenes in this capital city.`,
      (s) => `Name the capital city of the U.S. state of ${s}.`,
      (s) => `Which city serves as the capital of ${s}?`,
    ],
  },
  cls_state_year: {
    kind: 'year',
    pool: 'years',
    family: 'us_history',
    templates: [
      (s, cap) => `In what year was ${s} (capital: ${cap}) admitted or established as a U.S. state?`,
      (s, cap) => `The U.S. state of ${s} dates its founding or statehood to this year.`,
      (s, cap) => `What year marked statehood for ${s}?`,
      (s, cap) => `${s}, with its capital at ${cap}, became a state in this year.`,
    ],
  },
  cls_us_park_state: {
    kind: 'other',
    pool: 'us_states',
    family: 'us_history',
    templates: [
      (s) => `In which U.S. state would you find ${s}?`,
      (s) => `The U.S. landmark or park "${s}" is located in this state.`,
      (s) => `Name the American state that is home to ${s}.`,
      (s) => `Visitors heading to ${s} travel to this U.S. state.`,
    ],
  },
  cls_pres_birth: {
    kind: 'other',
    pool: 'us_places',
    family: 'us_history',
    templates: [
      (s, y) => `U.S. President ${s} (born ${y}) was born in this place.`,
      (s, y) => `Where was President ${s}, born in ${y}, originally born?`,
      (s, y) => `Name the birthplace of U.S. President ${s} (born ${y}).`,
      (s, y) => `Born in ${y}, President ${s} hailed from this birthplace.`,
    ],
  },
  cls_hist_country: {
    kind: 'other',
    pool: 'countries',
    family: 'historical_figures',
    templates: [
      (s, ctx) => `Historical figure ${s} (born ${ctx}) is associated with which country?`,
      (s, ctx) => `Which nation is linked with ${s}, born in ${ctx}?`,
      (s, ctx) => `Name the country associated with ${s} (born ${ctx}).`,
      (s, ctx) => `Born in ${ctx}, ${s} is a historical figure from this country.`,
    ],
  },
  cls_species_common: {
    kind: 'other',
    pool: 'species',
    family: 'nature_body',
    templates: [
      (taxon) => `In biology, "${taxon}" is the scientific name for this species.`,
      (taxon) => `Scientists classify this organism under the Latin name "${taxon}".`,
      (taxon) => `What is the common English name of the species "${taxon}"?`,
      (taxon) => `The binomial name "${taxon}" refers to this living species.`,
    ],
  },
  cls_species_genus: {
    kind: 'other',
    pool: 'genera',
    family: 'taxonomy',
    templates: [
      (common) => `In biological taxonomy, the ${common} belongs to which genus?`,
      (common) => `What is the scientific genus name for the ${common}?`,
      (common) => `Biologists place the ${common} in this taxonomic genus.`,
      (common) => `Name the genus to which the ${common} belongs.`,
    ],
  },
  cls_dish_country: {
    kind: 'other',
    pool: 'countries',
    family: 'food_life',
    templates: [
      (s, t) => `The traditional ${t} "${s}" originated in which country?`,
      (s, t) => `Food lovers associate the ${t} "${s}" with this nation.`,
      (s, t) => `Name the country of origin for the ${t} known as ${s}.`,
      (s, t) => `Which country is credited with the ${t} "${s}"?`,
    ],
  },
  cls_myth_type: {
    kind: 'other',
    pool: 'myth_types',
    family: 'words_potpourri',
    templates: [
      (s) => `In classical lore, ${s} belongs to which mythological tradition?`,
      (s) => `Scholars classify the figure ${s} as part of this mythology.`,
      (s) => `Which mythological category describes ${s}?`,
      (s) => `Name the mythological role or tradition of ${s}.`,
    ],
  },
  cls_uni_country: {
    kind: 'other',
    pool: 'countries',
    family: 'universities',
    templates: [
      (s, y) => (y ? `Founded in ${y}, ${s} is located in which country?` : `In which country is ${s} located?`),
      (s, y) => (y ? `Students at ${s} (founded ${y}) study in this nation.` : `Students at ${s} attend classes in this nation.`),
      (s, y) => (y ? `Name the country home to ${s}, established in ${y}.` : `Name the country home to ${s}.`),
      (s, y) => (y ? `Established in ${y}, ${s} is a university in this country.` : `${s} is a university situated in this country.`),
    ],
  },
  cls_uni_city: {
    kind: 'other',
    pool: 'cities',
    family: 'words_potpourri',
    templates: [
      (s, co) => `In which city in ${theCo(co)} is ${s} located?`,
      (s, co) => `${s} welcomes students in this city in ${theCo(co)}.`,
      (s, co) => `Name the city in ${theCo(co)} that is home to ${s}.`,
      (s, co) => `Located in ${theCo(co)}, ${s} sits in this city.`,
    ],
  },
  cls_uni_year: {
    kind: 'year',
    pool: 'years',
    family: 'words_potpourri',
    templates: [
      (s, co) => `In what year was ${s} in ${theCo(co)} founded?`,
      (s, co) => `Located in ${theCo(co)}, ${s} was established in this year.`,
      (s, co) => `What year marked the founding of ${s} (${co})?`,
      (s, co) => `${s} in ${theCo(co)} traces its founding to this year.`,
    ],
  },
  cls_museum_city: {
    kind: 'other',
    pool: 'cities',
    family: 'words_potpourri',
    templates: [
      (s, co) => `In which city in ${theCo(co)} would you visit "${s}"?`,
      (s, co) => `"${s}" is a museum located in this city in ${theCo(co)}.`,
      (s, co) => `Name the city in ${theCo(co)} that is home to "${s}".`,
      (s, co) => `Visitors to "${s}" in ${theCo(co)} are touring this city.`,
    ],
  },
  cls_museum_country: {
    kind: 'other',
    pool: 'countries',
    family: 'museums',
    templates: [
      (s) => `In which country is the museum "${s}" located?`,
      (s) => `The museum "${s}" welcomes visitors in this nation.`,
      (s) => `Name the country that is home to "${s}".`,
      (s) => `Art and history fans visit "${s}" in this country.`,
    ],
  },
  cls_lang_family: {
    kind: 'other',
    pool: 'lang_families',
    family: 'wordplay',
    templates: [
      (s) => `Linguists classify ${s} as part of which language family or group?`,
      (s) => `The ${s} language belongs to this broader linguistic group.`,
      (s) => `Name the language group or family that includes ${s}.`,
      (s) => `In linguistics, ${s} falls under this branch or family.`,
    ],
  },
};

export function factMetaOf(type: FactType): FactMeta {
  return FACT_META[type];
}

// ===========================================================================
// DETERMINISTIC RENDERING & DISTRACTOR PICKING
// ===========================================================================

function hashInt(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function renderFactClue(type: FactType, qid: string, subject: string, ctx: string): string {
  const templates = FACT_META[type].templates;
  const idx = hashInt(`${type}:${qid}`) % templates.length;
  return sanitizeQuestionClue(templates[idx](subject, ctx));
}

export function pickPackDistractors(
  type: FactType,
  qid: string,
  clue: string,
  answer: string,
  pools: Record<string, string[]>
): string[] {
  const meta = FACT_META[type];
  const ansNorm = normalizeAnswer(answer);
  const taken = new Set<string>([ansNorm]);
  const out: string[] = [];

  if (meta.kind === 'year') {
    const y = parseInt(answer, 10);
    if (!Number.isFinite(y)) return [];
    const maxYear = 2025;
    const offsets = [-8, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 8, -10, 10, -12, 12];
    const seed = hashInt(`yr:${type}:${qid}`);
    // Deterministic permutation of offsets
    const order = offsets
      .map((off, i) => ({ off, k: hashInt(`${seed}:${i}`) }))
      .sort((a, b) => a.k - b.k);
    for (const { off } of order) {
      const cand = y + off;
      if (cand > maxYear || cand < 1000) continue;
      const s = String(cand);
      if (!taken.has(s) && !clueLeaksAnswer(clue, s, 'year')) {
        taken.add(s);
        out.push(s);
        if (out.length === 7) break;
      }
    }
    return out;
  }

  const pool = pools[meta.pool] ?? [];
  if (pool.length < 7) return [];
  const seed = hashInt(`dp:${type}:${qid}`);
  const step = ((seed >>> 8) % Math.max(1, pool.length - 1)) | 1;
  let idx = seed % pool.length;
  let tries = 0;
  const maxTries = Math.min(pool.length, 200);
  while (out.length < 7 && tries < maxTries) {
    const cand = pool[idx];
    idx = (idx + step) % pool.length;
    tries++;
    const dn = normalizeAnswer(cand);
    if (!dn || taken.has(dn) || isSameChoice(cand, answer)) continue;
    if (clueLeaksAnswer(clue, cand, meta.kind)) continue;
    taken.add(dn);
    out.push(cand);
  }
  return out;
}

export function materializeTuple(
  topic: PackTopic,
  pack: CompactPack,
  row: FactTuple,
  categoryTitle: string,
  categoryId: string
): QuestionClue | null {
  const [qid, typeIdx, subject, rawAnswer, ctx, difficulty] = row;
  const type = pack.types[typeIdx];
  if (!type) return null;
  const meta = FACT_META[type];
  const answer = sanitizeAnswerChoice(rawAnswer);
  const clue = renderFactClue(type, qid, subject, ctx);
  const distractors = pickPackDistractors(type, qid, clue, answer, pack.pools ?? {});
  if (distractors.length < 7) return null;

  const prefix = topic === 'POP' ? 'popg' : 'classicg';
  const id = `${prefix}_${type.replace(/^(pop|cls)_/, '')}_${qid}`;
  const kind = meta.kind;
  const extraAliases: string[] = [];
  if (type === 'cls_elem_name') {
    if (answer === 'Aluminium') extraAliases.push('aluminum');
    if (answer === 'Caesium') extraAliases.push('cesium');
    if (answer === 'Sulphur') extraAliases.push('sulfur');
  }
  const aliases = answerAliases(answer, extraAliases, false, kind);
  const people = kind === 'person' ? [personKey(answer)] : [];

  return {
    id,
    category: categoryTitle.toUpperCase(),
    categoryId,
    value: difficulty * 200,
    clue,
    correctAnswer: answer,
    distractors,
    aliases,
    sport: topic,
    difficulty,
    kind,
    subjects: people,
    people,
  };
}

// ===========================================================================
// CLEVER THEMED CATEGORY TITLES (BUILT ON THE FLY PER TYPE + FACET)
// ===========================================================================

interface ThemeTitle {
  title: string;
  description: string;
}

const FACET_THEMES: Record<string, (facet: string) => ThemeTitle> = {
  pop_film_dir: (f) => ({ title: f === 'All' ? 'Behind the Camera' : `${f} Film Directors`, description: `Who directed these ${f === 'All' ? 'notable' : f} movies.` }),
  pop_film_title: (f) => ({ title: f === 'All' ? 'Name That Flick' : `${f} Cinema`, description: `Identify the ${f === 'All' ? '' : f + ' '}movie from its director and release year.` }),
  pop_film_year: (f) => ({ title: f === 'All' ? 'Box Office Calendar' : `${f} Movie Years`, description: `Pin down the release year of these ${f === 'All' ? '' : f + ' '}films.` }),
  pop_tv_net: (f) => ({ title: f === 'All' ? 'Channel Surfing' : `${f} TV Networks`, description: `Match these ${f === 'All' ? '' : f + ' '}shows to the network that aired them.` }),
  pop_tv_creator: (f) => ({ title: f === 'All' ? 'Showrunners' : `${f} TV Creators`, description: `The minds behind these ${f === 'All' ? '' : f + ' '}television series.` }),
  pop_tv_title: (f) => ({ title: f === 'All' ? 'Prime Time Picks' : `${f} Television`, description: `Name the ${f === 'All' ? '' : f + ' '}series from its creator and debut year.` }),
  pop_tv_year: (f) => ({ title: f === 'All' ? 'Season One Debuts' : `${f} TV Premieres`, description: `When did these ${f === 'All' ? '' : f + ' '}shows first hit the air?` }),
  pop_album_art: (f) => ({ title: f === 'All' ? 'Spin the Vinyl' : `${f} Albums`, description: `Match these ${f === 'All' ? '' : f + ' '}records to the artist or band.` }),
  pop_album_title: (f) => ({ title: f === 'All' ? 'Record Store Gems' : `${f} LP Drops`, description: `Name the ${f === 'All' ? '' : f + ' '}album from its artist and release year.` }),
  pop_album_year: (f) => ({ title: f === 'All' ? 'Album Anniversaries' : `${f} Album Years`, description: `When did these ${f === 'All' ? '' : f + ' '}albums drop?` }),
  pop_song_art: (f) => ({ title: f === 'All' ? 'Who Sang It?' : `${f} Hit Singles`, description: `Name the artist or band behind these ${f === 'All' ? '' : f + ' '}tracks.` }),
  pop_song_title: (f) => ({ title: f === 'All' ? 'Jukebox Classics' : `${f} Tracks`, description: `Identify the ${f === 'All' ? '' : f + ' '}single from its performer and year.` }),
  pop_song_year: (f) => ({ title: f === 'All' ? 'Chart History' : `${f} Song Years`, description: `Pin down the release year of these ${f === 'All' ? '' : f + ' '}singles.` }),
  pop_game_dev: (f) => ({ title: f === 'All' ? 'Pixel Makers' : `${f} Game Studios`, description: `Which studio developed these ${f === 'All' ? '' : f + ' '}video games.` }),
  pop_game_pub: (f) => ({ title: f === 'All' ? 'Press Start' : `${f} Game Publishers`, description: `Name the publisher behind these ${f === 'All' ? '' : f + ' '}titles.` }),
  pop_game_title: (f) => ({ title: f === 'All' ? 'Controller Classics' : `${f} Video Games`, description: `Name the ${f === 'All' ? '' : f + ' '}game from its studio and launch year.` }),
  pop_game_year: (f) => ({ title: f === 'All' ? 'Console Timeline' : `${f} Game Launches`, description: `When did these ${f === 'All' ? '' : f + ' '}video games debut?` }),
  pop_band_orig: (f) => ({ title: f === 'All' ? 'Band Hometowns' : `${f} Band Roots`, description: `Where these ${f === 'All' ? '' : f + ' '}musical groups got their start.` }),
  pop_band_year: (f) => ({ title: f === 'All' ? 'Origin Stories' : `${f} Band Formations`, description: `When these musical acts came together.` }),
  pop_celeb_stage: (f) => ({ title: f === 'All' ? 'Stage Names' : `${f} Stage Names`, description: `Famous stars by their real birth names.` }),
  pop_celeb_birth: (f) => ({ title: f === 'All' ? 'Star Birthplaces' : `${f} Star Roots`, description: `Where these actors, directors, and musicians were born.` }),
  pop_fandom_char: (f) => ({ title: f === 'All' ? 'Fictional Universes' : `${f} Characters`, description: `Match memorable characters to their home franchise.` }),
  pop_fandom_comic: (f) => ({ title: f === 'All' ? 'Panels & Pages' : `${f} Comics & Manga`, description: `The creators behind notable comics and manga.` }),
  pop_brand_founder: (f) => ({ title: f === 'All' ? 'Tech & Brand Founders' : `${f} Founders`, description: `The entrepreneurs who launched famous companies.` }),
  pop_brand_hq: (f) => ({ title: f === 'All' ? 'Corporate HQ' : `${f} Headquarters`, description: `Where major brands and tech firms are based.` }),
  pop_brand_year: (f) => ({ title: f === 'All' ? 'Founded In...' : `${f} Company Starts`, description: `The founding years of well-known companies.` }),
  pop_award_winner: (f) => ({ title: f === 'All' ? 'And the Winner Is...' : `${f} Winners`, description: `Major entertainment award winners across the years.` }),

  // CLASSIC
  cls_country_cap: (f) => ({ title: f === 'All' ? 'World Capitals' : `Capitals of ${f}`, description: `Name the capital city of each nation.` }),
  cls_cap_country: (f) => ({ title: f === 'All' ? 'Capital Match' : `${f} Nations`, description: `Identify the country from its capital city.` }),
  cls_city_country: (f) => ({ title: f === 'All' ? 'World Cities' : `Cities of ${f}`, description: `Place these world cities in their home country.` }),
  cls_us_city_state: (f) => ({ title: f === 'All' ? 'American Cities' : `U.S. Cities: ${f}`, description: `Which U.S. state is home to each city.` }),
  cls_river_country: (f) => ({ title: f === 'All' ? 'World Rivers' : `Rivers: ${f}`, description: `Match each river to the country it flows through.` }),
  cls_geo_country: (f) => ({ title: f === 'All' ? 'Peaks, Lakes & Isles' : `World ${f}`, description: `Locate notable mountains, lakes, islands, and volcanoes.` }),
  cls_country_curr: (f) => ({ title: f === 'All' ? 'World Currencies' : `Currencies: ${f}`, description: `Match each country to its official money.` }),
  cls_book_auth: (f) => ({ title: f === 'All' ? 'Classic Authors' : `${f} Literature`, description: `Who wrote these ${f === 'All' ? '' : f + ' '}books and works.` }),
  cls_book_title: (f) => ({ title: f === 'All' ? 'By the Book' : `${f} Titles`, description: `Identify the literary work from its author and year.` }),
  cls_book_year: (f) => ({ title: f === 'All' ? 'Literary Timeline' : `${f} Book Dates`, description: `When these notable books were first published.` }),
  cls_paint_artist: (f) => ({ title: f === 'All' ? 'Master Painters' : `${f} Paintings`, description: `Match famous paintings to the artist who made them.` }),
  cls_paint_year: (f) => ({ title: f === 'All' ? 'Gallery Dates' : `${f} Art Timeline`, description: `When these notable paintings were completed.` }),
  cls_sculp_artist: (f) => ({ title: f === 'All' ? 'Carved & Cast' : `${f} Sculptors`, description: `Identify the sculptor behind each work.` }),
  cls_music_comp: (f) => ({ title: f === 'All' ? 'Classical Composers' : `${f} Repertoire`, description: `Match operas, symphonies, and concertos to their composer.` }),
  cls_artist_mov: (f) => ({ title: f === 'All' ? 'Art Movements' : `${f} Movements`, description: `Connect painters and sculptors to their artistic movement.` }),
  cls_arch_who: (f) => ({ title: f === 'All' ? 'Master Architects' : `${f} Architecture`, description: `Who designed these notable buildings and landmarks.` }),
  cls_arch_country: (f) => ({ title: f === 'All' ? 'World Landmarks' : `Landmarks: ${f}`, description: `Locate famous architectural works by country.` }),
  cls_elem_name: (f) => ({ title: f === 'All' ? 'Periodic Table' : `Elements: ${f}`, description: `Identify chemical elements from their symbol and atomic number.` }),
  cls_elem_sym: (f) => ({ title: f === 'All' ? 'Element Symbols' : `Symbols: ${f}`, description: `Give the periodic table symbol for each element.` }),
  cls_nobel_who: (f) => ({ title: f === 'All' ? 'Nobel Laureates' : `${f} Laureates`, description: `Who claimed these Nobel Prizes.` }),
  cls_nobel_year: (f) => ({ title: f === 'All' ? 'Nobel Timeline' : `${f} Nobel Years`, description: `Pin down the year these laureates won the Nobel Prize.` }),
  cls_sci_country: (f) => ({ title: f === 'All' ? 'Great Minds' : `${f} Scientists`, description: `Match scientists and mathematicians to their country.` }),
  cls_space_op: (f) => ({ title: f === 'All' ? 'Space Missions' : `${f} Spaceflight`, description: `Which space agency operated each mission.` }),
  cls_battle_conf: (f) => ({ title: f === 'All' ? 'Fields of Battle' : `${f} Battles`, description: `Place historic battles into their larger war.` }),
  cls_battle_year: (f) => ({ title: f === 'All' ? 'Battle Dates' : `${f} Battle Years`, description: `When these historic battles were fought.` }),
  cls_war_year: (f) => ({ title: f === 'All' ? 'Wars in History' : `${f} Conflicts`, description: `The starting years of historic wars.` }),
  cls_treaty_year: (f) => ({ title: f === 'All' ? 'Treaties & Pacts' : `${f} Treaties`, description: `When these historic treaties were signed.` }),
  cls_state_cap: (f) => ({ title: f === 'All' ? 'State Capitals' : `U.S. Capitals: ${f}`, description: `Name the capital of each U.S. state.` }),
  cls_state_year: (f) => ({ title: f === 'All' ? 'Joining the Union' : `Statehood: ${f}`, description: `When U.S. states entered the Union.` }),
  cls_us_park_state: (f) => ({ title: f === 'All' ? 'American Landmarks' : `U.S. Parks & Sites`, description: `Which U.S. state is home to each park or landmark.` }),
  cls_pres_birth: (f) => ({ title: f === 'All' ? 'Presidential Roots' : `Presidents: ${f}`, description: `Birthplaces of U.S. presidents.` }),
  cls_hist_country: (f) => ({ title: f === 'All' ? 'Rulers & Thinkers' : `${f} History`, description: `Match monarchs, explorers, and philosophers to their nation.` }),
  cls_species_common: (f) => ({ title: f === 'All' ? 'Latin in Nature' : `Species: ${f}`, description: `Identify living species from their scientific binomial name.` }),
  cls_species_genus: (f) => ({ title: f === 'All' ? 'Taxonomy 101' : `Genera: ${f}`, description: `Match animals and plants to their scientific genus.` }),
  cls_dish_country: (f) => ({ title: f === 'All' ? 'World Kitchen' : `Cuisine: ${f}`, description: `Match traditional dishes, cheeses, and drinks to their homeland.` }),
  cls_myth_type: (f) => ({ title: f === 'All' ? 'Myth & Legend' : `${f} Mythology`, description: `Gods, heroes, and creatures of world mythology.` }),
  cls_uni_country: (f) => ({ title: f === 'All' ? 'World Universities' : `Universities: ${f}`, description: `Match major universities to their home country.` }),
  cls_uni_city: (f) => ({ title: f === 'All' ? 'College Towns' : `Campus Cities: ${f}`, description: `Which city is home to each university.` }),
  cls_uni_year: (f) => ({ title: f === 'All' ? 'Campus History' : `University Dates`, description: `The founding years of famous universities.` }),
  cls_museum_city: (f) => ({ title: f === 'All' ? 'Museum Hopping' : `Museums: ${f}`, description: `Which city is home to each museum.` }),
  cls_museum_country: (f) => ({ title: f === 'All' ? 'Great Museums' : `World Museums: ${f}`, description: `Match notable museums to their country.` }),
  cls_lang_family: (f) => ({ title: f === 'All' ? 'World Languages' : `Languages: ${f}`, description: `Match languages to their linguistic family.` }),
};

// ===========================================================================
// RUNTIME PACK STORE & ON-THE-FLY CATEGORY SYNTHESIS
// ===========================================================================

interface LoadedTopicPacks {
  manifest: PackManifest;
  packs: CompactPack[];
  loadedFiles: Set<string>;
  sharedPools: Record<string, string[]>;
  baseUrl: string;
  /** Indexed buckets: bucketKey -> { pack, type, facet, family, title, description, byDiff[1..5] } */
  buckets: ThemeBucket[];
  totalClues: number;
}

interface ThemeBucket {
  id: string;
  type: FactType;
  facet: string;
  family: string;
  title: string;
  description: string;
  byDiff: { pack: CompactPack; row: FactTuple }[][]; // indices 1..5
  total: number;
}

const PACK_STORE: Partial<Record<PackTopic, LoadedTopicPacks>> = {};
const PACK_LOADING = new Map<PackTopic, Promise<LoadedTopicPacks | null>>();

function buildBuckets(topic: PackTopic, packs: CompactPack[]): ThemeBucket[] {
  const map = new Map<string, ThemeBucket>();
  const prefix = topic === 'POP' ? 'popg' : 'classicg';

  for (const pack of packs) {
    for (const row of pack.rows) {
      const type = pack.types[row[1]];
      const facet = pack.facets[row[6]] ?? 'All';
      if (!type) continue;
      const diff = Math.max(1, Math.min(5, row[5]));
      const key = `${type}|${facet}`;
      let b = map.get(key);
      if (!b) {
        const theme = (FACET_THEMES[type] ?? ((f: string) => ({ title: f, description: 'Generated trivia category.' })))(facet);
        const slug = `${type.replace(/^(pop|cls)_/, '')}_${facet.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
        b = {
          id: `${prefix}_${slug}`,
          type,
          facet,
          family: FACT_META[type].family,
          title: theme.title,
          description: theme.description,
          byDiff: [[], [], [], [], [], []],
          total: 0,
        };
        map.set(key, b);
      }
      b.byDiff[diff].push({ pack, row });
      b.total++;
    }
  }

  // Keep only buckets that can fill at least one valid 5-tier ladder (all 5 tiers populated or adjacent)
  return [...map.values()].filter((b) => {
    let populated = 0;
    for (let d = 1; d <= 5; d++) if (b.byDiff[d].length > 0) populated++;
    return b.total >= 5 && populated >= 4;
  });
}

export function getLoadedPackStats(topic: GameTopic): { totalClues: number; bucketCount: number; packCount: number } | null {
  if (topic !== 'POP' && topic !== 'CLASSIC') return null;
  const loaded = PACK_STORE[topic];
  if (!loaded) return null;
  return { totalClues: loaded.totalClues, bucketCount: loaded.buckets.length, packCount: loaded.packs.length };
}

export function getGeneratedBucketFamily(categoryId: string): string | null {
  for (const topic of ['POP', 'CLASSIC'] as const) {
    const loaded = PACK_STORE[topic];
    if (!loaded) continue;
    const found = loaded.buckets.find((b) => b.id === categoryId);
    if (found) return found.family;
  }
  return null;
}

/**
 * Lazy-loads the split compact packs for POP or CLASSIC.
 * First wave fetches manifest.json + pools.json + 1 pack per family (~450 KB gzipped on phones),
 * then streams the remaining chunks quietly in the background so startup is instant while still
 * giving access to the full 60,000–96,000+ clue pool. Pass `loadAll: true` to await all chunks.
 */
export async function loadTopicPacks(
  topic: PackTopic,
  options: { baseUrl?: string; loadAll?: boolean } = {}
): Promise<LoadedTopicPacks | null> {
  const baseUrl = options.baseUrl ?? 'questions/packs';
  const loadAll = options.loadAll ?? false;
  if (PACK_STORE[topic]) {
    if (loadAll) await loadRemainingTopicPacks(topic);
    return PACK_STORE[topic]!;
  }
  const existing = PACK_LOADING.get(topic);
  if (existing) {
    const res = await existing;
    if (res && loadAll) await loadRemainingTopicPacks(topic);
    return res;
  }

  const task = (async () => {
    try {
      const slug = topic.toLowerCase();
      const mRes = await fetch(`${baseUrl}/${slug}/manifest.json`, { cache: 'no-cache' });
      if (!mRes.ok) return null;
      const manifest: PackManifest = await mRes.json();
      if (!Array.isArray(manifest.packs) || !manifest.packs.length) return null;

      const poolsRes = await fetch(`${baseUrl}/${slug}/pools.json`, { cache: 'no-cache' }).catch(() => null);
      const sharedPools: Record<string, string[]> = poolsRes && poolsRes.ok ? await poolsRes.json() : {};

      // Initial wave: first pack of each family (~10 small files) unless loadAll is requested
      const seenFam = new Set<string>();
      const initialEntries = loadAll
        ? manifest.packs
        : manifest.packs.filter((e) => {
            if (seenFam.has(e.family)) return false;
            seenFam.add(e.family);
            return true;
          });

      const loadedFiles = new Set<string>();
      const results = await Promise.all(
        initialEntries.map(async (entry) => {
          try {
            const r = await fetch(`${baseUrl}/${slug}/${entry.file}`, { cache: 'no-cache' });
            if (!r.ok) return null;
            const p = (await r.json()) as CompactPack;
            if (!p.pools) p.pools = sharedPools;
            loadedFiles.add(entry.file);
            return p;
          } catch {
            return null;
          }
        })
      );
      const packs = results.filter((p): p is CompactPack => p !== null && Array.isArray(p.rows));
      if (!packs.length) return null;
      const buckets = buildBuckets(topic, packs);
      const loaded: LoadedTopicPacks = {
        manifest,
        packs,
        loadedFiles,
        sharedPools,
        baseUrl,
        buckets,
        totalClues: manifest.totalClues,
      };
      PACK_STORE[topic] = loaded;

      // Quietly fetch remaining packs in the background in browser environments
      if (!loadAll && loadedFiles.size < manifest.packs.length && typeof setTimeout === 'function') {
        setTimeout(() => {
          loadRemainingTopicPacks(topic).catch(() => {});
        }, 50);
      }
      return loaded;
    } catch {
      return null;
    }
  })().finally(() => PACK_LOADING.delete(topic));

  PACK_LOADING.set(topic, task);
  return task;
}

const REMAINING_LOADING = new Map<PackTopic, Promise<void>>();

/** Loads any pack chunks not fetched in the initial wave and refreshes the bucket index. */
export async function loadRemainingTopicPacks(topic: PackTopic): Promise<void> {
  const loaded = PACK_STORE[topic];
  if (!loaded || loaded.loadedFiles.size >= loaded.manifest.packs.length) return;
  const inflight = REMAINING_LOADING.get(topic);
  if (inflight) return inflight;

  const task = (async () => {
    const slug = topic.toLowerCase();
    const missing = loaded.manifest.packs.filter((e) => !loaded.loadedFiles.has(e.file));
    if (!missing.length) return;
    // Fetch in small parallel batches of 6 to stay friendly on phones
    for (let i = 0; i < missing.length; i += 6) {
      const batch = missing.slice(i, i + 6);
      const fetched = await Promise.all(
        batch.map(async (entry) => {
          try {
            const r = await fetch(`${loaded.baseUrl}/${slug}/${entry.file}`, { cache: 'no-cache' });
            if (!r.ok) return null;
            const p = (await r.json()) as CompactPack;
            if (!p.pools) p.pools = loaded.sharedPools;
            loaded.loadedFiles.add(entry.file);
            return p;
          } catch {
            return null;
          }
        })
      );
      for (const p of fetched) if (p && Array.isArray(p.rows)) loaded.packs.push(p);
    }
    loaded.buckets = buildBuckets(topic, loaded.packs);
  })().finally(() => REMAINING_LOADING.delete(topic));

  REMAINING_LOADING.set(topic, task);
  return task;
}

export function isGeneratedCategoryId(id: string): boolean {
  return /^(popg|classicg)_/.test(id);
}

/**
 * Dynamically builds fresh themed TriviaCategory ladders from the loaded packs
 * for a single game board, using ONLY unseen clues (when history is active) and
 * enforcing exact difficulty tiers, unique answers, and non-overlapping people.
 */
export function synthesizeGeneratedCategories(
  topic: PackTopic,
  wantCount: number,
  difficulties: number[],
  values: number[],
  usedCategoryIds: Set<string>,
  usedFamilies: Set<string>,
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>,
  isSeen: (id: string) => boolean,
  random: () => number,
  recentCategories: Set<string> = new Set()
): TriviaCategory[] {
  const loaded = PACK_STORE[topic];
  if (!loaded || wantCount <= 0) return [];

  const prefix = topic === 'POP' ? 'popg' : 'classicg';
  const rowId = (pack: CompactPack, row: FactTuple) => {
    const t = pack.types[row[1]];
    return `${prefix}_${t.replace(/^(pop|cls)_/, '')}_${row[0]}`;
  };

  // Prefer buckets not used in this game, not in usedFamilies, and not in recent games
  const candidates = loaded.buckets.filter((b) => !usedCategoryIds.has(b.id) && !usedFamilies.has(b.family));
  if (!candidates.length) return [];

  // Weighted shuffle: buckets with more remaining clues and not played recently come first
  const scored = candidates.map((b) => {
    const recentPenalty = recentCategories.has(b.id) ? 6 : 0;
    // Quick estimate of unseen ratio via 5-point sample per bucket (O(1))
    let unseenEst = 0;
    for (let d = 1; d <= 5; d++) {
      const lst = b.byDiff[d];
      if (!lst.length) continue;
      const sample = lst[Math.floor(random() * lst.length)];
      if (!isSeen(rowId(sample.pack, sample.row))) unseenEst += lst.length;
    }
    const weight = Math.max(1, Math.min(400, unseenEst || 1));
    const key = recentPenalty + -Math.log(Math.max(1e-9, 1 - random())) / Math.sqrt(weight);
    return { b, key };
  });
  scored.sort((a, b) => a.key - b.key);

  const result: TriviaCategory[] = [];
  const localFamilies = new Set<string>(usedFamilies);

  for (const allowSeen of [false, true]) {
    if (result.length >= wantCount) break;
    for (const { b } of scored) {
      if (result.length >= wantCount) break;
      if (localFamilies.has(b.family) || usedCategoryIds.has(b.id)) continue;

      // Try to pick one clue per requested difficulty row (exact tier first, then ±1 fallback)
      const picked: QuestionClue[] = [];
      const localUsedIds = new Set<string>(usedQuestionIds);
      const localAnswers = new Set<string>(usedAnswers);

      let ok = true;
      for (const targetDiff of difficulties) {
        const tryDiffs = [targetDiff];
        if (targetDiff > 1) tryDiffs.push(targetDiff - 1);
        if (targetDiff < 5) tryDiffs.push(targetDiff + 1);

        let chosen: QuestionClue | null = null;
        for (const d of tryDiffs) {
          const list = b.byDiff[d];
          if (!list.length) continue;
          // Scan from a random offset so we never miss remaining unseen clues even at game 900+
          const start = Math.floor(random() * list.length);
          for (let t = 0; t < list.length; t++) {
            const item = list[(start + t) % list.length];
            const { pack, row } = item;
            const id = rowId(pack, row);
            if (localUsedIds.has(id)) continue;
            if (!allowSeen && isSeen(id)) continue;
            const ansNorm = normalizeAnswer(row[3]);
            if (!ansNorm || localAnswers.has(ansNorm) || localAnswers.has('named:' + ansNorm)) continue;
            const q = materializeTuple(topic, pack, row, b.title, b.id);
            if (!q) continue;
            if (q.people && q.people.some((p) => localAnswers.has(p))) continue;
            chosen = q;
            break;
          }
          if (chosen) break;
        }
        if (!chosen) {
          ok = false;
          break;
        }
        picked.push(chosen);
        localUsedIds.add(chosen.id);
        localAnswers.add(normalizeAnswer(chosen.correctAnswer));
        for (const p of chosen.people ?? []) localAnswers.add(p);
      }

      if (!ok || picked.length !== difficulties.length) continue;
      picked.sort((a, b) => a.difficulty - b.difficulty);
      const priced = picked.map((q, row) => ({ ...q, value: values[row] ?? q.value }));
      for (const q of priced) {
        usedQuestionIds.add(q.id);
        usedAnswers.add(normalizeAnswer(q.correctAnswer));
        for (const p of q.people ?? []) usedAnswers.add(p);
      }
      usedCategoryIds.add(b.id);
      localFamilies.add(b.family);
      result.push({
        id: b.id,
        title: b.title,
        description: b.description,
        sport: topic,
        clues: priced,
      });
    }
  }

  return result;
}

/**
 * Picks a fresh, hard (difficulty 4 or 5) Final Showdown clue from the generated packs
 * when hand-written Finals are exhausted or to mix in fresh Finals.
 */
export function synthesizeGeneratedFinal(
  topic: PackTopic,
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>,
  isSeen: (id: string) => boolean,
  random: () => number
): QuestionClue | null {
  const loaded = PACK_STORE[topic];
  if (!loaded || !loaded.buckets.length) return null;

  // Prefer non-year, high-difficulty clues for Final Showdown
  const goodBuckets = loaded.buckets.filter((b) => FACT_META[b.type].kind !== 'year' && (b.byDiff[5].length > 0 || b.byDiff[4].length > 0));
  if (!goodBuckets.length) return null;

  const prefix = topic === 'POP' ? 'popg' : 'classicg';
  for (const allowSeen of [false, true]) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const b = goodBuckets[Math.floor(random() * goodBuckets.length)];
      const pool = b.byDiff[5].length ? b.byDiff[5] : b.byDiff[4];
      if (!pool.length) continue;
      const { pack, row } = pool[Math.floor(random() * pool.length)];
      const finalId = `final_${prefix}_${b.type.replace(/^(pop|cls)_/, '')}_${row[0]}`;
      if (usedQuestionIds.has(finalId)) continue;
      if (!allowSeen && isSeen(finalId)) continue;
      const ansNorm = normalizeAnswer(row[3]);
      if (!ansNorm || usedAnswers.has(ansNorm) || usedAnswers.has('named:' + ansNorm)) continue;
      const q = materializeTuple(topic, pack, row, b.title, b.id);
      if (!q) continue;
      if (q.people && q.people.some((p) => usedAnswers.has(p))) continue;
      return {
        ...q,
        id: finalId,
        value: 0,
        final: true,
      };
    }
  }
  return null;
}

export function getGeneratedFinalCount(topic: GameTopic): number {
  if (topic !== 'POP' && topic !== 'CLASSIC') return 0;
  const loaded = PACK_STORE[topic];
  if (!loaded) return 0;
  return loaded.buckets
    .filter((b) => FACT_META[b.type].kind !== 'year')
    .reduce((n, b) => n + b.byDiff[5].length + b.byDiff[4].length, 0);
}
