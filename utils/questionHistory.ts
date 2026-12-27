// Question freshness: which questions this group has been shown, and when.
//
// Every device (host, phones, stream screen) remembers each question it was shown and the day
// it was shown. When a phone joins, it hands its history to the host, and the host hands the
// group's history back, so whichever device hosts next holds back what the group saw recently.
//
// Dealing prefers, in order: questions never seen, then ones seen more than HOLD_BACK_DAYS ago
// (oldest first), and only then questions seen recently (oldest first), so a board always fills.
//
// The people a question was about are remembered the same way, for PEOPLE_HOLD_BACK_DAYS, so a
// player who came up last week waits a few weeks before the group gets another clue about him.
// So is the person who was its answer, so the same star isn't the answer week after week.
// And each device remembers the columns of the last three games it hosted, so the next ones deal
// others, and the answers of the last one, so they wait a game too.
//
// The Pop Culture and Classic modes throw their questions away: once a clue of a category has been
// shown, the whole category is used up for this group, for good, and a Final is asked once. (Only
// when a group has played every last one do the oldest come back.)

import {topicFrom, topicOfId, type GameTopic} from '../game/topics';

const STORAGE_KEY = 'sports_arena_question_history_v1';
// The old per-device list (no dates). Read once and folded in as seen today.
const OLD_SEEN_KEY = 'sports_arena_seen_hashes_v20';
const OLD_COUNT_KEY = 'sports_arena_seen_count_v20';

/** A question seen within this many days is held back while anything fresher fits. */
export const HOLD_BACK_DAYS = 90;
/** History older than this is forgotten. */
const KEEP_DAYS = 365;
/** A person the group was asked about within this many days is held back while a clue about someone else fits. */
export const PEOPLE_HOLD_BACK_DAYS = 21;
/** People are kept in the same history as questions, under this prefix ("p:tombrady"). */
const PERSON = 'p:';
/** And the people who were an answer, under this one ("a:tombrady"). */
const ANSWER = 'a:';
const isName = (id: string) => id.startsWith(PERSON) || id.startsWith(ANSWER);
/** And the used-up categories of the hand-written modes, under this one ("c:pop_80s_action_heroes"). */
const CATEGORY = 'c:';
/** The category in the id of a hand-written clue ("pop_80s_action_heroes__1f0c22ab"), or null for anything else. */
const categoryInId = (id: string): string | null => (topicOfId(id) !== 'NFL' && !id.startsWith('final_') && id.includes('__') ? id.split('__')[0] : null);
/** What is thrown away once it has been shown: hand-written categories, their clues and Finals. */
const isUsedUpOnce = (id: string) => topicOfId(id) !== 'NFL';
/** How many days an entry is kept. A used-up category and a Final are remembered for good. */
const keepDays = (id: string) => (isName(id) ? PEOPLE_HOLD_BACK_DAYS : isUsedUpOnce(id) && !categoryInId(id) ? Infinity : KEEP_DAYS);
const LAST_COLUMNS_KEY = 'sports_arena_last_columns_v1';
/** The last games' columns stop mattering after this many days. */
const LAST_COLUMNS_DAYS = 30;
/** How many games' columns a device remembers. */
const GAMES_REMEMBERED = 3;
/** A game this device hosted: its mode, the day, its columns, and its answers (normalized). */
interface RememberedGame {
  topic: GameTopic;
  day: number;
  ids: string[];
  answers: string[];
}

/** Day number (days since 1970, local time) a question was last shown, by question id. */
const lastShown = new Map<string, number>();
let hydrated = false;

/** What travels between devices: question ids grouped by the day they were last shown. */
export type SharedHistory = Record<string, string[]>;

export function today(now = Date.now()): number {
  const d = new Date(now);
  return Math.floor((now - d.getTimezoneOffset() * 60000) / 86400000);
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  const ls = storage();
  if (!ls) return;
  try {
    const raw = ls.getItem(STORAGE_KEY);
    if (raw) addShared(JSON.parse(raw));
    const old = ls.getItem(OLD_SEEN_KEY);
    if (old) {
      // We don't know when these were seen, so treat them as seen today: held back for a while.
      const ids: unknown = JSON.parse(old);
      const day = today();
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && !lastShown.has(id)) lastShown.set(id, day);
      ls.removeItem(OLD_SEEN_KEY);
      ls.removeItem(OLD_COUNT_KEY);
      save();
    }
  } catch {}
}

