[... earlier output omitted: 737 lines, 36748 characters dropped from the start ...]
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
  EXTERNAL_SPECS.find((c) => c.id === id)?.family ?? CATEGORY_FAMILIES.find(([re]) => re.test(id))?.[1] ?? id;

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
  return getActiveCategories().length;
}

export function getTotalAvailableQuestionCount(): number {
  return getActiveCategories().reduce((n, c) => n + c.clues.length, 0);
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
      (!isRecentlySeen(q.id) || bottomRecent) && !clueOverlaps(q, taken))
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
