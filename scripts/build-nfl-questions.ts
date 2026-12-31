/**
 * Builds the NFL question bank from nflverse open data (CC BY 4.0).
 *
 * Downloads the latest nflverse CSVs (draft picks, game results, player stats,
 * rosters, combine, trades), turns the facts into multiple-choice questions,
 * and writes public/questions/nfl.json for the game to load at runtime.
 *
 * Re-run it each week during the season and the "this season" categories pick
 * up the newest games. Question ids are stable hashes of the underlying fact,
 * so a device's "already seen" memory keeps working across rebuilds.
 *
 *   npx tsx scripts/build-nfl-questions.ts            # download fresh data
 *   npx tsx scripts/build-nfl-questions.ts --offline  # reuse .cache/nflverse
 */

import { parse } from 'csv-parse/sync';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { collegeAliases, collegeName } from '../colleges';
import { FINAL_CATEGORY_IDS } from '../triviaEngine';
import { bigPlays, clockPhrase, comebacks, PBP_COLUMNS, type BigPlay, type Play } from './big-plays';
import { fillGrader, grader, handWrittenFinal, type Grade, type Group } from './grading';
import { LEFT_OUT, fairChoices, learnTeams, People, type ChoiceContext } from './choices';
import { download, DownloadError } from './download';
import { seasonHistory, type SeasonHistory } from './history';
import { namesOfStadium, stadiumThen } from './stadium-names';
import { COUNT_LEAD, PICK_LEAD, SACKED_LEAD, SACK_LEAD, fixArticles, roughCount, roughSacks, roughYards } from './wording';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'nflverse');
const OUT = join(ROOT, 'public', 'questions', 'nfl.json');
const OFFLINE = process.argv.includes('--offline');
// Big plays and comebacks of finished seasons, boiled down from play-by-play once (see history.ts).
const HISTORY_FILE = join(ROOT, 'scripts', 'data', 'history.json');
const REBUILD_HISTORY = process.argv.includes('--history');

/**
 * Question ids to leave out: flagged with the game's Bad question button. The weekly refresh
 * collects them from the owner's "Bad questions" GitHub issues into .cache/skip-ids.txt;
 * scripts/skip-questions.txt holds any added by hand. Ids are the "nfl_..." ones in nfl.json.
 */
const SKIP_IDS = new Set(
  [join(dirname(fileURLToPath(import.meta.url)), 'skip-questions.txt'), join(dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'skip-ids.txt')]
    .filter((f) => existsSync(f))
    .flatMap((f) => readFileSync(f, 'utf8').match(/nfl_[0-9a-f]{12}/g) ?? [])
);

const RELEASES = 'https://github.com/nflverse/nflverse-data/releases/download';
const NFLDATA = 'https://raw.githubusercontent.com/nflverse/nfldata/master/data';

type Row = Record<string, string>;

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

/** Says it loudly: as an annotation on the weekly refresh run, and in capitals on a terminal. */
const warn = (msg: string) => console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `WARNING: ${msg}`);

/** A file's bytes from the cache, downloaded first when it is missing (or always, when not --offline). */
const fetchFile = (file: string, url: string, waitMs?: number) => download(CACHE, file, url, OFFLINE, waitMs);

const parseCsv = (bytes: Buffer): Row[] => fixNames(parse(bytes, { columns: true, skip_empty_lines: true, relax_quotes: true }));

/** A file the bank can't be built without: a failed download stops the build, so nothing is published. */
async function loadCsv(file: string, url: string): Promise<Row[]> {
  return parseCsv(await fetchFile(file, url));
}

/** The same for a gzipped file. */
async function loadGzCsv(file: string, url: string): Promise<Row[]> {
  return parseCsv(gunzipSync(await fetchFile(file, url)));
}

/**
 * A file of the season being played, which is not there before the season starts: empty when the
 * server says it does not exist (404). Any other failure stops the build.
 */
async function loadCsvIfExists(file: string, url: string): Promise<Row[]> {
  try {
    return await loadCsv(file, url);
  } catch (e) {
    if (!(e instanceof DownloadError) || e.status !== 404) throw e;
    warn(`${file} is not published yet, so the columns built from it are left out`);
    return [];
  }
}

/** The passers of a season's games, a few columns of a wide file: only the rows with "QB" in them are parsed. */
async function loadPassers(season: number, required: boolean): Promise<Row[]> {
  const file = `stats_player_week_${season}.csv`;
  try {
    const lines = (await fetchFile(file, `${RELEASES}/stats_player/${file}`)).toString('utf8').split('\n');
    return parseCsv(Buffer.from([lines[0], ...lines.slice(1).filter((l) => /\bQB\b/.test(l))].join('\n'))).filter((r) => num(r.attempts) > 0);
  } catch (e) {
    if (required || !(e instanceof DownloadError) || e.status !== 404) throw e;
    return [];
  }
}

/**
 * Play-by-play comes gzipped (~15 MB a season); only the columns big-plays.ts uses are kept.
 * A finished season's file must load (its Highlight Reel and Comeback Kings clues would vanish);
 * the current season's is a bonus, and the weekly column still gets its other storylines without it.
 */
async function loadPlayByPlay(season: number, required: boolean): Promise<Play[]> {
  const file = `pbp_${season}.csv.gz`;
  try {
    const keep = new Set<string>(PBP_COLUMNS);
    return parse(gunzipSync(await fetchFile(file, `${RELEASES}/pbp/play_by_play_${season}.csv.gz`)), {
      columns: (header: string[]) => header.map((h) => (keep.has(h) ? h : false)),
      skip_empty_lines: true,
      relax_quotes: true,
    });
  } catch (e) {
    if (required) throw e;
    warn(`No play-by-play for ${season}, so no big plays or comebacks from it: ${(e as Error).message}`);
    return [];
  }
}

/**
 * The players fantasy managers added most on Sleeper over the last week, most added first
 * (Sleeper's public API, no key needed). Empty when Sleeper can't be reached, and then the
 * fantasy pickups are left out of Lately in the NFL until the next build.
 */
async function loadSleeperTrending(): Promise<{ player_id: string; count: number }[]> {
  try {
    const rows = JSON.parse((await fetchFile('sleeper_trending.json', 'https://api.sleeper.app/v1/players/nfl/trending/add?lookback_hours=168&limit=40', 500)).toString('utf8'));
    return Array.isArray(rows) ? rows.filter((r) => r && r.player_id).map((r) => ({ player_id: String(r.player_id), count: Number(r.count) || 0 })) : [];
  } catch (e) {
    warn(`No Sleeper trending list, so Lately in the NFL has no fantasy pickups: ${(e as Error).message}`);
    return [];
  }
}

// Stadiums whose newest name in the source data is wrong, by stadium id. None today: the Texans' home
// went back from NRG Stadium to its first name, Reliant Stadium, before the 2026 season, as listed.
const STADIUM_NAME_NOW: Record<string, string> = {};

// Known spelling mistakes in the source data.
const NAME_FIXES: Record<string, string> = {
  'Klint Kubliak': 'Klint Kubiak',
  // One game row each: the first cost Kurt Warner a start in 1999 ("he started 15 games" of his 16).
  'Kurt Waner': 'Kurt Warner', 'Justin Herbery': 'Justin Herbert', 'Jay Rosburg': 'Jerry Rosburg',
  'Chler Jones': 'Chandler Jones', 'Bubby Brewster': 'Bubby Brister', 'Thaddeus Lewis': 'Thad Lewis', 'Phillip Walker': 'P.J. Walker', 'PJ Walker': 'P.J. Walker',
  // One man, one name: the one he was known by when he did what the clues tell. The files give every season
  // his latest name, or a short form no fan uses.
  'Mike Vick': 'Michael Vick', 'Matt Stafford': 'Matthew Stafford', 'Pat Surtain II': 'Patrick Surtain II',
  'Domanick Williams': 'Domanick Davis', 'Robbie Chosen': 'Robby Anderson', 'Shaquille Leonard': 'Darius Leonard',
};

/** Other names a player or coach can rightly be called when a clue asks for him. */
const ALSO_KNOWN_AS: Record<string, string[]> = {
  'Robby Anderson': ['Robbie Chosen', 'Robbie Anderson', 'Chosen Anderson'], 'Darius Leonard': ['Shaquille Leonard'], 'Domanick Davis': ['Domanick Williams'], 'Michael Vick': ['Mike Vick'],
  'P.J. Walker': ['Phillip Walker'], 'Chad Johnson': ['Chad Ochocinco', 'Ochocinco'], 'Josh Hines-Allen': ['Josh Allen'], 'Nnamdi Madubuike': ['Justin Madubuike'], 'Cadillac Williams': ['Carnell Williams'],
  'Sauce Gardner': ['Ahmad Gardner'], 'Riq Woolen': ['Tariq Woolen'], 'Matthew Stafford': ['Matt Stafford'], 'Deonte Harty': ['Deonte Harris'], 'Gabe Davis': ['Gabriel Davis'],
};

const NAME_COLUMNS = ['player_display_name', 'pfr_player_name', 'player_name', 'pfr_name', 'full_name', 'player', 'home_qb_name', 'away_qb_name', 'home_coach', 'away_coach'];
function fixNames(rows: Row[]): Row[] {
  for (const r of rows) for (const k of NAME_COLUMNS) if (NAME_FIXES[r[k]]) r[k] = NAME_FIXES[r[k]];
  return rows;
}

const num = (s: string | undefined) => (s === undefined || s === '' || s === 'NA' ? NaN : Number(s));

// ---------------------------------------------------------------------------
// Team names by era
// ---------------------------------------------------------------------------

const FIXED_TEAMS: Record<string, string> = {
  ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BUF: 'Buffalo Bills', CAR: 'Carolina Panthers',
  CHI: 'Chicago Bears', CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns', DAL: 'Dallas Cowboys',
  DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers', GNB: 'Green Bay Packers',
  IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs', KAN: 'Kansas City Chiefs',
  MIA: 'Miami Dolphins', MIN: 'Minnesota Vikings', NE: 'New England Patriots', NWE: 'New England Patriots',
  NO: 'New Orleans Saints', NOR: 'New Orleans Saints', NYG: 'New York Giants', NYJ: 'New York Jets',
  PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers', SEA: 'Seattle Seahawks', SF: 'San Francisco 49ers',
  SFO: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers', TAM: 'Tampa Bay Buccaneers',
  LAC: 'Los Angeles Chargers', SD: 'San Diego Chargers', SDG: 'San Diego Chargers',
  LA: 'Los Angeles Rams', LAR: 'Los Angeles Rams', RAM: 'Los Angeles Rams',
  LV: 'Las Vegas Raiders', LVR: 'Las Vegas Raiders', RAI: 'Los Angeles Raiders', PHO: 'Phoenix Cardinals',
  // The season rosters of 2002 to 2015 use these five codes.
  ARZ: 'Arizona Cardinals', BLT: 'Baltimore Ravens', CLV: 'Cleveland Browns', HST: 'Houston Texans', SL: 'St. Louis Rams',
};

/** Team name for an nflverse or Pro Football Reference code in a given season. */
function teamName(code: string, season: number): string {
  switch (code) {
    case 'WAS':
      return season <= 2019 ? 'Washington Redskins' : season <= 2021 ? 'Washington Football Team' : 'Washington Commanders';
    case 'OAK':
      return 'Oakland Raiders';
    case 'STL':
      return season <= 1987 ? 'St. Louis Cardinals' : 'St. Louis Rams';
    case 'HOU':
      return season <= 1996 ? 'Houston Oilers' : 'Houston Texans';
    case 'TEN':
      return season <= 1998 ? 'Tennessee Oilers' : 'Tennessee Titans';
    case 'BAL':
      return season <= 1983 ? 'Baltimore Colts' : 'Baltimore Ravens';
    case 'ARI':
      return season <= 1993 ? 'Phoenix Cardinals' : 'Arizona Cardinals';
  }
  const name = FIXED_TEAMS[code];
  if (!name) throw new Error(`Unknown team code ${code} (${season})`);
  return name;
}

/** Teams that moved keep their games: the Rams' data code is LA in every season, but a 1999 home game is listed under STL. */
const FRANCHISE: Record<string, string> = { STL: 'LA', LAR: 'LA', SD: 'LAC', OAK: 'LV' };
const franchise = (code: string) => FRANCHISE[code] ?? code;

const nickname = (full: string) =>
  full === 'Washington Football Team' ? 'Football Team' : full.split(' ').slice(-1)[0];
/** One key per franchise for a team name: its nickname, except for the two franchises that changed theirs. */
const franchiseOfName = (full: string) =>
  ({ Oilers: 'Titans', Redskins: 'Washington', 'Football Team': 'Washington', Commanders: 'Washington' } as Record<string, string>)[nickname(full)] ?? nickname(full);

/**
 * Head coaches the game rows get wrong. Nine coaches fired during a season are left on the sideline to
 * the end of it (which gave Jeff Fisher three Rams losses that were John Fassel's), and four changes are
 * put on the wrong week (Norv Turner's 13 games of 2000 are listed as Terry Robiskie's, and the other way
 * round). Each row: season, team, first and last day ('' = the rest of that season), who really coached.
 */
const SIDELINE_FIXES: [number, string, string, string, string][] = [
  [2000, 'ARI', '2000-10-23', '', 'Dave McGinnis'], // Vince Tobin was fired at 2-5, two games earlier than listed
  [2000, 'DET', '2000-10-20', '2000-11-05', 'Bobby Ross'], // he resigned at 5-4, two games later than listed
  [2000, 'WAS', '2000-09-19', '2000-12-03', 'Norv Turner'], // fired at 7-6; Terry Robiskie had only the last three
  [2007, 'ATL', '2007-12-10', '2007-12-10', 'Bobby Petrino'], // he left the day after this Monday night game
  [2015, 'MIA', '2015-10-05', '', 'Dan Campbell'], // for Joe Philbin, fired at 1-3
  [2015, 'TEN', '2015-11-02', '', 'Mike Mularkey'], // for Ken Whisenhunt, fired at 1-6
  [2016, 'LA', '2016-12-12', '', 'John Fassel'], // for Jeff Fisher, fired at 4-9
  [2019, 'CAR', '2019-12-02', '', 'Perry Fewell'], // for Ron Rivera, fired at 5-7
  [2024, 'NYJ', '2024-10-07', '', 'Jeff Ulbrich'], // for Robert Saleh, fired at 2-3
  [2024, 'NO', '2024-11-04', '', 'Darren Rizzi'], // for Dennis Allen, fired at 2-7
  [2024, 'CHI', '2024-11-29', '', 'Thomas Brown'], // for Matt Eberflus, fired at 4-8
  [2025, 'TEN', '2025-10-13', '', 'Mike McCoy'], // for Brian Callahan, fired at 1-5
  [2025, 'NYG', '2025-11-10', '', 'Mike Kafka'], // for Brian Daboll, fired at 2-8
];

/**
 * A starting quarterback's name typed wrong in a single game row ("Taysom Kyler Murray", "Kurt Waner"):
 * his id has the right one in every other game. Two names with no word in common are two people, and stay.
 */
function fixMistypedStarters(games: Row[]): void {
  // Two rows name Cam Newton, who was out hurt from Week 3 of 2019; the id beside his name is the man who started.
  for (const g of games) for (const side of ['home', 'away']) if (['2019_08_CAR_SF', '2019_09_TEN_CAR'].includes(g.game_id) && g[`${side}_qb_name`] === 'Cam Newton') g[`${side}_qb_name`] = 'Kyle Allen';
  const spellings = new Map<string, Map<string, number>>();
  for (const g of games) for (const side of ['home', 'away']) {
    const id = g[`${side}_qb_id`], name = g[`${side}_qb_name`];
    if (!id || id === 'NA' || !name) continue;
    const m = spellings.get(id) ?? new Map<string, number>();
    spellings.set(id, m.set(name, (m.get(name) ?? 0) + 1));
  }
  for (const g of games) for (const side of ['home', 'away']) {
    const names = spellings.get(g[`${side}_qb_id`]), name = g[`${side}_qb_name`];
    if (!names || names.size < 2 || names.get(name) !== 1) continue;
    const [usual, n] = [...names].sort((a, b) => b[1] - a[1])[0];
    if (n >= 5 && usual.split(' ').some((w) => name.split(' ').includes(w))) g[`${side}_qb_name`] = usual;
  }
}

const AFC = new Set(['BAL', 'BUF', 'CIN', 'CLE', 'DEN', 'HOU', 'IND', 'JAX', 'KC', 'LV', 'OAK', 'LAC', 'SD', 'MIA', 'NE', 'NYJ', 'PIT', 'TEN']);
const conference = (code: string, season: number) => (AFC.has(code) || (code === 'SEA' && season < 2002) ? 'AFC' : 'NFC');

function teamsInSeason(season: number, games: Row[]): string[] {
  const codes = new Set<string>();
  for (const g of games) if (num(g.season) === season) codes.add(g.home_team), codes.add(g.away_team);
  return [...codes].map((c) => teamName(c, season));
}

// ---------------------------------------------------------------------------
// Question building helpers
// ---------------------------------------------------------------------------

interface Entry {
  id: string;
  clue: string;
  answer: string;
  distractors: string[];
  aliases: string[];
  difficulty: number;
  /** Who Am I?: the clue split into hints, hardest first, shown one at a time in a game. */
  hints?: string[];
  /** Good enough to end a game on as the Final Showdown (see grading.ts); left out when it isn't. */
  final?: boolean;
  /** How hard it really is and why (not written to the bank). */
  grade?: Grade;
  /** What the answer is, where the builder knows for certain (see kindOfAnswer). The game's judge reads it. */
  kind?: AnswerKind;
}

interface Category {
  id: string;
  title: string;
  sport: 'NFL';
  description: string;
  entries: Entry[];
}

const categories = new Map<string, Category>();

function category(id: string, title: string, description: string): Category {
  let c = categories.get(id);
  if (!c) {
    c = { id: `nfl_${id}`, title, sport: 'NFL', description, entries: [] };
    categories.set(id, c);
  }
  return c;
}

const clamp = (d: number) => Math.max(1, Math.min(5, Math.round(d)));

/** One of a few phrasings, the same one on every rebuild, so a column's clues don't all sound alike. */
const pick = <T,>(key: string, options: T[]): T => options[parseInt(createHash('sha1').update(key).digest('hex').slice(0, 6), 16) % options.length];
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const hashId = (key: string) => 'nfl_' + createHash('sha1').update(key).digest('hex').slice(0, 12);

function shuffle<T>(items: T[], seed: string): T[] {
  // Seeded so rebuilding with the same data gives the same distractors.
  let h = parseInt(createHash('sha1').update(seed).digest('hex').slice(0, 8), 16);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Distractors to choose from, best first: preferred ones, then the rest of the pool. add() keeps 7, after dropping what the clue rules out. */
function pickDistractors(answer: string, preferred: string[], pool: string[], key: string): string[] {
  const out: string[] = [];
  const seen = new Set([answer.toLowerCase()]);
  for (const d of [...preferred, ...shuffle(pool, key)]) {
    const k = d.toLowerCase();
    if (!d || seen.has(k)) continue;
    seen.add(k);
    out.push(d);
    if (out.length === 40) break;
  }
  return out;
}
/** Who and what makes a fair wrong answer (see choices.ts); set once the data is loaded. */
let choiceFacts: (ChoiceContext & { season: number }) | null = null;

/** "Gardner Minshew II" and "Gardner Minshew" as one. */
const plainName = (name: string) => name.toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z]/g, '').replace(/^mitchelltrubisky$/, 'mitchtrubisky');

function nameAliases(name: string): string[] {
  const parts = name.replace(/\b(Jr\.|Sr\.|II|III|IV)$/, '').trim().split(' ');
  return [name, parts[parts.length - 1], ...(ALSO_KNOWN_AS[name] ?? [])];
}

// Cities with more than one team: "New York" alone doesn't say Giants or Jets.
const SHARED_CITIES = new Set(['New York', 'Los Angeles']);

function teamAliases(full: string): string[] {
  const city = full.replace(` ${nickname(full)}`, '');
  return [full, nickname(full), ...(SHARED_CITIES.has(city) ? [] : [city])];
}

/** A wrong answer the clue already names is a free elimination ("beat the Titans" offering the Titans). */
function namedInClue(clue: string, d: string): boolean {
  const words = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const shown = words(clue);
  if (d.length > 3 && shown.includes(words(d))) return true;
  // A team the clue calls by its nickname ("beating the Eagles").
  const nick = d.split(' ').slice(-1)[0];
  return d.includes(' ') && TEAM_WORDS.has(nick) && shown.includes(words(nick));
}
const TEAM_WORDS = new Set(['Cardinals', 'Falcons', 'Ravens', 'Bills', 'Panthers', 'Bears', 'Bengals', 'Browns', 'Cowboys', 'Broncos', 'Lions', 'Packers', 'Texans', 'Colts', 'Jaguars', 'Chiefs', 'Raiders', 'Chargers', 'Rams', 'Dolphins', 'Vikings', 'Patriots', 'Saints', 'Giants', 'Jets', 'Eagles', 'Steelers', '49ers', 'Seahawks', 'Buccaneers', 'Titans', 'Commanders', 'Redskins', 'Oilers']);

type AnswerKind = 'person' | 'team' | 'college' | 'stadium' | 'number' | 'year' | 'score' | 'other';
const ANSWER_KINDS = ['person', 'team', 'college', 'stadium', 'number', 'year', 'score', 'other'];
const NAME_SHAPE = /^[A-Z][A-Za-z.'\-]*( [A-Z][A-Za-z.'\-]*){1,3}$/;
// Schools seen in the college columns, so a school asked about in a later column is known too.
const knownColleges = new Set<string>();

/**
 * What an answer is, so the game's judge knows which short forms count (a last name for a person,
 * a nickname for a team, "Lambeau" for Lambeau Field). Only what is certain: digits, a team of any
 * era, a school in a college column, a player or coach from the data (or a column that passes
 * nameAliases), a stadium by its last word. Anything else gets no kind, and the game guesses.
 */
function kindOfAnswer(cat: Category, answer: string, aliases: string[]): AnswerKind | undefined {
  if (/^(19|20)\d\d$/.test(answer)) return 'year';
  if (/^\d[\d,]*$/.test(answer)) return 'number';
  if (/^\d{1,2}\s*[-\u2013]\s*\d{1,2}$/.test(answer)) return 'score';
  if (answer === 'Washington Football Team' || (answer.includes(' ') && TEAM_WORDS.has(answer.split(' ').slice(-1)[0]))) return 'team';
  if (cat.id.startsWith('nfl_colleges_')) return 'college';
  const passedAsName = aliases.length === 2 && aliases[0] === answer && aliases[1] === nameAliases(answer)[1] && NAME_SHAPE.test(answer);
  if (grader.find(answer) || passedAsName) return 'person';
  if (knownColleges.has(answer)) return 'college';
  if (/\b(Stadium|Field|Dome|Superdome|Coliseum)$|\bField at /.test(answer)) return 'stadium';
  return undefined;
}

function add(
  cat: Category,
  key: string,
  clue: string,
  answer: string,
  distractors: string[],
  difficulty: number,
  aliases: string[] = [answer],
  /** Given by hand (scripts/data/legends.json); otherwise worked out from what the builder knows. */
  givenKind?: string,
  /** People who are never a wrong answer here, because the clue fits them too (see ClueFacts). */
  fitsToo: string[] = []
) {
  // Questions flagged as bad in a game (see SKIP_IDS) are left out, and so is anything the data has no answer for.
  if (SKIP_IDS.has(hashId(key)) || !answer || !answer.trim()) return;
  if (!key.startsWith('hand_') && [...LEFT_OUT].some((n) => answer === n || clue.includes(n))) return;
  // Nothing the clue names, and no Round 1 for a player who "lasted until" a later round.
  distractors = distractors.filter((d) => !namedInClue(clue, d) && !(/lasted until this round/.test(clue) && d === 'Round 1'));
  if (distractors.length < 3) return; // not enough plausible wrong answers to ask it fairly
  // How hard it really is, on one scale for the whole bank: a star's name is easier to come up
  // with than a role player's, last season easier than 2003, a team easier than a score.
  const grade = grader.grade({ categoryId: cat.id, key, clue, answer, base: difficulty });
  // Tidy what the data leaves behind: "Orlando Brown Jr..", a name with a trailing space.
  clue = fixArticles(clue).replace(/\s{2,}/g, ' ').replace(/ ([.,])/g, '$1').replace(/\.\.(?!\.)/g, '.');
  answer = answer.trim();
  if (cat.id.startsWith('nfl_colleges_')) for (const school of [answer, ...distractors.slice(0, 7)]) knownColleges.add(school);
  const kind = givenKind && ANSWER_KINDS.includes(givenKind) ? (givenKind as AnswerKind) : kindOfAnswer(cat, answer, aliases.map((a) => a.trim()));
  // The hand-written columns (scripts/data/legends.json) come with wrong answers picked by hand.
  distractors = choiceFacts && !key.startsWith('hand_')
    ? fairChoices(choiceFacts, { clue, categoryId: cat.id, season: choiceFacts.season, fitsToo }, hashId(key), answer, kind, distractors)
    : distractors.slice(0, 7);
  cat.entries.push({
    id: hashId(key),
    clue,
    answer,
    distractors,
    aliases: [...new Set(aliases.map((a) => a.toLowerCase()))],
    difficulty: clamp(difficulty),
    grade,
    ...(kind ? { kind } : {}),
  });
}

/** "the Georgia Dome", "the Rose Bowl", but "Raymond James Stadium". */
function theStadium(name: string): string {
  return /(Dome|Superdome|Metrodome|Bowl|Coliseum)$/.test(name) && !/^The /.test(name) ? `the ${name}` : name;
}