function save(): void {
  const ls = storage();
  if (!ls) return;
  try {
    ls.setItem(STORAGE_KEY, JSON.stringify(exportHistory()));
  } catch {}
}

/** Folds a shared history in, keeping the later day for a question both sides know. Returns how many questions were new or newer. */
function addShared(history: unknown): number {
  if (!history || typeof history !== 'object') return 0;
  const now = today();
  let changed = 0;
  for (const [dayKey, ids] of Object.entries(history as Record<string, unknown>)) {
    const day = Math.min(Number(dayKey), now); // a phone with its clock set ahead can't hold a question back forever
    if (!Number.isFinite(day) || !Array.isArray(ids)) continue;
    for (const id of ids) {
      if (typeof id !== 'string' || id.length > 64 || now - day > Math.max(KEEP_DAYS, keepDays(id))) continue;
      const had = lastShown.get(id);
      if (had === undefined || had < day) {
        lastShown.set(id, day);
        changed++;
      }
    }
  }
  return changed;
}

/** Records that these questions were just shown on this device. */
export function markShown(ids: string[], now = Date.now()): void {
  hydrate();
  const day = today(now);
  let changed = false;
  const categories = new Set(ids.map(categoryInId).filter((c): c is string => c !== null));
  for (const id of [...ids, ...[...categories].map((c) => CATEGORY + c)]) {
    if (lastShown.get(id) === day) continue;
    lastShown.set(id, day);
    changed = true;
  }
  if (changed) save();
}

/** This device's history to hand to another device (only the last year, and what is used up for good). */
export function exportHistory(): SharedHistory {
  hydrate();
  const now = today();
  const out: SharedHistory = {};
  for (const [id, day] of lastShown) {
    if (now - day > keepDays(id)) continue;
    (out[day] ||= []).push(id);
  }
  return out;
}

/** Records that the group was just asked about these people (normalized names). */
export function markPeopleShown(names: string[], now = Date.now()): void {
  markShown(names.map((n) => PERSON + n), now);
}

/** True if the group was asked about this person within PEOPLE_HOLD_BACK_DAYS. */
export function isPersonHeldBack(name: string, now = today()): boolean {
  const day = lastShownDay(PERSON + name);
  return day !== undefined && now - day < PEOPLE_HOLD_BACK_DAYS;
}

/** Records that these people (normalized names) were just the answer to a clue. */
export function markAnswersShown(names: string[], now = Date.now()): void {
  markShown(names.map((n) => ANSWER + n), now);
}

/** True if this person was the answer to a clue the group got within PEOPLE_HOLD_BACK_DAYS. */
export function wasAnswerLately(name: string, now = today()): boolean {
  const day = lastShownDay(ANSWER + name);
  return day !== undefined && now - day < PEOPLE_HOLD_BACK_DAYS;
}

/** The games of every mode this device hosted lately, newest first (none that are too long ago or in the future). */
function rememberedGames(): RememberedGame[] {
  const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.length <= 64) : []);
  try {
    const saved = JSON.parse(storage()?.getItem(LAST_COLUMNS_KEY) ?? 'null');
    // Before three games were kept, this held the last game alone: {day, ids}.
    const games: unknown[] = saved && Array.isArray(saved.games) ? saved.games : saved && Array.isArray(saved.ids) ? [saved] : [];
    const now = today();
    return games
      .filter((g): g is {topic?: unknown; day: unknown; ids: unknown; answers?: unknown} => Boolean(g) && typeof g === 'object')
      .map((g) => ({topic: topicFrom(g.topic), day: Number(g.day), ids: strings(g.ids), answers: strings(g.answers)}))
      .filter((g) => Number.isFinite(g.day) && g.day <= now && now - g.day <= LAST_COLUMNS_DAYS && g.ids.length > 0);
  } catch {}
  return [];
}

/**
 * Remembers the columns (and answers) of the game being played on this device. The host calls
 * this as each clue opens, and a category draft strikes columns on the way, so a list that only
 * drops or adds columns to the newest game is that game again, not a new one.
 */
