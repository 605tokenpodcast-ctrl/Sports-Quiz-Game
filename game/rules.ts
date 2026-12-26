// Game rules as plain functions: timers, scoring, wagers and how a clue moves from phase to
// phase. Nothing here touches React, sound or the network, so it can be tested on its own.
import {checkTypedAnswer, isSameChoice, type QuestionClue} from '../triviaData';
import type {ActiveClueState, AIDifficulty, Contestant, ContestantId, Countdown} from './types';

// Seconds for each step of a clue.
export const TIMES = {
  dailyDouble: 12, // answering a Daily Double once the wager is in
  aiAnswer: 3.5, // an AI player who buzzed in
  humanAnswer: 8, // a player who buzzed in
  voiceAnswer: 10, // mic-only games give a little longer, so a missed word can be said again
  reopenAfterWrong: 4.5, // buzzers open again after a wrong answer
  reopenAfterTimeout: 5, // buzzers open again after a player ran out of time
  showCorrect: 2.8, // how long the answer stays up after a right answer
  showAnswer: 3, // how long the answer stays up after a miss
  final: 30, // answering the Final Showdown
  finalWager: 60, // entering Final Showdown wagers (two people share one device in pass-and-play)
  goForTwoOffer: 7, // deciding whether to go for two
};

// --- Football scoring: pick-six and go for two ------------------------------------------

/** A right answer right after an opponent missed the same clue pays this much more. */
export const PICK_SIX_MULTIPLIER = 1.5;

/** What a right answer pays with the pick-six bonus, or null when it doesn't apply. */
export function pickSixPayout(prev: ActiveClueState, stake: number): number | null {
  if (prev.isBonusWager || !Object.values(prev.buzzerLockout).some(Boolean)) return null;
  return Math.round((stake * PICK_SIX_MULTIPLIER) / 10) * 10;
}

/** Whether a right answer on this clue earns the offer to go for two. */
export function earnsGoForTwo(prev: ActiveClueState, roundMaxClue: number, humanAnswered: boolean): boolean {
  return humanAnswered && !prev.isBonusWager && !prev.goForTwo && prev.clue.value >= roundMaxClue;
}

/**
 * The follow-up a player goes for two on, as the open clue. It is built from scratch and takes only the
 * tile's place on the board from the clue before it, so nothing else of that clue (a rival's crossed-out
 * answer, its hints, who was locked out) can carry over.
 */
export function goForTwoFollowUp(
  tile: ActiveClueState,
  clue: QuestionClue,
  {who, name, stake, options, clock}: {who: ContestantId; name: string; stake: number; options: string[]; clock: Countdown}
): ActiveClueState {
  return {
    ...clock,
    clue,
    catIndex: tile.catIndex,
    clueIndex: tile.clueIndex,
    phase: 'ANSWERING',
    buzzedContestantId: who,
    buzzerLockout: {coach: false, player: false, analyst: false, player2: false},
    options,
    isBonusWager: true,
    bonusSelectingPlayerId: who,
    bonusWagerInput: stake,
    bonusWagerLocked: true,
    selectedOption: null,
    typedInput: '',
    goForTwo: {who, stage: 'playing'},
    feedbackText: `🏈 GOING FOR TWO! ${name} plays a follow-up for $${stake.toLocaleString()}.`,
  };
}

/**
 * A missed go-for-two costs this share of what a right one pays. The follow-up is as hard as the
 * top-dollar tile that earned it and people get about 4 in 10 of those right, so at even money
 * going for two lost money over a night. 1 is even money.
 */
export const GO_FOR_TWO_MISS_SHARE = 0.5;
export const goForTwoMissCost = (stake: number) => Math.round(stake * GO_FOR_TWO_MISS_SHARE);
/** What a wrong answer takes off the score. */
export const missCost = (prev: ActiveClueState) => (prev.goForTwo?.stage === 'playing' ? goForTwoMissCost(clueStake(prev)) : clueStake(prev));

/**
 * Buzzing while the clue is still being read locks that player out for this long, as on TV,
 * so tapping over and over doesn't beat waiting for the light.
 */
