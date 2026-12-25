// Checks the game rules: clocks, wagers and how a clue moves on after an answer.
// Usage: npm run test:rules
import assert from 'node:assert/strict';
import {
  aiFinalWager,
  clampDailyDoubleWager,
  clampFinalWager,
  playsFinal,
  finalSitters,
  lineupOf,
  aiWrongAnswers,
  hailMaryWager,
  maxFinalWager,
  readingSeconds,
  clueTimeUp,
  countdownForSync,
  countdownFromSync,
  frozenCountdown,
  msLeft,
  pauseCountdown,
  resolveAnswer,
  resumeCountdown,
  scoreAnswer,
  startCountdown,
  TIMES,
  trackAnswer,
  EARLY_BUZZ_LOCKOUT_MS,
  inEarlyBuzzLockout,
  aiCorrectChance,
  aiBuzzChance,
  aiSettings,
  aiDailyDoubleWager,
  updateStreaks,
  isOnFire,
  remoteBuzzTime,
  HINT_SECONDS,
  hintGaps,
  aiWhoAmIWaitMs,
  hintValue,
  shownClueText,
  currentWorth,
  clueStake,
  MIN_REACTION_MS,
  earliestBuzz,
  clockRanOut,
  clockText,
  pendingWagerStep,
  AWAY_WAGER_GRACE_MS,
  HOST_WAGER_LOCK_MS,
  finalWagerAtLock,
  isAwaySeat,
  isEmptySeat,
  emptySeatsAtStart,
  seatsInPlay,
  peopleWhoPlayed,
  mayAnswer,
  defaultDailyDoubleWager,
  maxDailyDoubleWager,
} from '../game/rules';
import {streakLine} from '../utils/speech';
import {recapAwards} from '../game/recap';
import type {ActiveClueState, Contestant, ContestantId} from '../game/types';