function roman(n: number): string {
  if (n === 50) return '50';
  const map: [number, string][] = [[90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of map) while (n >= v) (out += s), (n -= v);
  return out;
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Older facts are harder. */
function ageDifficulty(season: number, latest: number, base: number): number {
  const age = latest - season;
  return base + (age <= 5 ? 0 : age <= 12 ? 1 : 2);
}

/** Sorted leaders for a stat; returns null when the top spot is tied or too close to call. */
function leaders<T>(rows: T[], value: (r: T) => number, minGap: number): T[] | null {
  const sorted = rows.filter((r) => value(r) > 0).sort((a, b) => value(b) - value(a));
  if (sorted.length < 4 || value(sorted[0]) - value(sorted[1]) < minGap) return null;
  return sorted;
}

// ---------------------------------------------------------------------------
// Jeopardy-style wording
// ---------------------------------------------------------------------------

// Clues are statements with a "this" in them, like a game-show board, and they
// give two or three hints (team, college, numbers) instead of a bare fact.

const POSITION_WORDS: Record<string, string> = {
  QB: 'quarterback', RB: 'running back', FB: 'fullback', WR: 'receiver', TE: 'tight end',
  T: 'tackle', G: 'guard', C: 'center', OL: 'offensive lineman', DE: 'defensive end', DT: 'defensive tackle',
  NT: 'nose tackle', DL: 'defensive lineman', LB: 'linebacker', OLB: 'linebacker', ILB: 'linebacker',
  DB: 'defensive back', CB: 'cornerback', S: 'safety', SAF: 'safety', FS: 'safety', SS: 'safety',
  K: 'kicker', P: 'punter', LS: 'long snapper',
};
const posWord = (pos: string) => POSITION_WORDS[pos] ?? 'player';

/** Positions that make fair wrong answers for each other. */
const POSITION_GROUPS: Record<string, string> = {
  QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', T: 'OL', G: 'OL', C: 'OL', OL: 'OL',
  DE: 'DL', DT: 'DL', NT: 'DL', DL: 'DL', LB: 'LB', OLB: 'LB', ILB: 'LB',
  DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB',
};
const posGroup = (pos: string) => POSITION_GROUPS[pos] ?? pos;

const fmt = (n: number) => n.toLocaleString('en-US');
const times = (n: number, what: string) => (n === 1 ? `a ${what}` : `${n}-time ${what}`);
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** "a first-round pick (10th overall)" and friends. */
const ROUND_WORDS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
function draftSlot(round: number, pick: number): string {
  if (pick === 1) return 'the No. 1 overall pick';
  const r = ROUND_WORDS[round - 1] ?? ordinal(round);
  return `${r === 'eighth' || r === 'eleventh' ? 'an' : 'a'} ${r}-round pick (${ordinal(pick)} overall)`;
}

/** The last season with a Super Bowl played, set when the games are loaded. */
let lastFinished = 0;
/** Did he play last season or this one? Then his honours may grow any day (the draft file is weeks behind). */
const adding = (d: Row) => num(d.to) >= lastFinished;
/** "3-time Pro Bowl", said for a man still playing so that it stays true after the next Pro Bowl. */
const proBowlTag = (d: Row, noun = 'Pro Bowl') =>
  adding(d) && num(d.probowls) >= 2 ? `${num(d.probowls) >= 5 ? 'perennial' : 'multi-time'} ${noun}` : num(d.probowls) === 1 ? noun : `${num(d.probowls)}-time ${noun}`;

/** The headline numbers of a drafted player's career, for "he went on to..." hints. */
function careerFeats(d: Row): string[] {
  // A man still playing adds to his numbers every Sunday, and the draft file is a week or two behind.
  const playing = adding(d);
  const total = (v: number, step: number) => (playing ? `more than ${fmt((Math.ceil(v / step) - 1) * step)}` : fmt(v));
  // Sacks count from 1982, and the file adds the unofficial ones of earlier seasons (Lawrence Taylor's 1981).
  const sacksCount = num(d.season) >= 1982;
  const feats: string[] = [];
  const pb = num(d.probowls), ap = num(d.allpro);
  if (d.hof === 'TRUE') feats.push('reached the Hall of Fame');
  if (ap >= 2) feats.push(playing ? 'has been a first-team All-Pro more than once' : `was named first-team All-Pro ${ap === 2 ? 'twice' : `${ap} times`}`);
  else if (pb >= 2) feats.push(!playing ? `made ${pb} Pro Bowls` : pb >= 5 ? 'has been to at least 5 Pro Bowls' : 'has been to the Pro Bowl more than once');
  const group = posGroup(d.position), has = (past: string, now = past) => (playing ? `has ${now}` : past);
  if (group === 'QB' && num(d.pass_yards) >= 15000) feats.push(`${has('threw', 'thrown')} for ${total(num(d.pass_yards), 1000)} yards`);
  if (group === 'RB' && num(d.rush_yards) >= 5000) feats.push(`${has('ran', 'run')} for ${total(num(d.rush_yards), 1000)} yards`);
  if ((group === 'WR' || group === 'TE') && num(d.rec_yards) >= 5000) feats.push(`${has('caught')} passes for ${total(num(d.rec_yards), 1000)} yards`);
  if (num(d.def_sacks) >= 41 && sacksCount) feats.push(`${has('piled')} up ${playing ? total(num(d.def_sacks), 10) : num(d.def_sacks)} sacks`);
  if (num(d.def_ints) >= 26) feats.push(`${has('picked')} off ${total(num(d.def_ints), 5)} passes`);
  return feats.slice(0, 2);
}

/**
 * What a school's teams are called, for the easy college clues. `known`: the name belongs to one big
 * school, so a fan hears "Buckeyes" and says Ohio State; Tigers and Bulldogs are several schools.
 */
const SCHOOL_TEAMS: Record<string, { name: string; known: boolean }> = Object.fromEntries([
  ...[['Alabama', 'Crimson Tide'], ['Ohio State', 'Buckeyes'], ['Michigan', 'Wolverines'], ['Texas', 'Longhorns'], ['Notre Dame', 'Fighting Irish'], ['Tennessee', 'Volunteers'],
    ['Oklahoma', 'Sooners'], ['Nebraska', 'Cornhuskers'], ['Florida', 'Gators'], ['Florida State', 'Seminoles'], ['USC', 'Trojans'], ['UCLA', 'Bruins'], ['Penn State', 'Nittany Lions'],
    ['Miami', 'Hurricanes'], ['Texas A&M', 'Aggies'], ['Oregon', 'Ducks'], ['Wisconsin', 'Badgers'], ['Iowa', 'Hawkeyes'], ['Virginia Tech', 'Hokies'], ['Purdue', 'Boilermakers'],
    ['North Carolina', 'Tar Heels'], ['Arkansas', 'Razorbacks'], ['Michigan State', 'Spartans'], ['Texas Tech', 'Red Raiders'], ['West Virginia', 'Mountaineers'], ['Syracuse', 'Orangemen'], ['Georgia Tech', 'Yellow Jackets']].map(([s, name]) => [s, { name, known: true }]),
  ...[['LSU', 'Tigers'], ['Clemson', 'Tigers'], ['Auburn', 'Tigers'], ['Georgia', 'Bulldogs'], ['Pittsburgh', 'Panthers'], ['California', 'Golden Bears'], ['Oklahoma State', 'Cowboys'],
    ['Louisville', 'Cardinals'], ['Boston College', 'Eagles'], ['Fresno State', 'Bulldogs'], ['Utah', 'Utes'], ['TCU', 'Horned Frogs'], ['SMU', 'Mustangs'], ['Washington', 'Huskies'],
    ['Miami of Ohio', 'RedHawks'], ['Delaware', 'Blue Hens'], ['South Carolina', 'Gamecocks']].map(([s, name]) => [s, { name, known: false }]),
]);

/**
 * Who Am I? clues for stars the draft data doesn't have: they went undrafted, or were drafted before
 * 1980. Name, position group, then the hints, hardest first. Finished careers only, so nothing goes stale.
 */
const UNDRAFTED_STARS: [string, string, ...string[]][] = [
  ['Kurt Warner', 'QB', 'I played my college ball at Northern Iowa, and nobody drafted me.', 'I stocked grocery shelves and starred in the Arena League before my break.', 'I started Super Bowls for two different teams.', 'I was the quarterback of the Rams\' "Greatest Show on Turf."'],
  ['Tony Romo', 'QB', 'I came out of Eastern Illinois, and nobody drafted me.', 'I took over the starting job in the middle of the 2006 season.', 'You may know my voice: I went from the field straight to the CBS booth.', 'I was a Cowboys quarterback for my whole career.'],
  ['Warren Moon', 'QB', 'I won the Rose Bowl with Washington, but no NFL team drafted me.', 'I won five straight Grey Cups in Canada first.', 'I made nine Pro Bowls, and there is a bust of me in Canton.', 'I ran the run-and-shoot as the Oilers quarterback.'],
  ['Jeff Garcia', 'QB', 'I played at San Jose State, and nobody drafted me.', 'I won a Grey Cup with Calgary before the NFL gave me a chance.', 'I had to follow Steve Young.', 'I made three Pro Bowls as a 49ers quarterback.'],
  ['Jake Delhomme', 'QB', 'I am a Louisiana native, and nobody drafted me.', 'I was once Kurt Warner\'s backup in NFL Europe.', 'I threw for 323 yards in a Super Bowl and lost by a field goal.', 'I was the Panthers quarterback in the 2003 season.'],
  ['Antonio Gates', 'TE', 'I played basketball, not football, at Kent State.', 'No NFL team drafted me in 2003.', 'I retired with 116 touchdown catches.', 'I was a Chargers tight end for my whole career.'],
  ['James Harrison', 'LB', 'I went undrafted out of Kent State and was cut several times.', 'I was the Defensive Player of the Year in 2008.', 'I ran an interception back 100 yards in Super Bowl XLIII.', 'I made my name as a Steelers linebacker.'],
  ['Wes Welker', 'WR', 'I went undrafted out of Texas Tech.', 'I caught more than 100 passes in a season five times.', 'I led the league in catches in 2009 and 2011.', 'I was the Patriots receiver in the slot for Tom Brady.'],
  ['Arian Foster', 'RB', 'I went undrafted out of Tennessee.', 'I bowed after my touchdowns.', 'I led the NFL in rushing in 2010.', 'I made my name as a Texans running back.'],
  ['Priest Holmes', 'RB', 'I backed up Ricky Williams at Texas and went undrafted.', 'I won a ring with the 2000 Ravens as a part-time player.', 'I scored 27 touchdowns in 2003.', 'I made my name as a Chiefs running back.'],
  ['Willie Parker', 'RB', 'I hardly played as a senior at North Carolina and went undrafted.', 'My nickname was "Fast Willie."', 'I ran 75 yards for a touchdown in Super Bowl XL.', 'I made my name as a Steelers running back.'],
  ['Rod Smith', 'WR', 'I went undrafted out of Missouri Southern.', 'My first NFL catch was a game-winning touchdown.', 'I caught an 80-yard touchdown from John Elway in a Super Bowl.', 'I was a Broncos receiver for my whole career.'],
  ['Victor Cruz', 'WR', 'I went undrafted out of Massachusetts.', 'I once scored on a 99-yard catch against the Jets.', 'My touchdown dance was the salsa.', 'I was a Giants receiver on a Super Bowl winner.'],
  ['Wayne Chrebet', 'WR', 'I played at Hofstra, where my future team held its training camp.', 'Nobody drafted me in 1995, and I started the summer near the bottom of the depth chart.', 'Third down was my down, and No. 80 was my number.', 'I was a Jets receiver for my whole career.'],
  ['Malcolm Butler', 'DB', 'I went undrafted out of West Alabama.', 'I once worked at a Popeyes.', 'I made one of the most famous plays in Super Bowl history as a rookie.', 'I was the Patriots cornerback who picked off Russell Wilson at the goal line.'],
  ['John Randle', 'DL', 'I went undrafted in 1990 out of a small Texas school.', 'I wore face paint and never stopped talking.', 'I had more than 130 sacks, and there is a bust of me in Canton.', 'I made my name as a Vikings defensive tackle.'],
  ['Adam Vinatieri', 'ST', 'I went undrafted out of South Dakota State and started out in Europe.', 'I played until I was 46.', 'I retired as the leading scorer in NFL history.', 'I was the Patriots kicker who won the Tuck Rule game in the snow.'],
  ['Joe Montana', 'QB', 'I won a national title at Notre Dame.', '81 players were drafted ahead of me in 1979.', 'I won all four Super Bowls I started.', 'I made my name as a 49ers quarterback.'],
  ['Walter Payton', 'RB', 'I came out of Jackson State.', 'I ran for 275 yards in a game in 1977, with the flu.', 'My nickname was "Sweetness."', 'I was a Bears running back for my whole career.'],
  ['Terry Bradshaw', 'QB', 'I came out of Louisiana Tech.', 'I was the first pick of the 1970 draft.', 'I won all four Super Bowls I started.', 'I was a Steelers quarterback for my whole career.'],
];

const joinAnd = (parts: string[]) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

// ---------------------------------------------------------------------------
// Pick'em: three of the coming week's games to pick at the end of a game, and recent winners
// so the next game can pay out the right picks.
// ---------------------------------------------------------------------------

/** What fans call each playoff round. */
const PLAYOFF_ROUNDS: Record<string, string> = { WC: 'Wild Card round', DIV: 'Divisional round', CON: 'Conference title games', SB: 'the Super Bowl' };

export function pickemData(games: Row[], now: Date) {
  const today = now.toISOString().slice(0, 10);
  const upcoming = games
    .filter((g) => g.home_score === '' && g.gameday >= today && g.away_team && g.home_team)
    .sort((a, b) => (a.gameday + a.gametime).localeCompare(b.gameday + b.gametime));
  const first = upcoming[0];
  const week = first ? upcoming.filter((g) => g.season === first.season && g.week === first.week && g.game_type === first.game_type) : [];
  // The night games first (Thursday, Sunday and Monday night), then the closest spreads.
  const night = (g: Row) => (g.weekday !== 'Sunday' || g.gametime >= '19:00' ? 0 : 1);
  const label = (g: Row) =>
    g.weekday === 'Thursday' ? 'Thursday Night' : g.weekday === 'Monday' ? 'Monday Night' : g.weekday === 'Sunday' && g.gametime >= '19:00' ? 'Sunday Night' : g.weekday;
  const picked = [...week]
    .sort((a, b) => night(a) - night(b) || Math.abs(num(a.spread_line)) - Math.abs(num(b.spread_line)) || a.game_id.localeCompare(b.game_id))
    .slice(0, 3)
    .sort((a, b) => (a.gameday + a.gametime).localeCompare(b.gameday + b.gametime));
  const season = first ? num(first.season) : 0;
  const results: Record<string, string> = {};
  for (const g of games) {
    if (g.home_score === '' || num(g.season) < season - 1) continue;
    if (g.gameday < new Date(now.getTime() - 60 * 86400000).toISOString().slice(0, 10)) continue;
    const h = num(g.home_score), a = num(g.away_score);
    results[g.game_id] = h > a ? g.home_team : a > h ? g.away_team : 'TIE';
  }
  return {
    week: !first ? '' : first.game_type === 'REG' ? `Week ${first.week}` : PLAYOFF_ROUNDS[first.game_type] ?? 'the playoffs',
    games: picked.map((g) => ({
      id: g.game_id,
      day: g.gameday,
      label: label(g),
      away: g.away_team,
      home: g.home_team,
      awayName: teamName(g.away_team, season),
      homeName: teamName(g.home_team, season),
    })),
    results,
  };
}

/** The week from which there is enough of a season for the "Season So Far" column. */
const SEASON_SO_FAR_FROM = 3;

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(OFFLINE ? 'Using cached nflverse data' : 'Downloading nflverse data...');
  const [games, draft, combine, trades] = await Promise.all([
    loadCsv('games.csv', `${NFLDATA}/games.csv`),
    loadCsv('draft_picks.csv', `${RELEASES}/draft_picks/draft_picks.csv`),
    loadCsv('combine.csv', `${RELEASES}/combine/combine.csv`),
    loadCsv('trades.csv', `${NFLDATA}/trades.csv`),
  ]);

  // Schools the way a host says them: "Boston College", "Ohio State", "Miami of Ohio".
  for (const d of draft) d.college = collegeName(d.college);
  for (const c of combine) c.school = collegeName(c.school);
  for (const g of games) for (const side of ['home', 'away']) {
    const fix = SIDELINE_FIXES.find(([s, team, from, to]) => s === num(g.season) && team === franchise(g[`${side}_team`]) && g.gameday >= from && (!to || g.gameday <= to));
    if (fix) g[`${side}_coach`] = fix[4];
  }
  // Every building under the name it had that day, and all its names for whoever answers with another one.
  const stadiumNamesById = new Map<string, Set<string>>();
  for (const g of games) if (g.stadium) {
    const listed = g.stadium;
    g.stadium = stadiumThen(g.stadium_id, listed, num(g.season), g.game_type);
    if (g.stadium_id && (!/^Tottenham/.test(g.stadium) || g.stadium_id === 'LON02')) stadiumNamesById.set(g.stadium_id, (stadiumNamesById.get(g.stadium_id) ?? new Set<string>()).add(listed).add(g.stadium));
  }
  const stadiumAliases = (g: Row) => namesOfStadium(g.stadium_id, new Set([g.stadium, ...(stadiumNamesById.get(g.stadium_id) ?? [])]));
  const played = games.filter((g) => g.home_score !== '' && g.away_score !== '');
  fixMistypedStarters(games);
  // Quarterbacks by player id, spelled the way the rest of the bank spells them. The play-by-play
  // knows a passer by id, and that is how a comeback remembers who led it.
  const qbNameById = new Map<string, string>();
  for (const g of games) for (const side of ['home', 'away']) if (g[`${side}_qb_id`] && g[`${side}_qb_name`]) qbNameById.set(g[`${side}_qb_id`], g[`${side}_qb_name`]);
  const currentSeason = Math.max(...games.map((g) => num(g.season)));
  const lastComplete = Math.max(...played.filter((g) => g.game_type === 'SB').map((g) => num(g.season)));
  lastFinished = lastComplete;
  const currentWeeks = played.filter((g) => num(g.season) === currentSeason && g.game_type === 'REG').map((g) => num(g.week));
  const throughWeek = currentWeeks.length ? Math.max(...currentWeeks) : 0;
  // Only count the latest week once every game in it is final.
  const weekDone = (w: number) =>
    games.filter((g) => num(g.season) === currentSeason && num(g.week) === w).every((g) => g.home_score !== '');
  const latestFullWeek = weekDone(throughWeek) ? throughWeek : throughWeek - 1;
  // A season is being played from the end of Week 1 to the Super Bowl. The columns about it (This Week,
  // the season so far, today's coaches, stadiums and stars) are written only then.
  const seasonOn = currentSeason !== lastComplete && latestFullWeek >= 1;
  // Coaches lose their jobs the day after the last regular-season Sunday, and the game rows only show it
  // in September. From then until a team's next opener nobody is called its coach today.
  const lastRegularWeek = Math.max(18, ...games.filter((g) => num(g.season) === currentSeason && g.game_type === 'REG').map((g) => num(g.week)));
  const regularSeasonOver = seasonOn && latestFullWeek >= lastRegularWeek;

  const [pbp, rosters, weekStats, ...seasonStats] = await Promise.all([
    currentSeason !== lastComplete ? loadPlayByPlay(currentSeason, false) : Promise.resolve([] as Play[]),
    loadCsvIfExists(`roster_${currentSeason}.csv`, `${RELEASES}/rosters/roster_${currentSeason}.csv`),
    loadCsvIfExists(`stats_player_week_${currentSeason}.csv`, `${RELEASES}/stats_player/stats_player_week_${currentSeason}.csv`),
    // A finished season's file must be there; only the season being played may not be published yet.
    ...Array.from({ length: currentSeason - 1999 + 1 }, (_, i) =>
      (1999 + i <= lastComplete ? loadCsv : loadCsvIfExists)(`stats_player_reg_${1999 + i}.csv`, `${RELEASES}/stats_player/stats_player_reg_${1999 + i}.csv`)
    ),
  ]);
  // Who is on a roster right now: each team's own latest week (in the playoffs the teams that are out
  // stop at Week 18 while the others go on, and a league-wide latest week would empty their rosters),
  // without the players it has cut or who have retired.
  const teamWeek = new Map<string, number>();
  for (const r of rosters) teamWeek.set(r.team, Math.max(teamWeek.get(r.team) ?? 0, num(r.week) || 0));
  const rosterNow = new Map(
    rosters.filter((r) => (num(r.week) || 0) === teamWeek.get(r.team) && !['CUT', 'RET'].includes(r.status)).map((r) => [r.gsis_id, r]),
  );
  const statsBySeason = new Map<number, Row[]>();
  seasonStats.forEach((rows, i) => statsBySeason.set(1999 + i, rows));
  // The season being played, counted from the weekly rows. The season file gives a traded player's whole
  // total to his newest team, and by Friday it holds Thursday's game of a week the clues call unfinished
  // ("Through Week 15"). So a season total here stops at the last full week, and `forTeam` has what each
  // player did for each team ("id|team", by the week's own team code).
  const SO_FAR = ['passing_yards', 'passing_tds', 'rushing_yards', 'rushing_tds', 'receiving_yards', 'receptions', 'receiving_tds', 'def_sacks', 'def_interceptions'];
  const forTeam = new Map<string, Row>();
  if (currentSeason !== lastComplete && weekStats.length) {
    const soFar = new Map<string, Row>();
    for (const w of weekStats) {
      if (!w.player_id || w.season_type !== 'REG' || num(w.week) > latestFullWeek) continue;
      for (const [totals, key] of [[soFar, w.player_id], [forTeam, `${w.player_id}|${w.team}`]] as [Map<string, Row>, string][]) {
        const t = totals.get(key) ?? {};
        for (const c of SO_FAR) t[c] = String((num(t[c]) || 0) + (num(w[c]) || 0));
        totals.set(key, t);
      }
    }
    const none = Object.fromEntries(SO_FAR.map((c) => [c, '0']));
    statsBySeason.set(currentSeason, (statsBySeason.get(currentSeason) ?? []).map((r) => ({ ...r, ...(soFar.get(r.player_id) ?? none) })));
  }
  // Who threw the passes of every game: a starter who left hurt, or handed off all day (Jimmy Garoppolo
  // threw eight passes in the 2019 NFC title game), is not the face of a win.
  const passes = new Map<string, Map<string, number>>();
  for (let s = 1999; s <= currentSeason; s++) for (const p of await loadPassers(s, s <= lastComplete)) {
    // By name: a few game rows have the starter's name beside the id of the man who relieved him.
    const k = `${p.game_id}|${franchise(p.team)}`, by = passes.get(k) ?? new Map<string, number>(), who = plainName(p.player_display_name);
    passes.set(k, by.set(who, (by.get(who) ?? 0) + (num(p.attempts) || 0)));
  }
  /** The quarterback who threw most of a team's passes in a game, '' when the starter didn't: only he is named beside a win or a loss. */
  const ranTheShow = (g: Row, side: 'home' | 'away', share = 0.6): string => {
    const by = passes.get(`${g.game_id}|${franchise(g[`${side}_team`])}`);
    const mine = by?.get(plainName(g[`${side}_qb_name`] || '')) ?? 0, all = [...(by?.values() ?? [])].reduce((a, b) => a + b, 0);
    return mine >= 10 && mine >= all * share ? g[`${side}_qb_name`] : '';
  };
  // Season rosters for every finished season since 1980 (linemen included), used to find the
  // team each player spent most of his career with.
  const ROSTER_FROM = 1980;
  const pastRosters = await Promise.all(
    Array.from({ length: lastComplete - ROSTER_FROM + 1 }, (_, i) =>
      loadCsv(`roster_${ROSTER_FROM + i}.csv`, `${RELEASES}/rosters/roster_${ROSTER_FROM + i}.csv`)
    )
  );

  // Corner or safety? The draft file has most of them as "DB". The rosters settle it when they agree over a
  // career; a man who played both (Rod Woodson, Charles Woodson) stays a "defensive back", which is right.
  const secondary = new Map<string, { CB: number; S: number }>();
  for (const rows of [...pastRosters, rosters]) for (const r of rows) {
    const said = new Set([r.depth_chart_position, r.position, r.ngs_position].map((p) => (/^(CB|SLOT_CB)$/.test(p) ? 'CB' : /^(S|SAF|FS|SS|SAFETY)$/.test(p) ? 'S' : '')).filter(Boolean) as ('CB' | 'S')[]);
    if (!r.gsis_id || !said.size) continue;
    const n = secondary.get(r.gsis_id) ?? { CB: 0, S: 0 };
    for (const p of said) n[p]++;
    secondary.set(r.gsis_id, n);
  }
  const cornerOrSafety = (id: string): string => {
    const n = secondary.get(id);
    if (!n || n.CB + n.S < 3) return 'DB';
    return n.CB >= 0.85 * (n.CB + n.S) ? 'CB' : n.S >= 0.85 * (n.CB + n.S) ? 'S' : 'DB';
  };
  for (const d of draft) if (d.position === 'DB') d.position = cornerOrSafety(d.gsis_id);

  // Who had a stat in a game for which team in which season ("id|season|team"), filled in as each
  // season's weekly stats are read. Trade Winds uses it to tell a team a player played for from one
  // that only held his rights.
  const playedIn = new Set<string>();
  for (const r of weekStats) if (r.player_id && r.team) playedIn.add(`${r.player_id}|${currentSeason}|${franchise(r.team)}`);
  // A player's listed position in a given season, from that season's roster. The stats files give
  // every season his latest listing, which made Myles Garrett, a defensive end through 2025, "this
  // Browns linebacker" in clues about those years.
  const listedPos = new Map<string, string>();
  const listRoster = (rows: Row[], s: number) => {
    for (const r of rows) {
      const listed = POSITION_WORDS[r.depth_chart_position] ? r.depth_chart_position : r.position;
      const p = listed === 'DB' ? (['CB', 'S', 'FS', 'SS', 'SAF'].includes(r.position) ? r.position : cornerOrSafety(r.gsis_id)) : listed;
      if (r.gsis_id && POSITION_WORDS[p]) listedPos.set(`${r.gsis_id}|${s}`, p);
    }
  };
  pastRosters.forEach((rows, i) => listRoster(rows, ROSTER_FROM + i));
  listRoster(rosters, currentSeason);
  const posIn = (r: Row, s: number) => listedPos.get(`${r.player_id || r.gsis_id}|${s}`) ?? r.position;
  /** For a clue about interceptions: Travis Hunter leads his team in them, and the roster calls him a receiver. */
  const defenderWord = (r: Row, s: number) => (['DL', 'LB', 'DB'].includes(posGroup(posIn(r, s))) ? posWord(posIn(r, s)) : 'two-way player');
  /** For a clue about sacks: an edge rusher listed at linebacker is a "pass rusher", not a "linebacker". */
  const rusherWord = (r: Row, s: number) => (posGroup(posIn(r, s)) === 'LB' ? 'pass rusher' : posWord(posIn(r, s)));

  // ---- Fame: how well known every player and coach is (see grading.ts) ------
  fillGrader(grader, {
    draft,
    games,
    rosters: new Map([...pastRosters.map((rows, i) => [ROSTER_FROM + i, rows] as [number, Row[]]), [currentSeason, rosters]]),
    stats: statsBySeason,
    teamName,
    season: currentSeason,
    lastComplete,
    week: latestFullWeek,
  });
  const contracts = await loadGzCsv('historical_contracts.csv.gz', `${RELEASES}/contracts/historical_contracts.csv.gz`);
  const people = People.fromData({
    draft, games, contracts, teamName, season: currentSeason, stats: statsBySeason,
    rosters: new Map([...pastRosters.map((rows, i) => [ROSTER_FROM + i, rows] as [number, Row[]]), [currentSeason, rosters]]),
  });
  const codeOf = new Map<string, string>(), stadiumIds = new Map<string, string>();
  for (const g of games) {
    for (const code of [g.home_team, g.away_team]) codeOf.set(teamName(code, num(g.season)), code);
    if (g.stadium) stadiumIds.set(g.stadium, g.stadium_id);
  }
  learnTeams([...codeOf.keys()]);
  choiceFacts = {
    people,
    season: currentSeason,
    fame: (who, groups) => grader.fameOf(who, { group: groups[0] as Group }) ?? 2.7,
    conference: (team, s) => (codeOf.has(team) ? conference(codeOf.get(team)!, s) : ''),
    stadiumId: (s) => stadiumIds.get(s) ?? '',
    named: namedInClue,
  };
  // For tests/answer-options.ts, which checks the bank's wrong answers against it.
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(join(CACHE, '..', 'choice-people.json'), JSON.stringify(people));

  const name = (g: Row, side: 'home' | 'away') => teamName(g[`${side}_team`], num(g.season));

  // Who started at QB and who coached each team, per season, for hints.
  const regGames = played.filter((g) => g.game_type === 'REG');
  const mostCommon = (values: string[]) => {
    const counts = new Map<string, number>();
    for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  };
  const sideOf = (g: Row, code: string) => (g.home_team === code ? 'home' : g.away_team === code ? 'away' : null);
  const teamSeasonGames = (s: number, code: string) => regGames.filter((g) => num(g.season) === s && sideOf(g, code));
  const starterOf = (s: number, code: string) => mostCommon(teamSeasonGames(s, code).map((g) => g[`${sideOf(g, code)}_qb_name`]));
  /** The coach of a season, unless two men shared it (a game or less for the other one is no sharing). */
  const coachOfSeason = (s: number, code: string): string | undefined => {
    const by = mostCommon(teamSeasonGames(s, code).map((g) => g[`${sideOf(g, code)}_coach`]));
    return by.slice(1).reduce((n, [, k]) => n + k, 0) <= 1 ? by[0]?.[0] : undefined;
  };

  // ---- Super Bowls --------------------------------------------------------
  const sbCat = category('super_bowl', 'Super Bowl Sunday', 'Champions, quarterbacks, coaches and venues of every Super Bowl since 2000.');
  const sbCoachCat = category('super_bowl_details', 'Big Game Deep Cuts', 'Losing teams, winning coaches, stadiums and final scores.');
  for (const g of played.filter((g) => g.game_type === 'SB')) {
    const season = num(g.season);
    const sb = `Super Bowl ${roman(season - 1965)}`;
    const homeWon = num(g.home_score) > num(g.away_score);
    const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
    const winner = name(g, w), loser = name(g, l);
    const ws = num(g[`${w}_score`]), ls = num(g[`${l}_score`]);
    const playoffTeams = [...new Set(played.filter((x) => num(x.season) === season && x.game_type !== 'REG').flatMap((x) => [name(x, 'home'), name(x, 'away')]))];
    const allTeams = teamsInSeason(season, games);
    const key = `sb_${season}`;
    const at = g.stadium ? ` at ${theStadium(g.stadium)}` : '';

    const winQb = g[`${w}_qb_name`], loseQb = g[`${l}_qb_name`];
    add(sbCat, `${key}_winner`, pick(`${key}w`, [
      `This team capped the ${season} season by beating the ${loser} ${ws}-${ls} in ${sb}${at}.`,
      `${sb}${at} ended with this team lifting the Lombardi Trophy after a ${ws}-${ls} win over the ${loser}.`,
      `${ranTheShow(g, w) ? `${winQb} and this team` : 'This team'} won it all in the ${season} season, topping the ${loser} ${ws}-${ls} in ${sb}.`,
    ]), winner,
      pickDistractors(winner, [], playoffTeams.concat(allTeams).filter((t) => t !== loser), key + 'w'), ageDifficulty(season, lastComplete, 1), teamAliases(winner));
    add(sbCoachCat, `${key}_loser`, pick(`${key}l`, [
      `The ${winner} beat this team ${ws}-${ls} in ${sb}.`,
      `This team came up short in ${sb}, falling ${ws}-${ls} to the ${winner}.`,
      `${ranTheShow(g, l) ? `${loseQb} and this team` : 'This team'} lost ${sb} to the ${nickname(winner)}, ${ws}-${ls}.`,
    ]), loser,
      pickDistractors(loser, [], playoffTeams.concat(allTeams), key + 'l'), ageDifficulty(season, lastComplete, 2), teamAliases(loser));

    const qbs = [...new Set(played.filter((x) => num(x.season) === season).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
    if (ranTheShow(g, w)) add(sbCat, `${key}_qb`, pick(`${key}q`, [
      `He quarterbacked the ${season} ${nickname(winner)} to a ${ws}-${ls} win over the ${nickname(loser)}${ranTheShow(g, l) ? ` and ${loseQb}` : ''} in ${sb}.`,
      `${sb} belonged to this quarterback, who led the ${nickname(winner)} past the ${nickname(loser)}, ${ws}-${ls}.`,
    ]), winQb,
      pickDistractors(winQb, [], qbs.filter((q) => q !== loseQb), key + 'q'), ageDifficulty(season, lastComplete, 2), nameAliases(winQb));

    // The man on the other side is remembered by far fewer fans: Joe Burrow, but also Rex Grossman.
    if (loseQb && winQb) add(sbCat, `sbloser_${season}_qb`, pick(`${key}lq`, [
      `He got the ${nickname(loser)} to ${sb}, but this quarterback watched ${winQb} and the ${nickname(winner)} celebrate.`,
      `${winQb} hoisted the trophy after ${sb}. This ${nickname(loser)} quarterback was the starter on the losing side.`,
      `One win short: this quarterback started ${sb} for the ${nickname(loser)} and lost to the ${nickname(winner)}, ${ws}-${ls}.`,
    ]), loseQb,
      pickDistractors(loseQb, [], qbs.filter((q) => q !== winQb), key + 'lq'), ageDifficulty(season, lastComplete, 3), nameAliases(loseQb));

    const coaches = [...new Set(played.filter((x) => num(x.season) === season).flatMap((x) => [x.home_coach, x.away_coach]).filter(Boolean))];
    const winCoach = g[`${w}_coach`];
    if (winCoach) add(sbCoachCat, `${key}_coach`,
      pick(`${key}c`, [
        `He was the head coach on the winning sideline when the ${winner} beat the ${nickname(loser)} in ${sb}.`,
        `He got the Gatorade bath after his ${nickname(winner)} won ${sb}, ${ws}-${ls} over the ${nickname(loser)}.`,
      ]), winCoach,
      pickDistractors(winCoach, [g[`${l}_coach`]], coaches, key + 'c'), ageDifficulty(season, lastComplete, 2), nameAliases(winCoach));

    // The stadiums of that season: the Georgia Dome is no wrong answer for a game of 2021.
    const stadiums = [...new Set(played.filter((x) => num(x.season) === season && x.game_type === 'REG' && x.location === 'Home' && x.stadium && x.stadium_id !== g.stadium_id).map((x) => x.stadium))];
    if (g.stadium) add(sbCoachCat, `${key}_venue`, pick(`${key}s`, [
      `${sb}, a ${ws}-${ls} win for the ${nickname(winner)} over the ${nickname(loser)}, was played in this stadium.`,
      `The ${nickname(winner)} and ${nickname(loser)} met for ${sb} in this building, where the ${nickname(winner)} won ${ws}-${ls}.`,
    ]), g.stadium,
      pickDistractors(g.stadium, [], stadiums, key + 's'), ageDifficulty(season, lastComplete, 3), stadiumAliases(g));

    const score = (a: number, b: number) => `${a}-${b}`;
    const fakeScores = [[ws + 3, ls], [ws, ls + 7], [ws - 3, ls - 3], [ws + 7, ls + 3], [ws + 4, ls - 3], [ws - 4, ls + 1], [ws + 10, ls + 7]]
      .filter(([a, b]) => b >= 0 && a > b).map(([a, b]) => score(a, b));
    add(sbCoachCat, `${key}_score`, pick(`${key}x`, [
      `The final score of ${sb}, won by the ${winner}${ranTheShow(g, w) ? ` behind ${winQb}` : ''} over the ${loser}.`,
      `The ${winner} beat the ${loser} in ${sb} by this final score.`,
    ]), score(ws, ls),
      pickDistractors(score(ws, ls), fakeScores, [], key + 'x'), ageDifficulty(season, lastComplete, 4));
  }

  // ---- Conference championships ------------------------------------------
  const conCat = category('conference_title', 'Championship Weekend', 'AFC and NFC Championship Game winners and losers.');
  for (const g of played.filter((g) => g.game_type === 'CON')) {
    const season = num(g.season);
    const homeWon = num(g.home_score) > num(g.away_score);
    const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
    const winner = name(g, w), loser = name(g, l);
    const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
    const conf = conference(g.home_team, season);
    const confTeams = [...new Set(games.filter((x) => num(x.season) === season).flatMap((x) => [x.home_team, x.away_team]))]
      .filter((c) => conference(c, season) === conf).map((c) => teamName(c, season));
    const key = `con_${season}_${conf}`;
    const winQb = ranTheShow(g, w);
    add(conCat, `${key}_w`, pick(`${key}w`, [
      `${winQb ? `With ${winQb} at quarterback, this` : 'This'} team won the ${conf} title after the ${season} season, beating the ${nickname(loser)} ${hi}-${lo}.`,
      `The ${conf} Championship Game after the ${season} season went to this team, ${hi}-${lo} winners over the ${nickname(loser)}${winQb ? ` behind ${winQb}` : ''}.`,
    ]), winner,
      pickDistractors(winner, [], confTeams.filter((t) => t !== loser), key + 'w'), ageDifficulty(season, currentSeason, 2), teamAliases(winner));
    add(conCat, `${key}_l`, pick(`${key}l`, [
      `The ${winner} punched their Super Bowl ticket after the ${season} season with a ${hi}-${lo} ${conf} Championship win over this team.`,
      `One win from the Super Bowl, this team lost the ${conf} Championship Game after the ${season} season to the ${winner}, ${hi}-${lo}.`,
    ]), loser,
      pickDistractors(loser, [], confTeams.filter((t) => t !== winner), key + 'l'), ageDifficulty(season, currentSeason, 3), teamAliases(loser));
  }

  // ---- Regular-season records --------------------------------------------
  const recCat = category('records', 'Feast or Famine', 'The best and worst regular seasons of the last 25 years.');
  const records = new Map<string, { w: number; l: number; t: number }>();
  for (const g of regGames) {
    const s = num(g.season);
    for (const side of ['home', 'away'] as const) {
      const k = `${s}|${g[`${side}_team`]}`;
      const r = records.get(k) ?? { w: 0, l: 0, t: 0 };
      const diff = (num(g.home_score) - num(g.away_score)) * (side === 'home' ? 1 : -1);
      diff > 0 ? r.w++ : diff < 0 ? r.l++ : r.t++;
      records.set(k, r);
    }
  }
  /** How a team's season ended: "and went on to win Super Bowl LII", "but lost in the Divisional round", "but missed the playoffs". */
  const playoffFate = (s: number, code: string): string => {
    const post = played.filter((g) => num(g.season) === s && g.game_type !== 'REG' && (g.home_team === code || g.away_team === code));
    if (!post.length) return s <= lastComplete ? 'but missed the playoffs' : '';
    const order = ['WC', 'DIV', 'CON', 'SB'];
    const last = post.sort((a, b) => order.indexOf(a.game_type) - order.indexOf(b.game_type))[post.length - 1];
    const won = (num(last.home_score) > num(last.away_score)) === (last.home_team === code);
    const sb = `Super Bowl ${roman(s - 1965)}`;
    if (last.game_type === 'SB') return won ? `and went on to win ${sb}` : `but lost ${sb}`;
    if (won) return ''; // season not finished
    return last.game_type === 'CON' ? `but fell one win short of the Super Bowl` : last.game_type === 'DIV' ? 'but lost in the Divisional round' : 'but lost in the Wild Card round';
  };
  const recordText = (r: { w: number; l: number; t: number }) => `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`;
  /** "With Tom Brady at QB and Bill Belichick on the sideline, " (or less, when unclear). */
  const leadIn = (s: number, code: string) => {
    const qb = starterOf(s, code);
    const coach = coachOfSeason(s, code);
    const clearQb = qb[0] && (!qb[1] || qb[1][1] < qb[0][1] - 2) ? qb[0][0] : '';
    if (clearQb && coach) return `With ${clearQb} at quarterback and ${coach} on the sideline, `;
    if (coach) return `Coached by ${coach}, `;
    return '';
  };
  for (let s = 1999; s <= currentSeason; s++) {
    const rows = [...records.entries()].filter(([k]) => k.startsWith(`${s}|`)).map(([k, r]) => ({ code: k.split('|')[1], ...r, pct: (r.w + r.t / 2) / (r.w + r.l + r.t) }));
    if (!rows.length) continue;
    const live = s === currentSeason && s !== lastComplete;
    if (live && latestFullWeek < 4) continue;
    const cat = live ? category('this_season', `${s} Season So Far`, 'Fresh questions from this season, updated every week.') : recCat;
    const byPct = [...rows].sort((a, b) => b.pct - a.pct);
    // A live question keeps its id while its answer is the same, so the game knows the group has
    // already had it. When the answer changes (a new best team), it is a new question.
    const keySuffix = (code: string) => (live ? `_now_${code}` : '');
    if (byPct[0].pct > byPct[1].pct) {
      const best = teamName(byPct[0].code, s);
      const clue = live
        ? `${leadIn(s, byPct[0].code)}this team has the NFL's best record through Week ${latestFullWeek} of ${s}, at ${recordText(byPct[0])}.`
        : `${leadIn(s, byPct[0].code)}this team went ${recordText(byPct[0])} for the NFL's best record in ${s}.`;
      add(cat, `best_${s}${keySuffix(byPct[0].code)}`, clue.charAt(0).toUpperCase() + clue.slice(1), best,
        pickDistractors(best, byPct.slice(1, 8).map((r) => teamName(r.code, s)), [], `best${s}`), live ? 1 : ageDifficulty(s, currentSeason, 2), teamAliases(best));
    }
    const worst = byPct[byPct.length - 1];
    if (worst.pct < byPct[byPct.length - 2].pct) {
      const team = teamName(worst.code, s);
      const clue = live
        ? `${leadIn(s, worst.code)}this team has the NFL's worst record through Week ${latestFullWeek} of ${s}, at ${recordText(worst)}.`
        : `${leadIn(s, worst.code)}this team stumbled to a league-worst ${recordText(worst)} in ${s}.`;
      add(cat, `worst_${s}${keySuffix(worst.code)}`, clue.charAt(0).toUpperCase() + clue.slice(1), team,
        pickDistractors(team, byPct.slice(-8, -1).reverse().map((r) => teamName(r.code, s)), [], `worst${s}`), live ? 2 : ageDifficulty(s, currentSeason, 2), teamAliases(team));
    }
    if (live) continue;
    // The other great and awful seasons. The team or its coach is the answer; a bare win total
    // ("13") is a guessing game, so only the seasons everyone remembers ask for the number.
    const seasonCoaches = [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_coach, g.away_coach]).filter(Boolean))];
    for (const r of rows.filter((r) => r.w >= 13 || r.w <= 3)) {
      const team = teamName(r.code, s);
      const coach = coachOfSeason(s, r.code);
      const qb = starterOf(s, r.code);
      const clearQb = qb[0] && (!qb[1] || qb[1][1] < qb[0][1] - 2) ? qb[0][0] : '';
      const good = r.w >= 13;
      const rec = recordText(r);
      const fate = good ? playoffFate(s, r.code) : '';
      const isTop = r.code === byPct[0].code && byPct[0].pct > byPct[1].pct;
      const isBottom = r.code === worst.code && worst.pct < byPct[byPct.length - 2].pct;
      const peers = rows.filter((x) => (good ? x.w >= 10 : x.w <= 6) && x.code !== r.code).map((x) => teamName(x.code, s));
      // The league's best and worst records already have their own team clue above.
      if (!isTop && !isBottom) {
        const hint = pick(`ff${s}${r.code}`, clearQb && coach ? [`With ${clearQb} under center`, `Coached by ${coach}`] : coach ? [`Coached by ${coach}`] : clearQb ? [`With ${clearQb} under center`] : ['In a season to remember']);
        const clue = good
          ? `${hint}, this team went ${rec} in ${s}${fate ? ` ${fate}` : ''}.`
          : `${hint}, this team limped to a ${rec} finish in ${s}.`;
        // A record alone ("went 3-13 in 2015") must point to one team.
        const alone = rows.filter((x) => recordText(x) === rec && (!good || playoffFate(s, x.code) === fate)).length === 1;
        if ((alone && good) || clearQb && hint.includes(clearQb) || coach && hint.includes(coach)) add(recCat, `ffteam_${s}_${r.code}`, clue, team,
          pickDistractors(team, peers, rows.map((x) => teamName(x.code, s)), `fft${s}${r.code}`), ageDifficulty(s, currentSeason, 2), teamAliases(team));
      }
      if (coach) {
        const clue = good
          ? `He was the head coach of the ${s} ${team}, who went ${rec}${fate ? ` ${fate}` : ''}.`
          : `He was the head coach when the ${s} ${team} went ${rec}.`;
        add(recCat, `ffcoach_${s}_${r.code}`, clue, coach,
          pickDistractors(coach, [], seasonCoaches, `ffc${s}${r.code}`), ageDifficulty(s, currentSeason, 3), nameAliases(coach));
      }
      if (r.w >= 15 || r.w <= 1) {
        const opts = [r.w - 2, r.w - 1, r.w + 1, r.w + 2, r.w - 3, r.w + 3].filter((n) => n >= 0 && n <= r.w + r.l + r.t).map(String);
        add(recCat, `wins_${s}_${r.code}`,
          `The number of regular-season games won by the ${s} ${team}${coach ? `, coached by ${coach}` : ''}.`, String(r.w),
          pickDistractors(String(r.w), opts, [], `wins${s}${r.code}`), ageDifficulty(s, currentSeason, 3));
      }
    }
  }

  // ---- Starting quarterbacks of playoff teams -----------------------------
  // Only seasons with something to say about them: a rookie, a man in a new uniform, a last hurrah, the end
  // of a long wait, a Super Bowl. "He started 14 games for a 10-6 team" was a lookup, and is gone.
  const qbCat = category('playoff_qbs', 'Under Center', 'Rookies, backups, new arrivals and last hurrahs: quarterbacks with a playoff season to remember.');
  // Brian Griese started six games for the 2005 Buccaneers: beside Chris Simms he is no wrong answer.
  const startedFor = (s: number, code: string) => [...new Set(played.filter((g) => num(g.season) === s && sideOf(g, code)).map((g) => g[`${sideOf(g, code)}_qb_name`]).filter(Boolean))];
  const qbStarts = new Map<string, { s: number; code: string; post: string }[]>();
  for (const g of [...played].sort((a, b) => a.gameday.localeCompare(b.gameday))) for (const side of ['home', 'away']) {
    const id = g[`${side}_qb_id`];
    if (id) qbStarts.set(id, [...(qbStarts.get(id) ?? []), { s: num(g.season), code: g[`${side}_team`], post: g.game_type === 'REG' ? '' : g.game_type }]);
  }
  const qbIdOf = (qb: string, s: number, code: string) => [...qbStarts].find(([id, l]) => qbNameById.get(id) === qb && l.some((x) => x.s === s && x.code === code))?.[0] ?? '';
  const teamsHeld = new Map<string, Set<string>>();
  pastRosters.forEach((rows, i) => {
    for (const r of rows) if (r.gsis_id && r.team && qbStarts.has(r.gsis_id)) teamsHeld.set(r.gsis_id, (teamsHeld.get(r.gsis_id) ?? new Set<string>()).add(`${ROSTER_FROM + i}|${franchise(r.team)}`));
  });
  const nowOn = new Set(rosters.map((r) => r.gsis_id));
  const playoffTeams = (s: number) => [...new Set(played.filter((g) => num(g.season) === s && g.game_type !== 'REG').flatMap((g) => [g.home_team, g.away_team]))];
  // The game rows give the passer who played the most: Carson Palmer started, and was hurt on his first pass.
  const PLAYOFF_STARTER_FIXES: Record<string, string> = { '2005|CIN': 'Carson Palmer' };
  const qbSeasons: { rank: number; s: number; code: string; qb: string; clue: string }[] = [];
  for (let s = 1999; s <= lastComplete; s++) {
    const allQbs = [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_qb_name, g.away_qb_name]).filter(Boolean))];
    for (const code of playoffTeams(s)) {
      const [top, second] = starterOf(s, code);
      const rec = records.get(`${s}|${code}`), coach = coachOfSeason(s, code);
      // "went 10-6 and won Super Bowl XLV"; an 8-9 team gets no "but" for losing.
      const fate = playoffFate(s, code).replace('and went on to win', 'and won').replace(/^but /, rec && rec.w <= rec.l ? 'and ' : 'but ');
      const opener = played.filter((g) => num(g.season) === s && g.game_type !== 'REG' && sideOf(g, code)).sort((a, b) => a.gameday.localeCompare(b.gameday))[0];
      if (!top || !rec || !fate || !opener) continue;
      const nick = nickname(teamName(code, s)), won = recordText(rec);
      const inPlayoffs = PLAYOFF_STARTER_FIXES[`${s}|${code}`] ?? opener[`${sideOf(opener, code)}_qb_name`];
      // The backup who was handed the playoffs (Nick Foles, Super Bowl LII).
      if (inPlayoffs && inPlayoffs !== top[0] && top[1] >= 8 && (starterOf(s, code).find(([n]) => n === inPlayoffs)?.[1] ?? 0) <= Math.min(8, top[1] - 2)) {
        const end = `They ${fate.replace(/^(?:and|but) /, '')}.`;
        add(qbCat, `qbrelief_${s}_${code}`, pick(`qbrelief${s}${code}`, [
          `${top[0]} started ${top[1]} games for the ${s} ${nick}, but this quarterback got the call when the playoffs began. ${end}`,
          `${top[0]} was the ${nick} starter ${top[1]} times in ${s}, but this quarterback started their playoff opener. ${end}`,
        ]), inPlayoffs, pickDistractors(inPlayoffs, [], allQbs.filter((n) => n !== top[0]), `qbr${s}${code}`), 3, nameAliases(inPlayoffs), undefined, startedFor(s, code));
      }
      if (top[1] < 9 || (second && second[1] >= top[1] - 2) || inPlayoffs !== top[0]) continue; // only clear-cut starters
      const id = qbIdOf(top[0], s, code), starts = qbStarts.get(id) ?? [];
      const row = draft.find((d) => d.gsis_id === id);
      const debut = row ? num(row.season) : 0;
      const before = records.get(`${s - 1}|${code}`);
      const wait = Array.from({ length: s - 1999 }, (_, i) => s - 1 - i).find((y) => playoffTeams(y).some((c) => franchise(c) === franchise(code)));
      const oneTrip = new Set(starts.filter((x) => x.post).map((x) => x.s)).size === 1;
      const over = !nowOn.has(id) && !starts.some((x) => x.s >= lastComplete);
      const elsewhere = starts.filter((x) => x.s < s && franchise(x.code) !== franchise(code)).length;
      const wasHere = [...(teamsHeld.get(id) ?? [])].some((k) => Number(k.split('|')[0]) < s && k.split('|')[1] === franchise(code)) || starts.some((x) => x.s < s && franchise(x.code) === franchise(code));
      const say = (options: string[]) => pick(`qb${s}${code}`, options);
      const hook: [number, string] | undefined =
        debut === s ? [1, say([
          `A rookie ran the show for the ${s} ${nick}: this quarterback started ${top[1]} games for a team that went ${won} ${fate}.`,
          `This quarterback was fresh out of ${row!.college || 'college'} when he took the ${s} ${nick} to the playoffs. They went ${won} ${fate}.`,
        ])]
        : elsewhere >= 10 && !wasHere ? [2, say([
          `This veteran quarterback was new in town in ${s}, and the ${nick} went ${won} ${fate}.`,
          `In his first season with the ${nick}, ${s}, this quarterback took them to the playoffs at ${won}.`,
        ])]
        : over && starts.length >= 60 && Math.max(...starts.map((x) => x.s)) === s ? [3, say([
          `The ${s} season was this quarterback's last as an NFL starter. His ${nick} went ${won} ${fate}.`,
          `One last ride: this quarterback took the ${s} ${nick} to the playoffs at ${won} and never started another season.`,
        ])]
        : wait && s - wait >= 7 ? [4, say([
          `The ${nick} hadn't been to the playoffs since the ${wait} season when this quarterback took them there in ${s}.`,
          `A wait of ${s - wait} years ended in ${s}, when this quarterback got the ${nick} back to the playoffs.`,
        ])]
        : before && before.w <= 5 && rec.w >= before.w + 5 ? [5, say([
          `The ${nick} jumped from ${recordText(before)} to ${won} in ${s} with this quarterback under center.`,
          `What a difference a year makes: ${recordText(before)} one season, ${won} the next. This quarterback started ${top[1]} games for the ${s} ${nick}.`,
        ])]
        : /Super Bowl [IVXL\d]/.test(fate) && starts.some((x) => x.s === s && x.post === 'SB') ? [6, `${coach ? `${coach}'s` : 'The'} ${s} ${nick} went ${won} ${fate} with this quarterback.`]
        : over && oneTrip && debut >= 1999 && starts.length >= 40 ? [7, say([
          `This quarterback started playoff games in only one season of his career: ${s}, when his ${nick} went ${won}.`,
          `He never got back: ${s} was the only season this quarterback started a playoff game, for a ${won} ${nick} team.`,
        ])]
        : rec.w >= 14 ? [8, `With this quarterback, the ${s} ${nick} won ${rec.w} games ${fate}.`]
        : undefined;
      if (hook) qbSeasons.push({ rank: hook[0], s, code, qb: top[0], clue: hook[1] });
    }
  }
  // No quarterback more than four times: Tom Brady alone could fill a fifth of the column.
  const toldQb = new Map<string, number>();
  for (const q of qbSeasons.sort((a, b) => a.rank - b.rank || b.s - a.s)) {
    if ((toldQb.get(q.qb) ?? 0) >= 4) continue;
    toldQb.set(q.qb, (toldQb.get(q.qb) ?? 0) + 1);
    const allQbs = [...new Set(regGames.filter((g) => num(g.season) === q.s).flatMap((g) => [g.home_qb_name, g.away_qb_name]).filter(Boolean))];
    add(qbCat, `qb_${q.s}_${q.code}`, q.clue, q.qb, pickDistractors(q.qb, [], allQbs, `qb${q.s}${q.code}`), ageDifficulty(q.s, lastComplete, 2), nameAliases(q.qb), undefined, startedFor(q.s, q.code));
  }

  // ---- Season stat leaders ------------------------------------------------
  const statDefs = [
    { col: 'passing_yards', label: 'passing yards', gap: 25, cat: 'passing_leaders', title: 'Air It Out', base: 2 },
    { col: 'passing_tds', label: 'touchdown passes', gap: COUNT_LEAD, cat: 'passing_leaders', title: 'Air It Out', base: 2 },
    { col: 'rushing_yards', label: 'rushing yards', gap: 15, cat: 'rushing_leaders', title: 'Ground and Pound', base: 2 },
    { col: 'rushing_tds', label: 'rushing touchdowns', gap: COUNT_LEAD, cat: 'rushing_leaders', title: 'Ground and Pound', base: 3 },
    { col: 'receiving_yards', label: 'receiving yards', gap: 15, cat: 'receiving_leaders', title: 'Catch of the Day', base: 2 },
    { col: 'receptions', label: 'catches', gap: COUNT_LEAD, cat: 'receiving_leaders', title: 'Catch of the Day', base: 3 },
    { col: 'receiving_tds', label: 'touchdown catches', gap: COUNT_LEAD, cat: 'receiving_leaders', title: 'Catch of the Day', base: 3 },
  ];
  /** "Broncos quarterback" from a stats row, when the team code is known. */
  const whoTag = (r: Row, s: number, forSacks = false) => {
    const code = r.recent_team || r.team;
    let team = '';
    try { team = code ? nickname(teamName(code, s)) : ''; } catch { team = ''; }
    return `${team ? `${team} ` : ''}${forSacks ? rusherWord(r, s) : posWord(posIn(r, s))}`;
  };
  // Team-seasons whose stats are missing a game. Three games of 1999 and 2000 are not in the source,
  // which left Kurt Warner's 1999 at 38 touchdown passes (he threw 41). Somebody on a team has a stat
  // in every game it plays, so when nobody does, a game is missing, and no total is quoted for anyone
  // on that team that year.
  const shortStats = new Set<string>();
  for (const [s, rows] of statsBySeason) {
    if (s > lastComplete) continue;
    const most = new Map<string, number>();
    for (const r of rows) if (r.recent_team && r.player_display_name && r.position) most.set(franchise(r.recent_team), Math.max(most.get(franchise(r.recent_team)) ?? 0, num(r.games) || 0));
    for (const [code, top] of most) {
      const played = regGames.filter((g) => num(g.season) === s && (franchise(g.home_team) === code || franchise(g.away_team) === code)).length;
      if (top < played) shortStats.add(`${s}|${code}`);
    }
  }
  const isShort = (r: Row, s: number) => shortStats.has(`${s}|${franchise(r.recent_team || r.team || '')}`);
  // What one big game can add: a rival on a short team within this of the leader might really be ahead.
  const oneGame: Record<string, number> = {
    passing_yards: 520, passing_tds: 7, rushing_yards: 290, rushing_tds: 5, receiving_yards: 330, receptions: 20, receiving_tds: 4,
    def_sacks: 5, def_interceptions: 4, def_fumbles_forced: 3,
  };
  const shortRival = (top: Row[], col: string, s: number) => top.slice(1, 6).some((r) => isShort(r, s) && num(top[0][col]) - num(r[col]) <= oneGame[col]);
  for (const [s, rows] of statsBySeason) {
    if (!rows.length) continue;
    const live = s === currentSeason && s !== lastComplete;
    if (live && latestFullWeek < 3) continue;
    for (const d of statDefs) {
      const top = leaders(rows.filter((r) => r.player_display_name && r.position), (r) => num(r[d.col]), d.gap);
      if (!top) continue;
      const leader = top[0].player_display_name;
      const value = num(top[0][d.col]);
      // Added up from play-by-play, so a few yards or a catch off the official figure: never the exact number.
      const said = d.col.endsWith('_yards') ? roughYards(value) : roughCount(value);
      const others = top.slice(1, 8).map((r) => r.player_display_name);
      if (!live && shortRival(top, d.col, s)) continue;
      if (live) {
        add(category('this_season', `${s} Season So Far`, ''), `lead_${s}_${d.col}_now_${top[0].player_id}`,
          `Through Week ${latestFullWeek} of ${s}, this ${whoTag(top[0], s)} leads the NFL ${said ? `with ${said}` : 'in'} ${d.label}.`, leader,
          pickDistractors(leader, others, [], `l${s}${d.col}`), d.base, nameAliases(leader));
      } else {
        add(category(d.cat, d.title, `Single-season NFL leaders in ${d.label} and more, 1999 to now.`),
          `lead_${s}_${d.col}`, pick(`lead${s}${d.col}`, isShort(top[0], s) || !said ? [
            `This ${whoTag(top[0], s)} led the NFL in ${d.label} in ${s}.`,
            `Nobody had more ${d.label} in ${s} than this ${whoTag(top[0], s)}.`,
          ] : [
            `This ${whoTag(top[0], s)} led the NFL with ${said} ${d.label} in ${s}.`,
            `Nobody had more ${d.label} in ${s} than this ${whoTag(top[0], s)}, who finished with ${said}.`,
            `In ${s}, this ${whoTag(top[0], s)} topped the league with ${said} ${d.label}, ahead of ${others[0]}.`,
          ]), leader,
          pickDistractors(leader, others, [], `l${s}${d.col}`), ageDifficulty(s, lastComplete, d.base), nameAliases(leader));
      }
    }
  }

  // The stat columns, beyond the league leaders (Brady, Brees and Manning are half of Air It Out): who
  // came second and, among the passers, who threw the most to the other team and who was sacked the most.
  const airCat = category('passing_leaders', 'Air It Out', '');
  for (const [s, rows] of statsBySeason) {
    if (!rows.length || s > lastComplete) continue;
    const passers = rows.filter((r) => r.player_display_name && r.position === 'QB');
    for (const d of statDefs.filter((d) => d.col !== 'receptions')) {
      const top = leaders(d.cat === 'passing_leaders' ? passers : rows.filter((r) => r.player_display_name && r.position), (r) => num(r[d.col]), d.gap);
      if (!top || num(top[1][d.col]) - num(top[2][d.col]) < d.gap || top.slice(0, 6).some((r) => isShort(r, s))) continue;
      const [first, second] = top.map((r) => r.player_display_name);
      const said = d.col.endsWith('_yards') ? roughYards(num(top[1][d.col])) : roughCount(num(top[1][d.col]));
      add(category(d.cat, d.title, ''), `second_${s}_${d.col}`, pick(`second${s}${d.col}`, [
        `Only ${first} finished ${s} with more ${d.label} than this ${whoTag(top[1], s)}${said ? `, who had ${said}` : ''}.`,
        `${first} led the league in ${d.label} in ${s}, and this ${whoTag(top[1], s)} was the runner-up.`,
      ]), second, pickDistractors(second, top.slice(2, 9).map((r) => r.player_display_name), [], `second${s}${d.col}`), ageDifficulty(s, lastComplete, d.base + 1), nameAliases(second));
    }
    // Catch of the Day: the best tight end, and the back his quarterback threw to the most.
    // By both listings: a 2005 roster has tight end Chris Cooley at fullback.
    for (const d of [
      { pos: 'TE', col: 'receiving_yards', gap: 15, near: 330, clues: (who: string, n: number) => [
        `No tight end had more receiving yards in ${s} than this ${who}, who finished with ${roughYards(n)}.`,
        `Linebackers couldn't run with this ${who} in ${s}: he led the league's tight ends with ${roughYards(n)} yards.`,
      ] },
      { pos: 'RB', col: 'receptions', gap: COUNT_LEAD, near: 20, clues: (who: string, n: number) => [
        `No running back caught more passes in ${s} than this ${who}, who had ${roughCount(n)}.`,
        `This ${who} was his quarterback's best friend in ${s}, with ${roughCount(n)} catches, the most by any back in the league.`,
      ] },
    ]) {
      const top = leaders(rows.filter((r) => r.player_display_name && posGroup(posIn(r, s)) === d.pos && posGroup(r.position) === d.pos), (r) => num(r[d.col]), d.gap);
      if (!top || isShort(top[0], s) || top.slice(1, 6).some((r) => isShort(r, s) && num(top[0][d.col]) - num(r[d.col]) <= d.near)) continue;
      const player = top[0].player_display_name;
      add(category('receiving_leaders', 'Catch of the Day', ''), `catch${d.pos}_${s}`, pick(`catch${d.pos}${s}`, d.clues(whoTag(top[0], s), num(top[0][d.col]))), player,
        pickDistractors(player, top.slice(1, 8).map((r) => r.player_display_name), [], `catch${d.pos}${s}`), ageDifficulty(s, lastComplete, 3), nameAliases(player));
    }
    for (const d of [
      { key: 'intlead', col: 'passing_interceptions', gap: COUNT_LEAD, near: 6, clues: (who: string, n: number) => [
        `Defenses loved seeing this ${who} in ${s}: nobody in the league threw more interceptions.`,
        `This ${who} threw${roughCount(n) ? ` ${roughCount(n)}` : ''} passes to the wrong team in ${s}, the most in the NFL.`,
      ] },
      { key: 'sacked', col: 'sacks_suffered', gap: SACKED_LEAD, near: 9, clues: (who: string, n: number) => [
        `No passer hit the turf more often in ${s} than this ${who}, sacked ${roughCount(n)} times.`,
        `This ${who} spent ${s} running for his life: he was sacked ${roughCount(n)} times, the most in the NFL.`,
      ] },
    ]) {
      const top = leaders(passers, (r) => num(r[d.col]), d.gap);
      // A rival whose team is missing a game might really be ahead.
      if (!top || isShort(top[0], s) || top.slice(1, 8).some((r) => isShort(r, s) && num(top[0][d.col]) - num(r[d.col]) <= d.near)) continue;
      const player = top[0].player_display_name;
      add(airCat, `${d.key}_${s}`, pick(`${d.key}${s}`, d.clues(whoTag(top[0], s), num(top[0][d.col]))), player,
        pickDistractors(player, top.slice(1, 8).map((r) => r.player_display_name), [], `${d.key}${s}`), ageDifficulty(s, lastComplete, 3), nameAliases(player));
    }
  }

  // ---- This season: weekly standouts, coaches, homes, players -------------
  if (seasonOn) {
    const cs = currentSeason;
    const weeklyCat = category('this_week', 'Lately in the NFL', 'Big performances and results from the latest weeks of games.');
    const allTeamsNow = teamsInSeason(cs, games);

    // Each recent week becomes a handful of storylines (upsets, overtime, game-winning kicks,
    // big stat lines, sack parties), ranked by how notable they are. Plain "this team beat the
    // Cowboys 24-16" results made dull questions, so ordinary games are left out.
    const NEUTRAL_CITIES: Record<string, string> = {
      'Tottenham Hotspur Stadium': 'London', 'Wembley Stadium': 'London', 'Stade de France': 'Paris',
      'FC Bayern Munich Stadium': 'Munich', 'Allianz Arena': 'Munich', 'Deutsche Bank Park': 'Frankfurt',
      'Olympiastadion Berlin': 'Berlin', 'Bernabeu': 'Madrid', 'Maracana Stadium': 'Rio de Janeiro',
      'Arena Corinthians': 'Sao Paulo', 'Estadio Banorte': 'Mexico City', 'Estadio Azteca': 'Mexico City',
      'Melbourne Cricket Ground': 'Melbourne', 'Croke Park': 'Dublin',
    };
    /** "On Monday Night Football in Week 5", "In London in Week 6", or "In Week 7". */
    const whenOf = (g: Row, w: number) => {
      const night = g.gametime >= '19:00';
      const show = g.weekday === 'Thursday' ? 'Thursday Night Football'
        : g.weekday === 'Monday' ? 'Monday Night Football'
        : g.weekday === 'Sunday' && night ? 'Sunday Night Football' : '';
      if (show) return `On ${show} in Week ${w}`;
      const city = g.location === 'Neutral' ? NEUTRAL_CITIES[g.stadium] : '';
      return city ? `In ${city} in Week ${w}` : `In Week ${w}`;
    };
    const nick = (code: string) => { try { return nickname(teamName(code, cs)); } catch { return ''; } };
    /** A week's row in a few words ("ran for 112 yards and a touchdown"), or '' for a quiet day. */
    const statLineLite = (r: Row) => {
      const n = (k: string) => num(r[k]) || 0;
      const tds = (t: number) => (t === 1 ? ' and a touchdown' : t ? ` and ${t} touchdowns` : '');
      if (n('passing_yards') >= 200) return `threw for ${fmt(n('passing_yards'))} yards${tds(n('passing_tds'))}`;
      if (n('rushing_yards') >= 60 || n('rushing_tds') >= 1) return `ran for ${fmt(n('rushing_yards'))} yards${tds(n('rushing_tds'))}`;
      if (n('receiving_yards') >= 50 || n('receiving_tds') >= 1) return `caught ${plural(n('receptions'), 'pass', 'passes')} for ${fmt(n('receiving_yards'))} yards${tds(n('receiving_tds'))}`;
      if (n('fg_made') >= 3) return `made ${n('fg_made')} field goals`;
      return '';
    };
    const num0 = (s: string | undefined) => num(s) || 0;
    const timesWord = (n: number) => (n === 2 ? 'twice' : n === 3 ? 'three times' : `${n} times`);
    const ydsTds = (yds: number, tds: number) => `${fmt(yds)} yards${tds === 1 ? ' and a touchdown' : tds ? ` and ${tds} touchdowns` : ''}`;

    // Big plays from play-by-play: long touchdowns, pick-sixes, return TDs, Hail Marys, late
    // game-winners, and the comebacks behind them.
    const plays = bigPlays(pbp);
    const comebackOf = new Map(comebacks(pbp).map((c) => [c.gameId, c]));
    /** The one quarterback a defender sacked or picked off in a game, '' when there were two (or the plays don't say). */
    const victimOf = (r: Row, what: 'sack' | 'interception'): string => {
      const hit = pbp.filter((p) => p.game_id === r.game_id && p[what] === '1' && (what === 'sack' ? [p.sack_player_id, p.half_sack_1_player_id, p.half_sack_2_player_id] : [p.interception_player_id]).includes(r.player_id));
      const by = new Set(hit.map((p) => p.passer_player_id));
      return by.size === 1 ? qbNameById.get([...by][0]) ?? '' : '';
    };
    /** One of a few phrasings, the same one on every rebuild, so a week's clues don't all sound alike. */
    const variant = (key: string, options: string[]) => options[parseInt(createHash('sha1').update(key).digest('hex').slice(0, 6), 16) % options.length];

    for (let w = Math.max(1, latestFullWeek - 2); w <= latestFullWeek; w++) {
      const weekGames = played.filter((g) => num(g.season) === cs && num(g.week) === w && g.game_type === 'REG');
      const gameById = new Map(weekGames.map((g) => [g.game_id, g]));
      const weekTeams = weekGames.flatMap((g) => [name(g, 'home'), name(g, 'away')]);
      const wk = weekStats.filter((r) => num(r.week) === w && r.season_type === 'REG' && gameById.has(r.game_id));
      type Story = { gameId: string; score: number; emit: () => void; kicker?: boolean; team?: boolean; player?: string; kind?: string };
      const stories: Story[] = [];
      const story = (gameId: string, score: number, emit: () => void, o: Omit<Story, 'gameId' | 'score' | 'emit'> = {}) =>
        stories.push({ gameId, score, emit, ...o });
      const diff = latestFullWeek - w; // older weeks are a little harder

      // ---- Team storylines: one per notable game, the best angle wins ----
      const decided = weekGames.filter((g) => g.home_score !== g.away_score);
      const info = decided.map((g) => {
        const homeWon = num(g.home_score) > num(g.away_score);
        const [ws, ls] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
        const hi = num(g[`${ws}_score`]), lo = num(g[`${ls}_score`]);
        const spread = num0(g.spread_line); // > 0 means the home team was favored
        const dogBy = homeWon ? -spread : spread; // how many points the winner was getting
        return { g, winnerCode: g[`${ws}_team`], winner: name(g, ws), loser: name(g, ls), wQb: ranTheShow(g, ws), lQb: ranTheShow(g, ls), hi, lo, margin: hi - lo, total: hi + lo, dogBy, ot: g.overtime === '1' };
      });
      const biggestUpset = Math.max(0, ...info.map((i) => i.dogBy));
      const biggestRout = Math.max(0, ...info.map((i) => i.margin));
      const mostPoints = Math.max(0, ...info.map((i) => i.total));
      for (const i of info) {
        const when = whenOf(i.g, w);
        const by = i.wQb ? `${i.wQb} and this team` : 'this team';
        const angles: { score: number; clue: string; kind: string }[] = [];
        if (i.dogBy >= 3.5) angles.push({
          score: 45 + i.dogBy * 4, kind: 'upset',
          clue: `${when}, ${by} pulled off ${i.dogBy === biggestUpset ? 'the upset of the week' : 'an upset'}, knocking off ${i.lQb ? `${i.lQb} and ` : ''}the ${nickname(i.loser)} ${i.hi}-${i.lo} as ${i.dogBy}-point underdogs.`,
        });
        const cb = comebackOf.get(i.g.game_id);
        // The quarterback who led the comeback, who may have come off the bench; nobody when two shared it.
        const cbQb = cb?.qbId ? qbNameById.get(cb.qbId) ?? weekStats.find((r) => r.player_id === cb.qbId)?.player_display_name ?? '' : '';
        if (cb && cb.winner === i.winnerCode && cb.deficit >= 14) angles.push({
          score: 50 + cb.deficit * 2, kind: 'comeback',
          clue: `${when}, ${cbQb ? `${cbQb} and this team` : 'this team'} erased a ${cb.deficit}-point deficit to stun the ${i.loser}, ${i.hi}-${i.lo}.`,
        });
        if (i.ot) angles.push({ score: 62, kind: 'ot', clue: `${when}, it took overtime, but ${by} finally outlasted the ${i.loser}, ${i.hi}-${i.lo}.` });
        if (i.lo === 0) angles.push({ score: 58, kind: 'shutout', clue: `${when}, this team's defense pitched a shutout, blanking ${i.lQb ? `${i.lQb} and ` : ''}the ${nickname(i.loser)} ${i.hi}-0.` });
        if (i.margin >= 21 && i.margin === biggestRout) angles.push({ score: 40 + i.margin, kind: 'rout', clue: `${when}, nobody rolled harder: ${by} hung ${i.hi} points on the ${i.loser} in a ${i.margin}-point rout.` });
        if (i.total >= 55 && i.total === mostPoints) angles.push({ score: 35 + i.total / 2, kind: 'shootout', clue: `${when}, ${by} survived the highest-scoring game of the week, a ${i.hi}-${i.lo} shootout with the ${i.loser}.` });
        const best = angles.sort((a, b) => b.score - a.score)[0];
        if (!best) continue;
        story(i.g.game_id, best.score, () => add(weeklyCat, `wkteam_${i.g.game_id}`, best.clue, i.winner,
          pickDistractors(i.winner, [], weekTeams.filter((t) => t !== i.loser), `wt${i.g.game_id}`), diff + 1, teamAliases(i.winner)), { team: true, kind: best.kind });
      }

      // ---- Player storylines ----
      const resultFor = (r: Row) => {
        const g = gameById.get(r.game_id)!;
        const side = franchise(g.home_team) === franchise(r.team) ? 'home' : 'away';
        const us = num(g[`${side}_score`]), them = num(g[`${side === 'home' ? 'away' : 'home'}_score`]);
        const opp = nick(r.opponent_team);
        // Every catch in the clue is said to come from him, so he has to have thrown nearly all day.
        const passer = ranTheShow(g, side, 0.95), ourQb = passer !== r.player_display_name ? passer : '';
        const res = us > them ? `in a ${us}-${them} win over the ${opp}` : us < them ? `in a ${them}-${us} loss to the ${opp}` : `in a ${us}-${them} tie with the ${opp}`;
        /** The result without the opponent, for clues that already name it. */
        const score = us > them ? `in a ${us}-${them} win` : us < them ? `in a ${them}-${us} loss` : `in a ${us}-${them} tie`;
        return { g, opp, ourQb, res, score, won: us > them, us, them };
      };
      /** Wrong answers: same position group that week, busiest players first. */
      const peers = (r: Row, rank: (x: Row) => number) => wk
        .filter((x) => x.player_id !== r.player_id && posGroup(x.position) === posGroup(r.position))
        .sort((a, b) => rank(b) - rank(a)).map((x) => x.player_display_name);
      const playerQ = (r: Row, kind: string, score: number, clue: string, rank: (x: Row) => number, extra = 0) =>
        story(r.game_id, score, () => add(weeklyCat, `wk_${cs}_${w}_${kind}_${r.player_id}`, clue, r.player_display_name,
          pickDistractors(r.player_display_name, peers(r, rank).slice(0, 4), peers(r, rank).slice(4, 30), `wp${w}${kind}${r.player_id}`),
          diff + 1 + extra, nameAliases(r.player_display_name)), { kicker: r.position === 'K', player: r.player_id, kind });
      const fp = (x: Row) => num0(x.fantasy_points_ppr);
      const defRank = (x: Row) => num0(x.def_sacks) * 3 + num0(x.def_interceptions) * 3 + num0(x.def_tackles_solo);
      const kRank = (x: Row) => num0(x.fg_made) + num0(x.fg_long) / 10;

      let longestKick: Row | null = null;
      for (const r of wk) {
        if (!r.team || !nick(r.team)) continue;
        const { opp, ourQb, res, score, us, them } = resultFor(r);
        const v = (kind: string, options: string[]) => variant(`${w}${kind}${r.player_id}`, options);
        const team = nick(r.team);
        const when = whenOf(gameById.get(r.game_id)!, w);
        const pos = posWord(posIn(r, cs));

        const gw = num0(r.gwfg_made);
        if (gw > 0) {
          const dist = num0(r.gwfg_distance) || num0(r.fg_long);
          playerQ(r, 'gwfg', 70 + dist / 2,
            `${when}, this ${team} kicker drilled a ${dist ? `${dist}-yard ` : ''}game-winning field goal to beat the ${opp} ${us}-${them}.`, kRank, 1);
        } else if (num0(r.fg_long) >= 56 && (!longestKick || num0(r.fg_long) > num0(longestKick.fg_long))) longestKick = r;

        const pTd = num0(r.passing_tds), pYd = num0(r.passing_yards);
        if (pTd >= 4) playerQ(r, 'pass', 45 + pTd * 6 + pYd / 50,
          v('pass', [
            `${when}, this ${team} quarterback carved up the ${opp} for ${pTd} touchdown passes and ${fmt(pYd)} yards.`,
            `${when}, the ${opp} secondary had no answer for this ${team} quarterback, who threw ${pTd} touchdown passes ${score}.`,
          ]), fp);
        else if (pYd >= 350) playerQ(r, 'pass', 40 + (pYd - 300) / 5,
          `${when}, this ${team} quarterback lit up the ${opp} for ${fmt(pYd)} passing yards ${res}.`, fp);

        const rYd = num0(r.rushing_yards), rTd = num0(r.rushing_tds);
        if (rYd >= 140 || rTd >= 3) playerQ(r, 'rush', 40 + rYd / 10 + rTd * 8,
          `${when}, this ${team} ${r.position === 'QB' ? 'quarterback took off and ran' : `${pos} ran wild`} for ${ydsTds(rYd, rTd)} ${res}.`, fp);
        else if (r.position === 'QB' && rYd >= 80) playerQ(r, 'qbrun', 45 + rYd / 10,
          `${when}, this ${team} quarterback did it with his legs, running for ${fmt(rYd)} yards ${res}.`, fp);

        const cYd = num0(r.receiving_yards), cTd = num0(r.receiving_tds), rec = num0(r.receptions);
        if (cYd >= 140 || cTd >= 3) playerQ(r, 'rec', 40 + cYd / 10 + cTd * 8, ourQb
          ? v('rec', [
            `${when}, ${ourQb} kept going back to this ${team} ${pos}, who piled up ${ydsTds(cYd, cTd)} ${res}.`,
            `${when}, the ${opp} couldn't cover this ${team} ${pos}: ${plural(rec, 'catch', 'catches')} from ${ourQb} for ${ydsTds(cYd, cTd)} ${score}.`,
          ])
          : `${when}, this ${team} ${pos} hauled in ${plural(rec, 'catch', 'catches')} for ${ydsTds(cYd, cTd)} ${res}.`, fp);

        const sacks = num0(r.def_sacks);
        if (sacks >= 3) playerQ(r, 'sacks', 50 + sacks * 5,
          `${when}, this ${team} ${rusherWord(r, cs)} made life miserable for ${victimOf(r, 'sack') || `the ${opp} offense`}, racking up ${fmt(sacks)} sacks.`, defRank, 1);
        const ints = num0(r.def_interceptions);
        if (ints >= 2) playerQ(r, 'ints', 48 + ints * 6,
          `${when}, this ${team} ${pos} picked off ${victimOf(r, 'interception') ? `${victimOf(r, 'interception')} ${timesWord(ints)}` : `${ints} passes`} ${res}.`, defRank, 1);
        if (num0(r.def_tds) > 0) playerQ(r, 'deftd', 60,
          `${when}, this ${team} ${pos} took one to the house for a defensive touchdown ${res}.`, defRank, 1);
        if (num0(r.special_teams_tds) > 0) playerQ(r, 'sttd', 58,
          `${when}, this ${team} ${pos} found the end zone on special teams ${res}.`, defRank, 1);
      }
      if (longestKick) {
        const r = longestKick, { opp } = resultFor(r);
        playerQ(r, 'longfg', 40 + (num0(r.fg_long) - 55) * 4,
          `${whenOf(gameById.get(r.game_id)!, w)}, this ${nick(r.team)} kicker hit the longest field goal of the week, a ${num0(r.fg_long)}-yarder against the ${opp}.`, kRank, 1);
      }

      // ---- Big plays ----
      const statRow = (id: string) => (id ? wk.find((x) => x.player_id === id) : undefined);
      const weekPlays = plays.filter((b) => b.week === w && gameById.has(b.gameId));
      const longestTd = Math.max(0, ...weekPlays.filter((b) => b.kind === 'longTd').map((b) => b.yards));
      for (const b of weekPlays) {
        const r = statRow(b.playerId);
        const team = nick(b.team), opp = nick(b.opp);
        if (!r || !team || !opp) continue;
        const g = gameById.get(b.gameId)!;
        const side = g.home_team === b.team ? 'home' : 'away';
        const us = num(g[`${side}_score`]), them = num(g[`${side === 'home' ? 'away' : 'home'}_score`]);
        const when = whenOf(g, w);
        const pos = posWord(posIn(r, cs));
        const qb = b.qbId !== b.playerId ? statRow(b.qbId)?.player_display_name ?? '' : '';
        const yds = b.yards;
        const key = `${b.gameId}_${b.playId}`;
        const v = (options: string[]) => variant(key, options);
        let clue = '', score = 0, extra = 1;
        const atTheGun = b.beatTheClock ? ` as the ${b.qtr === 2 ? 'first half' : 'game'} ran out` : '';
        switch (b.kind) {
          case 'longTd':
            if (yds < 60 && yds !== longestTd) break;
            score = 42 + (yds - 50) * 0.8 + (yds === longestTd ? 8 : 0);
            extra = 0;
            if (b.via === 'run') {
              const lane = b.detail === 'middle' ? 'up the middle' : b.detail ? `around the ${b.detail} side` : 'through a hole';
              clue = r.position === 'QB'
                ? `${when}, this ${team} quarterback tucked it and ran, ${yds} yards for a touchdown against the ${opp}.`
                : v([
                  `${when}, this ${team} ${pos} burst ${lane} and was gone, ${yds} yards to the end zone against the ${opp}.`,
                  `${when}, nobody on the ${opp} could catch this ${team} ${pos} on a ${yds}-yard touchdown run.`,
                ]);
            } else if (!qb) {
              clue = `${when}, this ${team} ${pos} took a pass ${yds} yards to the end zone against the ${opp}.`;
            } else if (b.detail === 'deep') {
              clue = v([
                `${when}, ${qb} let it fly, and this ${team} ${pos} ran under it for a ${yds}-yard touchdown against the ${opp}.`,
                `${when}, this ${team} ${pos} got behind the ${opp} defense and hauled in a ${yds}-yard touchdown bomb from ${qb}.`,
              ]);
            } else {
              clue = v([
                `${when}, ${qb} threw a short pass to this ${team} ${pos}, who turned it into a ${yds}-yard touchdown against the ${opp}${atTheGun}.`,
                `${when}, this ${team} ${pos} caught a quick one from ${qb} and outran the whole ${opp} defense, ${yds} yards for a touchdown${atTheGun}.`,
              ]);
            }
            break;
          case 'hailMary':
            score = 95;
            clue = `${when}, with time running out in the ${b.qtr === 2 ? 'first half' : 'game'}, ${qb || `the ${team} quarterback`} heaved a Hail Mary and this ${team} ${pos} came down with it, a ${yds}-yard touchdown against the ${opp}.`;
            break;
          case 'pickSix': {
            const victim = statRow(b.qbId)?.player_display_name || `the ${opp} quarterback`;
            score = 70 + yds / 10;
            clue = yds >= 5
              ? v([
                `${when}, this ${team} ${pos} jumped a ${victim} pass and took it ${yds} yards the other way for a pick-six.`,
                `${when}, ${victim} threw one right to this ${team} ${pos}, who returned it ${yds} yards for a touchdown.`,
              ])
              : `${when}, this ${team} ${pos} picked off ${victim} and took it back for a touchdown.`;
            break;
          }
          case 'fumbleTd': {
            const victim = statRow(b.qbId)?.player_display_name;
            score = 66 + yds / 10;
            clue = yds >= 5
              ? `${when}, this ${team} ${pos} scooped up a fumble${victim ? ` by ${victim}` : ''} and ran it back ${yds} yards for a touchdown against the ${opp}.`
              : `${when}, this ${team} ${pos} pounced on a fumble${victim ? ` by ${victim}` : ''} for a defensive touchdown against the ${opp}.`;
            break;
          }
          case 'kickReturnTd':
            score = 70 + yds / 10;
            clue = v([
              `${when}, this ${team} ${pos} took a kickoff ${yds} yards to the house against the ${opp}.`,
              `${when}, the ${opp} kicked off, and this ${team} ${pos} brought it back ${yds} yards for a touchdown.`,
            ]);
            break;
          case 'puntReturnTd':
            score = 70 + yds / 10;
            clue = `${when}, the ${opp} punted to this ${team} ${pos}, who weaved ${yds} yards for a touchdown.`;
            break;
          case 'clutchTd': {
            const how = b.via === 'pass'
              ? `caught a ${yds}-yard touchdown${qb ? ` from ${qb}` : ''}`
              : yds <= 2 ? `punched it in from ${yds === 1 ? 'a yard' : '2 yards'} out` : `ran in a ${yds}-yard touchdown`;
            if (b.qtr >= 5) {
              score = 85;
              clue = `${when}, this ${team} ${pos} won it in overtime: he ${how} to beat the ${opp} ${us}-${them}.`;
            } else {
              score = 78 + b.trailedBy;
              const spot = b.trailedBy ? `trailed by ${b.trailedBy}` : 'were tied';
              // Down 6 or 7, the touchdown alone did not put them ahead.
              const andThen = b.goAhead === 'kick' ? ', and the extra point put them ahead' : b.goAhead === 'two' ? ', and the two-point try put them ahead' : '';
              clue = `${when}, the ${team} ${spot} ${clockPhrase(b.secondsLeft)} until this ${pos} ${how}${andThen}. They held on to beat the ${opp} ${us}-${them}.`;
            }
            break;
          }
        }
        if (!clue) continue;
        const rank = ['DL', 'LB', 'DB'].includes(posGroup(r.position)) ? defRank : fp;
        const ps = peers(r, rank);
        story(b.gameId, score, () => add(weeklyCat, `wkplay_${key}`, clue, r.player_display_name,
          pickDistractors(r.player_display_name, ps.slice(0, 4), ps.slice(4, 30), `wb${key}`), diff + extra, nameAliases(r.player_display_name)),
        { player: r.player_id, kind: b.kind });
      }

      // Keep the best of the week. One question per player. From any one game: either one team
      // question or up to two player ones (a player clue names the result, which would give away a
      // "this team" clue about the same game). At most two kickers a week, and no more than three of
      // any one kind (three 140-yard rushing days is plenty).
      const perGame = new Map<string, { team: number; player: number }>();
      const players = new Set<string>();
      const kinds = new Map<string, number>();
      let kept = 0, kickers = 0;
      for (const s of stories.sort((a, b) => b.score - a.score)) {
        const pg = perGame.get(s.gameId) ?? { team: 0, player: 0 };
        if (kept >= 18 || (s.kicker && kickers >= 2) || (s.player && players.has(s.player))) continue;
        // Ties can make two "biggest rout of the week" games; ask about one.
        if (s.kind && (kinds.get(s.kind) ?? 0) >= (s.kind === 'rout' || s.kind === 'shootout' ? 1 : 3)) continue;
        if (s.team ? pg.team + pg.player > 0 : pg.team > 0 || pg.player >= 2) continue;
        if (s.kicker) kickers++;
        if (s.player) players.add(s.player);
        if (s.kind) kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1);
        if (s.team) pg.team++; else pg.player++;
        perGame.set(s.gameId, pg);
        s.emit();
        kept++;
      }
    }

    // Each team's leading passer, rusher and receiver so far, so this column doesn't run dry.
    const seasonSoFar = statsBySeason.get(cs) ?? [];
    if (latestFullWeek >= SEASON_SO_FAR_FROM) {
      const thisCat = category('this_season', `${cs} Season So Far`, 'Fresh questions from this season, updated every week.');
      const teamLeaderDefs = [
        { col: 'passing_yards', label: 'passing yards', min: 600 },
        { col: 'rushing_yards', label: 'rushing yards', min: 250 },
        { col: 'receiving_yards', label: 'receiving yards', min: 250 },
        { col: 'def_sacks', label: 'sacks', min: 4 },
        { col: 'def_interceptions', label: 'interceptions', min: 3 },
      ];
      for (const code of new Set([...forTeam.keys()].map((k) => k.split('|')[1]).filter(Boolean))) {
        let team = '';
        try { team = teamName(code, cs); } catch { continue; }
        // What he did for this team, not his season total: a player traded in October left his old numbers
        // behind, and one who has gone still leads the team he put them up for.
        const teamRows = seasonSoFar.filter((r) => forTeam.has(`${r.player_id}|${code}`)).map((r) => ({ ...r, ...forTeam.get(`${r.player_id}|${code}`)! }));
        for (const d of teamLeaderDefs) {
          // A tie writes no clue, and nor does a yardage race within a few yards (see roughYards).
          const top = leaders(teamRows, (r) => num(r[d.col]), d.col.endsWith('_yards') ? 10 : 1);
          const sacks = d.col === 'def_sacks';
          if (!top || num(top[0][d.col]) < d.min) continue;
          const p = top[0];
          const pool = leaders(seasonSoFar, (r) => num(r[d.col]), 0) ?? [];
          // The Raiders' leading passer may be a Viking by December: say so, or the clue reads like a mistake.
          const home = rosterNow.get(p.player_id)?.team;
          const gone = !home || franchise(home) !== franchise(code);
          add(thisCat, `teamlead_${cs}_${code}_${d.col}_now_${p.player_id}`,
            `Through Week ${latestFullWeek}, this ${gone ? 'since-departed ' : ''}${sacks ? rusherWord(p, cs) : d.col === 'def_interceptions' ? defenderWord(p, cs) : posWord(posIn(p, cs))} ${gone ? 'still ' : ''}leads the ${team} with ${d.col.endsWith('_yards') ? roughYards(num(p[d.col])) : sacks ? roughSacks(num(p[d.col])) : fmt(num(p[d.col]))} ${d.label}.`, p.player_display_name,
            pickDistractors(
              p.player_display_name,
              top.slice(1, 3).filter((r) => posGroup(r.position) === posGroup(p.position)).map((r) => r.player_display_name),
              pool.filter((r) => posGroup(r.position) === posGroup(p.position)).slice(0, 24).map((r) => r.player_display_name),
              `tl${code}${d.col}`
            ),
            // A team's leader who is also near the top of the league is easier to name.
            (() => { const r = pool.findIndex((x) => x.player_id === p.player_id); return r >= 0 && r < 6 ? 1 : r >= 0 && r < 16 ? 2 : r >= 0 && r < 28 ? 3 : 4; })(),
            nameAliases(p.player_display_name));
        }
      }
    }

    // Head coaches and home stadiums as of the latest game.
    const latestByTeam = new Map<string, Row>();
    for (const g of played.filter((g) => num(g.season) === cs).sort((a, b) => a.gameday.localeCompare(b.gameday)))
      for (const side of ['home', 'away']) latestByTeam.set(g[`${side}_team`], g);
    const coachOf = new Map<string, string>();
    for (const [code, g] of latestByTeam) coachOf.set(code, g.home_team === code ? g.home_coach : g.away_coach);
    const coachCat = category('head_coaches', 'Sideline Bosses', 'Who is running each sideline this season.');
    // A coach with many seasons on a sideline is easier than a first-year coach.
    const coachSeasons = (coach: string) => new Set(regGames.filter((g) => g.home_coach === coach || g.away_coach === coach).map((g) => g.season)).size;
    for (const [code, coach] of coachOf) {
      if (!coach) continue;
      const seasons = coachSeasons(coach);
      const coachDiff = seasons >= 10 ? 1 : seasons >= 5 ? 2 : seasons >= 2 ? 3 : 4;
      const team = teamName(code, cs);
      const rec = records.get(`${cs}|${code}`);
      // Two men coached a team that changed coaches in mid-season; the clue is about the last one.
      const only = !regGames.some((g) => num(g.season) === cs && [[g.home_team, g.home_coach], [g.away_team, g.away_coach]].some(([t, c]) => t === code && c && c !== coach));
      add(coachCat, `coach_${cs}_${code}_${coach}`, pick(`coach${code}`, regularSeasonOver ? [
        `He ${only ? 'coached' : 'finished the regular season as head coach of'} the ${team} in ${cs}${rec ? `, when they went ${recordText(rec)}` : ''}.`,
        `The ${team}${rec ? `, ${recordText(rec)} in ${cs},` : ''} ${only ? 'took their orders from' : 'ended the regular season under'} this head coach${rec ? '' : ` in ${cs}`}.`,
      ] : [
        `He's the head coach of the ${team}${rec ? `, ${recordText(rec)} through Week ${latestFullWeek} of ${cs}` : ' this season'}.`,
        `The ${team}${rec ? `, ${recordText(rec)} through Week ${latestFullWeek},` : ''} take their orders from this head coach in ${cs}.`,
      ]), coach,
        pickDistractors(coach, [], [...coachOf.values()], `coach${code}`), coachDiff + 1, nameAliases(coach));
      add(coachCat, `coachteam_${cs}_${code}_${coach}`, pick(`coacht${code}`, regularSeasonOver ? [
        `${coach} ran the sideline for this team in ${cs}.`,
        `In ${cs}, this team ${only ? 'was coached by' : 'finished the regular season under'} ${coach}.`,
      ] : [
        `${coach} runs the sideline for this team in ${cs}.`,
        `In ${cs}, this team's head coach is ${coach}.`,
      ]), team,
        pickDistractors(team, [], allTeamsNow, `coacht${code}`), coachDiff, teamAliases(team));
    }

    // Grouped by stadium id, because one building shows up under old and new names. The
    // newest name is the answer and older names still count as right.
    const homeGames = played
      .filter((g) => num(g.season) >= cs - 1 && g.location === 'Home' && g.stadium)
      .sort((a, b) => a.gameday.localeCompare(b.gameday));
    const venues = new Map<string, { tenants: Map<string, number>; names: string[]; roof: string }>();
    for (const g of homeGames) {
      const id = g.stadium_id || g.stadium;
      const v = venues.get(id) ?? { tenants: new Map<string, number>(), names: [], roof: '' };
      v.tenants.set(g.home_team, (v.tenants.get(g.home_team) ?? 0) + 1);
      v.names = [...v.names.filter((n) => n !== g.stadium), g.stadium]; // newest last
      if (g.roof) v.roof = g.roof;
      venues.set(id, v);
    }
    const venueName = (id: string, v: { names: string[] }) => STADIUM_NAME_NOW[id] ?? v.names[v.names.length - 1];
    const stadiumCat = category('stadiums', "There's No Place Like Home", 'Which team plays where.');
    const stadiumNames = [...venues].map(([id, v]) => venueName(id, v));
    for (const [id, v] of venues) {
      const tenants = [...v.tenants.entries()].filter(([, n]) => n >= 3);
      if (tenants.length !== 1) continue; // skip shared stadiums like MetLife
      const stadium = venueName(id, v);
      const team = teamName(tenants[0][0], cs);
      const roofHint = /dome/i.test(stadium) ? '' : v.roof === 'dome' ? 'under a dome ' : v.roof === 'outdoors' ? 'outdoors ' : '';
      add(stadiumCat, `stadium_${stadium}_${tenants[0][0]}`, pick(`st${stadium}`, [
        `This team plays its home games ${roofHint}at ${stadium}.`,
        `${cap(theStadium(stadium))} is where this team plays ${roofHint}on Sundays.`,
      ]), team,
        pickDistractors(team, [], allTeamsNow, `st${stadium}`), 2, teamAliases(team));
      add(stadiumCat, `stadiumq_${stadium}_${tenants[0][0]}`, pick(`stq${stadium}`, [
        `The ${team} call this stadium home.`,
        `Home games for the ${team} are played ${roofHint}in this building.`,
      ]), stadium,
        pickDistractors(stadium, [], stadiumNames, `stq${stadium}`), 3, namesOfStadium(id, new Set([stadium, ...v.names, ...(stadiumNamesById.get(id) ?? [])])));
    }

    // Star players this season: which team they play for.
    const seasonRows = statsBySeason.get(cs) ?? [];
    const stars = [...seasonRows].sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr)).slice(0, 100);
    const playersCat = category('stars_now', 'Stars of Today', 'Which team the league\'s top players suit up for this season.');
    for (const [rank, p] of stars.entries()) {
      const r = rosterNow.get(p.player_id);
      if (!r || !r.team) continue;
      const team = teamName(r.team, cs);
      // Transfers are listed newest first ("LSU; Ohio State" for Joe Burrow): name that school only.
      const school = collegeName((r.college || '').split(';').map((c) => c.trim()).filter((c) => c && c !== 'NA')[0] ?? '');
      const college = school ? `, who played college ball at ${school},` : '';
      add(playersCat, `team_${cs}_${p.player_id}_${r.team}`, pick(`pt${p.player_id}`, [
        `${cap(posWord(r.position))} ${p.player_display_name}${college} suits up for this team in ${cs}.`,
        `In ${cs}, you'll find ${posWord(r.position)} ${p.player_display_name}${school ? `, a ${school} product,` : ''} on this team's roster.`,
      ]), team,
        // The league's biggest names are the cheap tiles; deeper down the list costs more.
        pickDistractors(team, [], allTeamsNow, `pt${p.player_id}`), rank < 20 ? 1 : rank < 45 ? 2 : rank < 70 ? 3 : 4, teamAliases(team));
    }

    // The defense: the season's top pass rushers and ball hawks. Fewer fans can place them.
    const defenders = new Map<string, { p: Row; doing: string[] }>();
    for (const d of [
      { col: 'def_sacks', take: 28, min: 5, doing: (n: number, w: string) => [`${w} {name}, who has ${roughSacks(n)} sacks through Week ${latestFullWeek}, wears this team's uniform in ${cs}.`, `Quarterbacks facing this team in ${cs} have to find ${w} {name}, who has ${roughSacks(n)} sacks through Week ${latestFullWeek}.`] },
      { col: 'def_interceptions', take: 14, min: 3, doing: (n: number, w: string) => [`${w} {name}, who has picked off ${n} passes through Week ${latestFullWeek}, plays for this team in ${cs}.`, `Throw at your own risk: ${w} {name}, who has ${n} interceptions through Week ${latestFullWeek} of ${cs}, plays for this team.`] },
    ]) {
      for (const p of [...seasonRows].filter((r) => num(r[d.col]) >= d.min).sort((a, b) => num(b[d.col]) - num(a[d.col])).slice(0, d.take)) {
        if (!defenders.has(p.player_id)) defenders.set(p.player_id, { p, doing: d.doing(num(p[d.col]), d.col === 'def_sacks' ? rusherWord(p, cs) : defenderWord(p, cs)) });
      }
    }
    for (const [id, { p, doing }] of defenders) {
      const r = rosterNow.get(id);
      if (!r || !r.team) continue; // his numbers may be from another team, so no wording above says "for this team"
      const team = teamName(r.team, cs);
      add(playersCat, `stardef_${cs}_${id}_${r.team}`, cap(pick(`sd${id}`, doing).replace('{name}', p.player_display_name)), team,
        pickDistractors(team, [], allTeamsNow, `sd${id}`), 3, teamAliases(team));
    }

    // The players fantasy managers are adding this week, from Sleeper. Once a column of its own (Waiver
    // Wire), but twenty names only a fantasy player knows can't fill a ladder: the hottest few who did
    // something in the latest games are news, and news is Lately in the NFL.
    const trending = await loadSleeperTrending();
    const bySleeperId = new Map([...rosterNow.values()].filter((r) => r.sleeper_id && r.sleeper_id !== 'NA').map((r) => [r.sleeper_id, r]));
    const told = new Set(weeklyCat.entries.map((e) => e.answer));
    let pickups = 0;
    const hot = trending.map((t) => bySleeperId.get(t.player_id)).filter((r): r is Row => Boolean(r && r.team && ['QB', 'RB', 'WR', 'TE', 'K'].includes(r.position)));
    hot.slice(0, 20).forEach((r, i) => {
      const who = r.full_name || `${r.first_name} ${r.last_name}`;
      const last = weekStats.filter((x) => x.player_id === r.gsis_id && x.season_type === 'REG').sort((a, b) => num(b.week) - num(a.week))[0];
      const line = last && num(last.week) >= latestFullWeek - 1 ? statLineLite(last) : '';
      if (pickups >= 8 || !line || told.has(who)) return;
      const school = collegeName((r.college || '').split(';').map((c) => c.trim()).filter((c) => c && c !== 'NA')[0] ?? '');
      const tag = `${nick(r.team)} ${posWord(r.position)}`;
      // Where he came from, so two pickups at one position on one team can't be confused.
      const picked = draft.find((d) => d.gsis_id && d.gsis_id === r.gsis_id);
      const origin = picked ? `${draftSlot(num(picked.round), num(picked.pick))} in ${num(picked.season)}` : !isNaN(num(r.rookie_year)) ? `undrafted in ${num(r.rookie_year)}` : '';
      const bio = origin ? `, ${origin}${school ? ` out of ${school}` : ''},` : school ? ` out of ${school}` : '';
      const peers = hot.filter((x) => x !== r && x.position === r.position).map((x) => x.full_name);
      const others = seasonRows.filter((x) => x.position === r.position && x.player_display_name !== who)
        .sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr)).slice(20, 60).map((x) => x.player_display_name);
      add(weeklyCat, `waiver_${cs}_${r.gsis_id || who}`,
        `Fantasy managers raced to pick up this ${tag}${bio} after he ${line} against the ${nick(last.opponent_team)} in Week ${num(last.week)}.`,
        who, pickDistractors(who, peers.slice(0, 4), others, `waiver${r.gsis_id}`), 1 + i / 4, nameAliases(who));
      pickups++;
    });
  }

  // ---- Game moments: playoff heroes, monster games, Thanksgiving --------
  // From every finished season's game-by-game player stats, so the board isn't mostly draft trivia.
  const gameById = new Map(played.map((g) => [g.game_id, g]));
  const z = (s: string | undefined) => num(s) || 0;
  const roundName = (g: Row) => {
    const s = num(g.season);
    if (g.game_type === 'SB') return `Super Bowl ${roman(s - 1965)}`;
    if (g.game_type === 'CON') return `${conference(g.home_team, s)} Championship Game after the ${s} season`;
    if (g.game_type === 'DIV') return `Divisional round after the ${s} season`;
    return `Wild Card round after the ${s} season`;
  };
  /** The round as it sits in a sentence: "in Super Bowl XLII", but "in the Divisional round after the 2007 season". */
  const theRound = (g: Row) => (g.game_type === 'SB' ? roundName(g) : `the ${roundName(g)}`);
  const sideResult = (g: Row, team: string) => {
    // By franchise, so a moved team's old home games (STL, SD, OAK) aren't read as road games.
    const side = franchise(g.home_team) === franchise(team) ? 'home' : 'away';
    const other = side === 'home' ? 'away' : 'home';
    const us = num(g[`${side}_score`]), them = num(g[`${other}_score`]);
    const opp = nickname(name(g, other));
    const res = us > them ? `in a ${us}-${them} win over the ${opp}` : us < them ? `in a ${them}-${us} loss to the ${opp}` : `in a ${us}-${them} tie with the ${opp}`;
    return { us, them, opp, res, won: us > them, oppQb: g[`${other}_qb_name`] };
  };
  /** One player's best line in a game, in words, and how big a moment it was (0 = not notable). */
  const statLine = (r: Row): { line: string; score: number } => {
    const pY = z(r.passing_yards), pT = z(r.passing_tds), rY = z(r.rushing_yards), rT = z(r.rushing_tds);
    const cY = z(r.receiving_yards), cT = z(r.receiving_tds), rec = z(r.receptions), sk = z(r.def_sacks), int = z(r.def_interceptions);
    const ydsTds = (yds: number, tds: number) => `${fmt(yds)} yards${tds === 1 ? ' and a touchdown' : tds ? ` and ${tds} touchdowns` : ''}`;
    const options = [
      { score: pT >= 3 || pY >= 300 ? pT * 12 + pY / 20 : 0, line: `threw for ${ydsTds(pY, pT)}` },
      { score: rY >= 120 || rT >= 2 ? rY / 6 + rT * 12 : 0, line: `ran for ${ydsTds(rY, rT)}` },
      { score: cY >= 120 || cT >= 2 ? cY / 6 + cT * 12 : 0, line: `caught ${plural(rec, 'pass', 'passes')} for ${ydsTds(cY, cT)}` },
      { score: sk >= 2 ? sk * 18 : 0, line: `racked up ${fmt(sk)} sacks` },
      { score: int >= 2 ? int * 20 : 0, line: `picked off ${int} passes` },
    ];
    return options.sort((a, b) => b.score - a.score)[0];
  };

  const historyBySeason = new Map<number, SeasonHistory>();
  if (existsSync(HISTORY_FILE) && !REBUILD_HISTORY) {
    for (const h of JSON.parse(readFileSync(HISTORY_FILE, 'utf8')).seasons as SeasonHistory[]) historyBySeason.set(h.season, h);
  }
  let historyChanged = false;
  // Thanksgiving games are always on a Thursday from November 22 to 28.
  const isTurkey = (g: Row) => g.game_type === 'REG' && g.weekday === 'Thursday' && /^\d{4}-11-(2[2-8])$/.test(g.gameday);
  const turkeyCat = category('thanksgiving', 'Turkey Day', 'Thanksgiving Day football, from Detroit and Dallas to the night game.');
  /** "Monday Night Football" for a regular-season game under the lights ('' for an afternoon game). */
  const primeShow = (g: Row) => {
    if (g.game_type !== 'REG') return '';
    if (g.weekday === 'Monday') return 'Monday Night Football';
    if (g.weekday === 'Thursday' && !/-11-2[2-8]$/.test(g.gameday)) return 'Thursday Night Football';
    if (g.weekday === 'Sunday' && g.gametime >= '19:00') return 'Sunday Night Football';
    return '';
  };
  const primeCat = category('prime_time', 'Prime Time', 'Big nights under the lights on Monday, Thursday and Sunday Night Football.');
  const reelCat = category('highlight_reel', 'Highlight Reel', 'The longest touchdowns, wildest returns and last-second winners of each season.');
  const comebackCat = category('comeback_kings', 'Comeback Kings', 'The biggest holes teams have climbed out of.');
  const heroCat = category('playoff_heroes', 'Playoff Heroes', 'Big postseason performances, from the Wild Card round to the Super Bowl.');
  const monsterCat = category('monster_games', 'Monster Games', 'The biggest single-game performances of each regular season.');
  // "game|player" for every performance a column has told, so no other column tells it again.
  const toldGames = new Set<string>();
  const bestGame = new Map<string, { big: number; line: string; r: Row; g: Row }>();
  for (let s = 1999; s <= lastComplete; s++) {
    // One season at a time, keeping only the columns used here, so memory stays small.
    const week = (await loadCsv(`stats_player_week_${s}.csv`, `${RELEASES}/stats_player/stats_player_week_${s}.csv`)).filter((r) => r.team && gameById.has(r.game_id));
    for (const r of week) if (r.player_id) playedIn.add(`${r.player_id}|${s}|${franchise(r.team)}`);
    if (!week.length) continue;
    const teamOf = (r: Row) => { try { return teamName(r.team, s); } catch { return ''; } };
    // His biggest game that his team won, for Who Am I?: a playoff game counts for more, a Super Bowl for most.
    for (const r of week) {
      const g = gameById.get(r.game_id)!, { line, score } = statLine(r);
      if (!r.player_id || !score || !sideResult(g, r.team).won) continue;
      const big = score * (g.game_type === 'SB' ? 2 : g.game_type !== 'REG' ? 1.4 : 1);
      if (big > (bestGame.get(r.player_id)?.big ?? 0)) bestGame.set(r.player_id, { big, line, r, g });
    }

    // Playoff heroes: the five biggest postseason performances, one per game.
    const post = week.filter((r) => r.season_type === 'POST');
    const postByGroup = (pos: string) => [...new Set(post.filter((x) => posGroup(x.position) === posGroup(pos)).sort((a, b) => z(b.fantasy_points_ppr) - z(a.fantasy_points_ppr)).map((x) => x.player_display_name))];
    // A big game in a win makes a better story than one in a loss.
    const heroes = post
      .map((r) => {
        const { line, score } = statLine(r);
        return { r, line, score: score * (sideResult(gameById.get(r.game_id)!, r.team).won ? 1.4 : 1) };
      })
      .filter((h) => h.score > 0 && teamOf(h.r))
      .sort((a, b) => b.score - a.score);
    const usedGames = new Set<string>();
    let kept = 0;
    for (const { r, line } of heroes) {
      if (kept >= 5 || usedGames.has(r.game_id)) continue;
      const g = gameById.get(r.game_id)!;
      const { res } = sideResult(g, r.team);
      const who = `${nickname(teamOf(r))} ${posWord(posIn(r, s))}`;
      // "January football" only for a game played in January: Super Bowls are played in February now,
      // and the Wild Card round of the 2000 season was played in December.
      const opener = g.game_type === 'SB' ? 'On the biggest stage of all, this' : g.gameday.slice(5, 7) === '01' ? 'January football brings out the best: this' : 'This';
      const clue = pick(`hero${r.game_id}${r.player_id}`, [
        `In ${theRound(g)}, this ${who} ${line} ${res}.`,
        `This ${who} ${line} ${res} in ${theRound(g)}.`,
        `${opener} ${who} ${line} ${res} in ${theRound(g)}.`,
      ]);
      const peers = postByGroup(r.position).filter((n) => n !== r.player_display_name);
      const before = heroCat.entries.length;
      add(heroCat, `hero_${r.game_id}_${r.player_id}`, clue, r.player_display_name,
        pickDistractors(r.player_display_name, peers.slice(0, 4), peers.slice(4, 30), `h${r.game_id}${r.player_id}`),
        ageDifficulty(s, lastComplete, g.game_type === 'SB' ? 2 : 3), nameAliases(r.player_display_name));
      if (heroCat.entries.length > before) { usedGames.add(r.game_id); toldGames.add(`${r.game_id}|${r.player_id}`); kept++; }
    }

    // Super Bowl Sunday: who led everybody in rushing and receiving, star or not. The game Playoff
    // Heroes already tells about a player is left to that column.
    for (const g of [...gameById.values()].filter((x) => x.game_type === 'SB' && num(x.season) === s)) {
      const rows = post.filter((r) => r.game_id === g.game_id && teamOf(r));
      for (const d of [
        { col: 'rushing_yards', min: 40, say: (who: string, n: number, res: string) => [
          `Nobody ran for more yards in ${roundName(g)} than this ${who}, who had ${n} ${res}.`,
          `This ${who} was the leading rusher of ${roundName(g)}: ${n} yards on the ground ${res}.`,
        ] },
        { col: 'receiving_yards', min: 60, say: (who: string, n: number, res: string) => [
          `Nobody had more receiving yards in ${roundName(g)} than this ${who}, who caught passes for ${n} ${res}.`,
          `${roundName(g)} had stars all over the field, but this ${who} led them all in receiving, with ${n} yards ${res}.`,
        ] },
      ]) {
        const top = leaders(rows, (r) => z(r[d.col]), 1);
        if (!top || z(top[0][d.col]) < d.min || toldGames.has(`${g.game_id}|${top[0].player_id}`)) continue;
        const r = top[0], player = r.player_display_name;
        const peers = postByGroup(r.position).filter((n) => n !== player);
        add(sbCat, `sbtop_${s}_${d.col}`, pick(`sbtop${s}${d.col}`, d.say(`${nickname(teamOf(r))} ${posWord(posIn(r, s))}`, z(r[d.col]), sideResult(g, r.team).res)), player,
          pickDistractors(player, top.slice(1, 4).filter((x) => posGroup(x.position) === posGroup(r.position)).map((x) => x.player_display_name), peers.slice(0, 30), `sbtop${s}${d.col}`),
          ageDifficulty(s, lastComplete, 3), nameAliases(player));
      }
    }

    // Monster games: the season's single biggest passing, rushing, receiving and sack games.
    const reg = week.filter((r) => r.season_type === 'REG');
    const monsterKeys = new Set<string>();
    const monsterDefs = [
      { col: 'passing_yards', what: 'passing game', min: 400, verb: (r: Row) => `threw for ${fmt(z(r.passing_yards))} yards` },
      { col: 'rushing_yards', what: 'rushing game', min: 180, verb: (r: Row) => `ran for ${fmt(z(r.rushing_yards))} yards` },
      { col: 'receiving_yards', what: 'receiving game', min: 180, verb: (r: Row) => `piled up ${fmt(z(r.receiving_yards))} receiving yards` },
      { col: 'def_sacks', what: 'sack game', min: 4, verb: (r: Row) => `sacked the quarterback ${fmt(z(r.def_sacks))} times` },
    ];
    for (const d of monsterDefs) {
      const top = leaders(reg, (r) => z(r[d.col]), d.col === 'def_sacks' ? 0.5 : 1);
      if (!top || z(top[0][d.col]) < d.min || !teamOf(top[0])) continue;
      const r = top[0];
      const g = gameById.get(r.game_id)!;
      const { res } = sideResult(g, r.team);
      const others = [...new Set(top.slice(1, 12).map((x) => x.player_display_name))].filter((n) => n !== r.player_display_name);
      add(monsterCat, `monster_${s}_${d.col}`,
        pick(`monster${s}${d.col}`, [
          `In Week ${num(r.week)} of ${s}, this ${nickname(teamOf(r))} ${d.col === 'def_sacks' ? rusherWord(r, s) : posWord(posIn(r, s))} ${d.verb(r)} ${res}, the biggest ${d.what} of that season.`,
          `The biggest ${d.what} of ${s} came in Week ${num(r.week)}, when this ${nickname(teamOf(r))} ${d.col === 'def_sacks' ? rusherWord(r, s) : posWord(posIn(r, s))} ${d.verb(r)} ${res}.`,
        ]),
        r.player_display_name, pickDistractors(r.player_display_name, others.slice(0, 7), [], `m${s}${d.col}`),
        ageDifficulty(s, lastComplete, 3), nameAliases(r.player_display_name));
      monsterKeys.add(`${r.game_id}|${r.player_id}`);
    }

    // Wrong answers for a player: the busiest players at his position that season.
    const groupCache = new Map<string, string[]>();
    const seasonPeers = (pos: string, not: string) => {
      const group = posGroup(pos);
      if (!groupCache.has(group)) {
        const totals = new Map<string, number>();
        for (const x of week) {
          if (posGroup(x.position) !== group) continue;
          const v = z(x.fantasy_points_ppr) + z(x.def_sacks) * 4 + z(x.def_interceptions) * 4 + z(x.def_tackles_solo) * 0.5 + z(x.punt_return_yards) / 10 + z(x.kickoff_return_yards) / 20;
          totals.set(x.player_display_name, (totals.get(x.player_display_name) ?? 0) + v);
        }
        groupCache.set(group, [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n));
      }
      return groupCache.get(group)!.filter((n) => n !== not);
    };

    // Prime Time: the season's five biggest nights under the lights, one per game.
    const nights = reg
      .filter((r) => primeShow(gameById.get(r.game_id)!) && !monsterKeys.has(`${r.game_id}|${r.player_id}`) && teamOf(r))
      .map((r) => {
        const { line, score } = statLine(r);
        return { r, line, score: score * (sideResult(gameById.get(r.game_id)!, r.team).won ? 1.3 : 1) };
      })
      .filter((n) => n.score > 0)
      .sort((a, b) => b.score - a.score);
    const nightGames = new Set<string>();
    for (const { r, line } of nights) {
      if (nightGames.size >= 5 || nightGames.has(r.game_id)) continue;
      const g = gameById.get(r.game_id)!;
      const show = primeShow(g);
      const { res } = sideResult(g, r.team);
      const who = `${nickname(teamOf(r))} ${posWord(posIn(r, s))}`;
      const peers = seasonPeers(r.position, r.player_display_name);
      const before = primeCat.entries.length;
      add(primeCat, `prime_${r.game_id}_${r.player_id}`, pick(`prime${r.game_id}`, [
        `On ${show} in Week ${num(r.week)} of ${s}, this ${who} ${line} ${res}.`,
        `The ${show} lights were on in Week ${num(r.week)} of ${s} when this ${who} ${line} ${res}.`,
        `A national TV audience watched this ${who} put on a show on ${show} in Week ${num(r.week)} of ${s}: he ${line} ${res}.`,
      ]), r.player_display_name, pickDistractors(r.player_display_name, peers.slice(0, 5), peers.slice(5, 30), `prime${r.game_id}`),
        ageDifficulty(s, lastComplete, 2), nameAliases(r.player_display_name));
      if (primeCat.entries.length > before) { nightGames.add(r.game_id); toldGames.add(`${r.game_id}|${r.player_id}`); }
    }

    // Turkey Day: the best performance of each Thanksgiving game.
    for (const g of [...gameById.values()].filter((x) => isTurkey(x) && num(x.season) === s)) {
      const best = reg.filter((r) => r.game_id === g.game_id && teamOf(r))
        .map((r) => ({ r, ...statLine(r) })).map((x) => ({ ...x, score: x.score * (sideResult(g, x.r.team).won ? 1.3 : 1) }))
        .filter((x) => x.score > 0).sort((a, b) => b.score - a.score)[0];
      if (!best || toldGames.has(`${g.game_id}|${best.r.player_id}`)) continue;
      const { r, line } = best;
      const { res } = sideResult(g, r.team);
      const who = `${nickname(teamOf(r))} ${posWord(posIn(r, s))}`;
      const peers = seasonPeers(r.position, r.player_display_name);
      add(turkeyCat, `turkeyhero_${g.game_id}_${r.player_id}`, pick(`turkeyhero${g.game_id}`, [
        `He earned his drumstick: this ${who} ${line} ${res} on Thanksgiving ${s}.`,
        `While America ate, this ${who} ${line} ${res} on Thanksgiving ${s}.`,
        `On Thanksgiving ${s}, this ${who} ${line} ${res}.`,
      ]), r.player_display_name, pickDistractors(r.player_display_name, peers.slice(0, 5), peers.slice(5, 30), `turkeyhero${g.game_id}`),
        ageDifficulty(s, lastComplete, 2), nameAliases(r.player_display_name));
    }

    // Highlight Reel and Comeback Kings, from the season's play-by-play (kept in history.json).
    let hist = historyBySeason.get(s);
    // An entry written before comebacks named their quarterback is read again from the play-by-play.
    if (hist && hist.comebacks.some((c) => c.qbId === undefined)) hist = undefined;
    if (!hist) {
      const seasonPlays = await loadPlayByPlay(s, true);
      if (seasonPlays.length) {
        hist = seasonHistory(s, seasonPlays, week);
        historyBySeason.set(s, hist);
        historyChanged = true;
      }
    }
    const sideOfCode = (g: Row, code: string) => (franchise(g.home_team) === franchise(code) ? 'home' : 'away') as 'home' | 'away';
    const whenOfGame = (g: Row) => (g.game_type === 'REG' ? `Week ${num(g.week)} of ${s}` : theRound(g));
    const longestTd = Math.max(0, ...(hist?.plays ?? []).filter((b) => b.kind === 'longTd').map((b) => b.yards));
    const longestShared = (hist?.plays ?? []).filter((b) => b.kind === 'longTd' && b.yards === longestTd).length > 1;
    for (const b of hist?.plays ?? []) {
      const g = gameById.get(b.gameId);
      if (!g) continue;
      const side = sideOfCode(g, b.team), other = side === 'home' ? 'away' : 'home';
      const team = nickname(name(g, side)), opp = nickname(name(g, other));
      const us = num(g[`${side}_score`]), them = num(g[`${other}_score`]);
      const when = whenOfGame(g), pos = posWord(posIn({ player_id: b.playerId, position: b.pos }, s)), yds = b.yards;
      const v = (options: string[]) => pick(`reel${b.gameId}${b.playId}`, options);
      let clue = '', base = 3;
      switch (b.kind) {
        case 'longTd': {
          const tag = yds !== longestTd ? '' : `, ${longestShared ? 'tied for ' : ''}the longest touchdown from scrimmage that season`;
          if (b.via === 'run') clue = v([
            `In ${when}, this ${team} ${pos} broke loose for a ${yds}-yard touchdown run against the ${opp}${tag}.`,
            `Nobody on the ${opp} could catch this ${team} ${pos} in ${when}: ${yds} yards to the end zone${tag}.`,
          ]);
          else clue = v([
            `In ${when}, this ${team} ${pos} caught a ${yds}-yard touchdown pass${b.qb ? ` from ${b.qb}` : ''} against the ${opp}${tag}.`,
            `${b.qb ? `${b.qb} found` : 'A pass found'} this ${team} ${pos} for a ${yds}-yard touchdown against the ${opp} in ${when}${tag}.`,
          ]);
          break;
        }
        case 'pickSix':
          clue = v([
            `In ${when}, this ${team} ${pos} picked off ${b.qb || 'a pass'} and went ${yds} yards the other way for a touchdown against the ${opp}.`,
            `${b.qb ? `${b.qb} threw` : `The ${opp} threw`} one right to this ${team} ${pos}, who returned it ${yds} yards for a pick-six in ${when}.`,
          ]);
          base = 4;
          break;
        case 'fumbleTd':
          clue = `In ${when}, this ${team} ${pos} scooped up a fumble and ran it back ${yds} yards for a touchdown against the ${opp}.`;
          base = 4;
          break;
        case 'kickReturnTd':
          clue = v([
            `In ${when}, this ${team} ${pos} took a kickoff ${yds} yards to the house against the ${opp}.`,
            `The ${opp} kicked off in ${when}, and this ${team} ${pos} brought it back ${yds} yards for a touchdown.`,
          ]);
          break;
        case 'puntReturnTd':
          clue = `In ${when}, the ${opp} punted to this ${team} ${pos}, who weaved ${yds} yards for a touchdown.`;
          break;
        case 'hailMary':
          clue = `With time running out in the ${b.qtr === 2 ? 'first half' : 'game'}, ${b.qb || `the ${team} quarterback`} heaved a Hail Mary and this ${team} ${pos} came down with it, a ${yds}-yard touchdown against the ${opp} in ${when}.`;
          base = b.qtr === 2 ? 4 : 2;
          break;
        case 'clutchTd': {
          const how = b.via === 'pass'
            ? `caught a ${yds}-yard touchdown${b.qb ? ` from ${b.qb}` : ''}`
            : yds <= 2 ? `punched it in from ${yds === 1 ? 'a yard' : '2 yards'} out` : `ran in a ${yds}-yard touchdown`;
          // Down 6, the touchdown tied the game and the extra point won it; down 7, it took a two-point try.
          const lead = b.goAhead === 'kick' ? ` to tie the game, and the extra point put the ${team} ahead for good`
            : b.goAhead === 'two' ? `, and the two-point try put the ${team} ahead for good`
            : ` to put the ${team} ahead for good`;
          clue = b.qtr >= 5
            ? `In overtime of ${when}, this ${team} ${pos} ${how} to beat the ${opp} ${us}-${them}.`
            : `In ${when}, this ${team} ${pos} ${how} ${clockPhrase(b.secondsLeft)}${lead}. They beat the ${opp} ${us}-${them}.`;
          base = b.playoff ? 2 : 3;
          break;
        }
      }
      if (!clue) continue;
      const peers = seasonPeers(b.pos, b.player);
      add(reelCat, `reel_${b.gameId}_${b.playId}`, clue, b.player,
        pickDistractors(b.player, peers.slice(0, 5), peers.slice(5, 30), `reel${b.gameId}${b.playId}`), ageDifficulty(s, lastComplete, base), nameAliases(b.player));
    }
    for (const c of hist?.comebacks ?? []) {
      const g = gameById.get(c.gameId);
      if (!g) continue;
      const side = sideOfCode(g, c.winner), other = side === 'home' ? 'away' : 'home';
      const winner = name(g, side), loser = name(g, other);
      const hi = num(g[`${side}_score`]), lo = num(g[`${other}_score`]);
      // The quarterback who led the comeback, not the one who started the game: Ryan Fitzpatrick, off
      // the bench, brought the Rams back in Houston in 2005. Nobody is named when two shared it.
      const qb = c.qbId ? qbNameById.get(c.qbId) ?? c.qb : '';
      const when = whenOfGame(g);
      const seasonTeams = teamsInSeason(s, games).filter((t) => t !== loser);
      // The bigger the hole and the bigger the game, the better it is remembered.
      const base = (g.game_type !== 'REG' ? 1 : 2) + (c.deficit >= 24 ? 0 : 1);
      add(comebackCat, `comeback_${c.gameId}`, pick(`cb${c.gameId}`, [
        `Down ${c.deficit} points to the ${loser}, ${qb ? `${qb} and ` : ''}this team roared back to win ${hi}-${lo} in ${when}.`,
        `The ${loser} led by ${c.deficit} in ${when}, but ${qb ? `${qb} and ` : ''}this team stormed all the way back to win ${hi}-${lo}.`,
      ]), winner, pickDistractors(winner, [], seasonTeams, `cb${c.gameId}`), ageDifficulty(s, lastComplete, base), teamAliases(winner));
      if (qb && (c.deficit >= 21 || g.game_type !== 'REG')) {
        const qbs = [...new Set(regGames.filter((x) => num(x.season) === s).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
        add(comebackCat, `comebackqb_${c.gameId}`,
          `He was at quarterback when the ${nickname(winner)} erased a ${c.deficit}-point deficit to beat the ${nickname(loser)} ${hi}-${lo} in ${when}.`, qb,
          pickDistractors(qb, [], qbs.filter((q) => q !== g[`${other}_qb_name`] && q !== g[`${side}_qb_name`]), `cbq${c.gameId}`), ageDifficulty(s, lastComplete, base + 1), nameAliases(qb));
      }
    }
  }
  if (historyChanged) {
    mkdirSync(dirname(HISTORY_FILE), { recursive: true });
    writeFileSync(HISTORY_FILE, JSON.stringify({ seasons: [...historyBySeason.values()].sort((a, b) => a.season - b.season) }));
    console.log(`Updated ${HISTORY_FILE}`);
  }

  // Thanksgiving: every game played on the fourth Thursday of November.
  const turkeyGames = regGames.filter(isTurkey);
  /** What a franchise was called in a season ('' when it had no team): the Raiders of 2022 were Oakland in 2018. */
  const nameThen = (code: string, s: number) => {
    const then = regGames.find((g) => num(g.season) === s && [g.home_team, g.away_team].some((c) => franchise(c) === franchise(code)));
    return then ? teamName([then.home_team, then.away_team].find((c) => franchise(c) === franchise(code))!, s) : '';
  };
  const holidayTeams = (s: number) => [...new Set(turkeyGames.filter((x) => Math.abs(num(x.season) - s) <= 4).flatMap((x) => [nameThen(x.home_team, s), nameThen(x.away_team, s)]))].filter(Boolean);
  for (const g of turkeyGames.filter((g) => g.home_score !== g.away_score)) {
    const s = num(g.season);
    const homeWon = num(g.home_score) > num(g.away_score);
    const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
    const winner = name(g, w), loser = name(g, l);
    const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
    const qb = ranTheShow(g, w);
    const where = homeWon ? 'at home' : `on the road`;
    add(turkeyCat, `turkey_${g.game_id}`,
      pick(`turkey${g.game_id}`, [
        `On Thanksgiving ${g.gameday.slice(0, 4)}, ${qb ? `${qb} and ` : ''}this team beat the ${loser} ${hi}-${lo} ${where}.`,
        `The turkey tasted better for this team on Thanksgiving ${g.gameday.slice(0, 4)}: a ${hi}-${lo} win over the ${loser} ${where}${qb ? `, with ${qb} at quarterback` : ''}.`,
      ]), winner,
      // Wrong answers: other teams that played on Thanksgiving within a few years.
      pickDistractors(winner, [], holidayTeams(s).filter((t) => t !== loser), `tg${g.game_id}`),
      ageDifficulty(s, currentSeason, 2), teamAliases(winner));
    // The other side of a rout.
    if (hi - lo >= 17) add(turkeyCat, `turkeyloss_${g.game_id}`,
      pick(`turkeyloss${g.game_id}`, [
        `This team got carved up on Thanksgiving ${s}, losing ${hi}-${lo} to the ${winner}.`,
        `The ${winner} feasted on this team on Thanksgiving ${s}, ${hi}-${lo}.`,
        `Thanksgiving ${s} was one to forget for this team: a ${hi}-${lo} loss to the ${winner}.`,
      ]), loser,
      pickDistractors(loser, [], holidayTeams(s).filter((t) => t !== winner), `tl${g.game_id}`),
      ageDifficulty(s, currentSeason, 3), teamAliases(loser));
  }

  // ---- Draft ---------------------------------------------------------------
  const latestDraft = Math.max(...draft.map((d) => num(d.season)));
  const picksBy = (year: number) => draft.filter((d) => num(d.season) === year);
  const collegeCounts = new Map<string, number>();
  for (const d of draft.filter((d) => num(d.round) === 1 && d.college)) collegeCounts.set(d.college, (collegeCounts.get(d.college) ?? 0) + 1);
  const allColleges = [...collegeCounts.entries()].filter(([, n]) => n >= 5).map(([c]) => c);
  const no1Cat = category('number_one_picks', 'No. 1 Overall', 'Every first pick of the NFL Draft since 1980.');
  for (let y = 1980; y <= latestDraft; y++) {
    const firsts = picksBy(y).filter((d) => num(d.round) === 1);
    const top = firsts.find((d) => num(d.pick) === 1);
    if (!top) continue;
    const player = top.pfr_player_name, team = teamName(top.team, y);
    const from = top.college ? ` out of ${top.college}` : '';
    const feats = careerFeats(top);
    // A sentence of its own: "The Colts made this quarterback the first pick, then reached the Hall of Fame" says the Colts did.
    const later = feats.length ? `. He ${joinAnd(feats)}` : '';
    const samePos = firsts.filter((d) => d.position === top.position && d !== top).map((d) => d.pfr_player_name);
    add(no1Cat, `no1_${y}`, pick(`no1${y}`, [
      `The ${nickname(team)} made this ${posWord(top.position)}${from} the first pick of the ${y} draft${later}.`,
      `With the first pick of the ${y} draft, the ${nickname(team)} selected this ${posWord(top.position)}${from}${feats.length ? `, who ${joinAnd(feats)}` : ''}.`,
    ]), player,
      pickDistractors(player, samePos, firsts.slice(1, 12).map((d) => d.pfr_player_name), `no1${y}`), ageDifficulty(y, latestDraft, 1), nameAliases(player));
    add(no1Cat, `no1team_${y}`, pick(`no1t${y}`, [
      `This team used the No. 1 pick of the ${y} draft on ${top.college ? `${top.college} ` : ''}${posWord(top.position)} ${player}.`,
      cap(`${top.college ? `${top.college} ` : ''}${posWord(top.position)} ${player} was the first name called in the ${y} draft, by this team.`),
    ]), team,
      pickDistractors(team, firsts.slice(1, 6).map((d) => teamName(d.team, y)), [...new Set(picksBy(y).map((d) => teamName(d.team, y)))], `no1t${y}`),
      ageDifficulty(y, latestDraft, 2), teamAliases(team));
  }

  // Mr. Irrelevant: the last pick of a draft. Nobody can place 44 of the 47, so it is no column of
  // its own any more; the ones who made a career of it are the ultimate Draft Steals.
  for (let y = 1980; y <= latestDraft; y++) {
    const picks = picksBy(y);
    if (!picks.length) continue;
    const last = picks.reduce((a, b) => (num(b.pick) > num(a.pick) ? b : a));
    const team = teamName(last.team, y);
    if (!(num(last.probowls) >= 1 || num(last.games) >= 150)) continue; // no number in the data reads as no
    add(category('draft_steals', 'Draft Steals', 'Stars who slipped to the third round or later.'), `lastpick_${y}`,
      pick(`lp${y}`, [
        `This team made ${last.college ? `${last.college} ` : ''}${posWord(last.position)} ${last.pfr_player_name} "Mr. Irrelevant," the ${ordinal(num(last.pick))} and final pick of the ${y} draft.`,
        `The ${y} draft ended when this team took ${last.college ? `${last.college} ` : ''}${posWord(last.position)} ${last.pfr_player_name} with pick No. ${num(last.pick)}, making him "Mr. Irrelevant."`,
      ]), team,
      pickDistractors(team, [], [...new Set(picks.map((d) => teamName(d.team, y)))], `lp${y}`), 3, teamAliases(team));
  }

  // Notable players: Pro Bowlers, All-Pros and Hall of Famers.
  const notable = draft.filter(
    (d) => !['K', 'P', 'LS'].includes(d.position) && (num(d.probowls) >= 3 || d.hof === 'TRUE' || (num(d.allpro) >= 1 && num(d.probowls) >= 1))
  );
  const teamsByYear = (y: number) => [...new Set(picksBy(y).map((d) => teamName(d.team, y)))];

  // The team each player spent the most seasons with, from season rosters since 1980, for
  // "made his name with the Saints" hints. A season on two teams counts for both, and a franchise
  // counts once whatever it was called (Oilers and Titans, the three names of Washington).
  // The last season each drafted player appeared in a game (Pro Football Reference's "To").
  const lastPlayed = new Map<string, number>();
  for (const d of draft) if (d.gsis_id && num(d.to)) lastPlayed.set(d.gsis_id, num(d.to));
  /** A franchise's name in a season, from today's code ("LAC" in 2004 is the San Diego Chargers). */
  const codesNamed = (code: string, s: number) => teamName(games.find((g) => num(g.season) === s && [g.home_team, g.away_team].some((c) => franchise(c) === code))
    ? [...new Set(games.filter((g) => num(g.season) === s).flatMap((g) => [g.home_team, g.away_team]))].find((c) => franchise(c) === code)! : code, s);
  const seasonsWith = new Map<string, Map<string, { n: number; worn: Map<string, number> }>>();
  const rosterSeen = new Set<string>();
  pastRosters.forEach((rows, i) => {
    const s = ROSTER_FROM + i;
    for (const r of rows) {
      if (!r.gsis_id || !r.team) continue;
      // A roster row after his last game is a signing that never played (Ronnie Lott's 1995 Chiefs)
      // or a one-day contract to retire with his old team (Ryan Kerrigan's 2022 Commanders).
      if (s > (lastPlayed.get(r.gsis_id) ?? s)) continue;
      // An unknown team code stops the build. Five of them used to be skipped here without a word,
      // which lost every Cardinals, Ravens, Browns, Texans and Rams season from 2002 to 2015.
      const full = teamName(r.team, s), key = `${r.gsis_id}|${s}|${franchiseOfName(full)}`;
      if (rosterSeen.has(key)) continue;
      rosterSeen.add(key);
      const m = seasonsWith.get(r.gsis_id) ?? new Map<string, { n: number; worn: Map<string, number> }>();
      const at = m.get(franchiseOfName(full)) ?? { n: 0, worn: new Map<string, number>() };
      at.n++;
      at.worn.set(nickname(full), (at.worn.get(nickname(full)) ?? 0) + 1);
      m.set(franchiseOfName(full), at);
      seasonsWith.set(r.gsis_id, m);
    }
  });
  // A season file lists a traded man with his last team only; a stat in a game knows the first one too
  // (Demaryius Thomas was a Bronco for half of 2018, his ninth season there).
  for (const k of playedIn) {
    const [id, season, code] = k.split('|');
    const s = Number(season);
    if (s > lastComplete) continue;
    const then = codesNamed(code, s), key = `${id}|${s}|${franchiseOfName(then)}`;
    if (rosterSeen.has(key)) continue;
    rosterSeen.add(key);
    const m = seasonsWith.get(id) ?? new Map<string, { n: number; worn: Map<string, number> }>();
    const at = m.get(franchiseOfName(then)) ?? { n: 0, worn: new Map<string, number>() };
    at.n++;
    at.worn.set(nickname(then), (at.worn.get(nickname(then)) ?? 0) + 1);
    m.set(franchiseOfName(then), at);
    seasonsWith.set(id, m);
  }
  /** The nickname he wore most with a franchise ("Titans" for 4 Oilers seasons and 7 Titans seasons). */
  const wornMost = (at: { worn: Map<string, number> }) => [...at.worn.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const mainTeam = (d: Row) => {
    const m = d.gsis_id ? seasonsWith.get(d.gsis_id) : undefined;
    const ranked = m ? [...m.entries()].sort((a, b) => b[1].n - a[1].n) : [];
    const best = ranked[0];
    // Only name a team he clearly made his name with: 4+ seasons and more than any other team.
    if (!best || best[1].n < 4 || (ranked[1] && best[1].n <= ranked[1][1].n)) return '';
    // The franchise that drafted him under an older name is not somewhere else (Steve McNair, Oilers then Titans).
    const drafted = teamName(d.team, num(d.season));
    return franchiseOfName(drafted) === best[0] ? nickname(drafted) : wornMost(best[1]);
  };

  // Every school a player attended, newest first, where a roster lists more than one ("BYU; Washington").
  // Few rosters before 2025 do, so most transfers by players who retired earlier are not known here.
  // Older rosters write "Texas A&amp;M", which must not be read as two schools.
  // Rosters also spell some schools their own way ("N.C. State", "University of South Florida"): the
  // draft file's name is used where one matches, so the two sources can be compared.
  const draftSchool = (listed: string) => {
    const plain = listed.replace(/^University of | University$/g, '');
    if (collegeCounts.has(listed)) return listed;
    return collegeCounts.has(plain) ? plain : [...collegeCounts.keys()].find((c) => collegeAliases(c).includes(listed.toLowerCase())) ?? listed;
  };
  const otherSchools = new Map<string, string[]>();
  for (const rows of [...pastRosters, rosters]) for (const r of rows) {
    const schools = [...new Set((r.college || '').replace(/&amp;/g, '&').split(';').map((c) => draftSchool(collegeName(c.trim()))).filter((c) => c && c !== 'NA'))];
    if (r.gsis_id && schools.length > 1) otherSchools.set(r.gsis_id, schools);
  }

  // ---- Who Am I? -------------------------------------------------------------
  // The player speaks: three hints that are each a different kind of fact, hardest first, then the
  // position and the team. Only players a table of fans can name: no deep cuts, and a lineman only
  // when he is a legend.
  const whoCat = category('who_am_i', 'Who Am I?', 'The stars introduce themselves, one hint at a time.');
  /** The seasons each player led the league in something, by player id. A close or incomplete race is left out. */
  const ledLeague = new Map<string, { label: string; years: number[] }[]>();
  for (const [col, label, gap] of [
    ['passing_yards', 'passing yards', 25], ['passing_tds', 'touchdown passes', COUNT_LEAD], ['rushing_yards', 'rushing yards', 25], ['rushing_tds', 'rushing touchdowns', COUNT_LEAD],
    ['receiving_yards', 'receiving yards', 25], ['receptions', 'catches', COUNT_LEAD], ['receiving_tds', 'touchdown catches', COUNT_LEAD], ['def_sacks', 'sacks', SACK_LEAD], ['def_interceptions', 'interceptions', PICK_LEAD],
  ] as [string, string, number][]) {
    for (const [s, rows] of statsBySeason) {
      if (s > lastComplete) continue;
      const top = leaders(rows.filter((r) => r.player_id && r.position), (r) => num(r[col]), gap);
      if (!top || shortRival(top, col, s)) continue;
      const mine = ledLeague.get(top[0].player_id) ?? [];
      const same = mine.find((x) => x.label === label);
      same ? same.years.push(s) : mine.push({ label, years: [s] });
      ledLeague.set(top[0].player_id, mine);
    }
  }
  /** Super Bowl starts by quarterback id, from 1999 on. */
  const bowlStarts = new Map<string, { starts: number; wins: number }>();
  for (const g of played.filter((x) => x.game_type === 'SB')) for (const side of ['home', 'away']) {
    const b = bowlStarts.get(g[`${side}_qb_id`]) ?? { starts: 0, wins: 0 };
    b.starts++;
    if ((num(g.home_score) > num(g.away_score)) === (side === 'home')) b.wins++;
    bowlStarts.set(g[`${side}_qb_id`], b);
  }
  // "I'm with the Steelers now" only while a season is being played, and only for a man on a roster this
  // week (Aaron Rodgers was cut in Week 12 and his row stayed). In February "now" is anybody's guess.
  const playing = currentSeason !== lastComplete && latestFullWeek >= 1;
  const currentNick = new Map(playing ? [...rosterNow.values()].filter((r) => r.team).map((r) => [r.gsis_id, nickname(teamName(r.team, currentSeason))]) : []);
  // The franchises that had a player in a season, for "since 2014" and "I'm back": not the rows of men who had retired.
  const heldIn = new Map<string, Set<string>>();
  [...pastRosters.map((rows, i) => [ROSTER_FROM + i, rows] as [number, Row[]]), [currentSeason, currentSeason > lastComplete ? rosters : []] as [number, Row[]]].forEach(([s, rows]) => {
    for (const r of rows) {
      if (!r.gsis_id || !r.team || r.status === 'RET') continue;
      const key = `${r.gsis_id}|${s}`;
      heldIn.set(key, (heldIn.get(key) ?? new Set<string>()).add(franchiseOfName(teamName(r.team, s))));
    }
  });
  // This season's roster has a traded man with his last team only (Kirk Cousins, a Viking since November): his games know the first.
  for (const k of playedIn) {
    const [id, s, code] = k.split('|');
    if (num(s) === currentSeason) heldIn.set(`${id}|${s}`, (heldIn.get(`${id}|${s}`) ?? new Set<string>()).add(franchiseOfName(codesNamed(code, num(s)))));
  }
  // The draft lists a few stars at a position nobody knows them by.
  const KNOWN_AS: Record<string, string> = { 'Devin Hester': 'return man', 'Cordarrelle Patterson': 'return man', 'Jahri Evans': 'guard' };
  const currentTeam = new Map(playing ? [...rosterNow.values()].filter((r) => r.team).map((r) => [r.gsis_id, franchiseOfName(teamName(r.team, currentSeason))]) : []);
  const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
  // The jersey a player wore for his main team, when its rosters agree on it ("0" and blanks are gaps in the data).
  const shirts = new Map<string, Map<string, number>>();
  pastRosters.forEach((rows, i) => {
    for (const r of rows) {
      if (!r.gsis_id || !r.team || !num(r.jersey_number)) continue;
      const key = `${r.gsis_id}|${franchiseOfName(teamName(r.team, ROSTER_FROM + i))}`;
      const m = shirts.get(key) ?? new Map<string, number>();
      m.set(String(num(r.jersey_number)), (m.get(String(num(r.jersey_number))) ?? 0) + 1);
      shirts.set(key, m);
    }
  });
  const whoFame = (d: Row) => grader.fameOf(d.pfr_player_name, { team: nickname(teamName(d.team, num(d.season))), group: posGroup(d.position) as Group }) ?? 3;
  const whoStars = draft.filter((d) => {
    if (!d.gsis_id || !seasonsWith.has(d.gsis_id) || ['K', 'P', 'LS'].includes(d.position)) return false;
    const group = posGroup(d.position), fame = whoFame(d);
    // A lineman of the 1980s is a name for historians, whatever his honours. A good season right now makes
    // nobody a household name yet: without a Pro Bowl he has to be among the very best known.
    if (group === 'OL') return fame <= 1 && num(d.to) >= 2005;
    if (!num(d.probowls)) return fame <= (group === 'QB' ? 0.5 : 0.25);
    // The runners and receivers of the 1980s and 1990s who aren't in the Hall of Fame have faded.
    if (group !== 'QB' && d.hof !== 'TRUE' && num(d.to) < 2003) return fame <= 0.5;
    return fame <= (['DL', 'LB', 'DB'].includes(group) ? 0.5 : 1);
  });
  for (const d of whoStars) {
    const y = num(d.season), player = d.pfr_player_name, pid = d.pfr_player_id || player, pos = KNOWN_AS[player] ?? posWord(d.position), group = posGroup(d.position);
    const stops = [...seasonsWith.get(d.gsis_id)!.entries()].sort((a, b) => b[1].n - a[1].n);
    const now = currentTeam.get(d.gsis_id);
    const active = !!now && num(d.to) >= lastComplete;
    // On no roster we can vouch for, but he played last season or this one: he may be back next week, or
    // may have retired, so his hints have to be true either way.
    const maybe = !active && (!!now || num(d.to) >= lastComplete);
    const say = (kind: string, options: string[]) => pick(`who${kind}${pid}`, options);
    const have = active ? "I've" : 'I';
    const hints: { kind: string; text: string }[] = [];

    const schools = otherSchools.get(d.gsis_id) ?? [];
    const mascot = SCHOOL_TEAMS[d.college];
    if (d.college) hints.push({ kind: 'college', text: schools.some((c) => c !== d.college)
      ? `I changed schools along the way and came into the NFL out of ${d.college}.`
      : say('college', mascot
        ? [`On Saturdays I played for the ${d.college} ${mascot.name}.`, `I was a ${d.college} man before I was a pro.`, `${d.college} is where I played my college ball.`]
        : [`I came to the NFL out of ${d.college}.`, `${d.college} is where I played my college ball.`]) });

    // The draft, without the team or the position: who went just before him is the best story.
    const at = num(d.pick);
    const before = picksBy(y).find((x) => num(x.pick) === at - 1);
    const lead = before && at <= 45 && (grader.fameOf(before.pfr_player_name, { team: nickname(teamName(before.team, y)), group: posGroup(before.position) as Group }) ?? 3) <= 0.5 ? before.pfr_player_name : '';
    hints.push({ kind: 'draft', text: at === 1 ? `I was the first pick of the ${y} draft.`
      : lead ? say('draft', [`${lead} was drafted in ${y}. I was the very next pick.`, `In the ${y} draft, I went one pick after ${lead}.`])
      : at <= 10 ? say('draft', [`Only ${countWord(at - 1)} ${at === 2 ? 'player' : 'players'} went ahead of me in the ${y} draft.`, `I was the ${ordinal(at)} pick of the ${y} draft.`])
      : num(d.round) === 1 ? say('draft', [`I waited through ${at - 1} picks in the ${y} draft before I heard my name.`, `I went ${ordinal(at)} in the ${y} draft.`])
      : say('draft', [`${at - 1} players were drafted ahead of me in ${y}.`, `I lasted until Round ${d.round} of the ${y} draft, pick No. ${at}.`, at >= 65 ? `Every team had a shot at me in ${y}, and I still fell to pick No. ${at}.` : `I went ${ordinal(at)} in the ${y} draft.`]) });

    const shirt = [...(shirts.get(`${d.gsis_id}|${stops[0][0]}`)?.entries() ?? [])].sort((a, b) => b[1] - a[1]);
    const shirtSeasons = shirt.reduce((n, [, k]) => n + k, 0);
    if (shirt.length && shirt[0][1] >= 4 && shirt[0][1] >= 0.8 * shirtSeasons && (!active || num(rosters.find((r) => r.gsis_id === d.gsis_id)?.jersey_number ?? '') === num(shirt[0][0]))) hints.push({ kind: 'shirt', text: active ? `I wear No. ${shirt[0][0]}.` : maybe ? `I wore No. ${shirt[0][0]} for most of my career.` : say('shirt', [`My number was ${shirt[0][0]}.`, `I wore No. ${shirt[0][0]}.`]) });

    const led = [...(ledLeague.get(d.gsis_id) ?? [])].sort((a, b) => b.years.length - a.years.length)[0];
    if (led) hints.push({ kind: 'season', text: say('season', [
      `I led the NFL in ${led.label} in ${joinAnd(led.years.slice(0, 3).map(String))}.`,
`The league leader in ${led.label} in ${joinAnd(led.years.slice(0, 3).map(String))}? That was me.`,
    ]) });

    // The team in his last hint: the one he made his name with, or the only one he had. Not one he beat
    // on his big day ("5 touchdowns to beat the Vikings. You know me best as a Vikings quarterback"): then
    // it is the team he did that for, if he was there three seasons, and otherwise the big day is left out.
    const star = mainTeam(d);
    let homeTeam = stops.length === 1 || star ? stops[0] : undefined;
    let best = bestGame.get(d.gsis_id);
    if (best && homeTeam && franchiseOfName(teamName(best.g.home_team === best.r.team ? best.g.away_team : best.g.home_team, num(best.g.season))) === homeTeam[0]) {
      const bigDayFor = franchiseOfName(teamName(best.r.team, num(best.g.season)));
      const there = stops.find(([f, x]) => f === bigDayFor && x.n >= 3);
      if (there) homeTeam = there;
      else best = undefined;
    }
    // The game-by-game stats start in 1999: for an older star only a day that was big by any measure.
    if (best && best.big >= (y >= 1999 ? 45 : 55)) {
      // Short enough to read in the four seconds before the next hint.
      const when = best.g.game_type === 'REG' ? `Week ${num(best.g.week)} of ${best.g.season}` : best.g.game_type === 'SB' ? theRound(best.g)
        : best.g.game_type === 'CON' ? `the ${best.g.season} season's ${conference(best.g.home_team, num(best.g.season))} title game` : `the ${best.g.season} playoffs`;
      const line = best.line.replace(/^caught \S+ pass(?:es)? for (\S+) yards/, 'had $1 receiving yards');
      // A big day for another team than the one the last hint names: say so, or it sounds like that one's.
      const dayTeam = teamName(best.r.team, num(best.g.season));
      const as = homeTeam && franchiseOfName(dayTeam) !== homeTeam[0] ? `playing for the ${nickname(dayTeam)}, ` : '';
      hints.push({ kind: 'game', text: say('game', as ? [`In ${when}, ${as}I ${line} to beat the ${sideResult(best.g, best.r.team).opp}.`] : [`In ${when}, I ${line} to beat the ${sideResult(best.g, best.r.team).opp}.`, ...(y >= 1999 ? [`My big day: ${when}, when I ${line} to beat the ${sideResult(best.g, best.r.team).opp}.`] : [])]) });
    }

    const thousands = (n: number) => fmt(Math.floor(n / 1000) * 1000);
    const total = group === 'QB' && num(d.pass_yards) >= 20000 ? `thrown for more than ${thousands(num(d.pass_yards))} yards`
      : group === 'RB' && num(d.rush_yards) >= 7000 ? `run for more than ${thousands(num(d.rush_yards))} yards`
      : (group === 'WR' || group === 'TE') && num(d.rec_yards) >= 7000 ? `piled up more than ${thousands(num(d.rec_yards))} receiving yards`
      : num(d.def_sacks) >= 81 && y >= 1982 ? `racked up more than ${Math.ceil(num(d.def_sacks) / 10 - 1) * 10} sacks`
      : num(d.def_ints) >= 35 ? `picked off ${adding(d) ? `more than ${(Math.ceil(num(d.def_ints) / 5) - 1) * 5}` : num(d.def_ints)} passes` : '';
    if (total) hints.push({ kind: 'career', text: active ? `I've ${total} in my career.` : `I ${total.replace(/^thrown/, 'threw').replace(/^run/, 'ran')} in my career.` });

    const pb = num(d.probowls), ap = num(d.allpro);
    // Still adding to them: "more than once" and "at least five" stay true after the next Pro Bowl.
    const honours = adding(d) ? (ap >= 2 ? [`${active ? 'been' : 'was'} a first-team All-Pro more than once`] : pb >= 2 ? [`${active ? 'been' : 'went'} to ${pb >= 5 ? 'at least five Pro Bowls' : 'the Pro Bowl more than once'}`] : [])
      : [...(pb >= 2 ? [`${active ? 'been to' : 'made'} ${countWord(pb)} Pro Bowls`] : []), ...(ap >= 2 ? [`${active ? 'made' : 'was a'} first-team All-Pro ${ap === 2 ? 'twice' : `${countWord(ap)} times`}`] : [])];
    if (d.hof === 'TRUE' && pb >= 2) hints.push({ kind: 'honours', text: say('honours', [`I made ${countWord(pb)} Pro Bowls, and there's a bust of me in Canton.`, `${cap(countWord(pb))} Pro Bowls later, the Hall of Fame called.`]) });
    else if (d.hof === 'TRUE') hints.push({ kind: 'honours', text: `My bust is in the Hall of Fame in Canton.` });
    else if (honours.length) hints.push({ kind: 'honours', text: `${have} ${joinAnd(honours)}.` });

    // His starts count from 1999, so only for a quarterback whose career began then or later.
    const sb = group === 'QB' && y >= 1999 ? bowlStarts.get(d.gsis_id) : undefined;
    if (sb) hints.push({ kind: 'bowl', text: sb.starts === 1 ? `${have} started one Super Bowl, and ${sb.wins ? 'won' : 'lost'} it.` : `${have} started ${countWord(sb.starts)} Super Bowls and won ${sb.wins === sb.starts ? (sb.wins === 2 ? 'both' : 'them all') : sb.wins ? countWord(sb.wins) : 'none'}${sb.wins && sb.wins < sb.starts ? ' of them' : ''}.` });

    // Two of the good stories in the middle, the plain ones only when there aren't two.
    const known = (kinds: string[]) => shuffle(hints.filter((h) => kinds.includes(h.kind)), `who${pid}`);
    const opener = known(['college', 'draft']);
    // A pick right after a famous name, or the first of a draft, is always worth telling.
    if (lead || at === 1 || at >= 150) opener.sort((a, b) => Number(b.kind === 'draft') - Number(a.kind === 'draft'));
    const middle = [...known(['season', 'game', 'bowl', 'honours']), ...known(['career', 'shirt']), ...opener.slice(1)];
    if (middle.length < 2) continue;
    const ORDER = ['college', 'draft', 'shirt', 'career', 'honours', 'bowl', 'season', 'game'];
    const shown = [opener[0], ...middle.slice(0, 2)].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));

    // The giveaway: position and team.
    const mine = homeTeam ? wornMost(homeTeam[1]) : '';
    const heldBy = (s: number) => heldIn.get(`${d.gsis_id}|${s}`);
    const seasons = Array.from({ length: Math.max(0, (active ? currentSeason : lastComplete) - y + 1) }, (_, i) => y + i);
    const elsewhere = (s: number) => [...(heldBy(s) ?? [])].some((f) => f !== homeTeam?.[0]);
    const only = stops.length === 1 && (!active || (now === stops[0][0] && !elsewhere(currentSeason)));
    // He left and came back (Zach Ertz, an Eagle again in 2026): a season with others only, after his first here.
    const back = active && now === homeTeam?.[0] && seasons.some((s) => s < currentSeason && elsewhere(s) && !heldBy(s)!.has(now!) && seasons.some((x) => x < s && heldBy(x)?.has(now!)));
    const retired = !active && !maybe;
    // The teams of a man with no one team: the three he had longest, and always the one he is with now.
    const teams = stops.map(([f, x]) => ({ f, nick: f === now ? currentNick.get(d.gsis_id)! : wornMost(x) }));
    if (active && !teams.some((t) => t.f === now)) teams.push({ f: now!, nick: currentNick.get(d.gsis_id)! });
    // Another team earlier this season counts for "among others" (Kirk Cousins, a Raider until November).
    if (currentSeason > lastComplete) for (const f of heldBy(currentSeason) ?? []) if (!teams.some((t) => t.f === f)) teams.push({ f, nick: f });
    const listed = teams.slice(0, 3);
    if (active && !listed.some((t) => t.f === now)) listed.splice(2, 1, teams.find((t) => t.f === now)!);
    const last = only && active && seasons.every((s) => heldBy(s)?.has(now!)) ? `I've been a ${mine} ${pos} since ${y}.`
      // A gap in his seasons (Aaron Donald sat out 2025) rules out "since".
      : only && active ? `In the NFL I've played ${pos} for the ${mine} and nobody else.`
      : only && retired ? say('last', [`I spent my whole NFL career as a ${mine} ${pos}.`, `In the NFL I played ${pos} for the ${mine} and nobody else.`])
      : back ? `I made my name as a ${mine} ${pos}, and now I'm back with them.`
      : mine && active && now !== homeTeam![0] ? `I made my name as a ${mine} ${pos}, and I'm with the ${currentNick.get(d.gsis_id)} now.`
      : mine ? say('last', [`You know me best as a ${mine} ${pos}.`, `I made my name as a ${mine} ${pos}.`])
      : `I ${retired ? 'played' : 'have played'} ${pos} for the ${joinAnd(listed.map((t) => t.nick))}${teams.length > 3 ? ', among others' : ''}.`;
    const peers = whoStars.filter((x) => x !== d && x.pfr_player_name !== player && posGroup(x.position) === group).sort((a, b) => Math.abs(num(a.season) - y) - Math.abs(num(b.season) - y)).slice(0, 12).map((x) => x.pfr_player_name);
    const text = [...shown.map((h) => h.text), last].map((h) => fixArticles(h));
    const count = whoCat.entries.length;
    add(whoCat, `who_${pid}_${y}`, text.join(' '), player, pickDistractors(player, shuffle(peers, `whop${pid}`), [], `who${pid}`), 2, nameAliases(player));
    if (whoCat.entries.length > count) whoCat.entries[count].hints = text;
  }
  // Stars the draft data doesn't have: undrafted, or drafted before 1980.
  for (const [player, group, ...hints] of UNDRAFTED_STARS) {
    const peers = whoStars.filter((x) => posGroup(x.position) === group).map((x) => x.pfr_player_name);
    const near = UNDRAFTED_STARS.filter((x) => x[1] === group && x[0] !== player).map((x) => x[0]);
    const count = whoCat.entries.length;
    add(whoCat, `who_ud_${player}`, hints.join(' '), player, pickDistractors(player, shuffle(near, `whou${player}`).slice(0, 3), peers, `whou${player}`), 2, nameAliases(player));
    if (whoCat.entries.length > count) whoCat.entries[count].hints = hints;
  }

  // How well known a player has to be (0 a household name ... 3 a deep cut) before a clue asks where he was
  // drafted, where he went to college, or who the late-round star was. The last can go deeper: the
  // clue describes him and he is the answer.
  const DRAFT_FAME = 1, COLLEGE_FAME = 1, STEAL_FAME = 1.5;
  // Draft-day trades: did the team move up to take him? Only when he was the best pick it got in the trade
  // and the best one it sent came later in the same round: Seattle got No. 154 (Richard Sherman) in a trade
  // down from No. 57. The numbers of the picks sent are not always right in the file, so no clue states them.
  const movedUpFor = (d: Row): boolean => {
    const mine = (t: Row, side: string) => t[side] && franchise(t[side]) === franchise(d.team);
    const got = trades.find((t) => t.season === d.season && t.pick_season === d.season && num(t.pick_number) === num(d.pick) && mine(t, 'received'));
    if (!got) return false;
    const best = (side: string) => trades.filter((t) => t.trade_id === got.trade_id && t.pick_season === d.season && num(t.pick_number) > 0 && mine(t, side))
      .sort((a, b) => num(a.pick_number) - num(b.pick_number))[0];
    const sent = best('gave');
    return !!sent && num(best('received').pick_number) === num(d.pick) && num(sent.pick_number) > num(d.pick) && num(sent.pick_round) === num(d.round);
  };
  /** What was going on when the team made its pick, for the clues that ask which team it was: '' when there's nothing to tell. */
  const draftStory = (d: Row, who: string): string => {
    const y = num(d.season), at = num(d.pick), pos = posWord(d.position);
    if (movedUpFor(d)) return `This team traded up to No. ${at} in the ${y} draft to get ${who}.`;
    if (num(d.round) >= 3) return pick(`story${d.pfr_player_id}${y}`, [
      `${at - 1} players were gone in ${y} before this team took a chance on ${who}.`,
      cap(`${who} was still there at pick No. ${at} in ${y}, and this team ended his wait.`),
      cap(`${who} lasted until Round ${d.round} in ${y}, when this team called his name.`),
    ]);
    if (num(d.round) > 1) return '';
    // The other big names at his position in that first round, before him and after him.
    const rivals = picksBy(y).filter((x) => x !== d && num(x.round) === 1 && posGroup(x.position) === posGroup(d.position)
      && (grader.fameOf(x.pfr_player_name, { team: nickname(teamName(x.team, y)), group: posGroup(x.position) as Group }) ?? 3) <= 1).sort((a, b) => num(a.pick) - num(b.pick));
    const gone = rivals.filter((x) => num(x.pick) < at).slice(-2), left = rivals.filter((x) => num(x.pick) > at && num(x.pick) <= at + 15)[0];
    if (gone.length) return `${joinAnd(gone.map((x) => x.pfr_player_name))} ${gone.length > 1 ? 'were' : 'was'} off the board when this team took ${who} ${ordinal(at)} in ${y}.`;
    if (left) return `With ${left.pfr_player_name} still on the board, this team ${at === 1 ? `made ${who} the first pick of the ${y} draft` : `took ${who} ${ordinal(at)} in ${y}`}.`;
    return '';
  };
  for (const d of notable) {
    const y = num(d.season), player = d.pfr_player_name, team = teamName(d.team, y);
    const known = grader.fameOf(player, { team: nickname(team), group: posGroup(d.position) as Group }) ?? 3;
    const fame = d.hof === 'TRUE' || num(d.probowls) >= 6 ? 0 : num(d.probowls) >= 3 || num(d.pick) <= 10 ? 1 : 2;
    const decade = `${Math.floor(y / 10) * 10}s`;
    const pos = posWord(d.position);
    const from = d.college ? `${d.college} ` : '';
    const slot = draftSlot(num(d.round), num(d.pick));
    const starred = mainTeam(d);
    const pid = d.pfr_player_id || player;
    const peers = notable
      .filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - y) <= 6)
      .map((x) => x.pfr_player_name);

    const cat = category(`drafted_by_${decade}`, `Draft Day: ${decade}`, `Which team drafted the stars of the ${decade}.`);
    const nth = num(d.pick) === 1 ? 'first' : ordinal(num(d.pick));
    // A player traded on draft day who never played for the team that picked him (Steve Wisniewski,
    // a Cowboys pick for a few hours) makes "which team drafted him" a trick question: left out.
    const careerTeams = d.gsis_id ? seasonsWith.get(d.gsis_id) : undefined;
    // And only for players people know (a bit less so when the draft itself is a story, or a recent one): for the rest it is a 1-in-32 guess.
    const story = draftStory(d, `${from}${pos} ${player}`);
    if (known <= ((story && num(d.round) === 1) || y >= 2020 ? DRAFT_FAME + 0.5 : DRAFT_FAME) && (!careerTeams || careerTeams.has(franchiseOfName(team)))) add(cat, `draftteam_${pid}_${y}`, story || pick(`dt${pid}${y}`, [
      `In ${y}, this team drafted ${from}${pos} ${player} ${num(d.pick) === 1 ? 'first overall' : `with the ${ordinal(num(d.pick))} pick`}.`,
      cap(`${from}${pos} ${player} heard his name called by this team, ${nth} overall in ${y}.`),
      `This team spent the ${nth} pick of the ${y} draft on ${from}${pos} ${player}.`,
    ]), team,
      pickDistractors(team, [], teamsByYear(y), `dt${player}${y}`), 2 + fame, teamAliases(team));

    // The other way round for the biggest names: whom did they take? Few fans know the team that
    // drafted a star of the 1980s, most know the star. The decades between have easy clues enough.
    // Not for a pick dealt away before he played (John Elway, whom the Colts never saw).
    if (d.college && careerTeams?.has(franchiseOfName(team)) && (y < 2000 || y >= 2020) && (grader.fameOf(player, { team: nickname(team) }) ?? 3) <= 0.5) add(cat, `draftwho_${pid}_${y}`, pick(`dw${pid}${y}`, [
      `The ${nickname(team)} were on the clock at No. ${num(d.pick)} in ${y} and called the name of this ${d.college} ${pos}.`,
      `The ${y} draft brought the ${nickname(team)} this ${pos} out of ${d.college}, ${num(d.pick) === 1 ? 'the first pick of them all' : `${nth} overall`}.`,
    ]), player,
      pickDistractors(player, shuffle(picksBy(y).filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && num(x.round) <= 3).map((x) => x.pfr_player_name), `dw${pid}`).slice(0, 5), peers, `dwp${pid}`), 2 + fame, nameAliases(player));

    // Draft Steals: stars who went in Round 3 or later. The player is the answer; "which round"
    // is kept only for the biggest names taken late, since most steals went in Round 2 or 3.
    const pb = num(d.probowls);
    if (known <= STEAL_FAME && num(d.round) >= 3 && (d.hof === 'TRUE' || pb >= 3)) {
      const stealCat = category('draft_steals', 'Draft Steals', 'Stars who slipped to the third round or later.');
      const future = d.hof === 'TRUE' ? 'a future Hall of Famer' : `a future ${proBowlTag(d, 'Pro Bowler')}`;
      const pickNo = ordinal(num(d.pick));
      const waited = num(d.pick) - 1;
      const clue = pick(`steal${pid}`, [
        `${waited} players came off the board in ${y} before the ${nickname(team)} took this ${from}${pos}, ${future}, in Round ${d.round}.`,
        `The ${nickname(team)} waited until Round ${d.round} of the ${y} draft (${pickNo} overall) to take this ${from}${pos}, ${future}.`,
        `The first ${num(d.round) - 1} rounds of the ${y} draft came and went without this ${from}${pos}. The ${nickname(team)} got ${future} with the ${pickNo} pick.`,
      ]);
      add(stealCat, `steal_${pid}_${y}`, clue, player,
        pickDistractors(player, shuffle(peers, `stealp${pid}`).slice(0, 7), [], `steal${pid}`), 2 + fame + (num(d.round) >= 5 ? 0 : 1), nameAliases(player));
      if (num(d.round) >= 4 && (d.hof === 'TRUE' || pb >= 5)) {
        const round = `Round ${d.round}`;
        // Prefer the rounds that draft actually had (after Round 1). A modern draft has seven,
        // so fill out to seven wrong answers with Round 1 (the clue is worded neutrally) and,
        // only if needed, later rounds that older NFL drafts had.
        const actual = Math.max(7, ...picksBy(y).map((p) => num(p.round)));
        const rounds = Array.from({ length: actual }, (_, i) => `Round ${i + 1}`).filter((r) => r !== round);
        const chosen = shuffle(rounds.filter((r) => r !== 'Round 1'), `dr${player}${y}`);
        if (rounds.includes('Round 1')) chosen.push('Round 1');
        // A draft of seven rounds has six other ones; no "Round 8" for a draft that never had it.
        chosen.push('He went undrafted');
        add(stealCat, `draftround_${pid}_${y}`,
          `${from}${pos} ${player}, ${future}, went to the ${nickname(team)} in this round of the ${y} draft.`.replace(/^./, (c) => c.toUpperCase()), round,
          pickDistractors(round, chosen, [], `dr${player}${y}`), 3 + fame, [round, d.round, ordinal(num(d.round)), `${ordinal(num(d.round))} round`, ROUND_WORDS[num(d.round) - 1], `${ROUND_WORDS[num(d.round) - 1]} round`]);
      }
    }
    if (d.college && known <= COLLEGE_FAME) {
      const accolade = num(d.probowls) >= 2 ? (adding(d) ? 'multiple Pro Bowls' : `${num(d.probowls)} Pro Bowls`) : d.hof === 'TRUE' ? 'a Hall of Fame career' : num(d.probowls) === 1 ? 'a Pro Bowl nod' : 'a standout career';
      // A player who transferred wore two schools' colors (Russell Wilson: NC State, then Wisconsin).
      // The other school is never offered as a wrong answer, and when the roster agrees that the school
      // he was drafted from was his last, the clue says it wants the one he finished at.
      const schools = (d.gsis_id && otherSchools.get(d.gsis_id)) || [];
      const earlier = schools.filter((c) => c !== d.college);
      const transferred = earlier.length > 0 && schools[0] === d.college;
      const collegeCat = category(`colleges_${y >= 2005 ? 'modern' : 'classic'}`, y >= 2005 ? 'Before They Were Pros' : 'Before They Were Pros: Classics', 'Where NFL stars played their college football.');
      add(collegeCat,
        `college_${pid}`, transferred ? cap(`${pos} ${player} transferred to this school and finished his college career there before ${accolade} ${starred ? `and his years with the ${starred}` : 'in the NFL'}.`) : pick(`col${pid}`, starred ? [
          // The Pro Bowls are his whole career's, so the clue must not say he made them all with one team.
          `Before ${accolade} and his years with the ${starred}, ${pos} ${player} played his college ball here.`,
          `This school sent ${pos} ${player} to the NFL, where he earned ${accolade} and starred for the ${starred}.`,
          cap(`${pos} ${player} wore this school's colors before ${accolade} and a career with the ${starred}.`),
        ] : [
          `Before ${accolade} in the NFL, ${pos} ${player} played his college ball here.`,
          `This school sent ${pos} ${player} to the NFL, where he earned ${accolade}.`,
          cap(`${pos} ${player} wore this school's colors before ${accolade} in the NFL.`),
        ]), d.college,
        pickDistractors(d.college, [], allColleges.filter((c) => !earlier.includes(c)), `col${player}`), 3 + fame, [d.college]);
      // Where a center of the 1980s went to college is a deep cut nobody enjoys: leave those out.
      if (collegeCat.entries.length && (collegeCat.entries[collegeCat.entries.length - 1].grade?.level ?? 0) >= 5) collegeCat.entries.pop();
      // An easy one for the household names: what the school's teams are called is half the answer.
      const mascot = SCHOOL_TEAMS[d.college];
      if (mascot && !earlier.length && grader.fameOf(player, { team: nickname(team) }) === 0) {
        add(category(`colleges_${y >= 2005 ? 'modern' : 'classic'}`, '', ''), `mascot_${pid}`, pick(`mas${pid}`, [
          cap(`${pos} ${player} suited up for this school's ${mascot.name} before ${accolade} in the NFL.`),
          `Long before ${accolade} in the NFL, ${pos} ${player} was one of this school's ${mascot.name}.`,
        ]), d.college, pickDistractors(d.college, [], allColleges, `mas${player}`), mascot.known ? 1 : 2, [d.college]);
      }
    }
  }

  // ---- Combine -------------------------------------------------------------
  // The file mixes Combine runs with pro days and unofficial watches (Von Miller's 4.42 was 4.53 at the
  // Combine; Michael Vick ran at his pro day), so no clue says where a time was run or that it was the best.
  const combineCat = category('combine', 'Speed Kills', 'The stars and the forgotten sprinters who ran the fast 40s before the draft.');
  // Sources differ by a few hundredths on nearly every time, so a clue rounds it ("about 4.4 seconds"),
  // except for the three every fan can quote.
  const FAMOUS_FORTY: Record<string, number> = { 'Chris Johnson': 4.24, 'John Ross': 4.22, 'Xavier Worthy': 4.21 };
  const clocked = (name: string, time: number) => (FAMOUS_FORTY[name] === time ? time.toFixed(2) : `about ${(Math.round(time * 10) / 10).toFixed(1)}`);
  for (const y of [...new Set(combine.map((c) => num(c.season)))]) {
    const runs = combine.filter((c) => num(c.season) === y && !isNaN(num(c.forty))).sort((a, b) => num(a.forty) - num(b.forty));
    if (runs.length < 8 || num(runs[0].forty) === num(runs[1].forty)) continue;
    const p = runs[0];
    let drafted = '';
    try { drafted = p.draft_team && p.draft_team !== 'NA' ? `, later drafted by the ${nickname(teamName(p.draft_team, y))},` : ''; } catch { drafted = ''; }
    // A time and a school are not enough to know a man by ("a Kansas State receiver ran 4.31").
    if (!drafted || !p.school) continue;
    add(combineCat, `forty_${y}`, pick(`forty${y}`, [
      `This ${p.school} ${posWord(p.pos)}${drafted} was clocked at ${clocked(p.player_name, num(p.forty))} seconds in the 40-yard dash before the ${y} draft.`,
      `The stopwatch said ${clocked(p.player_name, num(p.forty))} when this ${p.school} ${posWord(p.pos)}${drafted} ran his 40 before the ${y} draft.`,
    ]), p.player_name,
      pickDistractors(p.player_name, runs.slice(1, 8).map((r) => r.player_name), [], `f${y}`), ageDifficulty(y, latestDraft, 3), nameAliases(p.player_name));
  }

  // The combine's forgotten sprinters are only half the story: the fast ones who became stars are the
  // easy half. Fast for his position, so a 4.6 counts for a defensive end and not for a receiver.
  const FAST: Record<string, number> = { QB: 4.6, RB: 4.45, WR: 4.43, TE: 4.6, DL: 4.7, LB: 4.55, DB: 4.42 };
  for (const c of combine) {
    const time = num(c.forty), y = num(c.season);
    const d = c.pfr_id && c.pfr_id !== 'NA' ? draft.find((x) => x.pfr_player_id === c.pfr_id) : undefined;
    if (!d || y === 2021 || isNaN(time) || !(time <= FAST[posGroup(d.position)])) continue; // 2021 had no Combine
    if (num(d.probowls) < 2 && num(d.allpro) < 1 && d.hof !== 'TRUE') continue;
    if (combineCat.entries.some((e) => e.answer === d.pfr_player_name)) continue; // he already has the year's fastest time
    const feats = careerFeats(d);
    if (!feats.length) continue;
    const player = d.pfr_player_name, pos = posWord(d.position), wt = num(c.wt);
    const size = wt >= 225 ? ` at ${wt} pounds` : '';
    const from = d.college ? ` out of ${d.college}` : '';
    const team = nickname(teamName(d.team, num(d.season)));
    const rivals = notable.filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - y) <= 6).map((x) => x.pfr_player_name);
    add(combineCat, `fast_${c.pfr_id}`, pick(`fast${c.pfr_id}`, [
      `This ${pos}${from} was clocked at ${clocked(player, time)} seconds in the 40-yard dash${size} before the ${y} draft. The ${team} drafted him, and he ${joinAnd(feats)}.`,
      `The stopwatch said ${clocked(player, time)} when this ${pos}${from} ran his 40${size} before the ${y} draft. A ${team} draft pick, he ${joinAnd(feats)}.`,
    ]), player, pickDistractors(player, shuffle(rivals, `fast${c.pfr_id}`), [], `fast${player}`), 2, nameAliases(player));
  }

  // ---- Trades of notable players ------------------------------------------
  const notableById = new Map(notable.filter((d) => d.pfr_player_id).map((d) => [d.pfr_player_id, d]));
  const tradeCat = category('blockbuster_trades', 'Trade Winds', 'Where big-name players landed in trades.');
  // Rows with a pick_season are draft picks that changed hands; the player named is whoever was
  // later picked with them, not someone who was traded. Only players traded as players count.
  const playerTrades = trades.filter((t) => !t.pick_season && !t.pick_round && t.pfr_id && notableById.has(t.pfr_id) && t.pfr_name);
  for (const t of playerTrades) {
    const y = num(t.season);
    const d = notableById.get(t.pfr_id)!;
    // Did he play for this team in one of these seasons? A stat in a game says so, or the season's roster.
    const playedFor = (code: string, seasons: number[]) => {
      if (!d.gsis_id) return true;
      const key = franchiseOfName(teamName(code, y));
      return seasons.some((s) => playedIn.has(`${d.gsis_id}|${s}|${franchise(code)}`) || rosterSeen.has(`${d.gsis_id}|${s}|${key}`)
        || (s === currentSeason && rosters.some((r) => r.gsis_id === d.gsis_id && franchise(r.team) === franchise(code))));
    };
    // A trade for a player who never suited up for his new team was undone or was a stop on the way
    // somewhere else: Terrell Owens was a Raven for twelve days in 2004 and went on to the Eagles.
    if (!playedFor(t.received, [y, y + 1])) continue;
    // The team he came from is one he played for, in any season up to the trade (Rob Gronkowski sat
    // out 2019 before the Patriots dealt him): the 49ers in Owens's case, not the Ravens.
    const upTo = Array.from({ length: Math.max(1, y - num(d.season) + 1) }, (_, i) => y - i);
    let gave = t.gave;
    if (!playedFor(gave, upTo)) {
      const before = playerTrades.find((x) => x !== t && x.pfr_id === t.pfr_id && x.season === t.season && x.received === t.gave);
      if (!before || !playedFor(before.gave, upTo)) continue;
      gave = before.gave;
    }
    const to = teamName(t.received, y), from = teamName(gave, y);
    add(tradeCat, `trade_${t.trade_id}_${t.pfr_id}`, pick(`trade${t.trade_id}${t.pfr_id}`, [
      `In ${y}, the ${from} shipped ${posWord(d.position)} ${d.pfr_player_name} to this team.`,
      cap(`${posWord(d.position)} ${d.pfr_player_name} changed addresses in ${y}, going from the ${from} to this team in a trade.`),
      `This team swung a ${y} trade with the ${from} to land ${posWord(d.position)} ${d.pfr_player_name}.`,
    ]), to,
      pickDistractors(to, [], teamsInSeason(y, games).filter((n) => n !== from), `tr${t.trade_id}${t.pfr_id}`), ageDifficulty(y, currentSeason, 2), teamAliases(to));
  }

  // =========================================================================
  // More kinds of column, so boards don't keep dealing the same dozen.
  // =========================================================================
  const seasonTeamRows = (s: number) =>
    [...records.entries()].filter(([k]) => k.startsWith(`${s}|`)).map(([k, r]) => ({ code: k.split('|')[1], ...r, pct: (r.w + r.t / 2) / (r.w + r.l + r.t) }));
  const clearStarter = (s: number, code: string) => {
    const qb = starterOf(s, code);
    return qb[0] && (!qb[1] || qb[1][1] < qb[0][1] - 2) ? qb[0][0] : '';
  };
  const coachesOfSeason = (s: number) => [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_coach, g.away_coach]).filter(Boolean))];

  // ---- Division Champs (the eight divisions since 2002) --------------------
  const DIVISIONS: Record<string, string[]> = {
    'AFC East': ['BUF', 'MIA', 'NE', 'NYJ'], 'AFC North': ['BAL', 'CIN', 'CLE', 'PIT'], 'AFC South': ['HOU', 'IND', 'JAX', 'TEN'], 'AFC West': ['DEN', 'KC', 'LV', 'LAC'],
    'NFC East': ['DAL', 'NYG', 'PHI', 'WAS'], 'NFC North': ['CHI', 'DET', 'GB', 'MIN'], 'NFC South': ['ATL', 'CAR', 'NO', 'TB'], 'NFC West': ['ARI', 'LA', 'SF', 'SEA'],
  };
  const divCat = category('division_champs', 'Division Champs', 'Who won each division, season by season since 2002.');
  for (let s = 2002; s <= lastComplete; s++) {
    const rows = seasonTeamRows(s);
    for (const [div, codes] of Object.entries(DIVISIONS)) {
      const table = rows.filter((r) => codes.includes(franchise(r.code))).sort((a, b) => b.pct - a.pct);
      if (table.length < 4 || table[0].pct === table[1].pct) continue; // tiebreakers aren't in the data
      const champ = table[0];
      const team = teamName(champ.code, s), rec = recordText(champ);
      const qb = clearStarter(s, champ.code), coach = coachOfSeason(s, champ.code);
      const fate = playoffFate(s, champ.code);
      const rivals = table.slice(1).map((r) => teamName(r.code, s));
      const conf = rows.filter((r) => conference(r.code, s) === conference(champ.code, s)).map((r) => teamName(r.code, s));
      // The stories a standings page tells. Each has one answer, and names nobody.
      const last = table[table.length - 1], clearLast = last.pct < table[table.length - 2].pct;
      const before = s > 2002 ? seasonTeamRows(s - 1).filter((r) => codes.includes(franchise(r.code))).sort((a, b) => b.pct - a.pct) : [];
      const wasLast = before.length === 4 && before[3].pct < before[2].pct ? before[3] : null;
      const wasFirst = before.length === 4 && before[0].pct > before[1].pct ? before[0] : null;
      if (clearLast && wasFirst && franchise(wasFirst.code) === franchise(last.code)) {
        const fallen = teamName(last.code, s);
        add(divCat, `divfall_${s}_${div}`, pick(`divfall${s}${div}`, [
          `From the penthouse to the cellar: this team won the ${s - 1} ${div}, then finished last in it at ${recordText(last)} in ${s}.`,
          `The ${div} champions of ${s - 1} hit the floor in ${s}. This team went ${recordText(last)} and finished last in the division.`,
        ]), fallen, pickDistractors(fallen, table.slice(0, -1).map((r) => teamName(r.code, s)), conf, `divfall${s}${div}`), ageDifficulty(s, lastComplete, 3), teamAliases(fallen));
      }
      const next = table[1];
      if (next.pct > table[2].pct && next.w >= 10) {
        const second = teamName(next.code, s), end = playoffFate(s, next.code), out = end === 'but missed the playoffs';
        if (out || next.w >= 12) add(divCat, `divsecond_${s}_${div}`, out
          ? `${next.w === 10 ? 'Ten' : next.w === 11 ? 'Eleven' : next.w} wins weren't enough for this team in ${s}: at ${recordText(next)} it finished second in the ${div} and missed the playoffs.`
          : `This team went ${recordText(next)} in ${s} and still had to settle for second place in the ${div}.`,
          second, pickDistractors(second, table.filter((r) => r !== next).map((r) => teamName(r.code, s)), conf, `divsecond${s}${div}`), ageDifficulty(s, lastComplete, 3), teamAliases(second));
      }
      // Worst to first is the better story, so it takes the place of that season's plain clue.
      if (wasLast && franchise(wasLast.code) === franchise(champ.code)) {
        add(divCat, `divrise_${s}_${div}`, pick(`divrise${s}${div}`, [
          `Worst to first: last in the ${div} at ${recordText(wasLast)} in ${s - 1}, this team won the division at ${rec} in ${s}.`,
          `What a difference a year makes: this team went from ${recordText(wasLast)} and last place in ${s - 1} to ${div} champions in ${s}.`,
        ]), team, pickDistractors(team, rivals, conf, `divrise${s}${div}`), ageDifficulty(s, lastComplete, 2), teamAliases(team));
        continue;
      }
      add(divCat, `div_${s}_${div}`, pick(`div${s}${div}`, [
        `${qb ? `${qb} and this team` : 'This team'} went ${rec} to win the ${s} ${div}${fate ? ` ${fate}` : ''}.`,
        `The ${s} ${div} crown went to this team, ${rec}${coach ? ` under ${coach}` : ''}.`,
        `In ${s}, this team finished on top of the ${div} at ${rec}${fate ? ` ${fate}` : ''}.`,
      ]), team, pickDistractors(team, rivals, conf, `div${s}${div}`), ageDifficulty(s, lastComplete, 1), teamAliases(team));
    }
  }

  // ---- Coaching Carousel ---------------------------------------------------
  const carouselCat = category('coaching_carousel', 'Coaching Carousel', 'Head coaches hired, fired and remembered since 1999.');
  const franchises = [...new Set(regGames.flatMap((g) => [franchise(g.home_team), franchise(g.away_team)]))];
  const firstSeason = Math.min(...played.map((g) => num(g.season)));
  // The game rows start in 1999 and cannot tell a coach hired that year from one already in the job.
  // These nine were hired in 1999. Every other coach of that season had been there longer (Dennis Green
  // since 1992, Dan Reeves since 1997), so nothing is said about his start or his record.
  const hiredIn1999 = new Set(['Brian Billick', 'George Seifert', 'Dick Jauron', 'Chris Palmer', 'Ray Rhodes', 'Gunther Cunningham', 'Andy Reid', 'Mike Riley', 'Mike Holmgren']);
  // A coach who sits out up to a season and comes back has one stint (Sean Payton, suspended for 2012).
  // One who comes back years later has two (Jon Gruden's Raiders, 2001 and 2018).
  const SAT_OUT = 21;
  // The last season with a full set of regular-season games: a coach's years and wins count up to here.
  const countedTo = regularSeasonOver ? currentSeason : lastComplete;
  for (const f of franchises) {
    // Every game the franchise has played, in order, with the head coach on its sideline that day. A stint
    // runs from a coach's first game to his last, so one fired in October still coached that season.
    const line = played.filter((g) => franchise(g.home_team) === f || franchise(g.away_team) === f)
      .sort((x, y) => x.gameday.localeCompare(y.gameday))
      .map((g) => {
        const side = franchise(g.home_team) === f ? 'home' : 'away';
        return { s: num(g.season), code: g[`${side}_team`], coach: g[`${side}_coach`], type: g.game_type, diff: (num(g.home_score) - num(g.away_score)) * (side === 'home' ? 1 : -1) };
      });
    const stints: { coach: string; first: number; last: number; at: number[] }[] = [];
    line.forEach((x, i) => {
      if (!x.coach) return;
      const back = stints.filter((st) => st.coach === x.coach).pop();
      if (back && i - back.last - 1 <= SAT_OUT) { back.last = i; back.at.push(i); }
      else stints.push({ coach: x.coach, first: i, last: i, at: [i] });
    });
    const opener = (i: number) => i === 0 || line[i - 1].s !== line[i].s;
    const finale = (i: number) => i === line.length - 1 || line[i + 1].s !== line[i].s;
    // An interim never opened a season, or did not last nine games (Aaron Kromer, six games for Sean Payton).
    const interim = (st: typeof stints[number]) => st.at.length < 9 || !st.at.some(opener);
    const stintAt = (i: number) => stints.find((st) => st.at.includes(i));
    for (const st of stints) {
      const mine = st.at.map((i) => line[i]);
      const from = mine[0].s, to = mine[mine.length - 1].s;
      // Nobody has followed him yet. That makes him the coach today while the regular season is on; from its
      // end until the team's next opener he may be gone, so the clue must be true either way.
      const open = st.last === line.length - 1 && to >= lastComplete;
      const inJob = open && to === currentSeason && seasonOn && !regularSeasonOver;
      // An open stint is told through the last finished season (in January, the last regular season: its
      // playoffs are still being played). One that is over counts every game.
      const counted = !open ? mine : mine.filter((x) => x.s <= countedTo && (!regularSeasonOver || x.s < currentSeason || x.type === 'REG'));
      const years = new Set(counted.map((x) => x.s)).size;
      const rec = { w: 0, l: 0, t: 0 };
      for (const x of counted) if (x.type === 'REG') x.diff > 0 ? rec.w++ : x.diff < 0 ? rec.l++ : rec.t++;
      const trips = new Set(counted.filter((x) => x.type !== 'REG').map((x) => x.s)).size;
      const rings = counted.filter((x) => x.type === 'SB' && x.diff > 0).length;
      const first = teamName(mine[0].code, from), team = teamName(mine[mine.length - 1].code, to), nickN = nickname(team);
      // A stint that spans a move or a new name is told by what stayed the same: "the Raiders" for
      // Oakland and Las Vegas, "Washington" for the Football Team and the Commanders.
      const theNick = nickname(first) === nickN ? `the ${nickN}` : team.slice(0, -nickN.length).trim();
      const theTeam = first === team ? `the ${team}` : theNick;
      const ring = rings ? ` and ${rings === 1 ? 'a Super Bowl title' : `${rings} Super Bowl titles`}` : '';
      const tripText = `${trips === 0 ? 'no' : trips} playoff ${trips === 1 ? 'trip' : 'trips'}`;
      const midEnd = !open && !finale(st.last);
      const openStart = from === firstSeason && !(firstSeason === 1999 && hiredIn1999.has(st.coach));
      const coaches = [...new Set([...coachesOfSeason(from), ...coachesOfSeason(Math.min(to, lastComplete))])];
      const teams = teamsInSeason(Math.min(to, lastComplete), games);
      const coachDiff = 2 + (years >= 8 ? 0 : years >= 5 ? 1 : 2);
      const teamDiff = ageDifficulty(to, currentSeason, 2 + (years >= 6 ? 0 : 1));
      const names = [...new Set([...teamAliases(team), ...teamAliases(first)])];
      const until = midEnd ? `until partway through the ${to} season` : `through the ${to} season`;
      const ask = (clues: string[]) => add(carouselCat, `stint_${f}_${st.coach}_${from}`, pick(`stint${f}${st.coach}`, clues), st.coach,
        pickDistractors(st.coach, [], coaches, `stint${f}${st.coach}`), coachDiff, nameAliases(st.coach));
      const askTeam = (clues: string[]) => add(carouselCat, `stintteam_${f}_${st.coach}_${from}`, pick(`stintt${f}${st.coach}`, clues), team,
        pickDistractors(team, [], teams, `stintt${f}${st.coach}`), teamDiff, names);
      if (years >= 3 && open && !inJob && !openStart) {
        // In January the playoff trips are left out: a team with a bye has made it but has no game yet.
        const won = regularSeasonOver
          ? `${rec.w} wins${rings ? ` and ${rings === 1 ? 'a Super Bowl title' : `${rings} Super Bowl titles`}` : ''}`
          : `${rec.w} wins${ring ? ', ' : ' and '}${tripText}${ring}`;
        const upTo = regularSeasonOver ? `the ${countedTo} regular season` : `the ${countedTo} season`;
        ask([
          `He took over ${theNick.startsWith('the ') ? `${theNick} sideline` : `the sideline for ${theNick}`} in ${from}, and had ${won} there through ${upTo}.`,
          `Hired in ${from} as head coach of the ${team}, he had ${won} with them through ${upTo}.`,
        ]);
      } else if (years >= 3 && inJob && !openStart) {
        ask([
          `He has run ${theNick.startsWith('the ') ? `${theNick} sideline` : `the sideline for ${theNick}`} since ${from}, with ${rec.w} wins${ring ? ', ' : ' and '}${tripText}${ring} through ${lastComplete}.`,
          `Hired in ${from}, he is still the head coach of the ${team}, with ${tripText}${ring} so far.`,
        ]);
      } else if (years >= 3 && !open && openStart) {
        ask([
          `He was the head coach of ${theTeam} ${until}.`,
          `His time as head coach of ${theTeam} ended ${midEnd ? `partway through the ${to} season` : `after the ${to} season`}.`,
        ]);
        askTeam([
          `${st.coach} was this team's head coach ${until}.`,
          `${st.coach} coached his last game for this team ${midEnd ? `partway through the ${to} season` : `at the end of the ${to} season`}.`,
        ]);
      } else if (years >= 3 && !open) {
        const span = `from ${from} to ${to}`;
        ask([
          `He was the head coach of ${theTeam} ${span}, going ${recordText(rec)} with ${tripText}${ring}.`,
          `${cap(theNick)} went ${recordText(rec)} with him as head coach ${span}, with ${tripText}${ring}.`,
        ]);
        askTeam([
          `${st.coach} was this team's head coach ${span}.`,
          // True of a second stint too: Washington gave Joe Gibbs 12 seasons before the 4 that began in 2004.
          `In ${from}, this team handed its head coaching job to ${st.coach}, who kept it ${until}.`,
        ]);
      }
      // The handoff: who took over from whom. Interims on either side are skipped.
      if (interim(st) || st.first === 0 || from > countedTo) continue;
      let prev = stintAt(st.first - 1), between = false;
      while (prev && interim(prev) && prev.first > 0) { prev = stintAt(prev.first - 1); between = true; }
      if (!prev || interim(prev) || prev.coach === st.coach) continue;
      const left = line[prev.last].s, hiredBy = nickname(first), leftBy = nickname(teamName(line[prev.last].code, left));
      const handoff = !between
        ? [
          `He took over the ${hiredBy} in ${from}, replacing ${prev.coach}.`,
          `When the ${hiredBy} moved on from ${prev.coach}, they handed the job to this coach in ${from}.`,
        ]
        // An interim finished the season in between (Bill Callahan after Jay Gruden in 2019).
        : left === from - 1 && !finale(prev.last) && opener(st.first) ? [
          `After parting ways with ${prev.coach} during the ${left} season, the ${leftBy} hired this coach for ${from}.`,
          `The ${leftBy} finished the ${left} season with an interim in place of ${prev.coach}, then handed the job to this coach in ${from}.`,
        ] : [];
      if (handoff.length) add(carouselCat, `hired_${f}_${st.coach}_${from}`, pick(`hired${f}${st.coach}`, handoff), st.coach,
        pickDistractors(st.coach, [], coachesOfSeason(from), `hired${f}${st.coach}`), ageDifficulty(from, currentSeason, 3), nameAliases(st.coach));
    }
  }

  // ---- Defense Wins Championships -----------------------------------------
  const defCat = category('defense_wins', 'Defense Wins Championships', 'Sack artists, ball hawks and the stingiest defenses of each season.');
  const defDefs = [
    { col: 'def_sacks', gap: SACK_LEAD, base: 2, clues: (who: string, v: string, s: number) => [`This ${who} led the NFL with ${v} sacks in ${s}.`, `Quarterbacks saw far too much of this ${who} in ${s}: ${v} sacks, the most in the NFL.`] },
    { col: 'def_interceptions', gap: PICK_LEAD, base: 3, clues: (who: string, _: string, s: number) => [`This ${who} led the NFL in interceptions in ${s}.`, `This ${who} was the league's top ball hawk in ${s}: nobody picked off more passes.`] },
    { col: 'def_fumbles_forced', gap: COUNT_LEAD, base: 4, clues: (who: string, _: string, s: number) => [`This ${who} led the NFL in forced fumbles in ${s}.`, `Ball carriers beware: nobody in the NFL punched out more fumbles in ${s} than this ${who}.`] },
  ];
  for (const [s, rows] of statsBySeason) {
    if (!rows.length || s > lastComplete) continue;
    for (const d of defDefs) {
      const top = leaders(rows.filter((r) => r.player_display_name && r.position), (r) => num(r[d.col]), d.gap);
      if (!top) continue;
      const leader = top[0].player_display_name;
      if (shortRival(top, d.col, s)) continue;
      // Half a sack either way is common between this source and the record book.
      const v = roughSacks(num(top[0][d.col]));
      const what = d.col === 'def_sacks' ? 'sacks' : d.col === 'def_interceptions' ? 'interceptions' : 'forced fumbles';
      const who = whoTag(top[0], s, d.col === 'def_sacks');
      add(defCat, `deflead_${s}_${d.col}`, isShort(top[0], s) ? `This ${who} led the NFL in ${what} in ${s}.` : pick(`def${s}${d.col}`, d.clues(who, v, s)), leader,
        pickDistractors(leader, top.slice(1, 8).map((r) => r.player_display_name), [], `def${s}${d.col}`), ageDifficulty(s, lastComplete, d.base), nameAliases(leader));
    }
    // The stingiest defense: fewest points allowed.
    const allowed = new Map<string, number>();
    for (const g of regGames.filter((g) => num(g.season) === s)) {
      allowed.set(g.home_team, (allowed.get(g.home_team) ?? 0) + num(g.away_score));
      allowed.set(g.away_team, (allowed.get(g.away_team) ?? 0) + num(g.home_score));
    }
    const stingy = [...allowed.entries()].sort((a, b) => a[1] - b[1]);
    if (stingy.length > 8 && stingy[0][1] < stingy[1][1]) {
      const [code, pts] = stingy[0];
      const team = teamName(code, s), coach = coachOfSeason(s, code), fate = playoffFate(s, code);
      add(defCat, `stingy_${s}`, pick(`stingy${s}`, [
        `This team's defense allowed just ${pts} points in ${s}, the fewest in the NFL${fate ? `, ${fate.replace(/^(and|but) /, (m) => (m === 'and ' ? 'and it ' : 'but it '))}` : ''}.`,
        `No defense was stingier in ${s} than this team's, which gave up only ${pts} points all season${coach ? ` under ${coach}` : ''}.`,
      ]), team, pickDistractors(team, stingy.slice(1, 8).map(([c]) => teamName(c, s)), [], `stingy${s}`), ageDifficulty(s, lastComplete, 2), teamAliases(team));
    }
  }

  // ---- Rookie Report -------------------------------------------------------
  const rookieCat = category('rookie_report', 'Rookie Report', 'First-year players who made a splash right away.');
  const rookieDefs: { col: string; min: number; line: (r: Row) => string }[] = [
    { col: 'passing_yards', min: 2200, line: (r) => `threw for ${roughYards(num(r.passing_yards))} yards and ${num(r.passing_tds)} touchdowns` },
    { col: 'rushing_yards', min: 800, line: (r) => `ran for ${roughYards(num(r.rushing_yards))} yards and ${num(r.rushing_tds)} touchdowns` },
    { col: 'receiving_yards', min: 800, line: (r) => `caught ${num(r.receptions)} passes for ${roughYards(num(r.receiving_yards))} yards` },
    { col: 'def_sacks', min: 8, line: (r) => `racked up ${roughSacks(num(r.def_sacks))} sacks` },
    { col: 'def_interceptions', min: 5, line: (r) => `picked off ${num(r.def_interceptions)} passes` },
  ];
  const rookieLines: { y: number; d: Row; r: Row; def: (typeof rookieDefs)[number] }[] = [];
  for (let y = 1999; y <= lastComplete; y++) {
    const byId = new Map((statsBySeason.get(y) ?? []).map((r) => [r.player_id, r]));
    const rookies = picksBy(y).filter((d) => d.gsis_id && byId.has(d.gsis_id)).map((d) => ({ d, r: byId.get(d.gsis_id)! })).filter((x) => !isShort(x.r, y));
    for (const def of rookieDefs) {
      rookies.filter((x) => num(x.r[def.col]) >= def.min).sort((a, b) => num(b.r[def.col]) - num(a.r[def.col])).slice(0, 2)
        .forEach((x) => rookieLines.push({ y, ...x, def }));
    }
  }
  for (const { y, d, r, def } of rookieLines) {
    const player = d.pfr_player_name;
    const slot = draftSlot(num(d.round), num(d.pick));
    const from = d.college ? ` out of ${d.college}` : '';
    const peers = rookieLines.filter((x) => x.d !== d && posGroup(x.d.position) === posGroup(d.position) && Math.abs(x.y - y) <= 4).map((x) => x.d.pfr_player_name);
    const classmates = picksBy(y).filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && num(x.round) <= 3).map((x) => x.pfr_player_name);
    add(rookieCat, `rookie_${y}_${def.col}_${d.pfr_player_id || player}`, pick(`rookie${y}${player}`, [
      `${cap(slot)}${from}, this ${whoTag(r, y, def.col === 'def_sacks')} ${def.line(r)} as a rookie in ${y}.`,
      `As a rookie in ${y}, this ${whoTag(r, y, def.col === 'def_sacks')} ${def.line(r)}. He had been ${slot}${from}.`,
    ]), player, pickDistractors(player, [...new Set(peers)].slice(0, 4), classmates, `rookie${y}${player}`), ageDifficulty(y, lastComplete, 2), nameAliases(player));
  }

  // ---- Fantasy Studs -------------------------------------------------------
  const fantasyCat = category('fantasy_studs', 'Fantasy Studs', 'The players who won fantasy football leagues, season by season.');
  const rawFantasyLine = (r: Row) => {
    const n = (k: string) => num(r[k]) || 0;
    if (r.position === 'QB') return `${roughYards(n('passing_yards'))} passing yards and ${n('passing_tds') + n('rushing_tds') + n('receiving_tds')} total touchdowns`;
    if (r.position === 'RB') return `${roughYards(n('rushing_yards') + n('receiving_yards'))} yards from scrimmage and ${n('rushing_tds') + n('receiving_tds')} touchdowns`;
    return `${n('receptions')} catches for ${roughYards(n('receiving_yards'))} yards and ${n('receiving_tds')} touchdown catches`;
  };
  // Early in a season a line can have no touchdowns yet: "4 catches for about 40 yards".
  const fantasyLine = (r: Row) => rawFantasyLine(r).replace(/ and 0 (total )?touchdown(s| catches)$/, '').replace(/ 1 (total )?touchdown(s| catches)$/, (_all: string, t = '', what: string) => ` 1 ${t}touchdown${what === 's' ? '' : ' catch'}`).replace(/^1 catches/,'1 catch');
  const posPlural: Record<string, string> = { QB: 'quarterbacks', RB: 'running backs', WR: 'receivers', TE: 'tight ends' };
  for (const [s, rows] of statsBySeason) {
    if (!rows.length || s > lastComplete) continue;
    for (const pos of ['QB', 'RB', 'WR', 'TE']) {
      const ranked = rows.filter((r) => r.position === pos && num(r.fantasy_points_ppr) > 0).sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr));
      if (ranked.length < 8 || num(ranked[0].fantasy_points_ppr) - num(ranked[1].fantasy_points_ppr) < 1) continue;
      const names = ranked.slice(0, 10).map((r) => r.player_display_name);
      const [first, second] = ranked;
      // Leagues score catches (and passing touchdowns) differently, so a rank is only told without its rules
      // when every common way of scoring gives it by five points or more; else the clue says "in PPR scoring".
      const forms: ((r: Row) => number)[] = [(r) => num(r.fantasy_points), (r) => (num(r.fantasy_points) + num(r.fantasy_points_ppr)) / 2, (r) => num(r.fantasy_points_ppr),
        ...(pos === 'QB' ? [(r: Row) => num(r.fantasy_points) + 2 * num(r.passing_tds)] : [])];
      const always = (who: Row, rank: number) => forms.every((f) => {
        const order = rows.filter((r) => r.position === pos).map((r) => ({ r, v: f(r) })).sort((a, b) => b.v - a.v);
        return order[rank].r === who && order[rank].v - order[rank + 1].v >= 5 && (!rank || order[0].r === first && order[0].v - order[1].v >= 5);
      });
      const clear = (rank: number) => num(ranked[rank].fantasy_points_ppr) - num(ranked[rank + 1].fantasy_points_ppr) >= 5;
      const top1 = always(first, 0), top2 = always(second, 1);
      // A team whose stats are missing a game: its player's line is not quoted, and a rival of his
      // within one big game (40 points) of the top might really be ahead.
      const pts = (r: Row) => num(r.fantasy_points_ppr);
      const closeShort = (of: Row, from: number) => ranked.slice(from, from + 4).some((r) => isShort(r, s) && pts(of) - pts(r) <= 40);
      if (!closeShort(first, 1) && (top1 || (pos !== 'QB' && clear(0)))) add(fantasyCat, `fantasy_${s}_${pos}_1`, isShort(first, s)
        ? `Fantasy managers who drafted this ${whoTag(first, s)} in ${s} cashed in: nobody at his position scored more${top1 ? '' : ' in PPR scoring'}.`
        : pick(`fan${s}${pos}`, [
        `Fantasy managers who drafted this ${whoTag(first, s)} in ${s} cashed in: nobody at his position scored more${top1 ? '' : ' in PPR scoring'}, thanks to ${fantasyLine(first)}.`,
        `The No. 1 fantasy ${posWord(pos)} of ${s}${top1 ? '' : ' in PPR scoring'} ${whoTag(first, s) === posWord(pos) ? '' : `played for the ${whoTag(first, s).slice(0, -posWord(pos).length - 1)} and `}put up ${fantasyLine(first)}.`,
      ]), first.player_display_name, pickDistractors(first.player_display_name, names.slice(1, 8), [], `fan${s}${pos}`),
        ageDifficulty(s, lastComplete, pos === 'TE' ? 2 : 1), nameAliases(first.player_display_name));
      if (num(second.fantasy_points_ppr) - num(ranked[2].fantasy_points_ppr) >= 1 && !isShort(first, s) && !isShort(second, s) && !closeShort(second, 2) && (top2 || (pos !== 'QB' && clear(0) && clear(1)))) add(fantasyCat, `fantasy_${s}_${pos}_2`,
        `Only ${first.player_display_name} scored more fantasy points${top2 ? '' : ' in PPR scoring'} at the position in ${s} than this ${whoTag(second, s)}. His line: ${fantasyLine(second)}.`,
        second.player_display_name, pickDistractors(second.player_display_name, names.filter((n) => n !== second.player_display_name).slice(1, 8), [], `fan2${s}${pos}`),
        ageDifficulty(s, lastComplete, pos === 'TE' ? 3 : 2), nameAliases(second.player_display_name));
    }
  }

  // ---- Suitcase Club -------------------------------------------------------
  const suitCat = category('suitcase_club', 'Suitcase Club', 'Well-traveled players, and the strange uniforms stars finished in.');
  // (a) Journeymen: five or more teams, from each season's stats since 1999.
  const travels = new Map<string, { id: string; name: string; pos: string; stops: { s: number; team: string }[]; pts: number }>();
  for (const [s, rows] of statsBySeason) {
    if (s > lastComplete) continue;
    for (const r of rows) {
      const code = r.recent_team;
      if (!code || !r.player_id) continue;
      let team = '';
      try { team = nickname(teamName(code, s)); } catch { continue; }
      if (team === 'Football Team' || team === 'Redskins') team = 'Washington';
      const t = travels.get(r.player_id) ?? { id: r.player_id, name: r.player_display_name, pos: r.position, stops: [], pts: 0 };
      t.stops.push({ s, team });
      t.pts += num(r.fantasy_points_ppr) || 0;
      travels.set(r.player_id, t);
    }
  }
  const journeymen = [...travels.values()]
    .map((t) => ({ ...t, teams: [...new Set(t.stops.sort((a, b) => a.s - b.s).map((x) => x.team))] }))
    .filter((t) => t.teams.length >= 5 && t.pts >= 1000 && ['QB', 'RB', 'WR', 'TE'].includes(t.pos));
  for (const t of journeymen) {
    // A career that began before 1999, where the stats start, would lose its first stops.
    const d = draft.find((x) => x.gsis_id === t.id);
    const y1 = d ? num(d.season) : t.stops[0].s, y2 = t.stops[t.stops.length - 1].s;
    if (y1 < 1999 || (!d && pastRosters.some((rows, i) => ROSTER_FROM + i < y1 && rows.some((r) => r.gsis_id === t.id)))) continue;
    const list = joinAnd(t.teams.map((n) => (n === 'Washington' ? n : `the ${n}`)));
    const playing = rosterNow.has(t.id);
    const peers = journeymen.filter((x) => x !== t && x.pos === t.pos).map((x) => x.name);
    add(suitCat, `suitcase_${t.name}_${y1}`, pick(`suit${t.name}`, [
      playing ? `This ${posWord(t.pos)} keeps a bag packed: since he came into the league in ${y1}, his stops have included ${list}.`
        : `This ${posWord(t.pos)} kept a bag packed: between ${y1} and ${y2}, his stops included ${list}.`,
      playing ? cap(`${list} have all had this well-traveled ${posWord(t.pos)} on the roster since ${y1}.`)
        : cap(`${list} all had this well-traveled ${posWord(t.pos)} on the roster between ${y1} and ${y2}.`),
    ]), t.name, pickDistractors(t.name, shuffle(peers, `suit${t.name}`).slice(0, 7), [], `suit${t.name}`), 3, nameAliases(t.name));
  }
  const codesIn = new Map<number, string[]>();
  for (const g of regGames) codesIn.set(num(g.season), [...new Set([...(codesIn.get(num(g.season)) ?? []), g.home_team, g.away_team])]);
  // (a2) The same surprise the other way round, for the greats: the uniform is in the clue and the star
  // is the answer (Favre as a Viking, Rice as a Seahawk). He played for that team: he has a stat there,
  // or before 1999, it is the team of his last game.
  const seasonsAway = new Map<string, { s: number; code: string }[]>();
  for (const k of playedIn) {
    const [id, s, code] = k.split('|');
    seasonsAway.set(id, [...(seasonsAway.get(id) ?? []), { s: Number(s), code }]);
  }
  /** "the Rams", or what stayed the same when the name changed during his stay: "Washington", "Oilers and Titans". */
  const homeNames = (key: string, worn: string[]) => (worn.length === 1 ? worn[0] : key === 'Washington' ? 'Washington' : joinAnd(worn));
  const greats = notable.filter((d) => d.gsis_id && seasonsWith.has(d.gsis_id) && posGroup(d.position) !== 'OL' && (d.hof === 'TRUE' || num(d.probowls) >= 5)
    && (grader.fameOf(d.pfr_player_name, { team: nickname(teamName(d.team, num(d.season))) }) ?? 3) <= 1);
  for (const d of greats) {
    const ranked = [...seasonsWith.get(d.gsis_id)!.entries()].sort((a, b) => b[1].n - a[1].n);
    const [homeKey, home] = ranked[0];
    if (home.n < 6 || (ranked[1] && ranked[1][1].n > home.n - 4)) continue;
    const to = num(d.to);
    const lastRows = to >= ROSTER_FROM && to < 1999 ? [...new Set(pastRosters[to - ROSTER_FROM].filter((r) => r.gsis_id === d.gsis_id && r.team).map((r) => r.team))] : [];
    const away = [...(seasonsAway.get(d.gsis_id) ?? []), ...(lastRows.length === 1 ? [{ s: to, code: lastRows[0] }] : [])]
      .map(({ s, code }) => ({ s, team: teamName(codesIn.get(s)?.find((c) => franchise(c) === franchise(code)) ?? code, s) }))
      .filter((x) => franchiseOfName(x.team) !== homeKey).sort((a, b) => b.s - a.s);
    if (!away.length) continue;
    const other = nickname(away[0].team), years = away.filter((x) => nickname(x.team) === other).map((x) => x.s).reverse();
    // Five seasons as a Chief is no surprise (Marcus Allen); before 1999 only the rosters can count them.
    if (Math.max(years.length, seasonsWith.get(d.gsis_id)!.get(franchiseOfName(away[0].team))?.n ?? 0) > 3) continue;
    // Every season he wore it: the rosters know the ones before 1999, where the stats start.
    const wornYears = [...new Set([...years, ...[...rosterSeen].filter((k) => k.startsWith(`${d.gsis_id}|`) && k.endsWith(`|${franchiseOfName(away[0].team)}`)).map((k) => Number(k.split('|')[1])).filter((s) => s < 1999)])].sort((a, b) => a - b);
    const when = joinAnd(wornYears.map(String));
    const player = d.pfr_player_name, pos = posWord(d.position);
    const label = d.hof === 'TRUE' ? `Hall of Fame ${pos}` : `${proBowlTag(d)} ${pos}`;
    const names = homeNames(homeKey, [...home.worn.keys()]);
    const wore = other === 'Football Team' ? 'Washington' : other;
    add(suitCat, `wrongshirt_${d.pfr_player_id || player}`, pick(`wrongshirt${player}`, [
      `It is easy to forget, but this ${label}, a longtime ${names} star, wore ${wore} colors in ${when}.`,
      `Fans picture this ${label} in a ${names} uniform. In ${when} he was wearing ${wore} colors instead.`,
      `This ${label} is remembered with ${names === 'Washington' ? names : `the ${names}`}, but in ${when} you had to look for him on the ${wore === 'Washington' ? 'Washington' : wore} roster.`,
    ]), player, pickDistractors(player, shuffle(greats.filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - num(d.season)) <= 10).map((x) => x.pfr_player_name), `ws${player}`), [], `wrongshirt${player}`), 2, nameAliases(player));
  }
  // (b) Strange uniforms: a longtime star's final season, spent somewhere else.
  // The year is the last season he played a game, and the team the one he played it for. A roster alone
  // proves neither: Ronnie Lott (Chiefs, 1995) and Kyle Long (Chiefs, 2021) signed and never played.
  const stillActive = new Set(rosters.map((r) => r.gsis_id));
  for (const d of notable) {
    const m = d.gsis_id ? seasonsWith.get(d.gsis_id) : undefined;
    const lastS = num(d.to);
    if (!m || !lastS || lastS < ROSTER_FROM || lastS >= lastComplete || stillActive.has(d.gsis_id)) continue;
    // "2-time Pro Bowl running back Joe Morris finished with this team" is a question nobody can answer.
    if (d.hof !== 'TRUE' && num(d.probowls) < (posGroup(d.position) === 'OL' ? 5 : 4)) continue;
    // Season stats name the team he last played for (1999 on, and not for most linemen). Without them,
    // that season's roster does, when it lists him with one team only.
    const statCode = statsBySeason.get(lastS)?.find((r) => r.player_id === d.gsis_id)?.recent_team;
    const listed = [...new Set(pastRosters[lastS - ROSTER_FROM].filter((r) => r.gsis_id === d.gsis_id && r.team).map((r) => r.team))];
    // Stats call a moved team by today's code in every season; the game rows know what it was then.
    const code = statCode ? codesIn.get(lastS)?.find((c) => franchise(c) === franchise(statCode)) ?? statCode : listed.length === 1 ? listed[0] : '';
    if (!code) continue;
    const finalTeam = teamName(code, lastS);
    const ranked = [...m.entries()].sort((a, b) => b[1].n - a[1].n);
    const [homeKey, home] = ranked[0];
    const seasons = home.n;
    if (seasons < 7 || franchiseOfName(finalTeam) === homeKey || (ranked[1] && ranked[1][1].n >= seasons - 2)) continue;
    const spent = m.get(franchiseOfName(finalTeam))?.n ?? 0;
    if (spent < 1 || spent > 2) continue; // a short last stop is the surprise, and the rosters must know of it
    // "The Rams", or what stayed the same when the name changed during his stay ("Washington", "the Oilers and Titans").
    const worn = [...home.worn.keys()];
    const homeName = homeNames(homeKey, worn);
    const theHome = homeName === 'Washington' ? homeName : `the ${homeName}`;
    // The count is only said when the rosters cover his whole career, give or take a season out of the game.
    const covered = new Set([...rosterSeen].filter((k) => k.startsWith(`${d.gsis_id}|`)).map((k) => k.split('|')[1])).size >= lastS - num(d.season);
    const player = d.pfr_player_name, pos = posWord(d.position);
    const label = d.hof === 'TRUE' ? `Hall of Fame ${pos}` : `${proBowlTag(d)} ${pos}`;
    // "After nine seasons with the Chiefs, he finished with the Jaguars" hides a year as a Bronco in between.
    const stopsBetween = [...m.keys()].filter((k) => k !== homeKey && k !== franchiseOfName(finalTeam)).length;
    const between = stopsBetween ? `, and ${stopsBetween === 1 ? 'a stop' : 'stops'} elsewhere` : '';
    add(suitCat, `laststop_${d.pfr_player_id || player}`, pick(`laststop${player}`, covered ? [
      `After ${seasons} seasons with ${theHome}${between}, ${label} ${player} played his final season, ${lastS}, in this team's uniform.`,
      `Trivia for the die-hards: ${label} ${player}, a ${homeName} mainstay for ${seasons} seasons, finished his career in ${lastS} with this team.`,
    ] : [
      `After making his name with ${theHome}${between}, ${label} ${player} played his final season, ${lastS}, in this team's uniform.`,
      `Trivia for the die-hards: ${label} ${player}, a longtime ${homeName} mainstay, finished his career in ${lastS} with this team.`,
    ]), finalTeam, pickDistractors(finalTeam, [], lastS >= 1999 ? teamsInSeason(lastS, games) : teamsByYear(lastS), `laststop${player}`), 3, teamAliases(finalTeam));
  }

  // ---- Common Thread -------------------------------------------------------
  const threadCat = category('common_thread', 'Common Thread', 'Three stars with one thing in common.');
  const starValue = (d: Row) => (num(d.w_av) || 0) + (d.hof === 'TRUE' ? 40 : 0);
  const trioNames = (t: Row[]) => `${t[0].pfr_player_name}, ${t[1].pfr_player_name} and ${t[2].pfr_player_name}`;
  // Same school.
  const bySchool = new Map<string, Row[]>();
  for (const d of notable) if (d.college) bySchool.set(d.college, [...(bySchool.get(d.college) ?? []), d]);
  for (const [school, list] of bySchool) {
    const best = [...list].sort((a, b) => starValue(b) - starValue(a));
    for (let i = 0; i + 2 < best.length && i < 9; i += 3) {
      const trio = best.slice(i, i + 3);
      add(threadCat, `thread_school_${school}_${i}`, pick(`ths${school}${i}`, [
        `${trioNames(trio)} all played their college ball at this school.`,
        `The common thread for ${trioNames(trio)} is this school, where each of them starred before the NFL.`,
      ]), school, pickDistractors(school, [], allColleges, `ths${school}${i}`), 2 + i / 3, [school]);
    }
  }
  // Drafted by the same team within a few years.
  const byDraftTeam = new Map<string, Row[]>();
  for (const d of notable) byDraftTeam.set(franchise(d.team), [...(byDraftTeam.get(franchise(d.team)) ?? []), d]);
  for (const [f, list] of byDraftTeam) {
    const inOrder = [...list].filter((d) => starValue(d) >= 45).sort((a, b) => num(a.season) - num(b.season));
    let made = 0;
    for (let i = 0; i + 2 < inOrder.length && made < 5; i += 3) {
      const trio = inOrder.slice(i, i + 3);
      if (num(trio[2].season) - num(trio[0].season) > 8) { i -= 2; continue; }
      let team = '';
      try { team = teamName(trio[2].team, num(trio[2].season)); } catch { continue; }
      if (trio.some((d) => teamName(d.team, num(d.season)) !== team)) continue; // the team changed its name in between
      const text = trio.map((d) => `${d.pfr_player_name} in ${d.season}`);
      add(threadCat, `thread_team_${f}_${trio[0].pfr_player_id}`, pick(`tht${f}${i}`, [
        `This team's draft room hit on ${text[0]}, ${text[1]} and ${text[2]}.`,
        `${trioNames(trio)} were all drafted by this team${trio[0].season === trio[2].season ? ` in ${trio[0].season}` : `, between ${trio[0].season} and ${trio[2].season}`}.`,
      ]), team, pickDistractors(team, [], teamsByYear(num(trio[2].season)), `tht${f}${i}`), ageDifficulty(num(trio[2].season), latestDraft, 2), teamAliases(team));
      made++;
    }
  }
  // The same first round.
  for (let y = 1980; y <= latestDraft - 4; y++) {
    const firsts = picksBy(y).filter((d) => num(d.round) === 1 && starValue(d) >= 60).sort((a, b) => starValue(b) - starValue(a)).slice(0, 3);
    if (firsts.length < 3) continue;
    const years = [1, -1, 2, -2, 3, -3, 4].map((k) => String(y + k));
    add(threadCat, `thread_class_${y}`, pick(`thc${y}`, [
      `${trioNames(firsts)} were all first-round picks in this year's draft.`,
      `One first round produced ${trioNames(firsts)}. It was the draft of this year.`,
    ]), String(y), pickDistractors(String(y), years, [], `thc${y}`), 4);
  }

  // ---- Frozen Tundra -------------------------------------------------------
  const coldCat = category('frozen_tundra', 'Frozen Tundra', 'The coldest games of the last 25 years.');
  /** Who won the game behind each clue, and how much the game is worth keeping. */
  const coldWinner = new Map<string, { team: string; worth: number }>();
  const deepCold = new Set<string>();
  const COLD_TOWNS = new Set(['GB', 'CHI', 'BUF', 'NE', 'KC', 'CLE', 'PIT', 'DEN', 'MIN', 'CIN', 'NYG', 'NYJ', 'PHI', 'BAL', 'WAS', 'IND', 'DET', 'SEA', 'TEN']);
  for (const g of played.filter((g) => !isNaN(num(g.temp)) && num(g.temp) <= 20 && (g.roof === 'outdoors' || g.roof === 'open') && g.home_score !== g.away_score)) {
    const s = num(g.season), t = num(g.temp);
    const cold = t < 0 ? `${-t} below zero` : t === 0 ? 'zero degrees' : t === 1 ? '1 degree' : `${t} degrees`;
    const coldAdj = t < 0 ? `${-t}-below-zero` : t === 0 ? 'zero-degree' : `${t}-degree`;
    const homeWon = num(g.home_score) > num(g.away_score);
    const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
    const winner = name(g, w), loser = name(g, l);
    const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
    const qb = ranTheShow(g, w);
    const when = g.game_type === 'REG' ? `Week ${num(g.week)} of ${s}` : theRound(g);
    const chilly = [...new Set(games.filter((x) => num(x.season) === s).map((x) => x.home_team))].filter((c) => COLD_TOWNS.has(c)).map((c) => teamName(c, s)).filter((n) => n !== loser);
    const big = g.game_type !== 'REG';
    // The clue names the losing quarterback: the winner's would give the team away.
    const beaten = `${ranTheShow(g, l) ? `${g[`${l}_qb_name`]} and ` : ''}the ${nickname(loser)}`;
    const before = coldCat.entries.length;
    add(coldCat, `cold_${g.game_id}`, pick(`cold${g.game_id}`, [
      `It was ${cold} at kickoff when this team beat ${beaten} ${hi}-${lo} ${homeWon ? 'at home' : 'on the road'} in ${when}.`,
      `In ${when}, this team won a ${coldAdj} deep freeze, beating ${beaten} ${hi}-${lo} ${homeWon ? 'at home' : 'on the road'}.`,
    ]), winner, pickDistractors(winner, [], chilly.concat(teamsInSeason(s, games).filter((n) => n !== loser)), `cold${g.game_id}`), ageDifficulty(s, currentSeason, big ? 1 : 3), teamAliases(winner));
    if (qb && (big || t <= 10)) {
      const qbs = [...new Set(regGames.filter((x) => num(x.season) === s).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
      // And not his team: the stadium is only named when he was the visitor.
      const where = homeWon ? ' in front of his home fans' : g.stadium ? ` at ${theStadium(g.stadium)}` : '';
      add(coldCat, `coldqb_${g.game_id}`, pick(`coldqb${g.game_id}`, [
        `He kept his hands warm: in ${coldAdj} cold, this quarterback beat ${beaten} ${hi}-${lo}${where} in ${when}.`,
        `This quarterback could see his breath in ${when}: it was ${cold} when he beat ${beaten} ${hi}-${lo}${where}.`,
        `In ${when}, this quarterback beat ${beaten} ${hi}-${lo}${where}. It was ${cold} at kickoff.`,
      ]), qb, pickDistractors(qb, [], qbs.filter((q) => q !== g[`${l}_qb_name`]), `coldq${g.game_id}`), ageDifficulty(s, currentSeason, big ? 2 : 3), nameAliases(qb));
    }
    // Deep cuts: the quarterback on the losing side of an older, very cold game.
    const loseQb = g[`${l}_qb_name`];
    if (loseQb && s <= currentSeason - 4 && deepCold.size < 40 && parseInt(hashId(g.game_id).slice(-2), 16) % 3 === 0) {
      const qbs = [...new Set(regGames.filter((x) => num(x.season) === s).flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(Boolean))];
      const key = `deep_cold_${g.game_id}_${s}`;
      const clue = `In ${when}, it was ${cold} when this quarterback started for the losing side against the ${winner}, ${hi}-${lo}.`;
      if (grader.grade({ categoryId: coldCat.id, key, clue, answer: loseQb, base: 5 }).level === 5) {
        const n = coldCat.entries.length;
        add(coldCat, key, clue, loseQb, pickDistractors(loseQb, [], qbs.filter((q) => q !== qb), key), 5, nameAliases(loseQb), 'person');
        for (const e of coldCat.entries.slice(n)) deepCold.add(e.id);
      }
    }
    for (const e of coldCat.entries.slice(before)) coldWinner.set(e.id, { team: franchise(g[`${w}_team`]), worth: (big ? 100 : 0) + (s - 1999) - t / 2 });
  }
  // Green Bay wins in the cold every winter: no team may be behind more than a tenth of the answers.
  for (;;) {
    const count = new Map<string, number>();
    for (const e of coldCat.entries) count.set(coldWinner.get(e.id)!.team, (count.get(coldWinner.get(e.id)!.team) ?? 0) + 1);
    const [team, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n < 5 || n < coldCat.entries.length * 0.1) break;
    const least = coldCat.entries.filter((e) => coldWinner.get(e.id)!.team === team).reduce((a, b) => (coldWinner.get(b.id)!.worth < coldWinner.get(a.id)!.worth ? b : a));
    coldCat.entries.splice(coldCat.entries.indexOf(least), 1);
  }

  // ---- Show Me the Money ---------------------------------------------------
  const moneyCat = category('show_me_the_money', 'Show Me the Money', 'The biggest contracts in the game, and who signed them.');
  const OTC_POSITIONS: Record<string, string> = {
    QB: 'quarterback', RB: 'running back', FB: 'fullback', WR: 'receiver', TE: 'tight end', LT: 'tackle', RT: 'tackle', LG: 'guard', RG: 'guard', C: 'center',
    ED: 'edge rusher', IDL: 'defensive tackle', LB: 'linebacker', CB: 'cornerback', S: 'safety', K: 'kicker', P: 'punter',
  };
  // The file used to give money in dollars ("275000000") and now gives it in millions ("275", "146.51").
  // Both are read: no contract is worth 100,000 million dollars, so the biggest number in the file says which it is.
  const moneyUnit = contracts.reduce((most, c) => Math.max(most, num(c.value) || 0), 0) < 100_000 ? 1e6 : 1;
  const dollars = (v: string) => (num(v) || 0) * moneyUnit;
  // With the change of units, the guaranteed figure became the money fully guaranteed at signing
  // (Joe Burrow, 2023: $146.5 million of $275 million), no longer the larger total people quote. The clue says so.
  const sureWord = moneyUnit === 1e6 ? 'guaranteed at signing' : 'guaranteed';
  const millions = (v: number) => `$${(Math.round(v / 1e5) / 10).toString().replace(/\.0$/, '')} million`;
  // Over the Cap began in 2013. Its older deals were filled in later, often as new money only, and differ from
  // what was reported (Tom Brady's 2005 deal: 4 years and $48 million there, 6 and $60 million in the papers).
  const MONEY_FROM = 2013;
  // The same deal listed under two teams means the player was moved: which team signed it isn't clear, so skip it.
  const dealTeams = new Map<string, Set<string>>();
  const dealKey = (c: Row) => `${c.otc_id || c.player}|${c.year_signed}|${c.value}`;
  for (const c of contracts) dealTeams.set(dealKey(c), (dealTeams.get(dealKey(c)) ?? new Set<string>()).add(c.team));
  const deals = contracts.filter((c) => c.player && c.team && !c.team.includes('/') && dealTeams.get(dealKey(c))!.size === 1 && OTC_POSITIONS[c.position] && num(c.years) >= 2 && dollars(c.value) >= 30e6 && num(c.year_signed) >= MONEY_FROM);
  const dealTeam = (c: Row) => (c.team === 'Commanders' ? nickname(teamName('WAS', num(c.year_signed))) : c.team);
  const topDeals: Row[] = [];
  for (const y of [...new Set(deals.map((c) => num(c.year_signed)))].sort()) {
    const seen = new Set<string>();
    for (const c of deals.filter((c) => num(c.year_signed) === y).sort((a, b) => dollars(b.value) - dollars(a.value))) {
      if (seen.has(c.player) || seen.size >= 10) continue;
      seen.add(c.player);
      topDeals.push(c);
    }
  }
  for (const c of topDeals) {
    const y = num(c.year_signed);
    // The roster of the year knows an end from a tackle (J.J. Watt and Calais Campbell are "interior" here).
    const listed = c.gsis_id ? listedPos.get(`${c.gsis_id}|${y}`) ?? listedPos.get(`${c.gsis_id}|${y - 1}`) : undefined;
    const pos = c.position === 'IDL' ? (listed && posGroup(listed) === 'DL' ? posWord(listed) : 'defensive lineman') : OTC_POSITIONS[c.position];
    const money = millions(dollars(c.value)), sure = dollars(c.guaranteed) >= 10e6 ? millions(dollars(c.guaranteed)) : '';
    const peers = topDeals.filter((x) => x.player !== c.player && x.position === c.position && Math.abs(num(x.year_signed) - y) <= 3).map((x) => x.player);
    const sameYear = topDeals.filter((x) => x.player !== c.player && num(x.year_signed) === y).map((x) => x.player);
    // The size of the deal is the fame of the deal: the record-setters are the cheap tiles.
    add(moneyCat, `deal_${c.otc_id || c.player}_${y}`, pick(`deal${c.player}${y}`, [
      `In ${y}, the ${dealTeam(c)} gave this ${pos} a ${num(c.years)}-year, ${money} contract${sure ? `, ${sure} of it ${sureWord}` : ''}.`,
      `Show him the money: this ${dealTeam(c)} ${pos} signed for ${money} over ${num(c.years)} years in ${y}.`,
    ]), c.player, pickDistractors(c.player, [...new Set(peers)].slice(0, 5), [...new Set(sameYear)], `deal${c.player}${y}`), dollars(c.value) >= 100e6 ? 2 : dollars(c.value) >= 60e6 ? 3 : 4, nameAliases(c.player));
  }

  // ---- Deep cuts for columns with too few level-5 clues ------------------------
  // These ask for details most fans forget: the losing starter of an old conference final, a
  // former stadium, the team that drafted a player better known elsewhere. Each is kept only
  // when the usual grader calls it level 5; easy clues keep their own levels.
  {
    type Deep = { key: string; clue: string; answer: string; wrong: string[]; aliases?: string[]; kind?: string; hints?: string[]; fitsToo?: string[] };
    const deepCounts = new Map<string, number>();
    const deepUsed = new Map<string, Set<string>>();
    const LIMIT = 18;
    const full = (cat: Category) => (deepCounts.get(cat.id) ?? 0) >= LIMIT;
    const addDeep = (cat: Category, d: Deep, distinct = d.answer): boolean => {
      if (full(cat) || !d.answer || d.answer === 'NA' || /\bNA\b|undefined|NaN/.test(d.clue)) return false;
      const used = deepUsed.get(cat.id) ?? new Set<string>();
      if (used.has(distinct)) return false;
      const clue = fixArticles(cap(d.clue.replace(/\s{2,}/g, ' ')));
      const g = grader.grade({ categoryId: cat.id, key: d.key, clue, answer: d.answer, base: 5 });
      if (g.level !== 5) return false;
      const before = cat.entries.length;
      add(cat, d.key, clue, d.answer, pickDistractors(d.answer, [], d.wrong, d.key), 5, d.aliases ?? [d.answer], d.kind, d.fitsToo ?? []);
      if (cat.entries.length === before) return false;
      const e = cat.entries[before];
      if (e.distractors.length < 7) {
        cat.entries.pop();
        return false;
      }
      if (d.hints) e.hints = d.hints.map((h) => fixArticles(h));
      if (d.hints) e.clue = e.hints!.join(' ');
      used.add(distinct);
      deepUsed.set(cat.id, used);
      deepCounts.set(cat.id, (deepCounts.get(cat.id) ?? 0) + 1);
      return true;
    };
    const ok = (s: string | undefined): s is string => Boolean(s && s.trim() && s !== 'NA');
    const fame = (d: Row) => grader.fameOf(d.pfr_player_name, { team: nickname(teamName(d.team, num(d.season))), group: posGroup(d.position) as Group }) ?? 3;
    const draftId = (d: Row) => d.pfr_player_id || d.pfr_player_name;
    const personPeers = (d: Row) => draft
      .filter((x) => x !== d && posGroup(x.position) === posGroup(d.position) && Math.abs(num(x.season) - num(d.season)) <= 4 && (num(x.probowls) >= 1 || num(x.w_av) >= 30))
      .map((x) => x.pfr_player_name)
      .slice(0, 120);
    const deepPlayers = shuffle(draft.filter((d) => {
      if (!d.gsis_id || !d.pfr_player_name || !ok(d.college) || ['K', 'P', 'LS'].includes(d.position)) return false;
      if (posGroup(d.position) === 'OL') return false;
      return num(d.probowls) >= 1 && num(d.games) >= 50 && fame(d) >= 1.5;
    }), 'deep-players');

    // Conference championship games: who started at quarterback or coached the losing side.
    for (const g of shuffle(played.filter((x) => x.game_type === 'CON'), 'deep-con')) {
      const s = num(g.season);
      const homeWon = num(g.home_score) > num(g.away_score);
      const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
      const conf = conference(g.home_team, s);
      const winner = name(g, w), loser = name(g, l);
      const hi = num(g[`${w}_score`]), lo = num(g[`${l}_score`]);
      const seasonGames = played.filter((x) => num(x.season) === s);
      const qb = g[`${l}_qb_name`], coach = g[`${l}_coach`];
      if (s % 2 === 0 && ok(qb)) {
        const pool = [...new Set(seasonGames.flatMap((x) => [x.home_qb_name, x.away_qb_name]).filter(ok))];
        addDeep(conCat, { key: `deep_conqb_${g.game_id}_${s}`,
          clue: `This quarterback started for a losing team in the ${conf} Championship Game after the ${s} season, when the ${winner} won ${hi}-${lo}.`,
          answer: qb, aliases: nameAliases(qb), wrong: pool.filter((q) => q !== g[`${w}_qb_name`]), kind: 'person' });
      } else if (ok(coach)) {
        const pool = [...new Set(seasonGames.flatMap((x) => [x.home_coach, x.away_coach]).filter(ok))];
        addDeep(conCat, { key: `deep_concoach_${g.game_id}_${s}`,
          clue: `This head coach lost the ${conf} Championship Game after the ${s} season, when the ${winner} ended his team's year ${hi}-${lo}.`,
          answer: coach, aliases: nameAliases(coach), wrong: pool.filter((q) => q !== g[`${w}_coach`]), kind: 'person' });
      }
      if (full(conCat)) break;
    }
    // Fill any gap with exact scores, the hardest detail of a championship game.
    for (const g of shuffle(played.filter((x) => x.game_type === 'CON'), 'deep-con-score')) {
      if ((deepCounts.get(conCat.id) ?? 0) >= 12) break;
      const s = num(g.season);
      const homeWon = num(g.home_score) > num(g.away_score);
      const [w, l] = homeWon ? ['home', 'away'] as const : ['away', 'home'] as const;
      const conf = conference(g.home_team, s);
      const answer = `${num(g[`${w}_score`])}-${num(g[`${l}_score`])}`;
      addDeep(conCat, { key: `deep_conscore_${g.game_id}_${s}`,
        clue: `The ${name(g, w)} beat the ${name(g, l)} by this final score in the ${conf} Championship Game after the ${s} season.`,
        answer, wrong: ['24-17', '27-10', '21-7'], kind: 'score' }, answer + g.game_id);
    }

    if (seasonOn) {
      const cs = currentSeason;
      const sortedNow = played.filter((g) => num(g.season) === cs).sort((a, b) => a.gameday.localeCompare(b.gameday));
      const nowCoaches = new Map<string, string>();
      for (const g of sortedNow) for (const side of ['home', 'away']) {
        const c = g[`${side}_coach`];
        if (ok(c)) nowCoaches.set(g[`${side}_team`], c);
      }
      const coachCat = categories.get('head_coaches');
      const currentList = [...new Set(nowCoaches.values())];
      if (coachCat) {
        // An old game whose winning head coach is still coaching in the league: the clue names only the opponent.
        for (const [code, coach] of shuffle([...nowCoaches], 'deep-coaches')) {
          const earlier = played.filter((g) => num(g.season) >= currentSeason - 15 && num(g.season) <= lastComplete && g.game_type === 'REG' &&
            ((g.home_coach === coach && num(g.home_score) > num(g.away_score)) || (g.away_coach === coach && num(g.away_score) > num(g.home_score))));
          // Prefer a season with another franchise, which fans connect with him less.
          const elsewhere = earlier.filter((g) => franchise(g.home_coach === coach ? g.home_team : g.away_team) !== franchise(code));
          const candidates = shuffle(elsewhere.length ? elsewhere : earlier, 'deep-coach-' + coach);
          for (const g of candidates.slice(0, 8)) {
            const w = g.home_coach === coach ? 'home' : 'away', l = w === 'home' ? 'away' : 'home';
            const s = num(g.season);
            if (addDeep(coachCat, { key: `deep_coach_${cs}_${coach}`,
              clue: `${regularSeasonOver ? `This man finished the ${cs} regular season as an NFL head coach` : `This man is an NFL head coach in ${cs}`}. In Week ${num(g.week)} of ${s}, he coached the team that beat the ${name(g, l)} ${num(g[`${w}_score`])}-${num(g[`${l}_score`])}.`,
              answer: coach, aliases: nameAliases(coach), wrong: currentList, kind: 'person' })) break;
          }
          if (full(coachCat)) break;
        }
        // First-time coaches have no earlier win: ask about a single game of this season.
        for (const [code, coach] of shuffle([...nowCoaches], 'deep-coaches-now')) {
          if ((deepCounts.get(coachCat.id) ?? 0) >= 12) break;
          const g = sortedNow.find((x) => x.game_type === 'REG' &&
            ((x.home_team === code && x.home_coach === coach) || (x.away_team === code && x.away_coach === coach)));
          if (!g) continue;
          const side = g.home_team === code ? 'home' : 'away', other = side === 'home' ? 'away' : 'home';
          const us = num(g[`${side}_score`]), them = num(g[`${other}_score`]);
          const result = us > them ? `beat the ${name(g, other)} ${us}-${them}` : us < them ? `lost ${them}-${us} to the ${name(g, other)}` : `tied the ${name(g, other)} ${us}-${them}`;
          addDeep(coachCat, { key: `deep_coachnow_${cs}_${coach}`,
            clue: `In Week ${num(g.week)} of ${cs}, this head coach's team ${result}. He leads the same team now, and his opponent's head coach that day was ${g[`${other}_coach`]}.`,
            answer: coach, aliases: nameAliases(coach), wrong: currentList.filter((c) => c !== g[`${other}_coach`]), kind: 'person' });
        }
      }

      // Former home stadiums: where a team played in an earlier season.
      const stadiumCat = categories.get('stadiums');
      if (stadiumCat) {
        const homes = new Map<string, Row[]>();
        for (const g of regGames) {
          const s = num(g.season);
          if (s >= cs - 1 || s < cs - 25 || g.location !== 'Home' || !ok(g.stadium)) continue;
          const k = `${s}|${g.home_team}`;
          homes.set(k, [...(homes.get(k) ?? []), g]);
        }
        for (const [k, list] of shuffle([...homes], 'deep-stadiums')) {
          if (full(stadiumCat)) break;
          const [year, code] = k.split('|'), s = Number(year);
          const names = mostCommon(list.map((g) => g.stadium));
          if (!names.length || names[0][1] < 6) continue;
          const stadium = names[0][0];
          // A generic name fits several buildings and makes a poor answer.
          if (stadium === 'The Coliseum') continue;
          // The clue names the team, so "Cleveland Browns Stadium" or "Giants Stadium" would answer itself.
          if (stadium.split(' ').includes(nickname(teamName(code, s)))) continue;
          const row = list.find((g) => g.stadium === stadium)!;
          // Only where the name or the building has since changed: that's what makes it a deep cut.
          const todayHomes = played.filter((g) => num(g.season) === cs && g.location === 'Home' && franchise(g.home_team) === franchise(code));
          // "GEHA Field at Arrowhead Stadium" is still Arrowhead to every fan.
          if (!todayHomes.length || todayHomes.some((g) => g.stadium.includes(stadium))) continue;
          if (STADIUM_NAME_NOW[row.stadium_id] && STADIUM_NAME_NOW[row.stadium_id] !== stadium && s >= cs - 1) continue;
          if (code === 'HOU' && s >= 2026) continue;
          const sameBuilding = new Set(games.filter((g) => g.stadium_id && g.stadium_id === row.stadium_id).map((g) => g.stadium));
          const pool = [...new Set(regGames.filter((g) => Math.abs(num(g.season) - s) <= 1 && g.location === 'Home' && ok(g.stadium))
            .filter((g) => !(row.stadium_id && g.stadium_id === row.stadium_id))
            .map((g) => g.stadium)
            .filter((n) => n !== stadium && n !== 'The Coliseum' && !sameBuilding.has(n) && !list.some((g) => g.stadium === n)))];
          addDeep(stadiumCat, { key: `deep_stadium_${s}_${code}`,
            clue: `The ${teamName(code, s)} played ${names.length === 1 ? 'their' : 'most of their'} ${s} home games in this stadium.`,
            answer: stadium, aliases: stadiumAliases(row), wrong: pool, kind: 'stadium' }, franchise(code));
        }
      }

      // Current stars, the other way round: name a lesser-known one from his draft and school, without his team.
      const starsCat = categories.get('stars_now');
      if (starsCat) {
        const rows = statsBySeason.get(cs) ?? [];
        const top = [...rows].sort((a, b) => (num(b.fantasy_points_ppr) || 0) - (num(a.fantasy_points_ppr) || 0)).slice(0, 160);
        for (const p of shuffle(top.slice(30), 'deep-stars')) {
          if (full(starsCat)) break;
          if (!['QB', 'RB', 'WR', 'TE'].includes(p.position)) continue;
          const r = rosterNow.get(p.player_id);
          const d = draft.find((x) => x.gsis_id && x.gsis_id === p.player_id);
          if (!r || !r.team || !d || !ok(d.college)) continue;
          const point = num(p.fantasy_points_ppr);
          if (!(point > 0)) continue;
          const peers = top.filter((x) => x.player_id !== p.player_id && x.position === p.position).map((x) => x.player_display_name);
          const more = [...rosterNow.values()].filter((x) => x.position === p.position && x.gsis_id !== p.player_id && ok(x.full_name)).map((x) => x.full_name);
          const answer = p.player_display_name;
          // Other current players from the same school and draft would fit too: leave them out, or skip the clue.
          const twins = [...rosterNow.values()].filter((x) => x.gsis_id !== p.player_id && x.position === p.position &&
            draft.some((y) => y.gsis_id === x.gsis_id && y.season === d.season && y.college === d.college));
          if (twins.length) continue;
          addDeep(starsCat, { key: `deep_star_${cs}_${p.player_id}`,
            clue: `This ${posWord(p.position)}, drafted out of ${d.college} in the ${ROUND_WORDS[num(d.round) - 1] ?? ordinal(num(d.round))} round in ${d.season}, has put up ${fantasyLine(p)} through Week ${latestFullWeek} of ${cs}.`,
            answer, aliases: nameAliases(answer), wrong: [...peers, ...more.slice(0, 30)], kind: 'person' });
        }
      }
    }

    // Draft days: players with a Pro Bowl or two, mostly remembered for another team.
    const draftCandidates = [...deepPlayers];
    // The newest decade has fewer finished careers: add its early picks who started real careers.
    draftCandidates.push(...shuffle(draft.filter((d) => num(d.season) >= 2020 && d.gsis_id && num(d.round) <= 2 && num(d.games) >= 30 &&
      posGroup(d.position) !== 'OL' && !['K', 'P', 'LS'].includes(d.position) && fame(d) >= 1.5 && !deepPlayers.includes(d)), 'deep-draft-new'));
    draftCandidates.sort((a, b) => {
      const moved = (d: Row) => {
        const m = mainTeam(d);
        return m && franchiseOfName(m) !== franchiseOfName(teamName(d.team, num(d.season))) ? 0 : 1;
      };
      return moved(a) - moved(b);
    });
    for (const d of draftCandidates) {
      const y = num(d.season), decade = `${Math.floor(y / 10) * 10}s`;
      const cat = categories.get(`drafted_by_${decade}`);
      if (!cat || full(cat)) continue;
      const team = teamName(d.team, y), player = d.pfr_player_name;
      if (!seasonsWith.get(d.gsis_id)?.has(franchiseOfName(team))) continue;
      const main = mainTeam(d);
      const later = main && franchiseOfName(main) !== franchiseOfName(team) && !namedInClue(player, nickname(team)) ? `, later a ${main} ${posWord(d.position)},` : ',';
      const clue = later === ','
        ? `${cap(posWord(d.position))} ${player} entered the NFL as the ${ordinal(num(d.pick))} pick of the ${y} draft, when this team chose him.`
        : `${cap(d.college)} product ${player}${later} was drafted by this team in ${y}.`;
      addDeep(cat, { key: `deep_draft_${draftId(d)}_${y}`, clue, answer: team, aliases: teamAliases(team), wrong: teamsByYear(y), kind: 'team' });
    }

    // Recent drafts are remembered a little better. The deep cut here runs the other way: name
    // the player from the team and the exact pick, without naming his school.
    const recentDraft = categories.get('drafted_by_2020s');
    if (recentDraft) {
      const candidates = draft.filter((d) => num(d.season) >= 2020 && d.gsis_id && ok(d.pfr_player_name) &&
        ['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'DB'].includes(posGroup(d.position)) &&
        num(d.round) <= 3 && num(d.games) >= 10 && fame(d) >= 1 &&
        (num(d.probowls) >= 1 || num(d.w_av) >= 6) &&
        seasonsWith.get(d.gsis_id)?.has(franchiseOfName(teamName(d.team, num(d.season)))));
      for (const d of shuffle(candidates, 'deep-recent-picks').sort((a, b) => fame(a) - fame(b))) {
        if ((deepCounts.get(recentDraft.id) ?? 0) >= 12) break;
        const y = num(d.season), team = teamName(d.team, y), player = d.pfr_player_name;
        addDeep(recentDraft, { key: `deep_draftpick_${draftId(d)}_${y}`,
          clue: `The ${team} used pick No. ${num(d.pick)} in the ${y} draft on this ${posWord(d.position)}.`,
          answer: player, aliases: nameAliases(player), wrong: personPeers(d), kind: 'person' });
      }
    }

    // Prefer the better-known players that still make a true deep cut, not the most obscure ones.
    const deepByFame = [...deepPlayers].sort((a, b) => fame(a) - fame(b));
    // Colleges of Pro Bowlers most fans remember less well than the stars above.
    for (const d of deepByFame) {
      const y = num(d.season);
      const cat = categories.get(`colleges_${y >= 2005 ? 'modern' : 'classic'}`);
      if (!cat || full(cat) || !allColleges.includes(d.college)) continue;
      // Spread the clues over the years rather than leaning on the very oldest.
      const elsewhere = otherSchools.get(d.gsis_id) ?? [];
      const excluded = new Set([d.college, ...elsewhere]);
      addDeep(cat, { key: `deep_college_${draftId(d)}_${y}`,
        clue: `The ${nickname(teamName(d.team, y))} drafted ${posWord(d.position)} ${d.pfr_player_name} out of this school in ${y}. ${!adding(d) ? `He made ${num(d.probowls) === 1 ? 'one Pro Bowl' : `${num(d.probowls)} Pro Bowls`}` : `He has been to ${num(d.probowls) >= 5 ? 'at least 5 Pro Bowls' : num(d.probowls) >= 2 ? 'the Pro Bowl more than once' : 'the Pro Bowl'}`}.`,
        answer: d.college, aliases: [d.college], wrong: allColleges.filter((c) => !excluded.has(c)), kind: 'college' }, d.pfr_player_name);
    }

    // Who Am I?: lesser-known Pro Bowlers, identified by their draft and career.
    for (const d of deepByFame) {
      if (full(whoCat)) break;
      if (adding(d)) continue; // told in the past tense, as a finished career
      if (whoCat.entries.some((e) => e.answer === d.pfr_player_name)) continue;
      const y = num(d.season), player = d.pfr_player_name;
      const m = seasonsWith.get(d.gsis_id);
      if (!m?.size) continue;
      const stops = [...m.entries()].sort((a, b) => b[1].n - a[1].n);
      const team = wornMost(stops[0][1]);
      const pos = KNOWN_AS[player] ?? posWord(d.position);
      const pb = num(d.probowls);
      const hints = [
        `I came into the NFL out of ${d.college}.`,
        `I was drafted in ${y}, ${num(d.pick) === 1 ? 'first overall' : `with pick No. ${num(d.pick)}`}.`,
        `I made ${plural(pb, 'Pro Bowl')}.`,
        `The team I spent the most seasons with was the ${team}, and I played ${pos}.`,
      ];
      // The Pro Bowl wording must read naturally for one.
      if (pb === 1) hints[2] = 'I made one Pro Bowl.';
      if (addDeep(whoCat, { key: `deep_who_${draftId(d)}_${y}`, clue: hints.join(' '), answer: player, aliases: nameAliases(player),
        wrong: personPeers(d), kind: 'person', hints })) {
        // Stored above with the hints.
      }
    }

    // Division champions: the starting quarterback of an older champion, without naming the team.
    const divSeasons: [number, string][] = [];
    for (let s = 2002; s <= lastComplete; s++) for (const div of Object.keys(DIVISIONS)) divSeasons.push([s, div]);
    for (const [s, div] of shuffle(divSeasons, 'deep-div')) {
      if (full(divCat)) break;
      const table = seasonTeamRows(s).filter((r) => DIVISIONS[div].includes(franchise(r.code))).sort((a, b) => b.pct - a.pct);
      if (table.length < 4 || table[0].pct === table[1].pct) continue;
      const champ = table[0];
      const qb = clearStarter(s, champ.code);
      if (!qb) continue;
      const pool = [...new Set(regGames.filter((g) => num(g.season) === s).flatMap((g) => [g.home_qb_name, g.away_qb_name]).filter(ok))];
      addDeep(divCat, { key: `deep_divqb_${s}_${div.replace(' ', '')}`,
        clue: `This quarterback started most of the games for the team that won the ${s} ${div}.`,
        answer: qb, aliases: nameAliases(qb), wrong: pool, kind: 'person',
        fitsToo: startedFor(s, champ.code).filter((q) => q !== qb) }, `${qb}|${Math.floor(s / 4)}`);
    }

    // Fantasy: the third-place finishers at each position, with no team named.
    const fantasySeasons = shuffle([...statsBySeason.keys()].filter((s) => s <= lastComplete), 'deep-fantasy');
    for (const s of fantasySeasons) {
      if (full(fantasyCat)) break;
      for (const pos of shuffle(['QB', 'RB', 'WR', 'TE'], `deep-fan-${s}`)) {
        const ranked = (statsBySeason.get(s) ?? []).filter((r) => r.position === pos && num(r.fantasy_points_ppr) > 0)
          .sort((a, b) => num(b.fantasy_points_ppr) - num(a.fantasy_points_ppr));
        if (ranked.length < 10) continue;
        const third = ranked[2], p = num(third.fantasy_points_ppr);
        if (num(ranked[1].fantasy_points_ppr) - p < 1 || p - num(ranked[3].fantasy_points_ppr) < 1) continue;
        if (ranked.slice(0, 8).some((r) => isShort(r, s))) continue;
        if (addDeep(fantasyCat, { key: `deep_fantasy_${s}_${pos}`,
          clue: `This ${posWord(pos)} finished third at his position in PPR fantasy points in ${s}, with ${fantasyLine(third)}.`,
          answer: third.player_display_name, aliases: nameAliases(third.player_display_name),
          wrong: ranked.slice(3, 16).map((r) => r.player_display_name).concat(ranked.slice(0, 2).map((r) => r.player_display_name)), kind: 'person' })) break;
      }
    }
  }

  // ---- Hand-written columns (scripts/data/legends.json) ----------------------
  // Their levels are set by hand, so they skip the grading below.
  const handWritten = new Set<string>();
  const legends = JSON.parse(readFileSync(join(ROOT, 'scripts', 'data', 'legends.json'), 'utf8')) as {
    // `kind` says what the answer is when the lookup can't know: "other" for a play or a nickname that reads like a name.
    categories: { id: string; title: string; description: string; clues: { clue: string; answer: string; wrong: string[]; level: number; also?: string[]; kind?: string }[] }[];
  };
  const guessedNames = new Set<string>();
  for (const lc of legends.categories) {
    const cat = category(lc.id, lc.title, lc.description);
    handWritten.add(cat.id);
    for (const c of lc.clues) {
      // The id follows the answer and the start of the clue, so fixing a typo later keeps it.
      if (c.kind && !ANSWER_KINDS.includes(c.kind)) throw new Error(`legends.json: unknown kind "${c.kind}" for "${c.answer}"`);
      add(cat, `hand_${lc.id}_${c.answer}_${c.clue.slice(0, 24)}`, c.clue, c.answer, c.wrong, c.level, [c.answer, ...(c.also ?? [])], c.kind);
    }
    for (const e of cat.entries) {
      delete e.grade;
      if (FINAL_CATEGORY_IDS.has(cat.id) && handWrittenFinal(e.difficulty, e.answer)) e.final = true;
      if (e.kind) continue;
      // Nobody placed it. A legend from before the data ("Vince Lombardi") reads like a name and
      // is left for the game to guess, so his last name still counts; anything else is a phrase.
      if (NAME_SHAPE.test(e.answer)) guessedNames.add(e.answer);
      else e.kind = 'other';
    }
  }
  if (guessedNames.size) console.log(`Hand-written answers with no kind, taken for people's names (give a play or a nickname "kind": "other" in legends.json): ${[...guessedNames].sort().join(', ')}`);

  // A column with too few questions to fill a board is left out below. Say which, since nothing else
  // does (tests/question-bank.ts then fails the weekly refresh if it was one that should be there).
  for (const c of categories.values()) if (c.entries.length < 5) warn(`Column "${c.title}" (${c.id}) has only ${c.entries.length} questions and is left out`);

  // ---- Write ---------------------------------------------------------------
  const out = [...categories.values()].filter((c) => c.entries.length >= 5);
  // Drop accidental duplicates (same id from two templates).
  for (const c of out) c.entries = c.entries.filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i);
  // One scale for the whole bank (see grading.ts): a level means the same in every column, so
  // a column of gimmes has no expensive tiles and a column of deep cuts has no cheap ones.
  const graded: object[] = [];
  for (const c of out) {
    if (handWritten.has(c.id)) continue;
    for (const e of c.entries) {
      const g = e.grade!;
      e.difficulty = g.level;
      if (g.final) e.final = true;
      graded.push({ id: e.id, column: c.title, clue: e.clue, answer: e.answer, ...g });
      delete e.grade;
    }
  }
  // For scripts/level-report.ts: every clue's score and the reasons for it.
  if (process.env.GRADES_OUT) writeFileSync(process.env.GRADES_OUT, JSON.stringify(graded));
  const total = out.reduce((n, c) => n + c.entries.length, 0);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({
    generatedAt: new Date().toISOString(),
    // Between the schedule's release and the end of Week 1 the last finished season is still the news.
    dataThrough: seasonOn ? `${currentSeason} season, Week ${latestFullWeek}` : `${lastComplete} season`,
    source: 'nflverse (https://github.com/nflverse), CC BY 4.0',
    questionCount: total,
    // Levels mean the same in every column, and Finals are marked (tests/question-bank.ts checks a bank that says so).
    levels: 'absolute',
    // This builder writes clues for every tile of a column's ladder (tests/question-bank.ts checks a bank that says so).
    ladders: true,
    // Wrong answers went through choices.ts (tests/answer-options.ts holds such a bank to it).
    choices: 'fair',
    // Which columns about the season being played belong in this bank. Said from the calendar and not from
    // what was written, so tests/question-bank.ts can tell a column that failed from one that is out of season.
    live: { thisWeek: seasonOn, season: seasonOn && latestFullWeek >= SEASON_SO_FAR_FROM },
    pickem: pickemData(games, new Date()),
    categories: out,
  }));
  console.log(`Wrote ${total} questions in ${out.length} categories to ${OUT}`);
  for (const c of out) {
    const byDiff = [1, 2, 3, 4, 5].map((d) => c.entries.filter((e) => e.difficulty === d).length).join('/');
    console.log(`  ${c.title.padEnd(36)} ${String(c.entries.length).padStart(4)}  (difficulty 1-5: ${byDiff})`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
