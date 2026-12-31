/**
 * Sports Arena Quiz question engine.
 *
 * Each question mode (game/topics.ts) has a bank of its own, loaded at runtime: football from
 * public/questions/nfl.json (built weekly from nflverse data, hand-written columns included),
 * Pop Culture from pop.json and Classic from classic.json (written by hand, see
 * scripts/topic-columns.ts). One mode is active at a time and everything here deals from it alone.
 *
 * Within one game no question, category or answer repeats, and questions this
 * group has seen recently are held back (see utils/questionHistory.ts).
 */

import type {GameTopic} from './game/topics';
import {
  getGeneratedBucketFamily,
  getLoadedPackStats,
  loadRemainingTopicPacks,
  loadTopicPacks,
  synthesizeGeneratedCategories,
  synthesizeGeneratedFinal,
} from './game/generatedPacks';
export { loadRemainingTopicPacks, getLoadedPackStats };

/** The question mode a clue belongs to. */
export type SportTag = GameTopic;

export interface QuestionClue {
  id: string;
  category: string;
  value: number;
  clue: string;
  correctAnswer: string;
  distractors: string[];
  aliases: string[];
  sport: SportTag;
  difficulty: number; // 1 to 5
  isBonusWager?: boolean;
  /** The id of the category it came from (nfl_super_bowl ...). */
  categoryId?: string;
  /**
   * Everyone this clue is about, normalized: the answer when it's a person, plus any player
   * named in the clue. A game never asks two clues about the same person, so one clue can't
   * give away another's answer.
   */
  subjects?: string[];
  /** The people among the subjects, so the group isn't asked about the same person week after week. */
  people?: string[];
  /** Plays, games and nicknames this clue names that are another clue's answer (normalized). The two never share a game. */
  mentions?: string[];
  /** Who Am I?: the clue as hints, hardest first, shown one at a time as the tile's value drops. */
  hints?: string[];
  /**
   * What the answer is, so the judge knows which short forms count: a last name for a person,
   * a nickname or city for a team, "Lambeau" for a stadium. The question builder says what it
   * knows for certain; a clue without one (an older bank, the host's own column, the built-in
   * Finals) gets the engine's best guess, see kindOfClue().
   */
  kind?: AnswerKind;
  /** The host's own column: the wrong answers come from the sheet, since the bank knows nothing like this answer. Never padded from the bank. */
  sheetChoices?: boolean;
  /** The question builder says it is big and famous enough for the Final Showdown. */
  final?: boolean;
}

export interface TriviaCategory {
  id: string;
  title: string;
  /** One line on what the column is about, read out when the round's categories are revealed. */
  description?: string;
  sport: SportTag;
  clues: QuestionClue[];
}

export interface RawClueData {
  clue: string;
  answer: string;
  distractors: string[];
  aliases?: string[];
  difficulty: number; // 1 (easiest) to 5 (hardest)
}

// ===========================================================================
// STRING NORMALIZATION & SANITIZATION HELPER
// ===========================================================================

/**
 * Strips all parenthetical expressions (e.g. "(18,355 yds)", "(7 rings)", "(1998)", "(109 goals)")
 * and normalizes whitespace so no answer choice or distractor ever contains giveaway parentheticals.
 */
export function sanitizeAnswerChoice(str: string): string {
  if (!str) return '';
  return str
    .replace(/\s*\([^)]*\)/g, '') // remove anything in parentheses
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tidies a clue's spacing and punctuation. Parentheses stay: the question builder writes hints
 * in them on purpose ("a first-round pick (11th overall)").
 */
export function sanitizeQuestionClue(str: string): string {
  if (!str) return '';
  return str
    .replace(/\s+,/g, ',') // clean up space before comma
    .replace(/\s+\./g, '.') // clean up space before period
    .replace(/\s+\?/g, '?') // clean up space before question mark
    .replace(/,\s*,/g, ',') // clean up duplicate commas
    .replace(/\s+/g, ' ') // normalize whitespace
    .trim();
}

/**
 * The last word of a person's name ("Mahomes"), skipping endings like "Jr." that would match anything.
 * Only for people: the last word of a school or stadium ("Florida" in Central Florida, "Stadium")
 * names something else.
 */
const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
/** True for "Jr.", "Sr.", "II", "III", "IV" and "V" when they end a name. */
export const isNameSuffix = (word: string) => NAME_SUFFIX.test(word);

function lastNameAlias(answer: string): string {
  const words = answer.toLowerCase().trim().split(/\s+/);
  // "Odell Beckham Jr." goes by "Beckham": the ending doesn't count as the last name.
  while (words.length > 2 && isNameSuffix(words[words.length - 1])) words.pop();
  const last = words[words.length - 1] || '';
  if (words.length < 2 || isNameSuffix(last) || /^st\.?$/.test(last) || /^\d+$/.test(last)) return '';
  return last;
}

/** Two answer choices that read the same once parentheses, spacing and capitals are ignored (the way options are shown). */
export const isSameChoice = (a: string, b: string): boolean =>
  sanitizeAnswerChoice(a).toLowerCase() === sanitizeAnswerChoice(b).toLowerCase();

export function normalizeAnswer(str: string): string {
  if (!str) return '';
  const sanitized = sanitizeAnswerChoice(str);
  return sanitized
    .toLowerCase()
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

// ===========================================================================
// PEER BANKS FOR 8-CHOICE DISTRACTOR GENERATION (7 DISTRACTORS PER QUESTION)
// ===========================================================================

export const PEER_BANKS = {
  nfl_qb: [
    'Tom Brady', 'Patrick Mahomes', 'Aaron Rodgers', 'Drew Brees', 'Peyton Manning',
    'Joe Montana', 'Dan Marino', 'John Elway', 'Brett Favre', 'Steve Young',
    'Kurt Warner', 'Jim Kelly', 'Warren Moon', 'Troy Aikman', 'Dan Fouts',
    'Johnny Unitas', 'Bart Starr', 'Fran Tarkenton', 'Roger Staubach', 'Ken Stabler',
    'Terry Bradshaw', 'Joe Namath', 'Russell Wilson', 'Josh Allen', 'Lamar Jackson',
    'Joe Burrow', 'Jalen Hurts', 'Justin Herbert', 'Eli Manning', 'Ben Roethlisberger',
  ],
  nfl_rb: [
    'Emmitt Smith', 'Barry Sanders', 'Walter Payton', 'LaDainian Tomlinson', 'Terrell Davis',
    'Eric Dickerson', 'Marshall Faulk', 'Adrian Peterson', 'Derrick Henry', 'Christian McCaffrey',
    'Curtis Martin', 'Jerome Bettis', 'Edgerrin James', 'Thurman Thomas', 'Franco Harris',
    'Earl Campbell', 'Tony Dorsett', 'Jim Brown', 'Marcus Allen', 'Shaun Alexander',
    'O.J. Simpson', 'Ricky Williams', 'Priest Holmes', 'Marshawn Lynch', 'Roger Craig',
  ],
  nfl_wr_te: [
    'Jerry Rice', 'Randy Moss', 'Terrell Owens', 'Larry Fitzgerald', 'Calvin Johnson',
    'Marvin Harrison', 'Cris Carter', 'Steve Largent', 'Tyreek Hill', 'Justin Jefferson',
    'Davante Adams', 'DeAndre Hopkins', 'Travis Kelce', 'Rob Gronkowski', 'Tony Gonzalez',
    'Shannon Sharpe', 'Antonio Gates', 'Hines Ward', 'Santonio Holmes', 'Stefon Diggs',
    'Michael Irvin', 'Isaac Bruce', 'Torry Holt', 'Art Monk', 'Andre Reed',
  ],
  nfl_defense: [
    'Ray Lewis', 'Lawrence Taylor', 'Reggie White', 'Bruce Smith', 'Deion Sanders',
    'Rod Woodson', 'Ed Reed', 'Troy Polamalu', 'Aaron Donald', 'J.J. Watt',
    'Michael Strahan', 'Von Miller', 'Richard Sherman', 'Earl Thomas', 'Kam Chancellor',
    'Mean Joe Greene', 'Ronnie Lott', 'Derrick Brooks', 'Warren Sapp', 'Malcolm Smith',
    'Richard Dent', 'Paul Krause', 'Bobby Wagner', 'T.J. Watt', 'Champ Bailey',
  ],
  nfl_teams: [
    'Kansas City Chiefs', 'San Francisco 49ers', 'New England Patriots', 'Dallas Cowboys',
    'Green Bay Packers', 'Pittsburgh Steelers', 'Philadelphia Eagles', 'Baltimore Ravens',
    'Miami Dolphins', 'Buffalo Bills', 'Denver Broncos', 'Seattle Seahawks',
    'Chicago Bears', 'Las Vegas Raiders', 'Los Angeles Rams', 'Tampa Bay Buccaneers',
    'Minnesota Vikings', 'New Orleans Saints', 'Indianapolis Colts', 'Detroit Lions',
  ],
  nfl_coaches: [
    'Bill Belichick', 'Vince Lombardi', 'Don Shula', 'Tom Landry', 'Chuck Noll',
    'Andy Reid', 'Bill Walsh', 'Mike Tomlin', 'Sean McVay', 'John Madden',
    'Jimmy Johnson', 'Tony Dungy', 'Mike Ditka', 'Pete Carroll', 'Sean Payton',
  ],
};

// ===========================================================================
// DYNAMIC CONTEXTUAL DISTRACTOR GENERATOR FOR 8-CHOICE & 4-CHOICE FORMATS
// ===========================================================================

export type AnswerKind = 'number' | 'year' | 'score' | 'team' | 'person' | 'college' | 'stadium' | 'other';
const ANSWER_KINDS: readonly string[] = ['number', 'year', 'score', 'team', 'person', 'college', 'stadium', 'other'];

export const TEAM_NICKNAMES = [
  'Cardinals', 'Falcons', 'Ravens', 'Bills', 'Panthers', 'Bears', 'Bengals', 'Browns', 'Cowboys',
  'Broncos', 'Lions', 'Packers', 'Texans', 'Colts', 'Jaguars', 'Chiefs', 'Raiders', 'Chargers',
  'Rams', 'Dolphins', 'Vikings', 'Patriots', 'Saints', 'Giants', 'Jets', 'Eagles', 'Steelers',
  '49ers', 'Seahawks', 'Buccaneers', 'Titans', 'Commanders', 'Redskins', 'Oilers', 'Football Team',
];
export const TEAM_NICKNAMES_FOR_TESTS: readonly string[] = TEAM_NICKNAMES;
const PLACE_WORDS = /\b(stadium|field|park|dome|bowl|coliseum|center|centre|arena|superdome|college|university|state|tech|a&m|round|pick|overall|yards?|points?|wins?|losses?|games?)\b/i;

/**
 * What kind of thing an answer is, so wrong options can be the same kind:
 * numbers with numbers, years with years, scores with scores, teams with teams, people with people.
 * This is a guess from the spelling alone ("Steel Curtain" looks like a name): a clue that
 * carries its own `kind` is believed over it.
 */
export function answerKind(answer: string): AnswerKind {
  const a = sanitizeAnswerChoice(answer);
  if (/^(19|20)\d\d$/.test(a)) return 'year';
  if (/^\d[\d,]*$/.test(a)) return 'number';
  if (/^\d{1,2}\s*[-\u2013]\s*\d{1,2}$/.test(a)) return 'score';
  if (TEAM_NICKNAMES.some((n) => a === n || a.endsWith(` ${n}`))) return 'team';
  if (!/\d/.test(a) && !PLACE_WORDS.test(a) && /^[A-Z][A-Za-z.'\-]*( [A-Z][A-Za-z.'\-]*){1,3}$/.test(a)) return 'person';
  return 'other';
}

const NUMERIC_KINDS: AnswerKind[] = ['number', 'year', 'score'];