let failed = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${(e as Error).message.split('\n')[0]}`);
  }
};

const now = 1_000_000;
const seats: ContestantId[] = ['player', 'coach', 'analyst'];
const clue = (over: Partial<ActiveClueState> = {}): ActiveClueState => ({
  clue: {id: 'q1', category: 'TEST', value: 400, clue: 'Who?', correctAnswer: 'Tom Brady', aliases: [], distractors: ['A', 'B', 'C'], sport: 'NFL', difficulty: 2},
  catIndex: 0,
  clueIndex: 1,
  phase: 'ANSWERING',
  buzzedContestantId: 'player',
  buzzerLockout: {coach: false, player: false, analyst: false, player2: false},
  ...startCountdown(8, now),
  options: [],
  isBonusWager: false,
  bonusSelectingPlayerId: 'player',
  bonusWagerInput: 400,
  bonusWagerLocked: false,
  selectedOption: null,
  typedInput: '',
  feedbackText: '',
  ...over,
});
const ctx = {name: 'Sam', buzzerSeats: seats, now};

check('a countdown runs down and stops at zero', () => {
  const c = startCountdown(5, now);
  assert.equal(msLeft(c, now + 2000), 3000);
  assert.equal(msLeft(c, now + 9000), 0);
});

check('pausing keeps the time left and resuming picks up from there', () => {
  const paused = pauseCountdown(startCountdown(10, now), now + 4000);
  assert.equal(paused.endsAt, null);
  assert.equal(msLeft(paused, now + 60_000), 6000);
  const resumed = resumeCountdown(paused, now + 60_000);
  assert.equal(msLeft(resumed, now + 61_000), 5000);
});

check('a phone with a different clock counts down from the time left', () => {
  const sent = countdownForSync(startCountdown(10, now), now + 3000);
  const phone = countdownFromSync(sent, 50); // the phone's clock reads 50
  assert.equal(msLeft(phone, 50 + 1000), 6000);
  const frozen = countdownFromSync(countdownForSync(frozenCountdown(12), now), 50);
  assert.equal(frozen.endsAt, null);
  assert.equal(msLeft(frozen, 99_999), 12_000);
});

check('a right answer reveals the clue', () => {
  const next = resolveAnswer(clue(), 'player', true, {kind: 'player', answer: 'Tom Brady'}, ctx);
  assert.equal(next.phase, 'REVEALED');
  assert.equal(next.selectedOption, 'Tom Brady');
  assert.equal(msLeft(next, now), TIMES.showCorrect * 1000);
});

check('a wrong answer locks that player out and reopens the buzzers', () => {
  const next = resolveAnswer(clue(), 'player', false, {kind: 'player', answer: 'Eli'}, ctx);
  assert.equal(next.phase, 'BUZZER_OPEN');
  assert.equal(next.buzzedContestantId, null);
  assert.equal(next.buzzerLockout.player, true);
  assert.equal(msLeft(next, now), TIMES.reopenAfterWrong * 1000);
});

check('a timeout reopens the buzzers for a little longer', () => {
  const next = resolveAnswer(clue(), 'player', false, {kind: 'timeout'}, ctx);
  assert.equal(next.phase, 'BUZZER_OPEN');
  assert.match(next.feedbackText, /timed out/);
  assert.equal(msLeft(next, now), TIMES.reopenAfterTimeout * 1000);
});

check('the last player to miss ends the clue', () => {
  const lockout = {coach: true, player: false, analyst: true, player2: false};
  const next = resolveAnswer(clue({buzzerLockout: lockout}), 'player', false, {kind: 'ai', answer: 'B'}, ctx);
  assert.equal(next.phase, 'REVEALED');
  assert.match(next.feedbackText, /Correct was: Tom Brady/);
});

check('a missed Daily Double ends the clue', () => {
  const next = resolveAnswer(clue({isBonusWager: true}), 'player', false, {kind: 'player', answer: 'x'}, ctx);
  assert.equal(next.phase, 'REVEALED');
});

check('the clock moves a clue from reading to buzzers to the answer', () => {
  const reading = clueTimeUp(clue({phase: 'READING', buzzedContestantId: null}), 12, now);
  assert.equal(reading.kind, 'buzzers-open');
  if (reading.kind !== 'buzzers-open') return;
  assert.equal(msLeft(reading.next, now), 12_000);
  const open = clueTimeUp(reading.next, 12, now);
  assert.equal(open.kind, 'nobody-buzzed');
  assert.deepEqual(clueTimeUp(clue(), 12, now), {kind: 'answer-timed-out', who: 'player'});
  assert.deepEqual(clueTimeUp(clue({phase: 'REVEALED'}), 12, now), {kind: 'done'});
});

check('scores go up and down by the stake', () => {
  const c: Contestant = {id: 'player', name: 'Sam', shortName: 'P1', title: '', score: 1000, reaction: 'idle', correctCount: 0, wrongCount: 0, wager: 0};
  const right = scoreAnswer(c, 400, true, true);
  assert.equal(right.score, 1400);
  assert.equal(right.correctCount, 1);
  assert.equal(right.bonusHits, 1);
  const wrong = scoreAnswer(c, 400, false, false);
  assert.equal(wrong.score, 600);
  assert.equal(wrong.wrongCount, 1);
});

check('wagers stay inside the limits', () => {
  assert.equal(clampDailyDoubleWager(99_999, 1000, 300), 1000);
  assert.equal(clampDailyDoubleWager(99_999, 2000, 300), 2000);
  assert.equal(clampDailyDoubleWager(99_999, 3000, 300), 3000);
  assert.equal(clampDailyDoubleWager(5000, 1000, 6000), 5000);
  assert.equal(clampDailyDoubleWager(-50, 1000, 0), 5);
  assert.equal(clampFinalWager(99_999, 2500), 2500);
  assert.equal(clampFinalWager(99_999, -400), 0);
  assert.equal(clampFinalWager(500, 0), 0);
  assert.equal(clampFinalWager(-5, 2500), 0);
  assert.equal(aiFinalWager(10_000, true), 6500);
  assert.equal(aiFinalWager(-100, false), 0);
  assert.equal(aiFinalWager(0, true), 0);
  assert.ok(playsFinal(200) && !playsFinal(0) && !playsFinal(-600), 'only players with money play the Final');
});

check('Hail Mary: who gets it and how much', () => {
  assert.equal(hailMaryWager(4000, 10_000), 6001, 'doubling is not enough: $1 past the leader');
  assert.equal(hailMaryWager(5000, 10_000), null, 'doubling ties the leader');
  assert.equal(hailMaryWager(6000, 10_000), null);
  assert.equal(hailMaryWager(10_000, 10_000), null, 'the leader');
  assert.equal(hailMaryWager(0, 10_000), 10_001);
  assert.equal(hailMaryWager(-800, 10_000), 10_801);
  assert.equal(hailMaryWager(-800, -300), 501, 'nobody has money');
  assert.equal(hailMaryWager(-300, -300), 1, 'a leader without money can still play for $1');
  assert.equal(hailMaryWager(0, 0), 1);
  for (const [score, leader] of [[4000, 10_000], [0, 700], [-2500, 12_345], [1, 3]]) {
    assert.equal(score + hailMaryWager(score, leader)!, leader + 1);
    assert.equal(clampFinalWager(99_999_999, score, leader), leader - score + 1, 'the host allows it and no more');
    assert.equal(clampFinalWager(99_999_999, score), Math.max(0, score), 'not with the rule off');
  }
  assert.equal(clampFinalWager(99_999, 6000, 10_000), 6000, 'someone who can catch up bets their bank at most');
  assert.equal(clampFinalWager(-5, -200, 900), 0);
  assert.ok(playsFinal(0, true) && playsFinal(-900, true), 'everyone plays the Final');
  assert.deepEqual(finalWagerAtLock('6001', 4000, {}, 10_000), {wager: 6001, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('6001', 4000), {wager: 4000, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('500', -100, {away: true}, 900), {wager: 0, sitsOut: true});
});

check('who sits the Final out follows the Hail Mary switch and the lineup', () => {
  const at = (score: number) => ({score, sitsOutFinal: score > 0}) as any; // whatever a save says does not count
  const c = {player: at(900), player2: at(0), analyst: at(-200), coach: at(0)};
  const all = lineupOf(true, {});
  assert.deepEqual(all, ['player', 'player2', 'analyst']);
  assert.deepEqual(finalSitters(c, all, true), ['coach'], 'switched on: everyone at the table plays');
  assert.deepEqual(finalSitters(c, all, false).sort(), ['analyst', 'coach', 'player2'], 'switched off: only money plays');
  assert.deepEqual(finalSitters(c, lineupOf(true, {player2: ''}), true).sort(), ['coach', 'player2'], 'a seat nobody sat in stays out');
  assert.deepEqual(lineupOf(true, {player2: 'Ann'}), all, 'a player who is away stays on the podium');
  assert.deepEqual(lineupOf(false, {}), ['coach', 'player', 'analyst']);
});

check('an AI never repeats an answer that is already crossed out', () => {
  const state = {options: ['Tom Brady', 'Joe Montana', 'Eli Manning', 'Kurt Warner'], wrongPicks: ['Joe Montana'], clue: {correctAnswer: 'Tom Brady', distractors: ['Joe Montana', 'Dan Marino']}} as any;
  assert.deepEqual(aiWrongAnswers(state), ['Eli Manning', 'Kurt Warner']);
  assert.deepEqual(aiWrongAnswers({...state, options: []}), ['Dan Marino'], 'typed games too');
  assert.deepEqual(aiWrongAnswers({...state, wrongPicks: undefined}).length, 3);
});

check('Hail Mary: an AI covers a lead with as little as it takes, and throws deep when that is its only way', () => {
  // A leader's right answer wins whatever the rivals do, and $1 less would not be enough.
  for (const [score, ...rivals] of [[10_000, 6000, 3000], [10_000, 2000, -500], [10_000, 9999, 9000], [5000, 2500, 0], [10_000, 5001, 4999]]) {
    const wager = aiFinalWager(score, true, 0.5, rivals);
    const best = Math.max(...rivals.map((r) => r + maxFinalWager(r, score)));
    assert.equal(score + wager, best + 1, `${score} against ${rivals}`);
    assert.ok(wager <= score);
  }
  assert.equal(aiFinalWager(10_000, true, 0.5, [2000, 1000]), 2, 'a runaway leader risks next to nothing');
  assert.equal(aiFinalWager(8000, true, 0.5, [8000, 100]), 8000, 'tied for the lead: all in');
  assert.equal(aiFinalWager(2000, false, 0.5, [10_000, 6000]), 8001);
  assert.equal(aiFinalWager(-400, false, 0.5, [10_000, 6000]), 10_401);
  assert.equal(aiFinalWager(6000, false, 0.5, [10_000, 100]), Math.floor(6000 * 0.9), 'one who can catch up bets as before');
  assert.equal(aiFinalWager(-100, true, 0.5, [-300, -400]), 1);
  assert.equal(aiFinalWager(10_000, true, 0.5), 6500, 'rule off: as before');
});

check('reading a clue aloud holds the buzzers until it is read', () => {
  assert.equal(readingSeconds('Who won?', 3.6), 3.6);
  const clue = 'Who had the most receiving yards of any player in Week 6 of the 2026 season (165)?';
  const secs = readingSeconds(clue, 3.6);
  assert.ok(secs > 5 && secs < 8, `about 6 seconds for a 17-word clue, got ${secs}`);
  assert.ok(readingSeconds(clue, 3.6, 1.0) > readingSeconds(clue, 3.6, 1.4), 'a faster voice opens the buzzers sooner');
  assert.equal(readingSeconds('word '.repeat(200), 3.6), 20);
});

const person = (id: ContestantId, name: string, extra: Partial<Contestant> = {}): Contestant => ({
  id, name, shortName: name, title: '', score: 0, reaction: 'idle', correctCount: 0, wrongCount: 0, wager: 0, ...extra,
});

check('answers add up toward the awards', () => {
  let c = person('player', 'Ann');
  c = trackAnswer(c, true, {difficulty: 5}, {buzzMs: 800, byVoice: true});
  c = trackAnswer(c, false, {difficulty: 4}, {buzzMs: 300, byVoice: true});
  c = trackAnswer(c, true, {difficulty: 2}, {buzzMs: 1200});
  assert.equal(c.fastBuzzMs, 2000, 'only right answers count toward buzz speed');
  assert.equal(c.fastBuzzes, 2);
  assert.deepEqual([c.hardRight, c.hardTries], [1, 2]);
  assert.deepEqual([c.voiceRight, c.voiceTries], [1, 2]);
});

check('awards go to the right players and skip thin samples', () => {
  const ann = person('player', 'Ann', {fastBuzzMs: 1500, fastBuzzes: 3, hardRight: 3, hardTries: 4, voiceRight: 4, voiceTries: 5});
  const bo = person('player2', 'Bo', {fastBuzzMs: 1200, fastBuzzes: 3, hardRight: 1, hardTries: 4, finalCorrect: true, wager: 900});
  const cy = person('analyst', 'Cy', {fastBuzzMs: 100, fastBuzzes: 1, finalCorrect: false, wager: 2000});
  const awards = Object.fromEntries(recapAwards([ann, bo, cy]).map((a) => [a.title, a]));
  assert.equal(awards['Quick Draw'].winner, 'Bo', 'one fast buzz is not enough');
  assert.equal(awards['Quick Draw'].detail, '0.40s average buzz');
  assert.equal(awards['Clutch Gene'].winner, 'Bo');
  assert.equal(awards['NFL Historian'].winner, 'Ann');
  assert.equal(awards['Voice Sniper'].detail, '80% with the mic');
  assert.deepEqual(recapAwards([person('player', 'Dee')]), [], 'a quiet game gives no awards');
});

check('tied awards name everyone', () => {
  const a = person('player', 'Ann', {fastBuzzMs: 1000, fastBuzzes: 2});
  const b = person('player2', 'Bo', {fastBuzzMs: 1000, fastBuzzes: 2});
  assert.equal(recapAwards([a, b])[0].winner, 'Ann and Bo');
});

check('an early buzz locks that player out briefly, then the buzzer works again', () => {
  const until = 1000 + EARLY_BUZZ_LOCKOUT_MS;
  assert.equal(inEarlyBuzzLockout(1100, until), true);
  assert.equal(inEarlyBuzzLockout(until + 1, until), false);
  assert.equal(inEarlyBuzzLockout(1100, undefined), false);
});

check('AI players miss more on hard clues and do better in their specialty', () => {
  const easy = aiCorrectChance(0.7, 'coach', 1, 'nfl_draft_steals');
  const hard = aiCorrectChance(0.7, 'coach', 5, 'nfl_draft_steals');
  assert.ok(easy > hard + 0.25, `easy ${easy} vs hard ${hard}`);
  assert.ok(aiCorrectChance(0.7, 'coach', 3, 'nfl_super_bowl') > aiCorrectChance(0.7, 'analyst', 3, 'nfl_super_bowl'));
  assert.ok(aiCorrectChance(0.7, 'analyst', 3, 'nfl_passing_leaders') > aiCorrectChance(0.7, 'coach', 3, 'nfl_passing_leaders'));
  assert.ok(aiCorrectChance(0.96, 'analyst', 1, 'nfl_this_week') <= 0.98);
  assert.ok(aiCorrectChance(0.45, 'coach', 5) >= 0.15);
  assert.ok(aiBuzzChance(hard) < aiBuzzChance(easy));
});

check('AI levels climb: each one is quicker and reaches more clues than the last, and an unsure AI stays off the buzzer', () => {
  const levels = (['EASY', 'MEDIUM', 'HARD', 'EXPERT'] as const).map((d) => aiSettings(d));
  // The share of average clues an AI buzzes on and gets right.
  const takes = levels.map((l) => (aiBuzzChance(l.coachAcc, l.eagerness) * l.coachAcc + aiBuzzChance(l.analystAcc, l.eagerness) * l.analystAcc) / 2);
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i].coachSpeed < levels[i - 1].coachSpeed && levels[i].analystSpeed < levels[i - 1].analystSpeed);
    assert.ok(levels[i].coachAcc >= levels[i - 1].coachAcc && levels[i].analystAcc >= levels[i - 1].analystAcc);
    assert.ok(levels[i].finalAcc > levels[i - 1].finalAcc && aiDailyDoubleWager(levels[i].coachAcc, 1000, 9000) >= aiDailyDoubleWager(levels[i - 1].coachAcc, 1000, 9000));
  }
  assert.ok(takes[0] < takes[1] && takes[1] < takes[2], `takes ${takes}`);
  const easy = levels[0];
  const deepCut = aiCorrectChance(easy.coachAcc, 'coach', 5);
  assert.ok(aiBuzzChance(deepCut, easy.eagerness) < 0.15, 'an Easy AI leaves a deep cut alone');
  for (const c of [0, 0.15, 0.5, 0.98]) for (const e of [0.1, 1, 2]) assert.ok(aiBuzzChance(c, e) > 0 && aiBuzzChance(c, e) <= 1);
});

check('hot streaks: three right in a row, ended by a miss or a rival right answer', () => {
  let all = {player: person('player', 'Ann', {}), player2: person('player2', 'Bo', {})} as Record<'player' | 'player2', Contestant>;
  for (let i = 0; i < 3; i++) all = updateStreaks(all, 'player', true);
  assert.equal(isOnFire(all.player), true);
  assert.equal(streakLine('Ann', 3), 'Ann is heating up!');
  assert.equal(streakLine('Ann', 4), '');
  all = updateStreaks(all, 'player2', false);
  assert.equal(all.player.streak, 3, "a rival's miss doesn't end the run");
  all = updateStreaks(all, 'player2', true);
  assert.equal(all.player.streak, 0, "a rival's right answer ends it");
  all = updateStreaks(all, 'player2', false);
  assert.equal(all.player2.streak, 0, 'a miss ends your own run');
});

check("a phone's buzz is timed from when it showed the light, so the host player has no head start", () => {
  // Buzzers open at 1000 on the host. The phone sees the light 80 ms later and taps 200 ms after that;
  // the tap reaches the host at 1360. The host's own player tapping 250 ms after the light (1250) is slower.
  const phone = remoteBuzzTime(1000, 1360, 80, 200);
  assert.equal(phone, 1200);
  assert.ok(phone < 1250, 'the faster reaction wins');
  // No reaction time (an early tap, or an older phone): arrival minus the one-way delay.
  assert.equal(remoteBuzzTime(1000, 1360, 80), 1280);
  // A reaction time can never place the buzz after it arrived.
  assert.equal(remoteBuzzTime(1000, 1100, 50, 900), 1100);
});

check('a phone that reports an impossible reaction time is timed at 100 ms', () => {
  assert.equal(MIN_REACTION_MS, 100);
  // A changed phone app sending 0 (or 5) ms would win every buzz.
  assert.equal(remoteBuzzTime(1000, 1360, 80, 0), 1100);
  assert.equal(remoteBuzzTime(1000, 1360, 80, 5), 1100);
  assert.equal(remoteBuzzTime(1000, 1360, 80, 100), 1100);
  assert.equal(remoteBuzzTime(1000, 1360, 80, 101), 1101);
  // The host's own player pressing 90 ms after the light now beats it.
  assert.ok(1090 < remoteBuzzTime(1000, 1360, 80, 0));
  // Still never after it arrived.
  assert.equal(remoteBuzzTime(1000, 1050, 20, 0), 1050);
});

check('the earliest buzz collected for the open clue wins', () => {
  const pending = [
    {id: 'player', at: 5200, clueId: 'q1'},
    {id: 'player2', at: 5100, clueId: 'q1'},
    {id: 'analyst', at: 4000, clueId: 'q0'}, // left over from the clue before
  ];
  assert.equal(earliestBuzz(pending, 'q1')?.id, 'player2');
  assert.equal(earliestBuzz(pending, 'q2'), null);
  assert.equal(earliestBuzz([], 'q1'), null);
});

check('a time-up timer only acts on a clock that has really run out', () => {
  const c = startCountdown(8, now);
  // A timer set for the clock before this one fires right after a buzz started this one.
  assert.equal(clockRanOut(c, now + 10), false);
  assert.equal(clockRanOut(c, now + 7000), false);
  // Timers fire a few ms early or late.
  assert.equal(clockRanOut(c, now + 7960), true);
  assert.equal(clockRanOut(c, now + 8000), true);
  assert.equal(clockRanOut(c, now + 9000), true);
  // A paused clock (a menu is open, or a Daily Double waiting for its wager) never runs out.
  assert.equal(clockRanOut(pauseCountdown(c, now + 7990), now + 60000), false);
  assert.equal(clockRanOut(frozenCountdown(12), now), false);
});

check('the Final clocks read as minutes and seconds', () => {
  assert.equal(TIMES.finalWager, 60);
  assert.equal(clockText(60000), '1:00');
  assert.equal(clockText(59001), '1:00');
  assert.equal(clockText(59000), '0:59');
  assert.equal(clockText(9200), '0:10');
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(-50), '0:00');
  assert.equal(clockText(125000), '2:05');
});

check('a Daily Double wager the host waits on: a button after 15 s, locked 5 s after the phone dropped', () => {
  assert.equal(HOST_WAGER_LOCK_MS, 15000);
  assert.equal(AWAY_WAGER_GRACE_MS, 5000);
  // The phone is there: wait, then offer the host a button, never lock by itself.
  assert.equal(pendingWagerStep(0, null), 'wait');
  assert.equal(pendingWagerStep(15000, null), 'wait');
  assert.equal(pendingWagerStep(15001, null), 'offer-lock');
  assert.equal(pendingWagerStep(600000, null), 'offer-lock');
  // The phone dropped: it gets 5 s to come back, whenever it dropped.
  assert.equal(pendingWagerStep(1000, 0), 'wait');
  assert.equal(pendingWagerStep(1000, 4999), 'wait');
  assert.equal(pendingWagerStep(5000, 5000), 'lock');
  assert.equal(pendingWagerStep(40000, 200), 'offer-lock');
  assert.equal(pendingWagerStep(40000, 5000), 'lock');
  // The wager locked for a player is the amount their box starts at, which they may always bet.
  for (const [top, score] of [[1000, 0], [1000, -400], [2000, 5000], [400, 100]]) {
    const wager = defaultDailyDoubleWager(top, score);
    assert.equal(wager, top);
    assert.equal(clampDailyDoubleWager(wager, top, score), wager);
    assert.ok(wager <= maxDailyDoubleWager(top, score));
  }
});

check('a Daily Double wager is clamped when it is locked, not while it is typed', () => {
  // What the host's box hands over on lock: the text as typed.
  assert.equal(clampDailyDoubleWager(Number('300'), 1000, 0), 300);
  assert.equal(clampDailyDoubleWager(Number('1'), 1000, 0), 5);
  assert.equal(clampDailyDoubleWager(Number('99999'), 1000, 2400), 2400);
  assert.equal(clampDailyDoubleWager(Number('99999'), 1000, -200), 1000);
  assert.equal(clampDailyDoubleWager(Number('12.6'), 1000, 0), 13);
  assert.equal(clampDailyDoubleWager(Number('-50'), 1000, 0), 5);
});

check('Final wagers lock as entered: $0 for an empty box, and an away player sits out with their score', () => {
  // Present players: what they entered, within their bank.
  assert.deepEqual(finalWagerAtLock('500', 1200), {wager: 500, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('', 1200), {wager: 0, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('0', 1200), {wager: 0, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('99999', 1200), {wager: 1200, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('-5', 1200), {wager: 0, sitsOut: false});
  assert.deepEqual(finalWagerAtLock('12x', 1200), {wager: 0, sitsOut: false});
  assert.deepEqual(finalWagerAtLock(700, 1200, {locked: true}), {wager: 700, sitsOut: false});
  // Typed but not locked when the clock ran out: still what they entered.
  assert.deepEqual(finalWagerAtLock('300', 1200, {locked: false}), {wager: 300, sitsOut: false});
  // No money: they sat out from the start.
  assert.deepEqual(finalWagerAtLock('500', 0, {sitsOut: true}), {wager: 0, sitsOut: true});
  // Away without a locked wager: nothing is bet for them, whatever was typed before the phone dropped.
  assert.deepEqual(finalWagerAtLock('1200', 1200, {away: true}), {wager: 0, sitsOut: true});
  assert.deepEqual(finalWagerAtLock('', 1200, {away: true, locked: false}), {wager: 0, sitsOut: true});
  // Away after locking a wager: that was their call, so it stands.
  assert.deepEqual(finalWagerAtLock('800', 1200, {away: true, locked: true}), {wager: 800, sitsOut: false});
});

check('a phone seat with no phone is skipped, and a seat nobody sat in gets no rows', () => {
  // Laptop host, P1's phone left the lobby before the start.
  assert.deepEqual(emptySeatsAtStart(true, false, ['player2', 'analyst']), {player: ''});
  // Playing host, P2's phone left the lobby: the host's own seat is never a phone seat.
  assert.deepEqual(emptySeatsAtStart(true, true, ['analyst']), {player2: ''});
  // Everyone is there. No third phone means Stats Riley plays that seat, so it is never empty.
  assert.deepEqual(emptySeatsAtStart(true, false, ['player', 'player2']), {});
  assert.deepEqual(emptySeatsAtStart(true, true, ['player2', 'analyst']), {});
  // Solo and pass-and-play games have no phone seats.
  assert.deepEqual(emptySeatsAtStart(false, true, []), {});

  const empty = {player2: ''};
  const dropped = {analyst: 'Sam'};
  assert.equal(isAwaySeat(empty, 'player2'), true);
  assert.equal(isEmptySeat(empty, 'player2'), true);
  assert.equal(isAwaySeat(dropped, 'analyst'), true);
  assert.equal(isEmptySeat(dropped, 'analyst'), false);
  assert.equal(isAwaySeat(dropped, 'player'), false);
  assert.equal(isAwaySeat({}, 'coach'), false);

  // Buzzer races and the board: away seats are left out, a third player's as well.
  assert.deepEqual(seatsInPlay(true, {}), ['player', 'player2', 'analyst']);
  assert.deepEqual(seatsInPlay(true, empty), ['player', 'analyst']);
  assert.deepEqual(seatsInPlay(true, {player: '', analyst: 'Sam'}), ['player2']);
  assert.deepEqual(seatsInPlay(true, {player: 'A', player2: 'B', analyst: 'C'}), []);
  assert.deepEqual(seatsInPlay(false, {}), ['player', 'coach', 'analyst']);
  // The trailing player who is there picks first in Round 2, not the $0 seat nobody sits in.
  const scores: Record<string, number> = {player: 200, player2: 0, analyst: 400};
  assert.equal([...seatsInPlay(true, empty)].sort((a, b) => scores[a] - scores[b])[0], 'player');

  // Leaderboard and season rows.
  const online: ContestantId[] = ['player', 'player2', 'analyst'];
  assert.deepEqual(peopleWhoPlayed(online, true, {}), ['player', 'player2', 'analyst']);
  assert.deepEqual(peopleWhoPlayed(online, false, {}), ['player', 'player2'], 'Stats Riley gets no row');
  assert.deepEqual(peopleWhoPlayed(online, true, empty), ['player', 'analyst'], 'no row for a seat nobody sat in');
  assert.deepEqual(peopleWhoPlayed(online, true, {player: ''}), ['player2', 'analyst']);
  assert.deepEqual(peopleWhoPlayed(online, true, {player2: 'Ben', analyst: 'Sam'}), ['player', 'player2', 'analyst'], 'a player whose phone dropped keeps their rows');
  assert.deepEqual(peopleWhoPlayed(['coach', 'player', 'analyst'], false, {}), ['player']);
});

check('a Daily Double answer does not count before the wager is locked', () => {
  const dd = clue({isBonusWager: true, bonusWagerLocked: false, ...frozenCountdown(TIMES.dailyDouble)});
  assert.equal(mayAnswer(dd, 'player'), false);
  assert.equal(mayAnswer({...dd, bonusWagerLocked: true}, 'player'), true);
  // An ordinary clue: only the player who buzzed, and only while they are answering.
  assert.equal(mayAnswer(clue(), 'player'), true);
  assert.equal(mayAnswer(clue(), 'player2'), false);
  assert.equal(mayAnswer(clue({phase: 'BUZZER_OPEN', buzzedContestantId: null}), 'player'), false);
  assert.equal(mayAnswer(clue({phase: 'REVEALED'}), 'player'), false);
  assert.equal(mayAnswer(null, 'player'), false);
});

check('Who Am I? shows one hint at a time and the tile is worth less with each one', () => {
  const who = {
    id: 'w1', category: 'WHO AM I?', value: 1200, clue: 'A, B and C.', correctAnswer: 'Tom Brady', aliases: [], distractors: ['A', 'B', 'C'],
    sport: 'NFL' as const, difficulty: 3, hints: ['Hint one.', 'Hint two.', 'Hint three.'],
  };
  const reading = clue({clue: who, phase: 'READING', buzzedContestantId: null});
  assert.equal(shownClueText(reading), 'Hint one.');
  assert.equal(currentWorth(reading), 1200);
  // The buzzers stay open long enough for every hint.
  const opened = clueTimeUp(reading, 10, now);
  assert.equal(opened.kind, 'buzzers-open');
  if (opened.kind === 'buzzers-open') assert.equal(msLeft(opened.next, now), (10 + 2 * HINT_SECONDS) * 1000);
  const second = {...reading, phase: 'BUZZER_OPEN' as const, hintsShown: 2};
  assert.equal(shownClueText(second), 'Hint one. Hint two.');
  assert.equal(currentWorth(second), 800);
  assert.equal(hintValue(1200, 3, 3), 400);
  // Buzzing in locks the value; a miss shows every hint and the next player plays for the lowest value.
  const answering = {...second, phase: 'ANSWERING' as const, buzzedContestantId: 'player' as const, stakeAtBuzz: 800};
  assert.equal(clueStake(answering), 800);
  const missed = resolveAnswer(answering, 'player', false, {kind: 'player', answer: 'X'}, ctx);
  assert.equal(missed.hintsShown, 3);
  assert.equal(currentWorth(missed), 400);
  // The answer shows the whole clue, and a Daily Double never uses hints.
  assert.equal(shownClueText({...missed, phase: 'REVEALED'}), 'A, B and C.');
  assert.equal(shownClueText(clue({clue: who, isBonusWager: true, phase: 'ANSWERING'})), 'A, B and C.');
});

// Who Am I? vs AI: an AI never buzzes on the first hint alone.
{
  const early = () => 0; // gets it as soon as it can
  const late = () => 1; // waits for every hint
  assert.equal(aiWhoAmIWaitMs(3, 1, 0.99, early), (HINT_SECONDS + 1.5) * 1000, 'a sure AI still waits for hint 2');
  assert.equal(aiWhoAmIWaitMs(3, 1, 0.2, late), (2 * HINT_SECONDS + 1.5) * 1000, 'an unsure AI waits for the last hint');
  assert.equal(aiWhoAmIWaitMs(3, 3, 0.2, late), 0, 'after a miss every hint is up, so no wait');
  assert.equal(aiWhoAmIWaitMs(0, 1, 0.9), 0, 'not a Who Am I? clue');
  // Read aloud, a long hint holds the next one back until it has been said.
  const hints = ['This center made 6 Pro Bowls.', 'He was a first-round pick (2nd overall) in 2001, and made his name with the Cowboys.', 'The Colts drafted him out of Georgia.'];
  assert.deepEqual(hintGaps(hints, false, 1.2), [HINT_SECONDS, HINT_SECONDS], 'not read aloud: the usual gap');
  const gaps = hintGaps(hints, true, 1.2);
  assert.equal(gaps[0], HINT_SECONDS, 'the first hint was read before the buzzers opened');
  assert.ok(gaps[1] > HINT_SECONDS + 2, `a long second hint gets the time to be read (${gaps[1]}s)`);
  assert.deepEqual(hintGaps(['One.', 'Short one.', 'Last.'], true, 1.2), [HINT_SECONDS, HINT_SECONDS], 'short hints keep the usual gap');
  assert.equal(aiWhoAmIWaitMs(3, 1, 0.2, late, gaps), (gaps[0] + gaps[1] + 1.5) * 1000, 'an AI waiting for the last hint waits out the long one');
  for (let i = 0; i < 500; i++) assert.ok(aiWhoAmIWaitMs(3, 1, Math.random()) >= HINT_SECONDS * 1000, 'never before hint 2');
  console.log('ok   Who Am I? AI waits for hint 2 or later, and a moment to read it');
}

if (failed) process.exit(1);
