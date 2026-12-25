// Checks the game show extras: wrong picks at the reveal, timer totals, AI trash talk, halftime
// and team colors.
// Usage: npm run test:game-show
import assert from 'node:assert/strict';
import {resolveAnswer, startCountdown, frozenCountdown, pauseCountdown, countdownForSync, countdownFromSync} from '../game/rules';
import type {ActiveClueState, Contestant, ContestantId} from '../game/types';
import {pickTalk, newAiLeader} from '../game/trashTalk';
import {buildHalftime, HALFTIME_MS} from '../game/halftime';
import {TEAMS, teamByCode, brightColor} from '../game/teams';
import {resultHeadline} from '../game/recap';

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

check('the results screen says who won, to everyone', () => {
  const lineup = (scores: Record<string, number>) => Object.entries(scores).map(([id, score]) => ({id, name: id.toUpperCase(), score}) as Contestant);
  const three = lineup({player: -5000, coach: 7200, analyst: 0});
  assert.deepEqual(resultHeadline(three, 'player'), {title: 'COACH wins!', line: 'COACH finished with $7,200. You finished 3rd with -$5,000.', won: false});
  assert.deepEqual(resultHeadline(three, 'coach'), {title: 'You win!', line: 'You finished with $7,200, $7,200 ahead of ANALYST.', won: true});
  assert.equal(resultHeadline(three, null).line, 'COACH finished with $7,200.', 'a laptop that only hosts is not "you"');
  const tie = lineup({player: 500, player2: 500, analyst: 500});
  assert.deepEqual(resultHeadline(tie, null), {title: "It's a tie!", line: 'PLAYER, PLAYER2 and ANALYST finished level on $500.', won: false});
  assert.equal(resultHeadline(tie, 'player2').won, true);
  assert.equal(resultHeadline(lineup({player: 100, player2: 900, analyst: 900}), 'player').line, 'PLAYER2 and ANALYST finished level on $900. You finished 3rd with $100.');
  assert.equal(resultHeadline(lineup({player: -100, player2: -300}), 'player').line, 'You finished with -$100, $200 ahead of PLAYER2.');
  assert.equal(resultHeadline([], 'player').won, false);
});
const seats: ContestantId[] = ['player', 'coach', 'analyst'];
const clue = (over: Partial<ActiveClueState> = {}): ActiveClueState => ({
  clue: {id: 'q1', category: 'TEST', value: 400, clue: 'Who?', correctAnswer: 'Tom Brady', aliases: [], distractors: ['A', 'B', 'C'], sport: 'NFL', difficulty: 2},
  catIndex: 0,
  clueIndex: 1,
  phase: 'ANSWERING',
  buzzedContestantId: 'player',
  buzzerLockout: {coach: false, player: false, analyst: false, player2: false},
  ...startCountdown(8, now),
  options: ['Tom Brady', 'Eli Manning', 'Peyton Manning', 'Drew Brees'],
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

check('wrong answers are kept for the reveal, across buzzers', () => {
  const afterP1 = resolveAnswer(clue(), 'player', false, {kind: 'player', answer: 'Eli Manning'}, ctx);
  assert.equal(afterP1.phase, 'BUZZER_OPEN');
  assert.deepEqual(afterP1.wrongPicks, ['Eli Manning']);
  const afterCoach = resolveAnswer({...afterP1, phase: 'ANSWERING', buzzedContestantId: 'coach'}, 'coach', false, {kind: 'ai', answer: 'Drew Brees'}, ctx);
  assert.deepEqual(afterCoach.wrongPicks, ['Eli Manning', 'Drew Brees']);
});

check('a timeout adds no wrong pick, and a right answer keeps the earlier ones', () => {
  const timedOut = resolveAnswer(clue(), 'player', false, {kind: 'timeout'}, ctx);
  assert.equal(timedOut.wrongPicks, undefined);
  const right = resolveAnswer(clue({wrongPicks: ['Eli Manning']}), 'player', true, {kind: 'player', answer: 'Tom Brady'}, ctx);
  assert.equal(right.phase, 'REVEALED');
  assert.deepEqual(right.wrongPicks, ['Eli Manning']);
});

check('a countdown remembers its full length through a pause and a phone sync', () => {
  assert.equal(startCountdown(8, now).totalMs, 8000);
  assert.equal(frozenCountdown(12).totalMs, 12000);
  const paused = pauseCountdown(startCountdown(10, now), now + 4000);
  assert.equal(paused.totalMs, 10000);
  assert.equal(paused.leftMs, 6000);
  assert.equal(countdownFromSync(countdownForSync(startCountdown(10, now), now + 1000), 5).totalMs, 10000);
});

check('trash talk: quiet when the dice say so, a line when they do', () => {
  assert.equal(pickTalk('coach', 'right', () => 0.99), null);
  const line = pickTalk('analyst', 'wrong', () => 0.1);
  assert.ok(line && line.length > 3);
  assert.ok(pickTalk('coach', 'lead', () => 0.99), 'a lead change always gets a line');
});

check('trash talk: a lead change is only news when an AI player takes the lead', () => {
  const ai: ContestantId[] = ['coach', 'analyst'];
  assert.equal(newAiLeader({player: 400, coach: 200}, {player: 400, coach: 600}, ai), 'coach');
  assert.equal(newAiLeader({player: 400, coach: 600}, {player: 400, coach: 800}, ai), null, 'already leading');
  assert.equal(newAiLeader({player: 400, coach: 200}, {player: 400, coach: 400}, ai), null, 'a tie is no lead');
  assert.equal(newAiLeader({player: 200, coach: 400}, {player: 800, coach: 400}, ai), null, 'a person taking the lead');
  assert.equal(newAiLeader({player: 0, coach: 0}, {player: 0, coach: -200}, ai), null);
});

const person = (id: ContestantId, name: string, score: number): Contestant => ({
  id, name, shortName: name, title: '', score, reaction: 'idle', correctCount: 0, wrongCount: 0, wager: 0,
});

check('halftime lists the standings with each player\'s biggest Round 1 clue', () => {
  const contestants = {
    player: person('player', 'Dee', 1200),
    coach: person('coach', 'Coach Dave', 2000),
    analyst: person('analyst', 'Stats Riley', -400),
    player2: person('player2', 'Player 2', 0),
  };
  const log = [
    {round: 'ROUND_1', value: 400, category: 'Frozen Tundra', right: ['Dee']},
    {round: 'ROUND_1', value: 1000, category: 'Rookie Report', right: ['Dee']},
    {round: 'ROUND_1', value: 800, category: 'Speed Kills', right: ['Coach Dave']},
    {round: 'ROUND_2', value: 2000, category: 'Later', right: ['Dee']},
  ];
  const h = buildHalftime(['player', 'coach', 'analyst'], contestants, log, 'analyst', now);
  assert.deepEqual(h.rows.map((r) => r.id), ['coach', 'player', 'analyst']);
  assert.deepEqual(h.rows[1].best, {value: 1000, category: 'Rookie Report'});
  assert.equal(h.rows[2].best, undefined);
  assert.equal(h.picker, 'analyst');
  assert.equal(h.endsAt, now + HALFTIME_MS);
});

check('all 32 teams have colors, and a readable one on the dark studio', () => {
  assert.equal(TEAMS.length, 32);
  assert.equal(new Set(TEAMS.map((t) => t.code)).size, 32);
  for (const t of TEAMS) assert.match(t.primary + t.secondary, /^#[0-9A-F]{6}#[0-9A-F]{6}$/i, t.code);
  assert.equal(teamByCode('KC')?.name, 'Chiefs');
  assert.equal(teamByCode('XYZ'), undefined);
  assert.equal(brightColor(teamByCode('PIT')!), '#FFB612', 'Steelers black is too dark, gold shows');
});

if (failed) {
  console.log(`${failed} game show check(s) failed`);
  process.exit(1);
}
