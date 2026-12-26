// A level means the same in every column (scripts/grading.ts): 1 nearly every fan gets it ... 5 a
// deep cut. These clues are ones a fan can place without looking, with the levels each may have. They
// are found by column, answer and a few words of the clue, not by id. If one fails after a change to
// the grading, read the column with scripts/level-report.ts before touching the range here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { careerFame, coachFame, handWrittenFinal, nameKey, stadiumFame, teamKey } from '../scripts/grading';

// ---- The fame rules, without a bank ------------------------------------------------
assert.equal(nameKey('Odell Beckham Jr.'), nameKey('Odell Beckham'));
assert.equal(nameKey('T.J. Watt'), nameKey('TJ Watt'));
assert.equal(teamKey('Houston Oilers'), teamKey('Tennessee Titans'), 'the Oilers are the Titans');
assert.equal(teamKey('Washington Redskins'), teamKey('Washington Commanders'));
assert.equal(teamKey('Oakland Raiders'), teamKey('Las Vegas Raiders'));
assert.notEqual(teamKey('Houston Oilers'), teamKey('Houston Texans'));
const honours = { proBowls: 8, allPro: 4, hof: true, av: 110 };
assert.equal(careerFame({ ...honours, group: 'QB' }), 0);
assert.ok(careerFame({ ...honours, group: 'OL' }) > careerFame({ ...honours, group: 'LB' }), 'a lineman is known to fewer fans than a linebacker');
assert.ok(careerFame({ proBowls: 3, allPro: 0, hof: false, av: 20, group: 'WR' }) >= 2, 'a returner with three Pro Bowls is no big name');
assert.ok(coachFame({ seasons: 20, rings: 3, superBowlLosses: 1, active: true }) < coachFame({ seasons: 2, rings: 0, superBowlLosses: 0, active: false }));
assert.equal(stadiumFame('Lambeau Field'), 0);
assert.equal(stadiumFame('Some New Name Stadium'), 3, 'an unlisted stadium counts as hard');
assert.ok(handWrittenFinal(3, 'Heidi Game') && !handWrittenFinal(1, 'Heidi Game') && !handWrittenFinal(5, 'Heidi Game'));
assert.ok(!handWrittenFinal(4, '1958') && !handWrittenFinal(4, 'Lambeau Field'));
console.log('ok   fame rules');

// ---- Anchor clues -------------------------------------------------------------------
const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
if (bank.levels !== 'absolute') {
  console.log('skip the anchor clues: this bank was built before levels meant the same in every column (rebuild it)');
  process.exit(0);
}
type Entry = { clue: string; answer: string; difficulty: number };
const columns = new Map<string, Entry[]>(bank.categories.map((c: { id: string; entries: Entry[] }) => [c.id, c.entries]));