export const EARLY_BUZZ_LOCKOUT_MS = 250;
/** Nobody reacts to the light faster than this, so a phone that reports less (a changed app sending 0) gains nothing. */
export const MIN_REACTION_MS = 100;
/**
 * When a phone's buzz counts as pressed, on the host's clock. A phone sees the buzzer light up
 * a network trip after the host does, so judging by arrival time (even minus the trip back)
 * favors a player on the host device. Instead each phone reports its reaction time from when
 * it showed the light, and the host adds that to when it opened the buzzers: everyone is
 * timed from the moment they could see the light. Older phones without a reaction time fall
 * back to arrival time minus the one-way delay.
 */
export function remoteBuzzTime(openedAt: number, arrivedAt: number, oneWayDelayMs: number, reactionMs?: number): number {
  if (reactionMs === undefined || !Number.isFinite(reactionMs) || reactionMs < 0) return arrivedAt - oneWayDelayMs;
  return Math.min(arrivedAt, openedAt + Math.max(MIN_REACTION_MS, reactionMs));
}
/** The earliest of the buzzes collected for a clue, or null when there is none. */
export function earliestBuzz<T extends {at: number; clueId: string}>(pending: T[], clueId: string): T | null {
  const entries = pending.filter((b) => b.clueId === clueId);
  return entries.length ? entries.reduce((a, b) => (b.at < a.at ? b : a)) : null;
}

/** True when a buzz pressed at `pressedAt` falls inside an early-buzz lockout that ends at `lockedUntil`. */
export const inEarlyBuzzLockout = (pressedAt: number, lockedUntil: number | undefined) =>
  lockedUntil !== undefined && pressedAt < lockedUntil;

// --- Countdowns -------------------------------------------------------------------------

export const startCountdown = (seconds: number, now: number): Countdown => ({endsAt: now + seconds * 1000, leftMs: seconds * 1000, totalMs: seconds * 1000});
export const frozenCountdown = (seconds: number): Countdown => ({endsAt: null, leftMs: seconds * 1000, totalMs: seconds * 1000});

export const msLeft = (c: Countdown, now: number) => (c.endsAt === null ? c.leftMs : Math.max(0, c.endsAt - now));

export const pauseCountdown = <T extends Countdown>(c: T, now: number): T =>
  c.endsAt === null ? c : {...c, endsAt: null, leftMs: msLeft(c, now)};

export const resumeCountdown = <T extends Countdown>(c: T, now: number): T => ({...c, endsAt: now + c.leftMs});

/**
 * True once a running clock is at its end. The host's time-up timer checks this before it acts,
 * because a timer set for an earlier clock (the buzzers', say) can still fire just after a buzz
 * started a new one, and must not time that player out.
 */
export const clockRanOut = (c: Countdown, now: number) => c.endsAt !== null && c.endsAt - now <= 50;

