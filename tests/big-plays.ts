// Checks the play-by-play reader behind the "This Week in the NFL" big-play clues.
import assert from 'node:assert/strict';
import { bigPlays, clockText, comebacks, type Play } from '../scripts/big-plays';

let id = 0;
/** A play in a KC (home) vs DEN (away) game; scores are the totals after the play. */
const play = ({ home, away, ...o }: Record<string, string | number>): Play => ({
  play_id: String(++id), game_id: '2026_08_DEN_KC', week: '8', home_team: 'KC', away_team: 'DEN',
  posteam: 'KC', defteam: 'DEN', qtr: '1', game_seconds_remaining: '3000', half_seconds_remaining: '1200',
  desc: 'a play', play_type: 'run', yards_gained: '3', touchdown: '0', return_touchdown: '0',
  total_home_score: String(home), total_away_score: String(away),
  ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])),
});

const game: Play[] = [
  // Long catch-and-run TD for KC.
  play({ play_type: 'pass', pass: '1', pass_length: 'short', yards_gained: '73', touchdown: '1', td_team: 'KC', td_player_id: 'rb1', passer_player_id: 'qb1', home: 6, away: 0 }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', home: 7, away: 0 }),
  // Pick-six for DEN.
  play({ play_type: 'pass', pass: '1', interception: '1', interception_player_id: 'cb1', touchdown: '1', return_touchdown: '1', td_team: 'DEN', td_player_id: 'cb1', return_yards: '92', passer_player_id: 'qb1', home: 7, away: 6 }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', posteam: 'DEN', defteam: 'KC', home: 7, away: 7 }),
  // A QB scramble TD is a run, not a pass.
  play({ play_type: 'run', pass: '1', posteam: 'DEN', defteam: 'KC', yards_gained: '62', touchdown: '1', td_team: 'DEN', td_player_id: 'qb2', home: 7, away: 13 }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', posteam: 'DEN', defteam: 'KC', home: 7, away: 14 }),
  play({ play_type: 'field_goal', posteam: 'DEN', defteam: 'KC', home: 7, away: 24, qtr: '3' }),
  // KC comes back from 17 down, then wins with a TD at 1:10 while down 3.
  play({ play_type: 'run', touchdown: '1', td_team: 'KC', td_player_id: 'rb1', home: 13, away: 24, qtr: '4', game_seconds_remaining: '600' }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', home: 14, away: 24, qtr: '4' }),
  play({ play_type: 'field_goal', home: 17, away: 24, qtr: '4', game_seconds_remaining: '300' }),
  play({ play_type: 'field_goal', posteam: 'DEN', defteam: 'KC', home: 17, away: 20 + 7, qtr: '4', game_seconds_remaining: '200' }),
  play({ play_type: 'run', touchdown: '1', td_team: 'KC', td_player_id: 'rb1', home: 23, away: 27, qtr: '4', game_seconds_remaining: '150' }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', home: 24, away: 27, qtr: '4', game_seconds_remaining: '146' }),
  play({ play_type: 'pass', pass: '1', pass_length: 'short', yards_gained: '9', touchdown: '1', td_team: 'KC', td_player_id: 'te1', passer_player_id: 'qb1', home: 30, away: 27, qtr: '4', game_seconds_remaining: '70' }),
  play({ play_type: 'extra_point', extra_point_attempt: '1', home: 31, away: 27, qtr: '4', game_seconds_remaining: '66' }),
  play({ play_type: '', desc: 'END GAME', home: 31, away: 27, qtr: '4', game_seconds_remaining: '0' }),
];

const found = bigPlays(game);
const kind = (k: string) => found.filter((b) => b.kind === k);

assert.equal(kind('longTd').length, 2, 'the 73-yard catch and the 62-yard scramble');
const catchTd = kind('longTd').find((b) => b.playerId === 'rb1')!;
assert.deepEqual([catchTd.via, catchTd.detail, catchTd.yards, catchTd.qbId, catchTd.team, catchTd.opp], ['pass', 'short', 73, 'qb1', 'KC', 'DEN']);
assert.equal(kind('longTd').find((b) => b.playerId === 'qb2')!.via, 'run', 'a scramble counts as a run');

assert.equal(kind('pickSix').length, 1);
assert.deepEqual([kind('pickSix')[0].playerId, kind('pickSix')[0].yards, kind('pickSix')[0].qbId, kind('pickSix')[0].team], ['cb1', 92, 'qb1', 'DEN']);

const clutch = kind('clutchTd');
assert.equal(clutch.length, 1, 'one go-ahead-for-good score');
assert.deepEqual([clutch[0].playerId, clutch[0].trailedBy, clutch[0].secondsLeft, clutch[0].goAhead], ['te1', 3, 70, 'td']);
assert.equal(kind('longTd')[0].goAhead, '', 'only late winners say what put the team ahead');

// KC threw one pass on the way back from 17 down: too few to say who led it.
assert.deepEqual(comebacks(game), [{ gameId: '2026_08_DEN_KC', winner: 'KC', deficit: 17, qbId: '' }]);

// ---- Who led a comeback ---------------------------------------------------------
// The quarterback in the game for the winner's points from its biggest deficit to the end, who is not
// always the starter.
{
  let g = 0;
  /** A KC (home) win over DEN; each step is [who has the ball, passer or '' for a run or kick, home score, away score]. */
  const comebackOf = (steps: [string, string, number, number][]) => {
    const gameId = `cb${++g}`;
    return comebacks(steps.map(([posteam, passer, home, away]) => play({
      game_id: gameId, posteam, defteam: posteam === 'KC' ? 'DEN' : 'KC', home, away,
      ...(passer ? { play_type: 'pass', passer_player_id: passer } : {}),
    })))[0];
  };
  const throws = (team: string, passer: string, count: number, home: number, away: number): [string, string, number, number][] =>
    Array.from({ length: count }, () => [team, passer, home, away]);

  // The starter all the way.
  assert.deepEqual(comebackOf([...throws('KC', 'starter', 6, 0, 0), ['DEN', '', 0, 21], ...throws('KC', 'starter', 8, 0, 21), ['KC', '', 24, 21]]),
    { gameId: 'cb1', winner: 'KC', deficit: 21, qbId: 'starter' });
  // The backup came off the bench at 21-0 and brought them back: what the starter did before that doesn't count.
  assert.equal(comebackOf([...throws('KC', 'starter', 12, 0, 0), ['DEN', '', 0, 21], ['KC', 'starter', 0, 21], ...throws('KC', 'backup', 9, 0, 21), ['KC', '', 24, 21]]).qbId, 'backup');
  // Rams at Texans, 2005: the starter went out early, and the backup played from 24-3 down to the overtime win.
  assert.equal(comebackOf([...throws('KC', 'starter', 6, 0, 0), ...throws('KC', 'backup', 5, 3, 10), ['DEN', '', 3, 24],
    ...throws('KC', 'backup', 10, 3, 24), ['KC', '', 10, 24], ...throws('KC', 'backup', 10, 10, 27), ['KC', '', 27, 27], ['KC', 'backup', 33, 27]]).qbId, 'backup');
  // Bills at Dolphins, 2005: the starter threw 24 passes after 21-0 for one field goal; the backup came on
  // in the fourth quarter and threw for all 21 points of the 24-23 win. The backup led it.
  assert.equal(comebackOf([...throws('KC', 'starter', 8, 0, 0), ['DEN', '', 0, 21], ...throws('KC', 'starter', 18, 0, 21), ['KC', '', 3, 21],
    ...throws('KC', 'starter', 6, 3, 21), ['DEN', '', 3, 23], ...throws('KC', 'backup', 35, 3, 23), ['KC', 'backup', 10, 23], ['KC', 'backup', 17, 23], ['KC', 'backup', 24, 23]]).qbId, 'backup');
  // The two shared it (7 points under one, 17 under the other): nobody is named.
  assert.equal(comebackOf([['DEN', '', 0, 21], ...throws('KC', 'starter', 6, 0, 21), ['KC', '', 7, 21], ...throws('KC', 'backup', 9, 7, 21), ['KC', '', 24, 21]]).qbId, '');
  // The starter got them level and went out; the backup only finished it. Still the starter's comeback.
  assert.equal(comebackOf([['DEN', '', 0, 21], ...throws('KC', 'starter', 12, 0, 21), ['KC', '', 21, 21], ...throws('KC', 'backup', 5, 21, 21), ['KC', '', 24, 21]]).qbId, 'starter');
  // One trick-play pass by a receiver, even for a touchdown, does not take it away from the quarterback.
  assert.equal(comebackOf([['DEN', '', 0, 17], ...throws('KC', 'starter', 9, 0, 17), ['KC', 'receiver', 7, 17], ...throws('KC', 'starter', 3, 7, 17), ['KC', '', 20, 17]]).qbId, 'starter');
  // Down 21, back to 14, down 21 again at 28-7: the comeback starts at 28-7, when the backup took over.
  assert.equal(comebackOf([['DEN', '', 0, 21], ...throws('KC', 'starter', 8, 0, 21), ['KC', '', 7, 21], ['DEN', '', 7, 28], ...throws('KC', 'backup', 7, 7, 28), ['KC', '', 31, 28]]).qbId, 'backup');
  // The other team's passes are not the winner's.
  assert.equal(comebackOf([['DEN', '', 0, 17], ...throws('DEN', 'theirs', 20, 0, 17), ...throws('KC', 'starter', 5, 0, 17), ['KC', '', 20, 17]]).qbId, 'starter');
  // A defensive touchdown counts for the quarterback who is in the game.
  assert.equal(comebackOf([...throws('KC', 'starter', 5, 0, 0), ['DEN', '', 0, 17], ...throws('KC', 'starter', 6, 0, 17), ['KC', '', 10, 17], ['DEN', 'theirs', 17, 17], ['KC', '', 20, 17]]).qbId, 'starter');
  // Fewer than five passes during it: they ran their way back, and no quarterback is credited.
  assert.equal(comebackOf([...throws('KC', 'starter', 5, 0, 0), ['DEN', '', 0, 17], ...throws('KC', 'starter', 4, 0, 17), ['KC', '', 20, 17]]).qbId, '');
  // A winner that never trailed has no comeback to lead; a tie has no winner.
  assert.deepEqual(comebackOf([...throws('KC', 'starter', 9, 7, 0), ['KC', '', 14, 0]]), { gameId: 'cb12', winner: 'KC', deficit: 0, qbId: '' });
  assert.equal(comebackOf([['DEN', '', 0, 7], ...throws('KC', 'starter', 9, 7, 7)]), undefined);
}

// ---- What put a late winner ahead -------------------------------------------------
{
  let g = 0;
  const late = (plays: Record<string, string | number>[]) => {
    const gameId = `late${++g}`;
    return bigPlays(plays.map((p) => play({ game_id: gameId, qtr: '4', game_seconds_remaining: '30', ...p }))).filter((b) => b.kind === 'clutchTd')[0];
  };
  const td = { play_type: 'pass', touchdown: '1', td_team: 'KC', td_player_id: 'wr1', passer_player_id: 'qb1', yards_gained: '4' };
  const kick = { play_type: 'extra_point', extra_point_attempt: '1' };
  const two = { play_type: 'run', two_point_attempt: '1' };
  // Down 6: the touchdown only tied it, and the extra point won it.
  let b = late([{ home: 17, away: 23 }, { ...td, home: 23, away: 23 }, { ...kick, home: 24, away: 23 }]);
  assert.deepEqual([b.playerId, b.trailedBy, b.goAhead], ['wr1', 6, 'kick']);
  // Down 7: still behind after the touchdown, and they went for two.
  b = late([{ home: 20, away: 27 }, { ...td, home: 26, away: 27 }, { ...two, home: 28, away: 27 }]);
  assert.deepEqual([b.trailedBy, b.goAhead], [7, 'two']);
  // Down 6, tied by the touchdown, and a two-point try rather than a kick.
  b = late([{ home: 17, away: 23 }, { ...td, home: 23, away: 23 }, { ...two, home: 25, away: 23 }]);
  assert.deepEqual([b.trailedBy, b.goAhead], [6, 'two']);
  // Down 4 or tied: the touchdown itself did it, whatever came after.
  b = late([{ home: 20, away: 24 }, { ...td, home: 26, away: 24 }, { ...kick, home: 27, away: 24 }]);
  assert.deepEqual([b.trailedBy, b.goAhead], [4, 'td']);
  b = late([{ home: 24, away: 24 }, { ...td, home: 30, away: 24, qtr: '5' }]);
  assert.deepEqual([b.trailedBy, b.goAhead], [0, 'td']);
}

// An early go-ahead score is not clutch; a go-ahead FG is the kicker's (handled elsewhere).
const early = [
  play({ game_id: 'g2', play_type: 'run', touchdown: '1', td_team: 'KC', td_player_id: 'rb1', home: 6, away: 0 }),
  play({ game_id: 'g2', play_type: 'extra_point', extra_point_attempt: '1', home: 7, away: 0 }),
];
assert.equal(bigPlays(early).filter((b) => b.kind === 'clutchTd').length, 0);

// A deep heave on the last play of the half is a Hail Mary; a short pass broken for a long TD is not.
const heave = (air: string) => bigPlays([play({ game_id: 'g3', play_type: 'pass', pass: '1', qtr: '2', half_seconds_remaining: '3', air_yards: air, yards_gained: '52', touchdown: '1', td_team: 'KC', td_player_id: 'wr1', passer_player_id: 'qb1', home: 6, away: 0 })]);
assert.equal(heave('50')[0].kind, 'hailMary');
assert.equal(heave('2')[0].kind, 'longTd');
assert.equal(heave('2')[0].beatTheClock, true);

// Kickoff and punt return TDs.
const ret = bigPlays([
  play({ game_id: 'g4', play_type: 'kickoff', posteam: 'KC', defteam: 'DEN', return_touchdown: '1', touchdown: '1', td_team: 'DEN', td_player_id: 'kr1', kickoff_returner_player_id: 'kr1', return_yards: '95', home: 0, away: 6 }),
  play({ game_id: 'g4', play_type: 'punt', posteam: 'DEN', defteam: 'KC', return_touchdown: '1', touchdown: '1', td_team: 'KC', td_player_id: 'pr1', punt_returner_player_id: 'pr1', return_yards: '71', home: 6, away: 6 }),
]);
assert.deepEqual(ret.map((b) => [b.kind, b.playerId, b.yards, b.team]), [['kickReturnTd', 'kr1', 95, 'DEN'], ['puntReturnTd', 'pr1', 71, 'KC']]);

assert.equal(clockText(45), '45 seconds');
// "With 1 second left" and "With no time left" (a score on an untimed down), never "1 seconds" or "0 seconds".
assert.equal(clockText(1), '1 second');
assert.equal(clockText(0), 'no time');
assert.equal(clockText(2), '2 seconds');
assert.equal(clockText(59), '59 seconds');
assert.equal(clockText(60), '1:00');
assert.equal(clockText(70), '1:10');
assert.equal(clockText(120), '2:00');

console.log('big plays: ok');