// Column, answer, words in the clue ('' for any), the lowest and highest level it may have.
const ANCHORS: [string, string, string, number, number][] = [
  // The four tiles that were most off their price when each column was cut into fifths.
  ['nfl_stadiums', 'Lambeau Field', '', 1, 1],
  ['nfl_colleges_modern', 'Boston College', 'Luke Kuechly', 3, 4],
  ['nfl_mr_irrelevant', 'New York Giants', 'Larry Wanke', 5, 5],
  // Gimmes.
  ['nfl_super_bowl', 'Tom Brady', '', 1, 2],
  ['nfl_comeback_kings', 'New England Patriots', 'Super Bowl LI', 1, 2],
  ['nfl_playoff_heroes', 'Tom Brady', 'Super Bowl', 1, 1],
  ['nfl_who_am_i', 'Tom Brady', '', 1, 2],
  ['nfl_draft_steals', 'Tom Brady', '', 1, 2],
  ['nfl_drafted_by_1980s', 'Detroit Lions', 'Barry Sanders', 1, 2],
  ['nfl_number_one_picks', 'Peyton Manning', '', 1, 2],
  ['nfl_division_champs', 'New England Patriots', 'Tom Brady', 1, 1],
  ['nfl_coaching_carousel', 'Philadelphia Eagles', 'Andy Reid', 1, 2],
  // In between.
  ['nfl_who_am_i', 'Larry Allen', '', 3, 4],
  ['nfl_records', 'Cleveland Browns', '0-16', 1, 2],
  ['nfl_rushing_leaders', 'Adrian Peterson', '2012', 1, 2],
  ['nfl_receiving_leaders', 'Randy Moss', '2007', 1, 2],
  ['nfl_combine', 'Chris Johnson', '4.24', 2, 3],
  ['nfl_colleges_classic', 'Oklahoma State', 'Barry Sanders', 2, 3],
  ['nfl_passing_leaders', 'Matt Schaub', '2009', 3, 5],
  ['nfl_drafted_by_1980s', 'Denver Broncos', 'Steve Atwater', 3, 4],
  ['nfl_super_bowl_details', 'Hard Rock Stadium', 'Super Bowl LIV', 3, 4],
  // Deep cuts.
  ['nfl_super_bowl_details', '34-31', 'Super Bowl XLVII', 4, 5],
  ['nfl_playoff_qbs', 'Chris Simms', '2005', 5, 5],
  ['nfl_records', 'Cam Cameron', '1-15', 4, 5],
  ['nfl_highlight_reel', 'Pharoh Cooper', '', 5, 5],
  ['nfl_prime_time', 'Glenn Cadrez', '', 5, 5],
  ['nfl_combine', 'Yamon Figurs', '', 5, 5],
  ['nfl_monster_games', 'Antwan Odom', '', 5, 5],
  ['nfl_coaching_carousel', 'Rob Chudzinski', '', 4, 5],
  ['nfl_blockbuster_trades', 'New Orleans Saints', 'Max Unger', 4, 5],
  ['nfl_number_one_picks', 'Steve Emtman', '', 4, 5],
  ['nfl_fantasy_studs', 'Wesley Walls', '1999', 4, 5],
  ['nfl_common_thread', '1984', 'Wilber Marshall', 4, 5],
];
// Kinds of clue the builder writes since every column got a full ladder.
const LADDER_ANCHORS: [string, string, string, number, number][] = !bank.ladders ? [] : [
  ['nfl_suitcase_club', 'Brett Favre', 'Vikings', 1, 2],
  ['nfl_suitcase_club', 'Emmitt Smith', 'Cardinals', 1, 2],
  ['nfl_colleges_modern', 'Texas Tech', 'Red Raiders', 1, 1],
  ['nfl_super_bowl', 'Cam Newton', 'losing side', 1, 2],
  ['nfl_super_bowl', 'Rex Grossman', '', 4, 5],
  ['nfl_super_bowl', 'Dominic Rhodes', '', 5, 5],
  ['nfl_passing_leaders', 'Brett Favre', 'more than 25 passes', 1, 2],
  ['nfl_passing_leaders', 'David Carr', 'more than 70 times', 4, 5],
  ['nfl_division_champs', 'Jacksonville Jaguars', '12-4 in 2005', 4, 5],
  ['nfl_thanksgiving', 'Randy Moss', '2000', 1, 2],
];
// Clues that come and go: those of the columns about the season being played, and those about men who still
// play. A player's level follows his form and his fame, and a clue goes when he gets too famous for it
// ("Puka Nacua / BYU") or stops playing. So none of these has to exist, and the ranges hold all year.
const LIVE: [string, string, string, number, number][] = [
  ['nfl_head_coaches', 'Kansas City Chiefs', 'Andy Reid', 1, 1],
  ['nfl_head_coaches', 'Andy Reid', 'Kansas City Chiefs', 1, 1],
  ['nfl_stars_now', 'Kansas City Chiefs', 'Patrick Mahomes', 1, 1],
  ['nfl_colleges_modern', 'BYU', 'Puka Nacua', 1, 3],
  ['nfl_super_bowl', 'Patrick Mahomes', '', 1, 1],
  ['nfl_conference_title', 'Kansas City Chiefs', 'Patrick Mahomes', 1, 1],
  ['nfl_playoff_qbs', 'Aaron Rodgers', '2011', 1, 1],
  ['nfl_passing_leaders', 'Patrick Mahomes', '', 1, 2],
  ['nfl_who_am_i', 'Patrick Mahomes', '', 1, 2],
  ['nfl_drafted_by_2010s', 'Kansas City Chiefs', 'Patrick Mahomes', 1, 1],
  ['nfl_defense_wins', 'T.J. Watt', 'sacks in 2021', 1, 2],
  ['nfl_show_me_the_money', 'Patrick Mahomes', '', 1, 1],
  ['nfl_mr_irrelevant', 'San Francisco 49ers', 'Brock Purdy', 1, 3],
  ['nfl_blockbuster_trades', 'Los Angeles Rams', 'Matthew Stafford', 1, 3],
  ['nfl_combine', 'Myles Garrett', '4.64', 1, 2],
  ['nfl_draft_steals', 'San Francisco 49ers', 'Brock Purdy', 1, 3],
];

const wrong: string[] = [];
const gone: string[] = [];
let checked = 0;
for (const [list, mustExist] of [[ANCHORS, true], [LADDER_ANCHORS, true], [LIVE, false]] as const)
  for (const [column, answer, words, low, high] of list) {
    // The stadium column is one of the live ones: it is only there during a season (tests/question-bank.ts sees to that).
    const hits = (columns.get(column) ?? []).filter((e) => e.answer === answer && e.clue.includes(words));
    if (!hits.length && mustExist && columns.has(column)) wrong.push(`${column}: no clue with "${words}" and the answer ${answer}`);
    if (!hits.length && !mustExist) gone.push(`${column} ${words || answer}`);
    for (const e of hits) {
      checked++;
      if (e.difficulty < low || e.difficulty > high) wrong.push(`${column}: level ${e.difficulty}, expected ${low}-${high}: ${e.clue} -> ${e.answer}`);
    }
  }
// A whole column of one kind says so: no cheap Mr. Irrelevant, no dear stadium gimme.
const purdy = /Purdy/;
for (const e of columns.get('nfl_mr_irrelevant') ?? []) if (!purdy.test(e.clue) && e.difficulty < 4) wrong.push(`Mr. Irrelevant at level ${e.difficulty}: ${e.clue}`);
assert.deepEqual(wrong, []);
if (gone.length) console.log(`note: ${gone.length} of the ${LIVE.length} anchors that come and go are not in this bank: ${gone.join('; ')}`);
// Some always go; if most have, the words looked for no longer match the clues.
assert.ok(gone.length <= LIVE.length / 2, 'most of the anchors about active players are gone');
console.log(`ok   ${ANCHORS.length + LADDER_ANCHORS.length + LIVE.length} anchors (${checked} clues in ${new Set([...ANCHORS, ...LIVE].map((a) => a[0])).size} columns) sit at the level a fan would give them`);