/** Time left as minutes and seconds: "1:00", "0:09". */
export function clockText(ms: number): string {
  const whole = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// Clocks differ between devices, so the host sends how much time is left and each phone
// turns that back into an end time on its own clock.
export const countdownForSync = <T extends Countdown>(c: T, now: number): T & {running: boolean} => ({
  ...c,
  running: c.endsAt !== null,
  leftMs: msLeft(c, now),
});
export const countdownFromSync = <T extends Countdown>(c: T & {running?: boolean}, now: number): T => ({
  ...c,
  endsAt: c.running === false ? null : now + c.leftMs,
});

// --- AI opponents -----------------------------------------------------------------------

export interface AISettings {
  coachSpeed: number; // seconds to buzz, before randomness
  analystSpeed: number;
  coachAcc: number; // chance of a right answer
  analystAcc: number;
  eagerness: number; // how often it goes for the buzzer (see aiBuzzChance)
  finalAcc: number; // chance of a right answer in the Final, whose clues are the hardest in the game
}

/**
 * Tuned with a simulator that plays whole games, so that a solo player wins about 8 games in 10
 * on Easy, 5 to 6 on Medium, 3 to 4 on Hard and 1 to 2 on Expert. A weaker level mostly buzzes
 * later and less often. It doesn't miss much more, or its AIs reach the Final with nothing.
 */
export function aiSettings(difficulty: AIDifficulty): AISettings {
  switch (difficulty) {
    case 'EASY':
      return {coachSpeed: 3.7, analystSpeed: 3.9, coachAcc: 0.67, analystAcc: 0.67, eagerness: 0.4, finalAcc: 0.1};
    case 'HARD':
      return {coachSpeed: 1.4, analystSpeed: 1.4, coachAcc: 0.77, analystAcc: 0.75, eagerness: 0.85, finalAcc: 0.42};
    case 'EXPERT':
      return {coachSpeed: 0.75, analystSpeed: 0.8, coachAcc: 0.8, analystAcc: 0.78, eagerness: 0.67, finalAcc: 0.55};
    case 'MEDIUM':
    default:
      return {coachSpeed: 2.3, analystSpeed: 2.2, coachAcc: 0.72, analystAcc: 0.71, eagerness: 0.8, finalAcc: 0.28};
  }
}

/** Categories each AI is especially good at: Coach Dave knows coaches, big games and teams; Stats Riley knows numbers and players. */
const AI_SPECIALTIES: Record<'coach' | 'analyst', RegExp> = {
  coach: /^nfl_(legends_lore|greatest_hits|said_it|nickname_game|super_bowl|conference_title|head_coaches|coaching_carousel|division_champs|comeback_kings|frozen_tundra|stadiums|records$|franchises|blockbuster_trades)/,
  analyst: /^nfl_(passing|rushing|receiving)_leaders|^nfl_(this_season|this_week|combine|stars_now|playoff_qbs|who_am_i|fantasy_studs|waiver_wire|rookie_report|defense_wins|show_me_the_money)/,
};

/**
 * How likely an AI player is to answer a clue right. `base` is its accuracy for the game's
 * difficulty on an average ($600-level) clue. Easier clues go up and harder ones down, by
 * about 8 points a level, and the AI's specialties add 10 points.
 */
export function aiCorrectChance(base: number, who: 'coach' | 'analyst', difficulty: number, categoryId = ''): number {
  const level = Math.min(5, Math.max(1, difficulty || 3));
  const specialty = AI_SPECIALTIES[who].test(categoryId) ? 0.1 : 0;
  return Math.min(0.98, Math.max(0.15, base + (3 - level) * 0.08 + specialty));
}

/**
 * An AI only buzzes in when it thinks it knows. When it's sure (3 in 4 or better) it goes for it as
 * often as its level is eager to. When a miss is as likely as not it mostly stays off the buzzer.
 */
export const aiBuzzChance = (correctChance: number, eagerness = 1) =>
  Math.min(1, Math.max(0.03, (eagerness * (correctChance - 0.4)) / 0.35));

// --- Wagers -----------------------------------------------------------------------------

// `topClue` is the highest tile on the board in play: $1,000 / $2,000 in a full game,
// $1,500 / $3,000 in a short one.

/** A Daily Double can risk the whole score, or the board's top clue value when the score is lower. */
export const maxDailyDoubleWager = (topClue: number, score: number) => Math.max(topClue, score);
export const clampDailyDoubleWager = (wager: number, topClue: number, score: number) =>
  Math.max(5, Math.min(maxDailyDoubleWager(topClue, score), Math.round(Number(wager)) || 5));
/** The amount a player's Daily Double box starts at. */
export const defaultDailyDoubleWager = (topClue: number, score: number) =>
  Math.min(topClue, maxDailyDoubleWager(topClue, score));

/** Better AI players bet bigger. */
export function aiDailyDoubleWager(accuracy: number, topClue: number, score: number): number {
  const max = maxDailyDoubleWager(topClue, score);
  const bet = accuracy >= 0.78 ? max * 0.9 : accuracy > 0.7 ? max * 0.65 : Math.max(topClue, max * 0.4);
  return Math.max(5, Math.min(max, Math.round(Math.floor(bet) / 50) * 50));
}

/** How long the host waits on another device's Daily Double wager before it may lock the usual amount itself. */
export const HOST_WAGER_LOCK_MS = 15000;
/** How long a phone that dropped gets to come back before its Daily Double wager is locked for it. */
export const AWAY_WAGER_GRACE_MS = 5000;
/**
 * What the host does about a Daily Double wager it is waiting for from a phone. `waitedMs`: how
 * long the wager has been open. `awayMs`: how long that phone has been away, or null when it is there.
 * 'lock': lock the usual wager now, so the clue carries on. 'offer-lock': show the host a button for that.
 */
export function pendingWagerStep(waitedMs: number, awayMs: number | null): 'wait' | 'offer-lock' | 'lock' {
  if (awayMs !== null && awayMs >= AWAY_WAGER_GRACE_MS) return 'lock';
  return waitedMs > HOST_WAGER_LOCK_MS ? 'offer-lock' : 'wait';
}

/**
 * Hail Mary (part of football scoring): what a player who can't catch the leader by doubling their
 * score, or has $0 or less, may wager in the Final, so a right answer puts them $1 ahead of where
 * the leader stands now. Null when it doesn't apply.
 */
export const hailMaryWager = (score: number, leaderScore: number): number | null =>
  score <= 0 || score * 2 < leaderScore ? Math.max(score, leaderScore) - score + 1 : null;

// In the functions below `leaderScore` is the best score in the game when the Hail Mary rule is
// on, and undefined when it is off.

/** Only players with money in the bank play the Final Showdown (the TV rule); the rest sit it out, unless the Hail Mary rule is on. */
export const playsFinal = (score: number, hailMary = false) => hailMary || score > 0;
/** The seats that sit the Final out when it starts. The Hail Mary rule lets everyone in the lineup play. */
export const finalSitters = (contestants: Record<ContestantId, Contestant>, lineup: ContestantId[], hailMary: boolean): ContestantId[] =>
  (Object.keys(contestants) as ContestantId[]).filter((id) => !playsFinal(contestants[id].score, hailMary && lineup.includes(id)));
/** The Final Showdown lets a player bet up to their whole score, or a Hail Mary. */
export const maxFinalWager = (score: number, leaderScore?: number) =>
  (leaderScore === undefined ? null : hailMaryWager(score, leaderScore)) ?? Math.max(0, score);
export const clampFinalWager = (wager: number, score: number, leaderScore?: number) =>
  Math.max(0, Math.min(maxFinalWager(score, leaderScore), Math.round(Number(wager)) || 0));

/**
 * What a person takes into the Final when the wagers lock (by the host, or when the wager clock
 * runs out). `entered` is what is in their wager box, '' when nothing. A player who already sits
 * out stays out. A player whose phone is away and who never locked a wager sits out too, so their
 * score stands. Everyone else plays for what they entered, within their bank: $0 for an empty box.
 */
export function finalWagerAtLock(
  entered: string | number,
  score: number,
  seat: {sitsOut?: boolean; away?: boolean; locked?: boolean} = {},
  leaderScore?: number
): {wager: number; sitsOut: boolean} {
  if (seat.sitsOut || (seat.away && !seat.locked)) return {wager: 0, sitsOut: true};
  return {wager: clampFinalWager(Number(entered), score, leaderScore), sitsOut: false};
}

/**
 * The leader protects some of the lead; everyone else goes big. `rivals` are the other players'
 * scores when the Hail Mary rule is on: then a leader wagers just enough to stay $1 ahead with a
 * right answer whatever a rival does, and an AI with no other way to win throws the Hail Mary.
 */
export function aiFinalWager(score: number, isLeader: boolean, random = Math.random(), rivals?: number[]): number {
  if (!playsFinal(score, Boolean(rivals))) return 0;
  if (rivals?.length) {
    const leaderScore = Math.max(score, ...rivals);
    if (score === leaderScore) {
      const rivalsBest = Math.max(...rivals.map((r) => r + maxFinalWager(r, leaderScore)));
      return clampFinalWager(rivalsBest - score + 1, score, leaderScore);
    }
    const hailMary = hailMaryWager(score, leaderScore);
    if (hailMary !== null) return hailMary;
  }
  const bank = maxFinalWager(score);
  return isLeader ? Math.floor(bank * 0.65) : Math.floor(bank * (0.8 + random * 0.2));
}

// --- Phones that are not there ---------------------------------------------------------

// The host keeps a list of away seats: seat -> the name of the player whose phone dropped, or ''
// for a seat nobody has sat in this game (a phone joined the lobby and left before the start).
// An away seat is skipped: it never gets the pick, takes no part in buzzer races, and nothing
// waits for it. Its score stands, and a phone that comes back carries on in it.
type AwaySeats = Partial<Record<string, string>>;

/** True when the seat's phone is not connected right now. */
export const isAwaySeat = (away: AwaySeats, id: string) => away[id] !== undefined;
/** True for a seat nobody has sat in this game. It is kept free for a late phone. */
export const isEmptySeat = (away: AwaySeats, id: string) => away[id] === '';

/**
 * The phone seats nobody is sitting in when a game with phones starts. The third seat is never
 * one of them: with no phone in it, Stats Riley plays it.
 */
export function emptySeatsAtStart(withPhones: boolean, hostPlays: boolean, connected: string[]): Partial<Record<'player' | 'player2', string>> {
  const empty: Partial<Record<'player' | 'player2', string>> = {};
  if (!withPhones) return empty;
  if (!hostPlays && !connected.includes('player')) empty.player = '';
  if (!connected.includes('player2')) empty.player2 = '';
  return empty;
}

/** Seats that take part in buzzer races and can hold the board. `shared`: pass-and-play or phones, where P2 replaces Coach Dave. */
export const seatsInPlay = (shared: boolean, away: AwaySeats): ContestantId[] =>
  shared ? (['player', 'player2', 'analyst'] as ContestantId[]).filter((id) => !isAwaySeat(away, id)) : ['player', 'coach', 'analyst'];

/**
 * The podium: against the AI players, or everyone sharing the game. A seat nobody sat in (its phone
 * left the lobby before the start) is left out until a phone takes it.
 */
export const lineupOf = (shared: boolean, away: AwaySeats): ContestantId[] =>
  shared ? (['player', 'player2', 'analyst'] as ContestantId[]).filter((id) => !isEmptySeat(away, id)) : ['coach', 'player', 'analyst'];

/**
 * The people who go on the leaderboard and the season table: everyone who played, whether or
 * not their phone is there at the end, but not a seat nobody sat in.
 */
export const peopleWhoPlayed = (lineup: ContestantId[], player3Human: boolean, away: AwaySeats): ContestantId[] =>
  lineup.filter((id) => (id === 'player' || id === 'player2' || (id === 'analyst' && player3Human)) && !isEmptySeat(away, id));

// --- Reading clues aloud ---------------------------------------------------------------

/**
 * About how long the browser's voice takes to read `text` at speech rate `rate`, in seconds.
 * The buzzers open after this when clues are read aloud (or sooner, the moment the reading
 * actually ends), so it errs on the long side.
 */
export function readingSeconds(text: string, minimum: number, rate = 1.2): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(20, Math.max(minimum, Math.round((words / (2.5 * rate) + 1) * 10) / 10));
}