export function rememberColumns(ids: string[], answers: string[] = [], topic: GameTopic = 'NFL'): void {
  if (!ids.length) return;
  const all = rememberedGames();
  const games = all.filter((g) => g.topic === topic);
  const newest = games[0];
  const sameGame = newest && (ids.every((id) => newest.ids.includes(id)) || newest.ids.every((id) => ids.includes(id)));
  // A game picked up after a reload comes without its answers: keep the ones remembered before.
  const game: RememberedGame = {topic, day: today(), ids, answers: answers.length || !sameGame ? answers : newest.answers};
  try {
    // Each mode remembers its own last games, so a football night in between changes nothing.
    const kept = [game, ...games.slice(sameGame ? 1 : 0)].slice(0, GAMES_REMEMBERED);
    storage()?.setItem(LAST_COLUMNS_KEY, JSON.stringify({games: [...kept, ...all.filter((g) => g.topic !== topic)]}));
  } catch {}
}

/** The columns of the last games of a mode this device hosted, newest first (up to three, none from long ago). */
export function recentGameColumns(topic: GameTopic = 'NFL'): Set<string>[] {
  return rememberedGames().filter((g) => g.topic === topic).slice(0, GAMES_REMEMBERED).map((g) => new Set(g.ids));
}

/** The columns of the last game played on this device (empty when that was long ago). */
export function lastGameColumns(): Set<string> {
  return recentGameColumns()[0] ?? new Set();
}

/** The answers (normalized) of the last game of a mode played on this device (empty when that was long ago). */
export function lastGameAnswers(topic: GameTopic = 'NFL'): Set<string> {
  return new Set(rememberedGames().find((g) => g.topic === topic)?.answers ?? []);
}

/** Adds another device's history to this one's and saves it. Returns how many questions it added or moved forward. */
export function mergeHistory(history: unknown): number {
  hydrate();
  const changed = addShared(history);
  if (changed) save();
  return changed;
}

/** The day a question was last shown to this group, or undefined if never. */
export function lastShownDay(id: string): number | undefined {
  hydrate();
  return lastShown.get(id);
}

/** True if the group was shown this question within HOLD_BACK_DAYS, or ever, for one that is thrown away after use. */
export function isHeldBack(id: string, now = today()): boolean {
  const day = lastShownDay(id);
  return day !== undefined && (isUsedUpOnce(id) || now - day < HOLD_BACK_DAYS);
}

/** The day the group last had this hand-written category, or undefined while it is still unused. */
export function categoryUsedDay(categoryId: string): number | undefined {
  return lastShownDay(CATEGORY + categoryId);
}

const isQuestion = (id: string) => !isName(id) && !id.startsWith(CATEGORY);

/** How many of a mode's questions this group has been shown (within the last year). */
export function shownCount(topic: GameTopic = 'NFL'): number {
  hydrate();
  const now = today();
  let n = 0;
  for (const [id, day] of lastShown) if (isQuestion(id) && topicOfId(id) === topic && now - day <= KEEP_DAYS) n++;
  return n;
}

/** How many of a mode's questions are being held back right now. */
export function heldBackCount(topic: GameTopic = 'NFL'): number {
  hydrate();
  const now = today();
  let n = 0;
  for (const id of lastShown.keys()) if (isQuestion(id) && topicOfId(id) === topic && isHeldBack(id, now)) n++;
  return n;
}

export function resetHistory(): void {
  lastShown.clear();
  hydrated = true;
  const ls = storage();
  try {
    ls?.removeItem(STORAGE_KEY);
    ls?.removeItem(LAST_COLUMNS_KEY);
    ls?.removeItem(OLD_SEEN_KEY);
    ls?.removeItem(OLD_COUNT_KEY);
  } catch {}
}

/**
 * Orders questions freshest first: never seen (in the order given, so pass them shuffled),
 * then seen longest ago. Sorting is stable, so equal days keep the given (shuffled) order.
 */
export function freshestFirst<T extends {id: string}>(items: T[]): T[] {
  hydrate();
  const rank = (q: T) => lastShown.get(q.id) ?? -1;
  return [...items].sort((a, b) => rank(a) - rank(b));
}