/** True when offering `b` as a wrong answer to an `a` answer would look out of place. */
function kindsClash(a: AnswerKind, b: AnswerKind): boolean {
  if (a === b) return false;
  if ((a === 'number' && b === 'year') || (a === 'year' && b === 'number')) return false;
  if (NUMERIC_KINDS.includes(a) || NUMERIC_KINDS.includes(b)) return true;
  return (a === 'team' && b === 'person') || (a === 'person' && b === 'team');
}

/** Same-kind number fillers close to the answer, on both sides of it. */
function nearbyNumbers(answer: string, kind: 'number' | 'year', taken: Set<string>, want: number, random: () => number): string[] {
  const n = parseInt(answer.replace(/,/g, ''), 10);
  if (isNaN(n)) return [];
  const big = n >= 1000 && kind === 'number';
  const text = (v: number) => (big ? v.toLocaleString('en-US') : String(v));
  return numbersAround(n, want, random, {
    step: big ? Math.max(1, Math.round(n * 0.04)) : 1,
    max: kind === 'year' ? new Date().getFullYear() : Infinity,
    skip: (v) => taken.has(normalizeAnswer(text(v))),
  }).map(text);
}

/**
 * One key for everything that is the same choice: a franchise under all its names, a person with a
 * short first name or without the "Jr.". Two of those side by side can't both be wrong.
 */
export function choiceKey(answer: string, kind: AnswerKind): string {
  if (kind === 'team') {
    const names = FRANCHISE_NAMES.find((group) => group.includes(answer));
    return normalizeAnswer(names ? names[names.length - 2] : answer);
  }
  return kind === 'person' ? personKey(withoutNameSuffix(answer.trim().split(/\s+/)).join(' ')) : normalizeAnswer(answer);
}

// Which clues list a name, as the answer or a wrong answer. Made when a clue first needs padding.
interface ChoiceSet { column: string; kind: AnswerKind; year: number; names: string[] }
interface ChoiceSets { sets: ChoiceSet[]; byName: Map<string, number[]> }
let choiceSets: ChoiceSets | null = null;
const yearIn = (text: string) => Number(text.match(/\b(?:19[2-9]|20[0-4])\d\b/)?.[0] ?? 0);

function allChoiceSets() {
  if (choiceSets) return choiceSets;
  const sets: ChoiceSet[] = [];
  const byName = new Map<string, number[]>();
  for (const spec of EXTERNAL_SPECS) {
    // Only this device has the host's own column, and an episode code has to give the same choices everywhere.
    if (spec.id === customColumnId) continue;
    const isCollege = spec.id.startsWith('nfl_colleges_');
    for (const raw of spec.entries) {
      const names = [raw.answer, ...raw.distractors].map((n) => sanitizeAnswerChoice(isCollege ? collegeName(n) : n));
      names.forEach((n) => (byName.has(n) ? byName.get(n)!.push(sets.length) : byName.set(n, [sets.length])));
      sets.push({ column: spec.title, kind: kindFor(names[0], raw.kind, isCollege), year: yearIn(raw.clue), names });
    }
  }
  return (choiceSets = { sets, byName });
}

/**
 * Fillers for a clue, best first: names the bank puts next to this answer and its wrong answers in
 * other clues, so of the same kind, position and era. Clues of the same column count for more, and
 * clues about seasons more than 8 years away don't count.
 */
function bankFillers(names: string[], kind: AnswerKind, category: string, clueText: string, random: () => number): string[] {
  const { sets, byName } = allChoiceSets();
  const year = yearIn(clueText);
  const score = new Map<string, number>();
  const count = (set: ChoiceSet, points: number) => {
    if (set.kind !== kind || (year && set.year && Math.abs(year - set.year) > 8)) return;
    if (set.column.toUpperCase() === category.toUpperCase()) points *= 3;
    for (const n of set.names) score.set(n, (score.get(n) ?? 0) + points);
  };
  names.forEach((n, i) => byName.get(n)?.forEach((at) => count(sets[at], i ? 1 : 2)));
  const ranked = (list: [string, number][]) =>
    list.map(([n, points]) => ({ n, rank: points * (0.5 + random()) })).sort((a, b) => b.rank - a.rank).map((x) => x.n);
  const out = ranked([...score]);
  if (kind !== 'other' && kind !== 'person') {
    // A stadium, school or team nobody else is listed with: any of the same kind will do.
    score.clear();
    for (const set of sets) count(set, 1);
    out.push(...ranked([...score]));
  }
  return out;
}

/** Every name of this kind a column of the active mode lists, as an answer or a wrong answer. */
function columnNames(category: string, kind: AnswerKind): string[] {
  const own = allChoiceSets().sets.filter((set) => set.kind === kind && set.column.toUpperCase() === category.toUpperCase());
  return [...new Set(own.flatMap((set) => set.names))];
}

/** Whether one name is the other, or a shorter form of it ("Reebok Pumps" and "Reebok Pump", "Amenhotep" and "Amenhotep IV"). */
function soundsTheSame(a: string, b: string): boolean {
  const wordsOf = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f']/g, '').split(/[^a-z0-9]+/).filter((w) => w && !/^(the|a|an)$/.test(w)).map((w) => w.replace(/s$/, '')));
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return small.size > 0 && [...small].every((w) => big.has(w));
}

const PERSON_BANKS = [PEER_BANKS.nfl_qb, PEER_BANKS.nfl_rb, PEER_BANKS.nfl_wr_te, PEER_BANKS.nfl_defense, PEER_BANKS.nfl_coaches];

/**
 * Returns the question's wrong answers, padded up to 7 when it has fewer.
 * Padding is always the same kind as the answer. When no same-kind filler makes sense
 * (a draft round) the question simply shows fewer options.
 * The same clue (`seed`, its id) gets the same padding on every device. `avoid` holds answers that
 * must not be offered, by choiceKey: the other answers on the board. `otherNames` are the answer's own
 * other names, which are not wrong answers either.
 */