// --- Answers ----------------------------------------------------------------------------

/**
 * Whether a tapped multiple-choice option is the right one. Options are shown without
 * parentheses ("Tom Brady", not "Tom Brady (GOAT)"), so the comparison ignores them too.
 */
/** A choice another player already got wrong on this clue: shown greyed out and can't be picked again. */
export const isRuledOut = (option: string, clue: ActiveClueState): boolean => (clue.wrongPicks ?? []).some((w) => isSameChoice(w, option));

/** What an AI player can say when it gets the clue wrong: a choice everyone else can see that nobody has tried yet. */
export const aiWrongAnswers = (state: ActiveClueState): string[] =>
  (state.options.length ? state.options.filter((o) => !isRightChoice(o, state.clue)) : state.clue.distractors).filter((o) => !isRuledOut(o, state));

export const isRightChoice = (option: string, clue: QuestionClue): boolean => isSameChoice(option, clue.correctAnswer);

/** Multiple choice needs the exact option; typed answers get the usual spelling tolerance. */
export function isFinalAnswerRight(input: string, clue: QuestionClue, options: string[], threshold: number): boolean {
  if (options.length) return isRightChoice(input, clue);
  return checkTypedAnswer(input, clue, threshold);
}

/** Whether `who` may answer the open clue now: it is theirs to answer, and a Daily Double's wager is locked. */
export const mayAnswer = (clue: ActiveClueState | null, who: ContestantId): clue is ActiveClueState =>
  clue !== null && clue.phase === 'ANSWERING' && clue.buzzedContestantId === who && (!clue.isBonusWager || clue.bonusWagerLocked);

/** A contestant's line after answering a clue worth `amount`. */
export function scoreAnswer(c: Contestant, amount: number, correct: boolean, isBonus: boolean): Contestant {
  return correct
    ? {
        ...c,
        score: c.score + amount,
        reaction: 'correct',
        correctCount: c.correctCount + 1,
        bonusHits: (c.bonusHits || 0) + (isBonus ? 1 : 0),
      }
    : {...c, score: c.score - amount, reaction: 'wrong', wrongCount: c.wrongCount + 1};
}

/** The clue difficulty (1 to 5) from which a right answer counts toward NFL Historian. */
export const HARD_CLUE_DIFFICULTY = 4;

/** Adds one answer to a contestant's award stats. */
export function trackAnswer(
  c: Contestant,
  correct: boolean,
  clue: {difficulty: number},
  how: {buzzMs?: number; byVoice?: boolean}
): Contestant {
  const next = {...c};
  if (correct && how.buzzMs !== undefined) {
    next.fastBuzzMs = (c.fastBuzzMs || 0) + how.buzzMs;
    next.fastBuzzes = (c.fastBuzzes || 0) + 1;
  }
  if (clue.difficulty >= HARD_CLUE_DIFFICULTY) {
    next.hardTries = (c.hardTries || 0) + 1;
    if (correct) next.hardRight = (c.hardRight || 0) + 1;
  }
  if (how.byVoice) {
    next.voiceTries = (c.voiceTries || 0) + 1;
    if (correct) next.voiceRight = (c.voiceRight || 0) + 1;
  }
  return next;
}