export function generateSmartDistractors(
  correctAnswer: string,
  sport: SportTag,
  category: string,
  existingDistractors: string[] = [],
  clueText = '',
  knownKind?: AnswerKind,
  seed = `${correctAnswer}|${clueText}`,
  avoid: ReadonlySet<string> = new Set(),
  otherNames: string[] = []
): string[] {
  const cleanCorrect = sanitizeAnswerChoice(correctAnswer);
  const target = normalizeAnswer(cleanCorrect);
  const kind = knownKind ?? answerKind(cleanCorrect);
  const random = seededRandom(`padding|${seed}`);
  const curated: string[] = [];
  const taken = new Set<string>([target, choiceKey(cleanCorrect, kind), ...avoid]);
  const isTaken = (d: string) => taken.has(normalizeAnswer(d)) || taken.has(choiceKey(d, kind));
  const take = (d: string) => taken.add(normalizeAnswer(d)).add(choiceKey(d, kind));
  // The same franchise under another of its names is not a wrong answer ("Los Angeles Rams" for the St. Louis Rams).
  for (const twin of franchiseAliases(cleanCorrect)) taken.add(normalizeAnswer(twin));
  // Anything the clue names is a free elimination ("beat the Tennessee Titans" offering the Titans).
  const shown = ` ${clueText.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const namedInClue = (d: string) => {
    const words = d.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (words.length > 3 && shown.includes(` ${words} `)) return true;
    // A team the clue calls by its nickname ("beating the Eagles").
    const nick = TEAM_NICKNAMES.find((n) => d.endsWith(` ${n}`));
    return Boolean(nick && shown.includes(` ${nick.toLowerCase()} `));
  };
  // A draft steal "lasted until" a later round, so Round 1 can't be the answer.
  const impossible = (d: string) => /lasted until this round/i.test(clueText) && /^Round 1$/.test(d);
  for (const d of existingDistractors) {
    const cleanD = sanitizeAnswerChoice(d);
    if (cleanD && (namedInClue(cleanD) || impossible(cleanD))) taken.add(normalizeAnswer(cleanD));
  }

  existingDistractors.forEach((d) => {
    const cleanD = sanitizeAnswerChoice(d);
    if (!cleanD || isTaken(cleanD)) return;
    // Drop a wrong answer of a different kind (a name offered for a "how many" question). Outside
    // football the kind of a name can't be told from its spelling ("1984" is a novel, "Eagles" a band).
    if (sport === 'NFL' && kindsClash(kind, answerKind(cleanD))) return;
    take(cleanD);
    curated.push(cleanD);
  });

  const missing = 7 - curated.length;
  // The clue lists every round its draft had, bar the ones that can't be right.
  if (missing <= 0 || /^Round \d+$/.test(cleanCorrect)) return curated;

  if (kind === 'number' || kind === 'year') return [...curated, ...nearbyNumbers(cleanCorrect, kind, taken, missing, random)];
  if (kind === 'score') return [...curated, ...scoresAround(cleanCorrect, missing, random, (score) => taken.has(normalizeAnswer(score)))];

  let pool: string[] = [];
  if (sport !== 'NFL') {
    // The other names of this column, which are about the same sort of thing.
    pool = columnNames(category, kind);
    // Nobody checked those against this clue: "Polaris" is no wrong answer for the North Star.
    for (const name of pool) if ([cleanCorrect, ...otherNames].some((right) => soundsTheSame(name, right))) taken.add(normalizeAnswer(name));
  } else if (kind === 'team') {
    pool = PEER_BANKS.nfl_teams;
  } else if (kind === 'person') {
    // Prefer the bank the answer or its wrong answers come from (tight ends with tight ends).
    const known = new Set([target, ...curated.map(normalizeAnswer)]);
    const ranked = PERSON_BANKS.map((bank) => ({
      bank,
      hits: bank.filter((p) => known.has(normalizeAnswer(p))).length,
    })).sort((a, b) => b.hits - a.hits);
    // A name on the host's own sheet that no football list knows gets no football players in the other modes.
    pool = ranked[0].hits > 0 ? ranked[0].bank : activeTopic === 'NFL' ? PERSON_BANKS.slice(0, 4).flat() : [];
  }

  const out = [...curated];
  for (const peer of [...bankFillers([cleanCorrect, ...curated], kind, category, clueText, random), ...shuffleWith(pool, random)]) {
    if (out.length >= 7) break;
    if (isTaken(peer) || namedInClue(peer) || (sport === 'NFL' && kindsClash(kind, answerKind(peer)))) continue;
    take(peer);
    out.push(peer);
  }
  return out;
}

// ===========================================================================
// CATEGORY DEFINITIONS & BUILDER ENGINE
// ===========================================================================

export interface CategorySpec {
  id: string;
  title: string;
  sport: SportTag;
  description: string;
  /** Columns of one family never share a board (a bank built for football has its own list, see categoryFamily). */
  family?: string;
  entries: {
    id?: string;
    clue: string;
    answer: string;
    distractors: string[];
    aliases?: string[];
    difficulty: number;
    hints?: string[];
    kind?: AnswerKind;
    final?: boolean;
  }[];
}

import { collegeName, collegeAliases } from './colleges';
import { flaggedIds } from './utils/badQuestions';
import { seededRandom } from './utils/episode';
import { numbersAround, scoresAround } from './utils/spread';
import { TOPICS } from './game/topics';
import {today, freshestFirst, heldBackCount, isHeldBack, markShown, resetHistory, shownCount, isPersonHeldBack, markPeopleShown, markAnswersShown, wasAnswerLately, recentGameColumns, lastGameAnswers, lastShownDay, categoryUsedDay, rememberColumns} from './utils/questionHistory';

/** Questions the host flagged as bad, left out of games on this device (not for episode codes, which must match everywhere). */
const flaggedHere = (): Set<string> => (gameRandomSource || typeof localStorage === 'undefined' ? new Set() : flaggedIds());

// ===========================================================================
// RUNTIME QUESTION BANKS, ONE FOR EACH QUESTION MODE
// ===========================================================================

// The columns loaded for each mode, such as the NFL bank built from nflverse data by
// scripts/build-nfl-questions.ts and refreshed every week.
const BANKS: Record<GameTopic, CategorySpec[]> = {NFL: [], POP: [], CLASSIC: []};
// The hand-written Finals a bank brings with it (football's live in triviaData.ts).
const BANK_FINALS: Record<GameTopic, BankFinal[]> = {NFL: [], POP: [], CLASSIC: []};
const BANK_INFO = new Map<GameTopic, ExternalBankInfo>();
let activeTopic: GameTopic = 'NFL';
// The active mode's columns: the only ones the game deals, counts, or takes wrong answers from.
let EXTERNAL_SPECS = BANKS.NFL;
let COMPILED_CACHE: TriviaCategory[] | null = null;
// What each answer in the loaded banks is, where a bank says so ("Lambeau Field" -> stadium).
let KNOWN_KINDS = new Map<string, AnswerKind>();
// What was compiled for the modes that aren't on, so that switching back takes no time.
const COMPILED_BEFORE = new Map<GameTopic, {result: TriviaCategory[]; finals: QuestionClue[]; kinds: Map<string, AnswerKind>; choices: ChoiceSets | null}>();

/** A hand-written Final in a bank file, with a category of its own. */
type BankFinal = CategorySpec['entries'][number] & {id: string; category: string};

export interface ExternalBankInfo {
  questionCount: number;
  dataThrough: string;
  /** When the bank was built (the weekly refresh), as an ISO date. */
  generatedAt?: string;
}

/** Pick'em: three of the coming week's games, and recent winners (game id -> team code or TIE). */
export interface PickemGame {
  id: string;
  day: string;
  label: string;
  away: string;
  home: string;
  awayName: string;
  homeName: string;
}
export interface PickemInfo {
  week: string;
  games: PickemGame[];
  results: Record<string, string>;
}
let pickemInfo: PickemInfo | null = null;
/** The pick'em games and results from the football bank, once it has loaded. The other modes have no pick'em. */
export const getPickemInfo = (): PickemInfo | null => (activeTopic === 'NFL' ? pickemInfo : null);

/** The question mode the game deals from. */
export const getActiveTopic = (): GameTopic => activeTopic;

/** Switches the question mode. The host's own column comes along; everything else is the new mode's own. */
export function setActiveTopic(topic: GameTopic): void {
  if (topic === activeTopic) return;
  const own = customColumn;
  if (own) setCustomColumn(null);
  // Compiled with the host's own column in it, a mode has to be compiled again when that column moves.
  else if (COMPILED_CACHE) COMPILED_BEFORE.set(activeTopic, {result: COMPILED_CACHE, finals: compiledFinals, kinds: KNOWN_KINDS, choices: choiceSets});
  activeTopic = topic;
  EXTERNAL_SPECS = BANKS[topic];
  const before = COMPILED_BEFORE.get(topic);
  COMPILED_CACHE = before?.result ?? null;
  if (before) ({finals: compiledFinals, kinds: KNOWN_KINDS, choices: choiceSets} = before);
  if (own) setCustomColumn(own);
}

/** What is known about a mode's bank once it has loaded, else null. */
export const loadedBankInfo = (topic: GameTopic): ExternalBankInfo | null => BANK_INFO.get(topic) ?? null;

/** Loads a mode's questions (once), without making it the active mode. Null when they never load. */
export async function loadTopicBank(topic: GameTopic, attempts = 3): Promise<ExternalBankInfo | null> {
  const have = loadedBankInfo(topic);
  if (have) return have;
  // Picked, left and picked again while it loads: that is one download, not two.
  const loading = LOADING.get(topic) ?? loadExternalQuestionBank(TOPICS[topic].bank, attempts, topic).finally(() => LOADING.delete(topic));
  LOADING.set(topic, loading);
  return loading;
}
const LOADING = new Map<GameTopic, Promise<ExternalBankInfo | null>>();

/**
 * Loads a question bank JSON file and adds its categories to the pool, trying a few times
 * on a flaky connection. Resolves null if it never loads (the game can't deal a full board
 * from the built-in questions alone, so the start menu waits for this).
 */
export async function loadExternalQuestionBank(url = TOPICS.NFL.bank, attempts = 3, topic: GameTopic = 'NFL'): Promise<ExternalBankInfo | null> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res.ok) {
        const bank = await res.json();
        const known = new Set(BANKS[topic].map((c) => c.id));
        for (const c of bank.categories as CategorySpec[]) {
          if (!known.has(c.id)) BANKS[topic].push(c);
        }
        if (Array.isArray(bank.finals)) BANK_FINALS[topic] = bank.finals;
        if (topic === activeTopic) COMPILED_CACHE = null;
        COMPILED_BEFORE.delete(topic);
        if (topic === 'NFL' && bank.pickem && Array.isArray(bank.pickem.games)) pickemInfo = bank.pickem;
        if (topic === 'POP' || topic === 'CLASSIC') {
          await loadTopicPacks(topic).catch(() => null);
        }
        const packStats = getLoadedPackStats(topic);
        const info = {
          questionCount: (bank.questionCount ?? 0) + (packStats?.totalClues ?? 0),
          dataThrough: bank.dataThrough,
          generatedAt: bank.generatedAt,
        };
        BANK_INFO.set(topic, info);
        return info;
      }
    } catch (e) {}
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
  return null;
}

/** The host's own column (from a Google Sheet, see utils/customColumn.ts), or null to remove it. */
let customColumnId: string | null = null;
let customColumn: CategorySpec | null = null;
export function setCustomColumn(spec: CategorySpec | null): void {
  const at = EXTERNAL_SPECS.findIndex((c) => c.id === customColumnId);
  if (at >= 0) EXTERNAL_SPECS.splice(at, 1);
  // It plays in whichever mode the host picks.
  customColumn = spec && {...spec, sport: activeTopic};
  customColumnId = spec ? spec.id : null;
  if (customColumn) EXTERNAL_SPECS.push(customColumn);
  COMPILED_CACHE = null;
}
/** Where a clue's extra wrong answers come from. The host's own column is football in every mode: "Dallas Cowboys" next to Pizza gives itself away. */
export const fillersFrom = (categoryId: string | undefined, sport: SportTag): SportTag => (customColumnId !== null && categoryId === customColumnId ? 'NFL' : sport);

/** The active mode's categories. */
export function getActiveCategories(): TriviaCategory[] {
  return getAllCompiledCategories().filter((c) => c.sport === activeTopic);
}

/** The active mode's hand-written Finals that came with its bank (none for football, see triviaData.ts). */
export function getBankFinals(): QuestionClue[] {
  getAllCompiledCategories();
  return compiledFinals;
}

/**
 * Compiles every loaded column into categories. Clues with no usable answer are dropped, every
 * clue gets its aliases and subjects, and each carries up to 7 wrong answers (8 options in all).
 * Column sizes vary: small ones, such as Waiver Wire, simply come up less often on a board.
 */
export function getAllCompiledCategories(): TriviaCategory[] {
  if (COMPILED_CACHE) return COMPILED_CACHE;
  const result: TriviaCategory[] = [];

  choiceSets = null;
  // A clue with no kind of its own borrows it from a clue with the same answer that has one.
  KNOWN_KINDS = new Map();
  for (const spec of EXTERNAL_SPECS) {
    const isCollege = spec.id.startsWith('nfl_colleges_');
    for (const raw of spec.entries) {
      const kind = raw.kind && ANSWER_KINDS.includes(raw.kind) ? raw.kind : isCollege ? 'college' : undefined;
      const answer = sanitizeAnswerChoice(isCollege ? collegeName(raw.answer) : raw.answer);
      if (kind && !KNOWN_KINDS.has(answer)) KNOWN_KINDS.set(answer, kind);
    }
  }

  for (const spec of EXTERNAL_SPECS) {
    const clues: QuestionClue[] = [];

    // College answers are shown the way a host says them ("Boston College", "Miami of Ohio"),
    // even in a bank built before the builder did that itself.
    const isCollege = spec.id.startsWith('nfl_colleges_');
    spec.entries.forEach((raw, idx) => {
      const cleanAnswer = sanitizeAnswerChoice(isCollege ? collegeName(raw.answer) : raw.answer);
      const ansNorm = normalizeAnswer(cleanAnswer);
      if (!ansNorm) return;

      const signature = `${spec.id}__${idx}__${cleanAnswer}__${raw.difficulty}`;
      const id = raw.id || `q_${createDeterministicHash(signature)}`;
      const kind = kindFor(cleanAnswer, raw.kind, isCollege);
      const padded = generateSmartDistractors(cleanAnswer, fillersFrom(spec.id, spec.sport), spec.title, isCollege ? raw.distractors.map(collegeName) : raw.distractors, raw.clue, kind, id);
      const fromSheet = spec.id === customColumnId ? sheetWrongAnswers(spec, raw, cleanAnswer, kind, padded, id) : null;
      const distractors = fromSheet ?? padded;

      clues.push({
        id,
        category: spec.title.toUpperCase(),
        categoryId: spec.id,
        value: raw.difficulty * 200,
        clue: sanitizeQuestionClue(raw.clue),
        correctAnswer: cleanAnswer,
        distractors,
        aliases: answerAliases(cleanAnswer, raw.aliases || [], isCollege, kind),
        sport: spec.sport,
        difficulty: raw.difficulty,
        kind,
        ...(fromSheet ? {sheetChoices: true} : {}),
        ...(raw.final === true ? {final: true} : {}),
        ...(raw.hints && raw.hints.length > 1 ? {hints: raw.hints.map(sanitizeQuestionClue)} : {}),
      });

    });

    result.push({
      id: spec.id,
      title: spec.title,
      description: spec.description,
      sport: spec.sport,
      clues,
    });
  }

  compiledFinals = BANK_FINALS[activeTopic].map((raw) => {
    const kind = raw.kind ?? 'other';
    const answer = sanitizeAnswerChoice(raw.answer);
    return {
      id: raw.id,
      category: raw.category,
      value: 0,
      clue: sanitizeQuestionClue(raw.clue),
      correctAnswer: answer,
      distractors: generateSmartDistractors(answer, activeTopic, '', raw.distractors, raw.clue, kind, raw.id),
      aliases: answerAliases(answer, raw.aliases ?? [], false, kind),
      sport: activeTopic,
      difficulty: 5,
      kind,
      final: true,
    };
  });

  if (activeTopic === 'NFL') tagSubjects(result, cluesOutsideBank());
  else tagWrittenClues([...result.flatMap((cat) => cat.clues), ...cluesOutsideBank()]);
  COMPILED_CACHE = result;
  return result;
}

/**
 * Wrong answers for a clue of the host's own column that the bank can't help with: too few choices
 * ("Pizza"), or a name nobody in the bank has, so it may as well be a town ("Sioux Falls" next to
 * Art Monk). They come from the sheet: the clue's own wrong answers first, then the sheet's other
 * answers. Null when the bank's wrong answers will do.
 */
function sheetWrongAnswers(spec: CategorySpec, raw: CategorySpec['entries'][number], answer: string, kind: AnswerKind, padded: string[], seed: string): string[] | null {
  const inBank = (name: string) =>
    allChoiceSets().byName.has(name) || PERSON_BANKS.some((bank) => bank.some((p) => normalizeAnswer(p) === normalizeAnswer(name)));
  const own = raw.distractors.map(sanitizeAnswerChoice);
  const strangers = kind === 'person' && ![answer, ...own].some(inBank);
  if (padded.length >= 3 && !strangers) return null;
  const others = shuffleWith([...new Set(spec.entries.map((e) => sanitizeAnswerChoice(e.answer)))], seededRandom(`sheet|${seed}`));
  // Answers of another kind (a year for a town) only make up the numbers.
  const alike = others.filter((o) => !kindsClash(kind, answerKind(o)));
  const wrong = generateSmartDistractors(answer, 'NFL', spec.title, [...own, ...alike], raw.clue, 'other', seed);
  for (const o of others) if (wrong.length < 3 && normalizeAnswer(o) !== normalizeAnswer(answer) && !wrong.includes(o)) wrong.push(o);
  return wrong.slice(0, 7);
}

/**
 * What an answer is. The clue's own `kind` wins (the question builder knows a player from a
 * stadium). Without one: numbers by their shape, schools by their column, anything a loaded
 * bank has already named, and only then the guess from the spelling.
 */
function kindFor(answer: string, given?: AnswerKind, isCollege = false): AnswerKind {
  if (given && ANSWER_KINDS.includes(given)) return given;
  const guess = answerKind(answer);
  if (guess === 'number' || guess === 'year' || guess === 'score') return guess;
  if (isCollege) return 'college';
  const known = KNOWN_KINDS.get(answer);
  if (known) return known;
  if (guess === 'team' || FRANCHISE_NAMES.some((names) => names.includes(answer))) return 'team'; // "Washington Football Team"
  if (VENUE_ANSWER.test(answer)) return 'stadium';
  return guess;
}

/** What a clue's answer is: the builder's word when the clue carries it, else the best guess. */
export function kindOfClue(clue: QuestionClue): AnswerKind {
  if (clue.kind && ANSWER_KINDS.includes(clue.kind)) return clue.kind;
  getAllCompiledCategories(); // so answers the loaded bank knows are known here too
  return kindFor(sanitizeAnswerChoice(clue.correctAnswer), undefined, Boolean(clue.categoryId?.startsWith('nfl_colleges_')));
}

// First names people shorten or lengthen: "Pat Mahomes" is Patrick Mahomes.
export const FIRST_NAME_GROUPS: string[][] = [
  ['pat', 'patrick'], ['mike', 'michael'], ['matt', 'matthew'], ['tom', 'thomas', 'tommy'], ['joe', 'joseph', 'joey'],
  ['dan', 'daniel', 'danny'], ['dave', 'david'], ['steve', 'steven', 'stephen'], ['chris', 'christopher'], ['tony', 'anthony'],
  ['rob', 'robert', 'bob', 'bobby'], ['bill', 'william', 'will', 'billy'], ['jim', 'james', 'jimmy'], ['ben', 'benjamin'],
  ['nick', 'nicholas'], ['josh', 'joshua'], ['drew', 'andrew', 'andy'], ['alex', 'alexander'], ['sam', 'samuel'],
  ['zach', 'zachary', 'zack'], ['jake', 'jacob'], ['ken', 'kenneth', 'kenny'], ['ron', 'ronald', 'ronnie'], ['don', 'donald', 'donnie'],
  ['ed', 'edward', 'eddie'], ['rich', 'richard', 'rick', 'ricky'], ['greg', 'gregory'], ['jeff', 'jeffrey'], ['tim', 'timothy'],
  ['jon', 'jonathan'], ['john', 'johnny'], ['charlie', 'charles', 'chuck'], ['fred', 'frederick', 'freddie'], ['larry', 'lawrence'],
  ['terry', 'terrence'], ['cam', 'cameron'], ['gabe', 'gabriel'], ['nate', 'nathan', 'nathaniel'], ['phil', 'philip', 'phillip'],
  ['pete', 'peter'], ['ray', 'raymond'], ['vince', 'vincent'], ['walt', 'walter'], ['randy', 'randall'], ['russ', 'russell'],
  ['len', 'leonard', 'lenny'], ['mitch', 'mitchell'], ['vic', 'victor'], ['wes', 'wesley'], ['dom', 'dominic'], ['frank', 'frankie'],
  ['ted', 'teddy', 'theodore'],
];

/** "pat mahomes" for Patrick Mahomes, and "patrick" for a Pat. */
function firstNameAliases(answer: string): string[] {
  const [first, ...rest] = answer.toLowerCase().trim().split(/\s+/);
  const group = FIRST_NAME_GROUPS.find((g) => g.includes(first));
  return group && rest.length ? group.filter((n) => n !== first).map((n) => [n, ...rest].join(' ')) : [];
}

/**
 * Who a name is, for telling whether two clues are about the same person: nicknames of a first
 * name count as one ("Matt" and "Matthew" Stafford), but a suffix keeps father and son apart
 * ("Patrick Surtain" is not "Pat Surtain II").
 */
export function personKey(name: string): string {
  const [first = '', ...rest] = sanitizeAnswerChoice(name).trim().split(/\s+/);
  const group = rest.length ? FIRST_NAME_GROUPS.find((g) => g.includes(first.toLowerCase())) : undefined;
  return normalizeAnswer([group ? group[1] ?? group[0] : first, ...rest].join(' '));
}

// One franchise under the names it has gone by: "Las Vegas Raiders" counts for the Oakland Raiders.
export const FRANCHISE_NAMES: string[][] = [
  ['Oakland Raiders', 'Los Angeles Raiders', 'Las Vegas Raiders'],
  ['Los Angeles Rams', 'St. Louis Rams'],
  ['San Diego Chargers', 'Los Angeles Chargers'],
  ['Washington Redskins', 'Washington Football Team', 'Washington Commanders', 'Commanders'],
  ['St. Louis Cardinals', 'Phoenix Cardinals', 'Arizona Cardinals'],
  ['Baltimore Colts', 'Indianapolis Colts'],
  ['Houston Oilers', 'Tennessee Oilers', 'Tennessee Titans'],
];

function franchiseAliases(answer: string): string[] {
  const group = FRANCHISE_NAMES.find((g) => g.includes(answer));
  if (!group) return [];
  const others = group.filter((n) => n !== answer);
  // The nickname alone counts too: "Oilers" for the Titans, "Titans" for the Oilers.
  const nicknames = others.filter((n) => n.includes(' ') && !/ Team$/.test(n)).map((n) => n.split(' ').pop()!);
  return [...others, ...nicknames].map((n) => n.toLowerCase());
}

// Cities with more than one team: "New York" alone doesn't say Giants or Jets.
export const SHARED_TEAM_CITIES = new Set(['new york', 'los angeles', 'ny', 'la', 'l.a.']);

/** "chiefs" and "kansas city" for the Kansas City Chiefs, whatever the bank lists for them. */
function teamShortNames(answer: string): string[] {
  const nick = TEAM_NICKNAMES.find((n) => answer.endsWith(` ${n}`));
  return nick ? [nick.toLowerCase(), answer.slice(0, -nick.length).trim().toLowerCase()] : [];
}

/**
 * The other names a clue's answer goes by, in lower case: what the bank lists plus what follows
 * from the kind of answer it is. A last name only for a person (the last word of a school or a
 * nickname names something else), a nickname and city for a team. The stadium rule ("Lambeau"
 * for Lambeau Field) lives in the judge, which knows which stadiums share a name.
 */
export function answerAliases(answer: string, extra: string[], isCollege = false, known?: AnswerKind): string[] {
  const kind = kindFor(answer, known, isCollege);
  const all = [
    answer.toLowerCase().trim(),
    kind === 'person' ? lastNameAlias(answer) : '',
    ...(kind === 'person' ? firstNameAliases(answer) : []),
    ...(kind === 'team' ? teamShortNames(answer) : []),
    ...franchiseAliases(answer),
    ...extra.map((a) => sanitizeAnswerChoice(isCollege ? collegeName(a) : a).toLowerCase().trim()),
    // The raw spelling too ("boston col."), so old answers still count.
    ...(isCollege ? extra.map((a) => sanitizeAnswerChoice(a).toLowerCase().trim()) : []),
    ...(kind === 'college' ? collegeAliases(answer) : []),
  ];
  return Array.from(new Set(all)).filter((a) => {
    if (!a) return false;
    if (kind === 'team' && SHARED_TEAM_CITIES.has(a)) return false;
    return true;
  });
}

// Venue answers ("U.S. Bank Stadium", "GEHA Field at Arrowhead Stadium", "Georgia Dome").
const VENUE_ANSWER = /\b(Stadium|Field|Dome|Superdome|Coliseum)$|\bField at /;

// Clues kept outside the bank (the hand-written Finals). They are tagged together with the bank,
// so a board clue that names a Final's answer, or a Final that names a board answer, is seen.
let footballFinals: QuestionClue[] = [];
let compiledFinals: QuestionClue[] = [];
const cluesOutsideBank = (): QuestionClue[] => (activeTopic === 'NFL' ? footballFinals : compiledFinals);
/** Gives the engine football clues from outside the bank that need the same subject tags as the bank's clues. */
export function tagWithBank(clues: QuestionClue[]): void {
  footballFinals = clues;
  if (activeTopic === 'NFL') COMPILED_CACHE = null;
  COMPILED_BEFORE.delete('NFL');
}

/** A name without its "Jr." or "III", the way a clue about someone else often writes it ("Odell Beckham"). */
function withoutNameSuffix(words: string[]): string[] {
  const out = [...words];
  while (out.length > 2 && isNameSuffix(out[out.length - 1])) out.pop();
  return out;
}

/** A clue's words in lower case, without punctuation: "the K-Gun offense" -> the, k, gun, offense. */
const plainWords = (text: string): string[] => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/** A one-word answer written in small letters in more clues than this is an everyday word ("Time", "Her"). */
const EVERYDAY_WORD = 3;

/**
 * The same as tagSubjects for the hand-written modes, where every clue says what its answer is.
 * A clue's `people` are the ones it is about: its answer, and anyone it names in full who is an
 * answer elsewhere. Its `mentions` are the other answers it names ("Titanic", "Paris"), and
 * people it calls by their last name. A clue and one that names its answer never share a game.
 */
/** True when the word at `at` is followed, with only a space between, by another capitalized word. */
function titledBeforeName(clue: string, parts: RegExpMatchArray[], at: number): boolean {
  const next = parts[at + 1];
  if (!next || !/^[A-Z]/.test(next[0])) return false;
  const end = parts[at].index! + parts[at][0].length;
  return /^\s+$/.test(clue.slice(end, next.index));
}

function tagWrittenClues(all: QuestionClue[]): void {
  interface Name {words: string[]; norm: string; person: string | null; everyday: boolean}
  const names = new Map<string, Name>();
  for (const q of all) {
    const norm = normalizeAnswer(q.correctAnswer);
    if (names.has(norm) || q.kind === 'number' || q.kind === 'year') continue;
    const words = plainWords(q.correctAnswer.replace(/^(the|a|an)\s+/i, ''));
    if (words.length) names.set(norm, {words, norm, person: q.kind === 'person' ? personKey(q.correctAnswer) : null, everyday: false});
  }
  const small = new Map<string, number>();
  for (const q of all) for (const w of new Set(q.clue.match(/\b[a-z]+\b/g) ?? [])) small.set(w, (small.get(w) ?? 0) + 1);
  const byWord = new Map<string, {name: Name; whole: boolean}[]>();
  const index = (word: string, name: Name, whole: boolean) => byWord.set(word, [...(byWord.get(word) ?? []), {name, whole}]);
  for (const name of names.values()) {
    name.everyday = name.words.length === 1 && (small.get(name.words[0]) ?? 0) > EVERYDAY_WORD;
    index(name.words[0], name, true);
    if (name.person && name.words.length > 1) index(name.words.filter((w) => !isNameSuffix(w)).pop()!, name, false);
  }
  for (const q of all) {
    const own = normalizeAnswer(q.correctAnswer);
    const people = new Set<string>(q.kind === 'person' ? [personKey(q.correctAnswer)] : []);
    const mentions = new Set<string>();
    // The clue word by word, each with whether it is written with a capital in mid-sentence, as a name is.
    const parts = [...q.clue.matchAll(/[A-Za-z0-9\u00c0-\u024f]+/g)];
    const words = parts.map((m) => m[0].toLowerCase());
    const isName = parts.map((m) => /^[A-Z0-9]/.test(m[0]) && m.index! > 0 && !/[.!?]["')]?\s+["'(]?$/.test(q.clue.slice(0, m.index)));
    words.forEach((word, at) => {
      for (const {name, whole} of byWord.get(word) ?? []) {
        if (name.norm === own) continue;
        if (whole) {
          if (!name.words.every((w, k) => words[at + k] === w) || (name.everyday && !isName[at])) continue;
          // "Prince Akeem" and "Prince Humperdinck" are other people, not the singer Prince:
          // a one-word name followed by another capitalized word is a title in front of that name.
          if (name.person && name.words.length === 1 && titledBeforeName(q.clue, parts, at)) continue;
          if (name.person) people.add(name.person);
          else mentions.add(name.norm);
        } else if (isName[at]) mentions.add(name.norm);
      }
    });
    q.subjects = [...people];
    q.people = q.subjects;
    if (mentions.size) q.mentions = [...mentions];
    else delete q.mentions;
  }
}

/**
 * Fills in each clue's `subjects`: what it's about besides its answer, so one clue can't give
 * another away. That's the people (from every person answer in the bank) it names, the
 * stadiums it names, and the Super Bowl it's about. And its `mentions`: the plays, games and
 * nicknames it names that are another clue's answer ("Ice Bowl").
 */
function tagSubjects(categories: TriviaCategory[], others: QuestionClue[] = []): void {
  const isHosts = (q: QuestionClue) => customColumnId !== null && q.categoryId === customColumnId;
  const bank = categories.flatMap((cat) => cat.clues);
  const all = [...bank.filter((q) => !isHosts(q)), ...others, ...bank.filter(isHosts)];
  // People and stadiums only the host's own column asks for (tag -> answer). A bank clue that names
  // one keeps clear of that column (a mention), but its subjects stay what they are on every
  // other device, or an episode code and the Daily Drive would deal this device other clues.
  const hostsOnly = new Map<string, string>();
  // A school is not a person, though it can look like a name ("Notre Dame"), and schools are
  // answers outside the college columns too (Common Thread).
  const schools = new Set(categories.filter((c) => c.id.startsWith('nfl_colleges_')).flatMap((c) => c.clues.map((q) => normalizeAnswer(q.correctAnswer))));
  const isPersonAnswer = (answer: string) => answerKind(answer) === 'person' && !schools.has(normalizeAnswer(answer));
  // Who counts as a person, by identity: "Matt Stafford" and "Matthew Stafford" are one man.
  const personKeys = new Set<string>();
  // The same people by their name without "Jr." or "III". A clue that leaves the ending off, or
  // adds one, may mean any of them, so it is tagged with them all ("Odell Beckham" is Odell Beckham Jr.).
  const bySuffixless = new Map<string, string[]>();
  const suffixless = (name: string) => personKey(withoutNameSuffix(name.trim().split(/\s+/)).join(' '));
  const venues = new Map<string, string>(); // "u.s. bank stadium" -> "usbankstadium"
  // Other answers with a name of their own (a play, a game, a nickname), by their first word.
  const named = new Map<string, {words: string[]; norm: string}[]>();
  for (const q of all) {
    const answer = q.correctAnswer;
    if (isPersonAnswer(answer)) {
      const key = personKey(answer);
      if (personKeys.has(key)) continue;
      personKeys.add(key);
      if (isHosts(q)) hostsOnly.set(key, normalizeAnswer(answer));
      bySuffixless.set(suffixless(answer), [...(bySuffixless.get(suffixless(answer)) ?? []), key]);
    } else if (answerKind(answer) === 'other' && VENUE_ANSWER.test(answer)) {
      const norm = normalizeAnswer(answer);
      if (isHosts(q) && ![...venues.values()].includes(norm)) hostsOnly.set(norm, norm);
      venues.set(answer.toLowerCase(), norm);
    } else if (answerKind(answer) === 'other' && !schools.has(normalizeAnswer(answer)) && !/^Round \d+$/.test(answer)) {
      const words = plainWords(answer.replace(/^(the|a|an)\s+/i, ''));
      const norm = normalizeAnswer(answer);
      if (norm.length < 3 || !words.length) continue;
      const list = named.get(words[0]) ?? [];
      if (!list.some((n) => n.norm === norm)) named.set(words[0], [...list, {words, norm}]);
    }
  }
  // Runs of capitalized words, the shape of a name ("Patrick Mahomes", "Kenneth Walker III").
  const nameRun = /[A-Z][A-Za-z.'\-]+(?: [A-Z][A-Za-z.'\-]+)+/g;
  for (const q of all) {
    const found = new Set<string>();
    if (isPersonAnswer(q.correctAnswer)) found.add(personKey(q.correctAnswer));
    for (const run of q.clue.match(nameRun) ?? []) {
      // A name before 's is a name like any other ("Mike Zimmer's 2015 Vikings").
      const words = run.split(' ').map((w) => w.replace(/'s$/, ''));
      // Try every 2 to 4 word stretch, since a run can include words before the name ("Georgia quarterback Matthew Stafford" has none, "Kansas City Chiefs Patrick Mahomes" does).
      for (let i = 0; i < words.length; i++) {
        for (let j = i + 2; j <= Math.min(words.length, i + 4); j++) {
          for (const key of bySuffixless.get(suffixless(words.slice(i, j).join(' '))) ?? []) found.add(key);
        }
      }
    }
    // Stadiums named in the clue: "...in Super Bowl LII at U.S. Bank Stadium" and "The Vikings call this stadium home" can't share a game.
    const text = q.clue.toLowerCase();
    for (const [name, norm] of venues) if (text.includes(name)) found.add(norm);
    // The Super Bowl it's about, so two clues about Super Bowl LII don't share a game.
    for (const m of q.clue.matchAll(/\bSuper Bowl ([IVXLC]+)\b/g)) found.add(`superbowl${m[1].toLowerCase()}`);
    if (/^Super Bowl [IVXLC]+$/.test(q.correctAnswer)) found.add(`superbowl${q.correctAnswer.slice(11).toLowerCase()}`);
    const mentions = new Set<string>();
    if (!isHosts(q)) for (const [tag, answer] of hostsOnly) if (found.delete(tag)) mentions.add(answer);
    q.subjects = [...found];
    q.people = q.subjects.filter((s) => personKeys.has(s));
    // Plays, games and nicknames that are another clue's answer: "won the Freezer Bowl" names the answer "Freezer Bowl".
    const own = normalizeAnswer(q.correctAnswer);
    const clueWords = plainWords(q.clue);
    clueWords.forEach((word, at) => {
      for (const n of named.get(word) ?? []) if (n.norm !== own && n.words.every((w, k) => clueWords[at + k] === w)) mentions.add(n.norm);
    });
    if (mentions.size) q.mentions = [...mentions];
    else delete q.mentions;
  }
}

// How a game remembers that a clue named a play, game or nickname (see `mentions`).
const NAMED = 'named:';

/** True when this clue's answer or anyone it's about has already been used in this game, or a clue in the game named its answer. */
export function clueOverlaps(q: QuestionClue, used: Set<string>): boolean {
  const answer = normalizeAnswer(q.correctAnswer);
  return used.has(answer) || used.has(NAMED + answer) || (q.subjects ?? []).some((s) => used.has(s)) || (q.mentions ?? []).some((m) => used.has(m));
}

/** Marks this clue's answer, the people it's about and what it names as used in this game. */
export function markClueUsed(q: QuestionClue, used: Set<string>): void {
  used.add(normalizeAnswer(q.correctAnswer));
  for (const s of q.subjects ?? []) used.add(s);
  for (const m of q.mentions ?? []) used.add(NAMED + m);
}

// Board columns that are too alike to share a board: at most one of each family per round.
const CATEGORY_FAMILIES: [RegExp, string][] = [
  // Draft and college columns share a family: at most one per board, so boards aren't mostly draft trivia.
  [/^nfl_(drafted_by_|draft_steals$|mr_irrelevant$|number_one_picks$|colleges_|common_thread$)/, 'draft'],
  [/^nfl_(passing|rushing|receiving)_leaders$/, 'leaders'],
  [/^nfl_super_bowl/, 'super_bowl'],
  [/^nfl_(head_coaches|coaching_carousel)$/, 'coaches'],
  [/^nfl_(fantasy_studs|waiver_wire)$/, 'fantasy'],
  [/^nfl_(highlight_reel|comeback_kings)$/, 'big_plays'],
];
export const categoryFamily = (id: string) =>
  EXTERNAL_SPECS.find((c) => c.id === id)?.family ?? getGeneratedBucketFamily(id) ?? CATEGORY_FAMILIES.find(([re]) => re.test(id))?.[1] ?? id;

// Columns that ask the same kind of question: at most one of each type per game, so round 2
// doesn't bring back "which college did he play at?" or another Draft Day decade.
const CATEGORY_TYPES: [RegExp, string][] = [
  [/^nfl_colleges_/, 'colleges'],
  [/^nfl_drafted_by_/, 'draft_day'],
  [/^nfl_super_bowl/, 'super_bowl'],
];
export const categoryType = (id: string) => CATEGORY_TYPES.find(([re]) => re.test(id))?.[1] ?? id;

/** Big-game and famous-season columns. Every board gets at least one, besides the current column. */
export const STORY_CATEGORY_IDS = new Set([
  'nfl_super_bowl',
  'nfl_super_bowl_details',
  'nfl_conference_title',
  'nfl_records',
  'nfl_legends_lore',
  'nfl_greatest_hits',
  'nfl_said_it',
  'nfl_nickname_game',
  'nfl_playoff_heroes',
  'nfl_monster_games',
  'nfl_prime_time',
  'nfl_highlight_reel',
  'nfl_comeback_kings',
  'nfl_division_champs',
  'nfl_defense_wins',
  'nfl_frozen_tundra',
]);

// Columns that belong to a time of year: from [month, day] to [month, day], and which columns.
// In its window a column is dealt first (up to two a board), so Thanksgiving week gets Turkey
// Day and Super Bowl week gets a Super Bowl column. The rest of the year it takes its chances.
const IN_SEASON: [[number, number], [number, number], RegExp][] = [
  [[10, 20], [11, 8], /^nfl_blockbuster_trades$/], // the trade deadline
  [[11, 15], [11, 30], /^nfl_thanksgiving$/],
  [[12, 1], [1, 31], /^nfl_frozen_tundra$/],
  [[12, 15], [1, 12], /^nfl_division_champs$/], // the division races
  [[1, 5], [2, 15], /^nfl_(conference_title|playoff_heroes)$/], // the playoffs
  [[1, 25], [2, 15], /^nfl_super_bowl/], // Super Bowl week (and the two before it)
  [[1, 5], [2, 10], /^nfl_(coaching_carousel|head_coaches)$/], // hiring season
  [[2, 20], [3, 8], /^nfl_combine$/],
  [[3, 5], [3, 31], /^nfl_(show_me_the_money|suitcase_club|blockbuster_trades)$/], // free agency
  [[4, 10], [5, 5], /^nfl_(drafted_by_|draft_steals$|mr_irrelevant$|number_one_picks$|rookie_report$|common_thread$)/], // the draft
  [[8, 10], [9, 10], /^nfl_fantasy_studs$/], // fantasy draft season
];

/** How many days this column's current window runs (Infinity when it isn't in season), so the most date-specific column wins a board slot. */
function seasonWindowDays(id: string, date: Date): number {
  const md = (date.getMonth() + 1) * 100 + date.getDate();
  const dayOfYear = (m: number, d: number) => (Date.UTC(2001, m - 1, d) - Date.UTC(2001, 0, 1)) / 86400000;
  let best = Infinity;
  for (const [from, to, ids] of IN_SEASON) {
    const a = from[0] * 100 + from[1], b = to[0] * 100 + to[1];
    if (!ids.test(id) || !(a <= b ? md >= a && md <= b : md >= a || md <= b)) continue;
    best = Math.min(best, (dayOfYear(to[0], to[1]) - dayOfYear(from[0], from[1]) + 365) % 365);
  }
  return best;
}

/** True when this column is in season on this date (today when not given). */
export function isInSeason(id: string, date = new Date()): boolean {
  return seasonWindowDays(id, date) !== Infinity;
}

// Tests deal boards as of a chosen date.
let dealDate: Date | null = null;
export function setDealDate(date: Date | null): void {
  dealDate = date;
}

export function getTotalCategoryCount(): number {
  return getActiveCategories().length + (getLoadedPackStats(activeTopic)?.bucketCount ?? 0);
}

export function getTotalAvailableQuestionCount(): number {
  return getActiveCategories().reduce((n, c) => n + c.clues.length, 0) + (getLoadedPackStats(activeTopic)?.totalClues ?? 0);
}

// ===========================================================================
// PERSISTENCE & ANTI-REPEAT QUESTION TRACKING
// ===========================================================================

// What the group has been shown lives in utils/questionHistory.ts (with the day each was shown),
// shared between the host and the phones so recently seen questions are held back.

/** Whether to hold back what this group has seen. An episode code deals the same boards everywhere, so it ignores history. */
const useHistory = () => !gameRandomSource;

/** True if this group saw the question recently (within HOLD_BACK_DAYS) and it should wait its turn. */
export function isRecentlySeen(id: string): boolean {
  return useHistory() && isHeldBack(id);
}

/** True if the group was asked about someone in this clue in the last few weeks (PEOPLE_HOLD_BACK_DAYS). */
export function isAboutRecentPerson(q: QuestionClue): boolean {
  return useHistory() && (q.people ?? []).some((p) => isPersonHeldBack(p));
}

/** The person a clue asks for, the way its people tag writes the name, or null when its answer is not a person. */
function answerPerson(q: QuestionClue): string | null {
  const who = personKey(q.correctAnswer);
  return q.people?.includes(who) ? who : null;
}

/** True if this clue asks for someone who already was an answer in the last few weeks: the same star is not the answer game after game. */
export function isAnswerResting(q: QuestionClue): boolean {
  const who = answerPerson(q);
  return who !== null && useHistory() && wasAnswerLately(who);
}

/** Questions freshest first (never seen, then seen longest ago). With an episode code, the order given. */
export function freshFirst<T extends {id: string}>(items: T[]): T[] {
  return useHistory() ? freshestFirst(items) : items;
}

// While an episode code deals a game, every random pick comes from it instead of Math.random.
let gameRandomSource: (() => number) | null = null;

/** A random number for dealing a game: from the episode code when there is one. */
export const gameRandom = () => (gameRandomSource ? gameRandomSource() : Math.random());

/** Runs `deal` with every random pick taken from `random` (an episode code's), or Math.random when null. */
export function dealWith<T>(random: (() => number) | null, deal: () => T): T {
  // Prepare the questions first, so that nothing done while loading them uses up the code's numbers.
  getAllCompiledCategories();
  const before = gameRandomSource;
  gameRandomSource = random;
  try {
    return deal();
  } finally {
    gameRandomSource = before;
  }
}

/** Records that the group was just shown these questions (on this device), and who they were about. */
export function markQuestionsSeen(ids: string[]): void {
  markShown(ids);
  const wanted = new Set(ids);
  const shown = [...getActiveCategories().flatMap((cat) => cat.clues), ...cluesOutsideBank()].filter((q) => wanted.has(q.id));
  shown.forEach(markCluePeopleSeen);
}

/** Records who a shown clue was about and who its answer was, on a device that only has the clue itself (a phone, after the reveal). */
export function markCluePeopleSeen(q: QuestionClue): void {
  if (q.people?.length) markPeopleShown(q.people);
  const who = answerPerson(q);
  if (who) markAnswersShown([who]);
}

// The answers of each column as it was last dealt on this device (normalized), so that a game's
// answers can be remembered with its columns once it is under way.
const dealtAnswers = new Map<string, string[]>();

/** Remembers this game's columns (and their answers) on this device, so the next games it hosts deal different ones. */
export function rememberGameColumns(ids: string[]): void {
  rememberColumns(ids, ids.flatMap((id) => dealtAnswers.get(id) ?? []), activeTopic);
}

export function resetSeenQuestions(): void {
  resetHistory();
}

export function getSeenQuestionsCount(): number {
  return shownCount(activeTopic);
}

export function getHeldBackCount(): number {
  return heldBackCount(activeTopic);
}

/**
 * In the hand-written modes a category is thrown away once the group has had a clue of it. The
 * day that was, or undefined while it is unused. Football's columns are never used up: they are
 * big, and refilled every week.
 */
const usedUpDay = (categoryId: string): number | undefined => (activeTopic !== 'NFL' && categoryId !== customColumnId ? categoryUsedDay(categoryId) : undefined);

/** How many of the active mode's categories this group has never had a clue of (all of them for football, which refills its own). */
export function getUnusedCategoryCount(): number {
  return getActiveCategories().filter((c) => usedUpDay(c.id) === undefined).length;
}

export function fisherYatesShuffle<T>(items: T[]): T[] {
  return shuffleWith(items, gameRandom);
}

/** A shuffle by the random source given, so a clue's own (seeded with its id) always gives the same order. */
export function shuffleWith<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * A wrong choice that is the answer of another clue on the same board tells the table that answer is
 * out there, so it is swapped for another one. It depends on the clue and the board alone: an episode
 * code gives the same choices everywhere. A draft round stays: there are only so many.
 */
export function keepAnswersOutOfChoices(board: TriviaCategory[]): TriviaCategory[] {
  const clues = board.flatMap((cat) => cat.clues);
  return board.map((cat) => ({ ...cat, clues: cat.clues.map((q) => withoutAnswersOf(q, clues)) }));
}

/** The clue with none of the other clues' answers among its wrong choices (see keepAnswersOutOfChoices). */
export function withoutAnswersOf(q: QuestionClue, others: QuestionClue[]): QuestionClue {
  const kind = kindOfClue(q);
  const avoid = new Set(others.filter((o) => o.id !== q.id).map((o) => choiceKey(o.correctAnswer, kindOfClue(o))));
  if (/^Round \d+$/.test(q.correctAnswer) || !q.distractors.some((d) => avoid.has(choiceKey(d, kind)))) return q;
  const distractors = q.sheetChoices
    ? q.distractors.filter((d) => !avoid.has(choiceKey(d, kind)))
    : generateSmartDistractors(q.correctAnswer, fillersFrom(q.categoryId, q.sport), q.category, q.distractors, q.clue, kind, q.id, avoid, q.aliases);
  // Better a wrong choice from the board than too few of them.
  for (const d of q.distractors) if (distractors.length < q.distractors.length && !distractors.includes(d)) distractors.push(d);
  return { ...q, distractors };
}

export function createDeterministicHash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

// ===========================================================================
// GAME LENGTH
// Full: 6 categories x 5 clues per round. Short: 5 categories x 3 clues per round.
// Short tiles are worth more so a short game's board adds up to about as much
// as a full game's (15,000 vs 18,000 in Round 1, 30,000 vs 36,000 in Round 2).
// ===========================================================================

export type GameLength = 'FULL' | 'SHORT';

export const BOARD_LAYOUTS: Record<
  GameLength,
  {categories: number; difficulties: number[]; values: Record<'ROUND_1' | 'ROUND_2', number[]>}
> = {
  FULL: {
    categories: 6,
    difficulties: [1, 2, 3, 4, 5],
    values: {ROUND_1: [200, 400, 600, 800, 1000], ROUND_2: [400, 800, 1200, 1600, 2000]},
  },
  SHORT: {
    categories: 5,
    difficulties: [1, 3, 5],
    values: {ROUND_1: [500, 1000, 1500], ROUND_2: [1000, 2000, 3000]},
  },
};

// ===========================================================================
// BOARD GENERATOR
// Within one game:
// 1. No category repeats, and no category type repeats (one college column, one Draft Day
//    decade, one Super Bowl column per game). A board has at most one column of each family
//    (one draft-or-college column ...), plus at least one big-game or famous-season column.
// 2. No question repeats.
// 3. No answer repeats, and no person, stadium or Super Bowl is the subject of two clues.
// 4. A column's tiles rise in level: each holds its row's level, or one near it. A column that
//    could only fill a tile with a clue 2 levels too hard, or 3 too easy, stays off the board
//    while another column can do better.
// From game to game (not with an episode code, which deals the same boards everywhere):
// 5. A column from either of the last two games goes to the back of the line.
// 6. Columns are drawn by how many good ladders of fresh clues they have left, and by how long
//    ago the group last saw them, so the whole bank gets used. A column with none left stays off the board while another has one, and
//    that goes for the two current columns too.
// ===========================================================================

/**
 * A tile's price should match its clue. A good ladder has no clue more than this many levels
 * easier, or harder, than its row: a cheap tile that is far too hard spoils a game more than a
 * dear one that is a gimme.
 */
const MOST_EASIER = 2;
const MOST_HARDER = 1;
/**
 * What a clue two or more levels off its row costs a ladder, by how far it is. It outweighs every
 * soft rule, one that is too hard outweighs any number that are too easy, and each level further
 * costs more than the one before (so a ladder in rising order is always the cheapest).
 */
const TOO_EASY_COST = [0, 0, 1e3, 3e3, 6e3];
const TOO_HARD_COST = [0, 0, 1e5, 3e5, 6e5];
/** What a clue seen lately costs, when nothing but repeats can fill the ladder: more than any level. */
const SEEN_COST = 1e8;
/** What it costs to use up a level the column is short of, for each good ladder lost beyond the one dealt. */
const SCARCE_COST = 3;
/** How many clues are tried for one set of levels before the next set gets its turn. */
const MOST_TRIES = 2000;
/** What a soft rule costs a ladder: more than a clue one level off its row, less than two. */
const WAIT_COST = 3;
/** Columns in season that are dealt first on a board, at most. */
const SEASONAL_PER_BOARD = 2;
/**
 * A column's chances grow with the good ladders it has left, between these two. Past the top one
 * a big column would be back every third game; under the bottom one a small one hardly ever.
 */
const FEWEST_LADDERS = 12;
const MOST_LADDERS = 20;
/** A column that was on the third-last game is drawn this much less often. */
const THIRD_GAME_WEIGHT = 0.5;
/**
 * A column's chances also grow with the days since the group last saw a clue of it: by its first
 * chances again every WAIT_BOOST_DAYS, up to MOST_WAIT_BOOST times. Without this a small column in
 * a big family (the draft decades share one place on a board) is drawn too seldom.
 */
const WAIT_BOOST_DAYS = 7;
const MOST_WAIT_BOOST = 4;
/** After this many days a column whose clues have all been seen no longer waits behind the others. */
const SEEN_THROUGH_DAYS = 21;

const levelOf = (q: QuestionClue): number => Math.max(1, Math.min(5, Math.round(q.difficulty)));

/** How many clues there are of each level (index 0 is not used). */
function countLevels(clues: QuestionClue[]): number[] {
  const byLevel = [0, 0, 0, 0, 0, 0];
  for (const q of clues) byLevel[levelOf(q)]++;
  return byLevel;
}

/** What it costs to have these levels on these rows, for the clues two or more levels off. */
const farCost = (levels: number[], rows: number[]): number =>
  levels.reduce((sum, level, i) => sum + (level < rows[i] ? TOO_EASY_COST[rows[i] - level] : TOO_HARD_COST[level - rows[i]]), 0);

const isFair = (levels: number[], rows: number[]): boolean => levels.every((level, i) => level >= rows[i] - MOST_EASIER && level <= rows[i] + MOST_HARDER);

/**
 * How many good ladders these clues (counted by level) can fill side by side: no tile more than
 * MOST_EASIER levels under its row or MOST_HARDER over it. A column needs no clue of every
 * level for that: one without level 5 has as many as it has level 3 and 4 clues for the top row.
 * Counts no further than `enough`.
 */
export function countLadders(byLevel: number[], rows: number[], enough = Infinity): number {
  const fills = (ladders: number): boolean => {
    const left = [...byLevel];
    // Rows in rising order, each taking the lowest level it may use: what a higher row can also use is left for it.
    for (const row of rows) {
      let need = ladders;
      for (let l = Math.max(1, row - MOST_EASIER); l <= row + MOST_HARDER && need > 0; l++) {
        const take = Math.min(need, left[l] ?? 0);
        if (take > 0) left[l] -= take;
        need -= take;
      }
      if (need > 0) return false;
    }
    return true;
  };
  let most = Math.min(enough, Math.floor(byLevel.reduce((a, b) => a + b, 0) / rows.length));
  while (most > 0 && !fills(most)) most--;
  return most;
}

/** Every way to put these levels on the rows without falling. */
function risingLevels(levels: number[], rows: number): number[][] {
  let out: number[][] = [[]];
  for (let row = 0; row < rows; row++) out = out.flatMap((some) => levels.filter((l) => !some.length || l >= some[some.length - 1]).map((l) => [...some, l]));
  return out;
}

/** What a ladder keeps clear of besides the game's own answers: flagged questions, and the answers of the game before. */
interface Avoid {
  flagged: Set<string>;
  lastAnswers: Set<string>;
}
const whatToAvoid = (): Avoid => ({flagged: flaggedHere(), lastAnswers: useHistory() ? lastGameAnswers(activeTopic) : new Set()});

/**
 * How many good ladders a column can still deal: from clues the group has never seen, and from
 * every clue it hasn't seen lately (those too, plus the ones that are back after their hold-back).
 */
function freshLadders(cat: TriviaCategory, rows: number[], flagged: Set<string>): {unseen: number; fresh: number} {
  const fresh = cat.clues.filter((q) => !flagged.has(q.id) && !isRecentlySeen(q.id));
  const unseen = fresh.filter((q) => !useHistory() || lastShownDay(q.id) === undefined);
  return {unseen: countLadders(countLevels(unseen), rows), fresh: countLadders(countLevels(fresh), rows)};
}

/**
 * The ladder a column is asked for. `clean`: only clues the group hasn't seen lately, no
 * tile priced wrong (see MOST_EASIER), none with an answer that rests. `good`: the same, but a team (or anything
 * else that isn't a person) from the game before may come back. `loose`: people who rest may too,
 * as few as the column allows. `any`: whatever the column can still give.
 */
type LadderKind = 'clean' | 'good' | 'loose' | 'any';

/**
 * Picks a column's ladder, one clue per row, in rising order of level, or null when the column
 * can't give the kind asked for (another column takes the slot). An answer rests when the group
 * had it in the game before, or when it is a person who was an answer in the last few weeks.
 * The level comes before every soft rule: a clue two or more levels off its row is dealt only
 * when no fresh clue of the column is closer, a resting answer included. (A `clean` or `good`
 * ladder that would need one is refused, so the resting answer gets its turn.) Among the ladders
 * left, the one with the fewest clues off their row, the fewest that should wait and the least
 * waste of a level the column is short of is dealt.
 */
function buildLadder(cat: TriviaCategory, rows: number[], usedQuestionIds: Set<string>, usedAnswers: Set<string>, kind: LadderKind, avoid: Avoid): QuestionClue[] | null {
  // Clues not served yet whose answer and people are new this game, shuffled, freshest first: never seen, then seen longest ago.
  const eligible = freshFirst(fisherYatesShuffle(cat.clues.filter((q) => !usedQuestionIds.has(q.id) && !clueOverlaps(q, usedAnswers) && !avoid.flagged.has(q.id))));
  const usable = kind === 'any' ? eligible : eligible.filter((q) => !isRecentlySeen(q.id));
  if (usable.length < rows.length) return null;
  const counts = countLevels(usable);
  const ladders = countLadders(counts, rows, MOST_LADDERS + 1);
  if (!ladders && kind !== 'any') return null;

  // Soft rules: a clue about someone the group met lately waits while another fits. So does one
  // the group has seen before (back after its hold-back) while the column has one it never saw.
  const waits = new Map<QuestionClue, number>();
  const allowed: QuestionClue[] = [];
  for (const q of usable) {
    const personRests = isAnswerResting(q);
    const rests = personRests || avoid.lastAnswers.has(normalizeAnswer(q.correctAnswer));
    const seenBefore = useHistory() && lastShownDay(q.id) !== undefined;
    waits.set(q, (isRecentlySeen(q.id) ? SEEN_COST : 0) + (rests ? 2 * WAIT_COST : 0) + (isAboutRecentPerson(q) ? WAIT_COST : 0) + (seenBefore ? WAIT_COST : 0));
    if (!(kind === 'clean' && rests) && !(kind === 'good' && personRests)) allowed.push(q);
  }
  // By level, the ones that need not wait first.
  const inLevels = (clues: QuestionClue[]): QuestionClue[][] => {
    const byLevel: QuestionClue[][] = [[], [], [], [], [], []];
    for (const q of clues) byLevel[levelOf(q)].push(q);
    return byLevel.map((list) => list.sort((a, b) => waits.get(a)! - waits.get(b)!));
  };

  // A clue of each of these levels, no two of which give each other away, or null.
  // The level with the fewest clues picks first, so a dead end shows at once.
  const pick = (byLevel: QuestionClue[][], ladderLevels: number[]): QuestionClue[] | null => {
    const levels = [...ladderLevels].sort((a, b) => byLevel[a].length - byLevel[b].length || a - b);
    let tries = 0;
    const from = (row: number, start: number, inLadder: Set<string>): QuestionClue[] | null => {
      if (row === levels.length) return [];
      const list = byLevel[levels[row]];
      for (let i = start; i < list.length && tries < MOST_TRIES; i++) {
        if (clueOverlaps(list[i], inLadder)) continue;
        tries++;
        const taken = new Set(inLadder);
        markClueUsed(list[i], taken);
        const above = from(row + 1, levels[row + 1] === levels[row] ? i + 1 : 0, taken);
        if (above) return [list[i], ...above];
      }
      return null;
    };
    return from(0, 0, new Set());
  };

  // Every set of levels the column has clues for, the cheapest first, before any clue has to wait.
  const has = [1, 2, 3, 4, 5].filter((level) => counts[level]);
  const choices = risingLevels(has, rows.length)
    .filter((levels) => (kind === 'any' || isFair(levels, rows)) && has.every((level) => levels.filter((l) => l === level).length <= counts[level]))
    .map((levels) => {
      const far = farCost(levels, rows);
      const left = [...counts];
      for (const level of levels) left[level]--;
      const lost = Math.max(0, ladders - 1 - countLadders(left, rows, ladders - 1));
      return {levels, far, cost: far + 2 * levels.reduce((sum, level, i) => sum + Math.abs(level - rows[i]), 0) + SCARCE_COST * lost};
    })
    .sort((a, b) => a.cost - b.cost);

  const byLevel = inLevels(allowed);
  // The nearest to its rows' levels the column can come at all, resting answers included.
  const all = inLevels(usable);
  const nearest = kind === 'any' ? Infinity : choices.find((c) => pick(all, c.levels))?.far ?? Infinity;
  let best: {ladder: QuestionClue[]; cost: number} | null = null;
  for (const {levels, far, cost} of choices) {
    if (far > nearest || (best && cost >= best.cost)) break;
    const ladder = pick(byLevel, levels);
    if (!ladder) continue;
    const total = cost + ladder.reduce((sum, q) => sum + waits.get(q)!, 0);
    if (!best || total < best.cost) best = {ladder, cost: total};
  }
  if (!best) return null;
  const ladder = [...best.ladder].sort((a, b) => a.difficulty - b.difficulty);
  if (cat.sport !== 'NFL' || cat.id === customColumnId || rows[rows.length - 1] !== 5) return ladder;
  // The most expensive NFL clue is the hardest one this column can still deal without a recent repeat.
  const bottom = ladder[ladder.length - 1];
  if (levelOf(bottom) === 5) return ladder;
  const upper = ladder.slice(0, -1);
  const taken = new Set(usedAnswers);
  for (const q of upper) markClueUsed(q, taken);
  const bottomRecent = isRecentlySeen(bottom.id);
  const candidates = usable
    .filter((q) => levelOf(q) > levelOf(bottom) && !ladder.some((x) => x.id === q.id) &&
      (!isRecentlySeen(q.id) || bottomRecent) &&
      // Not someone the group just had as an answer: a repeat is worse than a slightly easier clue.
      (!isAnswerResting(q) || isAnswerResting(bottom)) && !clueOverlaps(q, taken))
    .sort((a, b) => levelOf(b) - levelOf(a) ||
      Number(isRecentlySeen(a.id)) - Number(isRecentlySeen(b.id)) ||
      (waits.get(a) ?? 0) - (waits.get(b) ?? 0));
  // The other clues of the column must not give the new answer away either.
  const harder = candidates.find((q) => {
    const alone = new Set<string>();
    markClueUsed(q, alone);
    return !upper.some((x) => clueOverlaps(x, alone));
  });
  if (harder) ladder[ladder.length - 1] = harder;
  return ladder.sort((a, b) => a.difficulty - b.difficulty);
}

/** Deals this column's ladder onto a board of this round and marks its clues, answers and people used in the game. Null when it can't fill one. */
function dealLadder(
  cat: TriviaCategory,
  round: 'ROUND_1' | 'ROUND_2',
  gameLength: GameLength,
  usedCategoryIds: Set<string>,
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>,
  kind: LadderKind,
  avoid: Avoid
): TriviaCategory | null {
  const layout = BOARD_LAYOUTS[gameLength];
  const ladder = buildLadder(cat, layout.difficulties, usedQuestionIds, usedAnswers, kind, avoid);
  if (!ladder) return null;
  for (const q of ladder) {
    usedQuestionIds.add(q.id);
    markClueUsed(q, usedAnswers);
  }
  usedCategoryIds.add(cat.id);
  const column = {id: cat.id, title: cat.title, description: cat.description, sport: cat.sport, clues: ladder.map((q, row) => ({...q, value: layout.values[round][row]}))};
  dealtAnswers.set(cat.id, column.clues.map((q) => normalizeAnswer(q.correctAnswer)));
  return column;
}

/**
 * Deals one column ahead of its board: Round 2's current column, before Round 1, so that
 * Round 1 keeps clear of the answers and people that column will ask for, and of no others.
 * Null when the column can't fill a good ladder of clues the group hasn't seen lately (it is
 * left off rather than repeated). An episode code ignores what the group has seen.
 */
export function dealColumnAhead(
  round: 'ROUND_1' | 'ROUND_2',
  categoryId: string,
  usedCategoryIds: Set<string>,
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>,
  gameLength: GameLength = 'FULL'
): TriviaCategory | null {
  const cat = getActiveCategories().find((c) => c.id === categoryId);
  if (!cat || usedCategoryIds.has(cat.id)) return null;
  const deal = (kind: LadderKind) => dealLadder(cat, round, gameLength, usedCategoryIds, usedQuestionIds, usedAnswers, kind, whatToAvoid());
  return deal('good') ?? deal('loose') ?? (useHistory() ? null : deal('any'));
}

/**
 * Deals the host's own column for Round 1 before anything else, so a short Google Sheet never
 * loses its place to a clue with the same answer elsewhere. Null when there is none, and with an
 * episode code (other devices don't have it).
 */
export function dealHostColumn(usedCategoryIds: Set<string>, usedQuestionIds: Set<string>, usedAnswers: Set<string>, gameLength: GameLength = 'FULL'): TriviaCategory | null {
  const own = useHistory() ? getActiveCategories().find((c) => c.id === customColumnId) : undefined;
  return own ? dealLadder(own, 'ROUND_1', gameLength, usedCategoryIds, usedQuestionIds, usedAnswers, 'any', whatToAvoid()) : null;
}

export function generateBoardForRound(
  round: 'ROUND_1' | 'ROUND_2',
  categoryCount = 6,
  usedCategoryIds: Set<string>,
  usedQuestionIds: Set<string>,
  usedAnswers: Set<string>,
  gameLength: GameLength = 'FULL',
  featuredCategoryId?: string,
  /** `dealtFirst`: columns already dealt for this board. `lastResort`: columns to deal only when nothing else fills the board. */
  options: {dealtFirst?: TriviaCategory[]; lastResort?: string[]} = {}
): TriviaCategory[] {
  const allCategories = getActiveCategories();
  const rows = BOARD_LAYOUTS[gameLength].difficulties;
  const history = useHistory();
  const avoid = whatToAvoid();
  const board: TriviaCategory[] = [...(options.dealtFirst ?? [])];
  const familiesOnBoard = new Set(board.map((c) => categoryFamily(c.id)));
  const usedTypes = new Set([...usedCategoryIds].map(categoryType));
  const isStory = (c: {id: string}) => STORY_CATEGORY_IDS.has(c.id);

  // A column that could not give a kind of ladder can't give it later on this board either: the answers in use only grow.
  const failed = new Set<string>();
  const place = (cat: TriviaCategory, kind: LadderKind): boolean => {
    if (board.length >= categoryCount || usedCategoryIds.has(cat.id) || failed.has(kind + cat.id)) return false;
    if (familiesOnBoard.has(categoryFamily(cat.id)) || usedTypes.has(categoryType(cat.id))) return false;
    const column = dealLadder(cat, round, gameLength, usedCategoryIds, usedQuestionIds, usedAnswers, kind, avoid);
    if (!column) {
      failed.add(kind + cat.id);
      return false;
    }
    familiesOnBoard.add(categoryFamily(cat.id));
    usedTypes.add(categoryType(cat.id));
    board.push(column);
    return true;
  };
  // Fills the open slots from these columns, in order, with ladders of the first kind, then of
  // the next. The last slot is kept for a big-game column while the board has none; when none
  // of those fits, any column takes it.
  const fill = (columns: TriviaCategory[], kinds: LadderKind[]) => {
    for (const keepSlotForStory of [true, false]) {
      for (const kind of kinds) {
        for (const cat of columns) {
          if (board.length >= categoryCount) return;
          if (keepSlotForStory && board.length === categoryCount - 1 && !board.some(isStory) && !isStory(cat)) continue;
          place(cat, kind);
        }
      }
    }
  };

  // The host's own column always makes Round 1 (not with an episode code: other devices don't have it).
  const custom = allCategories.find((c) => c.id === customColumnId);
  if (custom && round === 'ROUND_1' && history) place(custom, 'any');
  // The current column comes next, while it has a good ladder the group hasn't seen lately.
  // When it hasn't, it is left off rather than repeated, until the weekly refresh brings new clues.
  const featured = allCategories.find((c) => c.id === featuredCategoryId);
  if (featured && !place(featured, 'good') && !place(featured, 'loose') && !history) place(featured, 'any');

  const keptForLast = new Set([customColumnId, featuredCategoryId, ...(options.lastResort ?? [])]);
  const open = allCategories.filter((c) => !keptForLast.has(c.id) && !usedCategoryIds.has(c.id) && !usedTypes.has(categoryType(c.id)));
  let line: TriviaCategory[];
  // Columns with no good ladder of fresh clues left, and columns from the last two games.
  const dry = new Set<string>();
  // How recent a column is: 0 not on the last two games, 1 on the one before last, 2 on the last, 3 on both.
  const lateness = new Map<string, number>();
  if (!history) {
    // An episode code has to deal the same board on every device, on any day: no history, no calendar.
    line = fisherYatesShuffle(open);
  } else {
    const games = recentGameColumns(activeTopic);
    // Columns whose good ladders are all of clues the group has seen before (back after their hold-back).
    const seenThrough = new Set<string>();
    // Drawn at random, a column's chances growing with the good ladders it has left, so big
    // columns nobody has seen come up more often than small ones nearly used up.
    const draw = new Map<string, number>();
    // Hand-written categories this group has had, by the day they had them.
    const usedUp = new Map<string, number>();
    for (const c of open) {
      lateness.set(c.id, (games[0]?.has(c.id) ? 2 : 0) + (games[1]?.has(c.id) ? 1 : 0));
      // Days since the group last saw anything of the column (a column it never saw has waited forever).
      const waited = today() - c.clues.reduce((last, q) => Math.max(last, lastShownDay(q.id) ?? -Infinity), -Infinity);
      const {unseen, fresh} = freshLadders(c, rows, avoid.flagged);
      const used = usedUpDay(c.id);
      if (used !== undefined) usedUp.set(c.id, used);
      if (!fresh || used !== undefined) dry.add(c.id);
      if (!unseen && waited < SEEN_THROUGH_DAYS) seenThrough.add(c.id);
      const weight = Math.min(MOST_LADDERS, Math.max(FEWEST_LADDERS, unseen || fresh)) * (games[2]?.has(c.id) ? THIRD_GAME_WEIGHT : 1) * Math.min(MOST_WAIT_BOOST, 1 + waited / WAIT_BOOST_DAYS);
      draw.set(c.id, -Math.log(1 - gameRandom()) / weight);
    }
    // The back of the line, from the front: columns the group has seen through, columns from the
    // game before last, columns from the last game, columns from both (a third game in a row),
    // and behind them all the ones that have run dry. Used-up categories are last of all, the
    // one used longest ago first: they only come back when there is nothing else left.
    const back = (c: TriviaCategory) => (usedUp.has(c.id) ? 16 : dry.has(c.id) ? 8 + 2 * lateness.get(c.id)! : 2 * lateness.get(c.id)!) + (seenThrough.has(c.id) ? 1 : 0);
    line = [...open].sort((a, b) => back(a) - back(b) || (usedUp.get(a.id) ?? 0) - (usedUp.get(b.id) ?? 0) || draw.get(a.id)! - draw.get(b.id)!);
    // A column in season is dealt first, if it was not on the last two games. Shortest window
    // first: Super Bowl week's Super Bowl column beats the playoffs-long ones.
    const when = dealDate ?? new Date();
    const seasonal: TriviaCategory[] = [];
    for (const c of line.filter((c) => back(c) < 2 && isInSeason(c.id, when)).sort((a, b) => seasonWindowDays(a.id, when) - seasonWindowDays(b.id, when))) {
      if (seasonal.length < SEASONAL_PER_BOARD && !seasonal.some((x) => categoryFamily(x.id) === categoryFamily(c.id))) seasonal.push(c);
    }
    line = [...seasonal, ...line.filter((c) => !seasonal.includes(c))];
  }

  // Good ladders first, from the columns the group met longest ago, and among those the ones that
  // leave resting answers alone. A column from the last game comes after a player who was an
  // answer lately, and one that was on both of the last two games after everything else that is
  // fresh. Then, so the board always fills, whatever the columns can still give, and last the columns kept back
  // (a current column the group has seen through).
  const fresh = line.filter((c) => !dry.has(c.id));
  const freshAt = (late: number) => {

    const columns = fresh.filter((c) => (lateness.get(c.id) ?? 0) === late);
    if (activeTopic !== 'NFL') return columns;
    // Prefer NFL columns that still have a hard clue for the most expensive row.
    const ready = columns.filter((c) => c.clues.some((q) => levelOf(q) === 5 && !usedQuestionIds.has(q.id) &&
      !avoid.flagged.has(q.id) && !isRecentlySeen(q.id) && !clueOverlaps(q, usedAnswers)));
    const ids = new Set(ready.map((c) => c.id));
    return [...ready, ...columns.filter((c) => !ids.has(c.id))];
  };
  const packTopic = activeTopic === 'POP' || activeTopic === 'CLASSIC' ? activeTopic : null;
  if (packTopic && getLoadedPackStats(packTopic) !== null) {
    // Smarter rotation: keep hand-written categories as premium content (up to 2 per round while fresh ones remain)
    // and fill the rest with dynamically synthesized themed categories from the compact packs.
    const hwTarget = Math.min(2, Math.max(0, categoryCount - board.length));
    const hwCap = board.length + hwTarget;
    for (const cat of freshAt(0)) {
      if (board.length >= hwCap) break;
      place(cat, 'clean') || place(cat, 'good');
    }
    const wantGen = categoryCount - board.length;
    if (wantGen > 0) {
      const recentCols = history ? new Set(recentGameColumns(packTopic).flatMap((s) => [...s])) : new Set<string>();
      const genCols = synthesizeGeneratedCategories(
        packTopic,
        wantGen,
        rows,
        BOARD_LAYOUTS[gameLength].values[round],
        usedCategoryIds,
        familiesOnBoard,
        usedQuestionIds,
        usedAnswers,
        (id) => history && isRecentlySeen(id),
        gameRandom,
        recentCols
      );
      for (const col of genCols) {
        if (board.length >= categoryCount) break;
        familiesOnBoard.add(categoryFamily(col.id));
        dealtAnswers.set(col.id, col.clues.map((q) => normalizeAnswer(q.correctAnswer)));
        board.push(col);
      }
    }
  }
  fill(freshAt(0), ['clean', 'good']);
  fill(freshAt(1), ['clean', 'good']);
  fill(freshAt(0), ['loose']);
  fill(freshAt(2), ['clean', 'good']);
  fill([...freshAt(1), ...freshAt(2)], ['loose']);
  fill(freshAt(3), ['clean', 'good', 'loose']);
  fill(line, ['any']);
  fill(allCategories.filter((c) => c.id !== customColumnId && keptForLast.has(c.id)), ['any']);

  // Shuffle the columns so the current and story columns land anywhere on the board.
  return fisherYatesShuffle(board);
}

/**
 * Categories whose hard clues make a good Final Showdown: big games, legends and famous
 * seasons. Draft rounds, colleges, jersey numbers and trades are left out because a Final
 * like "Round 4" or "Idaho St." ends the game flat.
 */
export const FINAL_CATEGORY_IDS = new Set([
  'nfl_super_bowl',
  'nfl_super_bowl_details',
  'nfl_conference_title',
  'nfl_records',
  'nfl_number_one_picks',
  'nfl_who_am_i',
  'nfl_passing_leaders',
  'nfl_rushing_leaders',
  'nfl_receiving_leaders',
  'nfl_legends_lore',
  'nfl_greatest_hits',
  'nfl_playoff_heroes',
  'nfl_monster_games',
  'nfl_comeback_kings',
  'nfl_division_champs',
  'nfl_defense_wins',
]);

export function pickGeneratedFinalClue(usedQuestionIds: Set<string>, usedAnswers: Set<string>): QuestionClue | null {
  if (activeTopic !== 'POP' && activeTopic !== 'CLASSIC') return null;
  return synthesizeGeneratedFinal(activeTopic, usedQuestionIds, usedAnswers, (id) => useHistory() && isRecentlySeen(id), gameRandom);
}

export function getChampionshipFinalClues(): QuestionClue[] {
  // The other modes' Finals are all written for the job.
  if (activeTopic !== 'NFL') return getBankFinals();
  const allCategories = getActiveCategories().filter((c) => FINAL_CATEGORY_IDS.has(c.id));
  const clues: QuestionClue[] = [];
  const flagged = flaggedHere();
  // The builder marks the clues that are famous enough. A bank from before it did that has no
  // marks at all, and there any hard clue from these columns will have to do.
  const marked = allCategories.some((cat) => cat.clues.some((q) => q.final));

  allCategories.forEach((cat) => {
    cat.clues.forEach((q) => {
      if (flagged.has(q.id)) return;
      // Stadium names make poor Finals: hard to spell and easy to half-know.
      // Numbers and scores ("13", "24-10") make poor Finals too: a near miss is still wrong.
      const kind = answerKind(q.correctAnswer);
      if ((marked ? q.final : q.difficulty >= 4) && !/in this (stadium|building)/i.test(q.clue) && kind !== 'number' && kind !== 'score' && kind !== 'year') {
        clues.push({
          ...q,
          value: 0,
        });
      }
    });
  });

  return clues;
}