/** A run this long or longer is a hot streak: a flame on the podium and a call from the host voice. */
export const HOT_STREAK = 3;
export const isOnFire = (c: Pick<Contestant, 'streak'>) => (c.streak || 0) >= HOT_STREAK;

/**
 * Updates everyone's streak after `who` answers: a right answer adds one to theirs and ends
 * everyone else's run, a miss ends theirs.
 */
export function updateStreaks<T extends Record<string, Contestant>>(all: T, who: keyof T, correct: boolean): T {
  const next = {...all};
  for (const id of Object.keys(all) as (keyof T)[]) {
    const streak = id === who ? (correct ? (all[id].streak || 0) + 1 : 0) : correct ? 0 : all[id].streak || 0;
    if (streak !== (all[id].streak || 0)) next[id] = {...all[id], streak};
  }
  return next;
}

// --- Who Am I? hints --------------------------------------------------------------------

/** A new hint shows this often while the buzzers are open. */
export const HINT_SECONDS = 4;

/** How many hints a clue shows one at a time (0 when it shows the whole clue at once, as a Daily Double does). */
export const hintCount = (c: Pick<ActiveClueState, 'clue' | 'isBonusWager'>) =>
  !c.isBonusWager && c.clue.hints && c.clue.hints.length > 1 ? c.clue.hints.length : 0;

/** Seconds a player gets to read a hint that just appeared before an AI can buzz on it. */
export const AI_HINT_READ_SECONDS = 1.5;

/**
 * How long an AI waits on a Who Am I? clue before its normal reaction time starts, in ms.
 * An AI never buzzes on the first hint alone, so a human always gets the opening hint to
 * themselves. It works out who it is after a later hint: hint 2 at least, and each further
 * hint is a coin flip weighted by how likely it is to know (a sure AI tends to go earlier).
 * `shown` hints are already up (after a miss every hint is up and there's no wait).
 */
export function aiWhoAmIWaitMs(
  total: number,
  shown: number,
  correctChance: number,
  random: () => number = Math.random,
  gaps: number[] = []
): number {
  if (total < 2) return 0;
  let needed = 2;
  while (needed < total && random() > correctChance) needed++;
  const from = Math.max(1, shown);
  if (needed - from <= 0) return 0;
  // The wait for each hint still to come (gaps[k - 1] seconds after hint k shows, or the usual gap).
  let wait = 0;
  for (let k = from; k < needed; k++) wait += gaps[k - 1] ?? HINT_SECONDS;
  return (wait + AI_HINT_READ_SECONDS) * 1000;
}

/**
 * Seconds each hint stays up before the next one appears: gaps[k - 1] follows hint k.
 * Read aloud, a hint that takes longer than the usual gap to say gets the time it needs, so
 * the next hint never cuts it off. The first hint is read before the buzzers open.
 */
export function hintGaps(hints: string[] | undefined, readAloud: boolean, rate: number): number[] {
  if (!hints || hints.length < 2) return [];
  // A number is said as several words ("1994", "218th"), so it counts for three.
  const spoken = (h: string) => h.replace(/\S*\d\S*/g, 'one two three');
  return hints.slice(0, -1).map((h, i) => (readAloud && i > 0 ? Math.max(HINT_SECONDS, readingSeconds(spoken(h), 0, rate) + 0.5) : HINT_SECONDS));
}

/** A tile's value with `shown` of `total` hints up: full with one hint, then down by equal steps (rounded to $100). */
export const hintValue = (value: number, shown: number, total: number) =>
  total ? Math.max(100, Math.round((value * (total - Math.min(shown, total) + 1)) / total / 100) * 100) : value;

/** The clue text players can see right now: the hints so far, or the whole clue. */
export function shownClueText(c: Pick<ActiveClueState, 'clue' | 'isBonusWager' | 'phase' | 'hintsShown'>): string {
  const n = hintCount(c);
  if (!n || c.phase === 'REVEALED') return c.clue.clue;
  return c.clue.hints!.slice(0, Math.max(1, c.hintsShown ?? 1)).join(' ');
}

/** What the clue is worth right now: the wager, the value when the current player buzzed, or the value at this hint. */
export function currentWorth(c: ActiveClueState): number {
  if (c.isBonusWager) return c.bonusWagerInput;
  if (c.stakeAtBuzz !== undefined) return c.stakeAtBuzz;
  const n = hintCount(c);
  return n ? hintValue(c.clue.value, c.hintsShown ?? 1, n) : c.clue.value;
}

/** What a clue is worth to the player answering it. */
export const clueStake = (clue: ActiveClueState) => currentWorth(clue);

export type AnswerHow =
  | {kind: 'player'; answer: string; byVoice?: boolean} // a person picked, typed or said an answer
  | {kind: 'ai'; answer: string} // an AI player said an answer
  | {kind: 'timeout'}; // the answer clock ran out

/**
 * The clue after `who` answered. A right answer reveals it. A wrong one locks that player out
 * and reopens the buzzers, unless it was a Daily Double or nobody is left to buzz.
 */
export function resolveAnswer(
  prev: ActiveClueState,
  who: ContestantId,
  correct: boolean,
  how: AnswerHow,
  ctx: {name: string; buzzerSeats: ContestantId[]; now: number}
): ActiveClueState {
  const stake = clueStake(prev).toLocaleString();
  const right = prev.clue.correctAnswer;
  const selectedOption = how.kind === 'player' ? how.answer : prev.selectedOption;

  if (correct) {
    return {
      ...prev,
      ...startCountdown(TIMES.showCorrect, ctx.now),
      phase: 'REVEALED',
      selectedOption,
      feedbackText:
        how.kind === 'ai'
          ? `${ctx.name} is CORRECT with "${how.answer}"! (+$${stake})`
          : `CORRECT! ${ctx.name} earned +$${stake} and won Board Control!`,
    };
  }

  const buzzerLockout = {...prev.buzzerLockout, [who]: true};
  const wrongPicks = how.kind !== 'timeout' && how.answer.trim() ? [...(prev.wrongPicks ?? []), how.answer] : prev.wrongPicks;
  const nobodyLeft = ctx.buzzerSeats.every((id) => buzzerLockout[id]);
  if (prev.isBonusWager || nobodyLeft) {
    return {
      ...prev,
      ...startCountdown(TIMES.showAnswer, ctx.now),
      phase: 'REVEALED',
      selectedOption,
      buzzerLockout,
      wrongPicks,
      feedbackText:
        how.kind === 'ai'
          ? `${ctx.name} said "${how.answer}" (Incorrect). Correct was: ${right}`
          : how.kind === 'timeout'
          ? `Time expired! Correct answer: ${right}`
          : `INCORRECT! (-$${missCost(prev).toLocaleString()}) Correct answer: ${right}`,
    };
  }

  const reopenFor = how.kind === 'timeout' ? TIMES.reopenAfterTimeout : TIMES.reopenAfterWrong;
  const hints = hintCount(prev);
  return {
    ...prev,
    ...startCountdown(reopenFor, ctx.now),
    phase: 'BUZZER_OPEN',
    buzzedContestantId: null,
    buzzerLockout,
    wrongPicks,
    // After a miss everyone sees every hint, and the clue is worth its lowest value.
    ...(hints ? {hintsShown: hints, stakeAtBuzz: undefined} : {}),
    feedbackText:
      how.kind === 'ai'
        ? `${ctx.name} said "${how.answer}" (Incorrect, -$${stake}). Buzzers re-opened!`
        : how.kind === 'timeout'
        ? `${ctx.name} timed out! Buzzers re-opened!`
        : `${ctx.name} was Incorrect (-$${stake}). Buzzers re-opened!`,
  };
}

/** The clue once the current phase's clock runs out, before any answer is scored. */
export type ClueTimeUp =
  | {kind: 'buzzers-open'; next: ActiveClueState}
  | {kind: 'nobody-buzzed'; next: ActiveClueState}
  | {kind: 'answer-timed-out'; who: ContestantId}
  | {kind: 'done'};

export function clueTimeUp(prev: ActiveClueState, questionTimeLimit: number, now: number, gaps?: number[]): ClueTimeUp {
  switch (prev.phase) {
    case 'READING':
      return {
        kind: 'buzzers-open',
        next: {
          ...prev,
          // A Who Am I? clue keeps the buzzers open long enough for every hint to show.
          ...startCountdown(questionTimeLimit + (gaps && hintCount(prev) ? gaps.reduce((x, y) => x + y, 0) : Math.max(0, hintCount(prev) - 1) * HINT_SECONDS), now),
          phase: 'BUZZER_OPEN',
          feedbackText: 'BUZZERS ACTIVE! Buzz in now!',
        },
      };
    case 'BUZZER_OPEN':
      return {
        kind: 'nobody-buzzed',
        next: {
          ...prev,
          ...startCountdown(TIMES.showAnswer, now),
          phase: 'REVEALED',
          feedbackText: `Time's up! Correct answer: ${prev.clue.correctAnswer}`,
        },
      };
    case 'ANSWERING':
      return prev.buzzedContestantId ? {kind: 'answer-timed-out', who: prev.buzzedContestantId} : {kind: 'done'};
    case 'REVEALED':
    default:
      return {kind: 'done'};
  }
}

/**
 * Hides `count` Daily Doubles on a board, each in a different column. Changes the board's clues in place.
 */
export function placeDailyDoubles(board: {clues: {isBonusWager?: boolean}[]}[], count: number, random: () => number = Math.random): void {
  const cols = board.map((_, i) => i);
  for (let n = 0; n < count && cols.length; n++) {
    const col = cols.splice(Math.floor(random() * cols.length), 1)[0];
    const clues = board[col].clues;
    if (!clues.length) continue;
    clues[Math.floor(random() * clues.length)].isBonusWager = true;
  }
}
