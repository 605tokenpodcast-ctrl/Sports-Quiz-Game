// Sanity checks on the built NFL bank, run before the weekly refresh publishes it,
// so a change in the nflverse data can't quietly put wrong or broken questions live.
import { readFileSync } from 'node:fs';
import { liveColumns } from './live-columns';
import { bankMark } from '../scripts/fact-check/ledger';

const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ ok: true, json: async () => bank });
const { getChampionshipFinalClues, loadExternalQuestionBank } = await import('../triviaEngine');
const { getFreshFinalShowdownClue } = await import('../triviaData');
await loadExternalQuestionBank();

const problems: string[] = [];
const fail = (msg: string) => problems.push(msg);
const cats: { id: string; title: string; entries: { clue: string; answer: string; aliases?: string[] }[] }[] = bank.categories;
const byId = new Map(cats.map((c) => [c.id, c]));

if (bank.questionCount < 2500) fail(`only ${bank.questionCount} questions`);
// Nothing goes into the game unchecked: `npm run fact-check` marks a bank whose every clue has passed.
if (bank.checked !== bankMark(bank)) fail('the football bank has not passed the fact check: run npm run fact-check');

// ---- No column may vanish quietly ---------------------------------------------
// Every column the builder makes, and the fewest questions it may hold: about two-thirds of what it
// held in December 2026. When a data file changes shape, a column empties without any error (the
// contracts file went from dollars to millions and Show Me the Money was gone for three weeks).
// This list turns that into a failed weekly refresh instead of a published bank.
// A new builder column must be added here, or the check below fails.
const REQUIRED_COLUMNS: Record<string, number> = {
  nfl_super_bowl: 40, nfl_super_bowl_details: 80, nfl_conference_title: 80, nfl_records: 200, nfl_playoff_qbs: 95,
  nfl_passing_leaders: 30, nfl_rushing_leaders: 30, nfl_receiving_leaders: 45,
  nfl_prime_time: 90, nfl_highlight_reel: 260, nfl_comeback_kings: 130, nfl_playoff_heroes: 90, nfl_monster_games: 65,
  nfl_thanksgiving: 50, nfl_number_one_picks: 65, nfl_who_am_i: 160,
  nfl_drafted_by_1980s: 50, nfl_drafted_by_1990s: 65, nfl_drafted_by_2000s: 40, nfl_drafted_by_2010s: 60, nfl_drafted_by_2020s: 25,
  nfl_colleges_classic: 85, nfl_colleges_modern: 95, nfl_draft_steals: 80, nfl_combine: 15,
  nfl_blockbuster_trades: 90, nfl_division_champs: 115, nfl_coaching_carousel: 250, nfl_defense_wins: 40,
  nfl_rookie_report: 120, nfl_fantasy_studs: 130, nfl_suitcase_club: 120, nfl_common_thread: 210, nfl_frozen_tundra: 80,
  nfl_show_me_the_money: 90,
};
// Columns about the season being played. The bank's header says when they belong in it (`live`, see
// tests/live-columns.ts): then each must be there and full, and otherwise none may be.
const live = liveColumns(bank);
const liveWeek = Number(String(bank.dataThrough).match(/^\d{4} season, Week (\d+)$/)?.[1] ?? 0);
const LIVE_COLUMNS: Record<string, { on: boolean; min: number }> = {
  nfl_this_week: { on: live.thisWeek, min: 12 },
  nfl_head_coaches: { on: live.thisWeek, min: 40 },
  nfl_stadiums: { on: live.thisWeek, min: 35 },
  nfl_stars_now: { on: live.thisWeek, min: 60 },
  // Few players have big enough totals after three weeks.
  nfl_this_season: { on: live.season, min: bank.live && liveWeek < 4 ? 10 : 30 },
};
// Two columns the builder no longer makes (December 2026: neither could fill a ladder, so Mr. Irrelevant's
// few known names went to Draft Steals and Waiver Wire's best to This Week). Older banks still have them.
const OPTIONAL_COLUMNS = new Set(['nfl_waiver_wire', 'nfl_mr_irrelevant']);
// The hand-written columns must keep nearly every clue that is in their file.
const handWritten: { id: string; title: string; clues: unknown[] }[] =
  JSON.parse(readFileSync(new URL('../scripts/data/legends.json', import.meta.url), 'utf8')).categories;

const sizeOf = (id: string) => byId.get(id)?.entries.length ?? 0;
const needs = (id: string, min: number, why = '') => {
  if (!byId.has(id)) fail(`column ${id} is missing${why}`);
  else if (sizeOf(id) < min) fail(`column ${id} has only ${sizeOf(id)} questions, expected at least ${min}${why}`);
};
if (!/^\d{4} season(, Week [1-9]\d?)?$/.test(String(bank.dataThrough))) fail(`can't tell which week the bank is from: "${bank.dataThrough}"`);
for (const [id, min] of Object.entries(REQUIRED_COLUMNS)) needs(id, min);
for (const [id, c] of Object.entries(LIVE_COLUMNS)) {
  if (c.on) needs(id, c.min, ` (the bank is in season: ${bank.dataThrough})`);
  else if (byId.has(id)) fail(`column ${id} is in the bank, but its header says it is out of season`);
}
// The header must be right too, or a builder that lost track of the season would excuse its own missing
// columns. It has to agree with the week the bank is from, and with the calendar on the day it was built:
// Week 1 is over by September 20 in any year, and the Super Bowl is played in February.
if (bank.live) {
  if (live.thisWeek !== liveWeek >= 1 || live.season !== liveWeek >= 3) fail(`the header says ${JSON.stringify(live)}, but the bank is from "${bank.dataThrough}"`);
  const built = String(bank.generatedAt).slice(5, 10);
  if ((built >= '09-20' || built <= '01-31') && !live.thisWeek) fail(`built on ${bank.generatedAt}, in mid-season, without the columns about the season`);
  if (built >= '03-01' && built <= '08-31' && live.thisWeek) fail(`built on ${bank.generatedAt}, in the offseason, with the columns about the season`);
}
const out = Object.entries(LIVE_COLUMNS).filter(([, c]) => !c.on).map(([id]) => id);
if (out.length) console.log(`note: out of season (${bank.dataThrough}), so not asked for and checked to be absent: ${out.join(', ')}`);
for (const c of handWritten) needs(`nfl_${c.id}`, Math.floor(c.clues.length * 0.9), ` (${c.clues.length} clues in legends.json)`);
const known = new Set([...Object.keys(REQUIRED_COLUMNS), ...Object.keys(LIVE_COLUMNS), ...OPTIONAL_COLUMNS, ...handWritten.map((c) => `nfl_${c.id}`)]);
for (const c of cats) if (!known.has(c.id)) fail(`column ${c.id} (${c.title}) is new: add it to REQUIRED_COLUMNS in tests/question-bank.ts with the fewest questions it may hold`);

for (const c of cats) {
  for (const e of c.entries) {
    // Raw data leaking into clues: "Wyoming; Reedley", "NA", "undefined".
    if (/;|\bNA\b|undefined|NaN/.test(e.clue)) fail(`${c.title}: raw data in clue: ${e.clue}`);
    if (!e.answer.trim()) fail(`${c.title}: empty answer: ${e.clue}`);
  }
}

// ---- Every column a board uses has tiles to put on it --------------------------------
// A board column is a ladder from level 1 to 5. A column may run short at one end of it (nobody's
// first guess is a coach hired in 2003), but not at both, and not in the middle: levels 2 to 4 hold at
// least four clues each, and level 1 or level 5 at least two (the dealer puts a clue one level off on a
// row, and a column a clue or two from the old limit of four must not stop a weekly refresh:
// Ground and Pound moves between 3 and 5 hardest clues over a year).
if (bank.ladders) {
  const FEWEST = 4;
  const FEWEST_AT_AN_END = 2;
  // Columns that change with the season being played: a quiet week must not stop the weekly refresh.
  const loose = new Set([...Object.keys(LIVE_COLUMNS), ...OPTIONAL_COLUMNS, 'nfl_drafted_by_2020s']);
  for (const c of cats) {
    if (loose.has(c.id)) continue;
    const at = [1, 2, 3, 4, 5].map((l) => (c.entries as any[]).filter((e) => e.difficulty === l).length);
    const full = (levels: number[]) => levels.every((l) => at[l - 1] >= (l === 1 || l === 5 ? FEWEST_AT_AN_END : FEWEST));
    if (!full([1, 2, 3, 4]) && !full([2, 3, 4, 5])) fail(`${c.title} has clues for only part of the ladder (levels 1 to 5: ${at.join('/')})`);
  }
  // Turkey Day once offered the Las Vegas Raiders as an answer to 2018.
  const firstSeason: [string, number][] = [['Las Vegas Raiders', 2020], ['Los Angeles Chargers', 2017], ['Los Angeles Rams', 2016], ['Washington Football Team', 2020], ['Washington Commanders', 2022]];
  const lastSeason: [string, number][] = [['Oakland Raiders', 2019], ['San Diego Chargers', 2016], ['St. Louis Rams', 2015], ['Washington Redskins', 2019], ['Washington Football Team', 2021]];
  for (const e of (byId.get('nfl_thanksgiving')?.entries ?? []) as any[]) {
    const year = Number(e.clue.match(/Thanksgiving (\d{4})/)?.[1]);
    if (!year) fail(`Turkey Day: no year: ${e.clue}`);
    for (const t of [e.answer, ...e.distractors]) if (firstSeason.some(([n, y]) => n === t && year < y) || lastSeason.some(([n, y]) => n === t && year > y)) fail(`Turkey Day: the ${t} in ${year}: ${e.clue}`);
  }
}

// ---- Grammar the templates have got wrong before ------------------------------------
for (const c of cats) {
  for (const e of c.entries) {
    // "in the Super Bowl XLII": a numbered Super Bowl takes no "the" unless it describes something
    // ("the Super Bowl XLIX interception").
    if (/\b[Tt]he Super Bowl (?:[IVXLC]+|50)(?:$|[.,:;!?]| (?:against|over|after|when|with|and|but|as|at|in|on|to|for|by|while)\b)/.test(e.clue)) fail(`${c.title}: "the" before a numbered Super Bowl: ${e.clue}`);
    // "a Alabama product", "a Eagles mainstay", "a 85-yard", "a LSU product".
    if (/(?:^|[\s("“])a (?:[AEIOaeio](?!ne\b|nce\b|u|w|uachita)|8|11\b|18\b|LSU|SMU|NFL|NFC|MVP|N\.C\.)/.test(e.clue)) fail(`${c.title}: "a" before a vowel sound: ${e.clue}`);
    if (/(?:^|[.:!?] )A (?:[AEIOaeio](?!ne\b|nce\b|u|w|uachita)|8|11\b|18\b)/.test(e.clue)) fail(`${c.title}: "A" before a vowel sound: ${e.clue}`);
    // "With 1 seconds left", "With 0 seconds left".
    if (/(?<![\d,.:\-])\b[01] (?:seconds|yards|points|catches|touchdowns|games|seasons|wins|sacks)\b/.test(e.clue)) fail(`${c.title}: wrong plural: ${e.clue}`);
    // "The Colts made this quarterback the first pick of the 1983 draft, then reached the Hall of Fame":
    // the team did not reach the Hall of Fame.
    if (/^The [\w ]+ made this .* draft, then /.test(e.clue)) fail(`${c.title}: dangling subject: ${e.clue}`);
    // Super Bowls have been played in February since the 2003 season.
    if (/January football.*Super Bowl/.test(e.clue)) fail(`${c.title}: a Super Bowl called January football: ${e.clue}`);
    // A clue must not say one of its own accepted answers out loud ("Night Train intercepted 14 passes"
    // accepted "Night Train"). Longer names only: a shared surname or city is not a giveaway by itself.
    const said = ` ${e.clue.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
    for (const a of e.aliases ?? []) {
      const alias = a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (alias.includes(' ') && said.includes(` ${alias} `)) fail(`${c.title}: the clue gives away an accepted answer ("${a}"): ${e.clue}`);
    }
  }
}

// A player can't beat or lose to his own team ("this Rams quarterback ... in a 49-37 loss to the Rams"):
// that means a moved team's old home game was read as a road game.
for (const c of cats) {
  for (const e of c.entries) {
    const m = e.clue.match(/[Tt]his ([A-Z0-9][\w]+) [a-z ]+? .*?(?:win over|loss to|tie with|beat|against) the ([A-Z0-9][\w]+)/);
    if (m && m[1] === m[2]) fail(`${c.title}: a team playing itself: ${e.clue}`);
  }
}

// The live season column keeps a question's id while its answer is unchanged, so no id carries a week number.
// (Checked by shape: at most a few win-total questions, which are guessing games.)
const numberAnswers = (byId.get('nfl_records')?.entries ?? []).filter((e) => /^\d+$/.test(e.answer)).length;
if (numberAnswers > 25) fail(`Feast or Famine has ${numberAnswers} win-total questions`);
const roundAnswers = (byId.get('nfl_draft_steals')?.entries ?? []).filter((e) => /^Round \d+$/.test(e.answer)).length;
if (roundAnswers > 60) fail(`Draft Steals has ${roundAnswers} "which round" questions`);

// One stadium answer per team.
const stadiumOf = new Map<string, string>();
for (const e of byId.get('nfl_stadiums')?.entries ?? []) {
  const m = e.clue.match(/^The (.+) call this stadium home\.$/);
  if (!m) continue;
  if (stadiumOf.has(m[1]) && stadiumOf.get(m[1]) !== e.answer) fail(`${m[1]} has two stadiums: ${stadiumOf.get(m[1])}, ${e.answer}`);
  stadiumOf.set(m[1], e.answer);
}

// A player drafted by a team can't have been "shipped" to it that same spring (that was a draft-pick trade).
const draftedBy = new Map<string, { year: number; team: string }>();
for (const c of cats.filter((c) => c.id.startsWith('nfl_drafted_by'))) {
  for (const e of c.entries) {
    const m = e.clue.match(/^In (\d{4}), this team drafted .* ([A-Z][\w.'\-]+(?: [A-Z][\w.'\-]+)+) (?:with the|first overall)/);
    if (m) draftedBy.set(m[2], { year: +m[1], team: e.answer });
  }
}
for (const e of byId.get('nfl_blockbuster_trades')?.entries ?? []) {
  const m = e.clue.match(/^In (\d{4}), the .+ shipped .+? ((?:[A-Z][\w.'\-]+ ?)+) to this team\.$/);
  if (!m) continue;
  const d = draftedBy.get(m[2].trim());
  if (d && d.team === e.answer && (d.year === +m[1] || d.year === +m[1] + 1)) fail(`draft-pick trade: ${e.clue}`);
}

// ---- Facts the builder has got wrong before -----------------------------------------
// Coaching Carousel. A stint runs from a coach's first game to his last, so a season he did not finish
// still counts (Jon Gruden's Raiders: 2018 to 2021; Jay Gruden: 2014 to 2019), and its record is his games
// only. These fail if the game rows or the builder's list of corrections to them (SIDELINE_FIXES) change.
const carousel = byId.get('nfl_coaching_carousel')?.entries ?? [];
const carouselSays = (who: string, what: RegExp) => carousel.some((e) => (e.answer === who || e.clue.includes(who)) && what.test(e.clue));
for (const [who, what] of [
  ['Jon Gruden', /from 2018 to 2021/], ['Jon Gruden', /Raiders from 2018 to 2021, going 22-31 with no playoff trips|Raiders went 22-31 .* from 2018 to 2021, with no playoff trips/],
  ['Jay Gruden', /from 2014 to 2019/], ['Jeff Fisher', /\b31-45-1\b/], ['Ron Rivera', /\b76-63-1\b/], ['Sean Payton', /from 2006 to 2021, going 152-89|went 152-89 .* from 2006 to 2021/],
] as [string, RegExp][]) if (carousel.length && !carouselSays(who, what)) fail(`Coaching Carousel: no clue about ${who} says ${what}`);
// The first and last season each name was in use, for a team that moved or was renamed.
const eraOfName: Record<string, [number, number]> = {
  'Oakland Raiders': [1995, 2019], 'Las Vegas Raiders': [2020, 9999], 'St. Louis Rams': [1995, 2015], 'Los Angeles Rams': [2016, 9999],
  'San Diego Chargers': [1961, 2016], 'Los Angeles Chargers': [2017, 9999], 'Washington Redskins': [1937, 2019],
  'Washington Football Team': [2020, 2021], 'Washington Commanders': [2022, 9999],
};
for (const e of carousel) {
  // The game rows start in 1999. A coach already in the job then gets no first year, no record and no
  // count of seasons: "through 2003, going 30-49" left out Dan Reeves' Super Bowl season of 1998.
  const noStart = /^(?:He was the head coach of|His time as head coach of)|was this team's head coach|coached his last game for this team/.test(e.clue) && !/from \d{4} to \d{4}/.test(e.clue);
  if (noStart && /\d+-\d+|playoff|Super Bowl|\d+ seasons/.test(e.clue)) fail(`Coaching Carousel: a record for a stint whose start is not known: ${e.clue}`);
  if (/\bthrough (?:1999|\d{4}, )/.test(e.clue) && !/since \d{4}/.test(e.clue)) fail(`Coaching Carousel: a stint cut off where the data starts: ${e.clue}`);
  // A stint that spans a move must not put one city on all of it ("the Las Vegas Raiders from 2018").
  const span = e.clue.match(/the ([A-Z][\w.]+(?: [A-Z][\w.]+)+) from (\d{4}) to (\d{4})/);
  const era = span && eraOfName[span[1]];
  if (span && era && (Number(span[2]) < era[0] || Number(span[3]) > era[1])) fail(`Coaching Carousel: the team was not called that for the whole stint: ${e.clue}`);
}

// Suitcase Club. A star's final season is the last one he played in, with the team he played for: a
// roster alone lists men who signed and never played (Ronnie Lott's 1995 Chiefs, Kyle Long's 2021
// Chiefs, Anthony Munoz's 1993 Buccaneers) and one-day retirement contracts (Ryan Kerrigan, 2022).
const lastStops = (byId.get('nfl_suitcase_club')?.entries ?? []).filter((e) => /played his final season|finished his career/.test(e.clue));
for (const [who, team, what] of [
  ['Ryan Kerrigan', 'Philadelphia Eagles', /\b2021\b/], ['Ronnie Lott', 'New York Jets', /\b1994\b/], ['Chris Spielman', 'Buffalo Bills', /\b1997\b/],
  ['Ryan Kalil', 'New York Jets', /\b2019\b/], ['Kevin Williams', 'New Orleans Saints', /\b2015\b/],
  // Every season with the team counts, not only those since 1999 or outside 2002-2015.
  ['Isaac Bruce', 'San Francisco 49ers', /\b14 seasons\b/],
] as [string, string, RegExp][]) {
  const e = lastStops.find((x) => x.clue.includes(who));
  if (lastStops.length && (!e || e.answer !== team || !what.test(e.clue))) fail(`Suitcase Club: ${who} should finish with the ${team} (${what}), got: ${e ? `${e.clue} -> ${e.answer}` : 'no clue'}`);
}
for (const e of lastStops) if (/Anthony Munoz|Kyle Long/.test(e.clue)) fail(`Suitcase Club: he never played for another team: ${e.clue}`);
for (const c of cats) {
  for (const e of c.entries) {
    // "Made his name with" must be somewhere else, not the team that drafted him under an older name,
    // and it counts his whole career (Tyrann Mathieu's five Cardinals seasons were once skipped).
    if (/of the Oilers in \d{4},? but made his name with the Titans|of the Redskins in \d{4},? but made his name with the (?:Football Team|Commanders)/.test(e.clue)) fail(`${c.title}: made his name with the team that drafted him: ${e.clue}`);
    if (/Tyrann Mathieu/.test(e.answer) && /made his name with the Saints/.test(e.clue)) fail(`${c.title}: Tyrann Mathieu made his name before New Orleans: ${e.clue}`);
  }
}

// Season totals. They are added up from play-by-play and can be a few yards or half a sack off the
// record book (Arian Foster's 2010: 1,614 here, 1,616 officially), so yardage and sacks are said as
// "more than 1,600", "nearly 1,700" or "about 1,500", never as a bare exact figure.
for (const id of ['nfl_passing_leaders', 'nfl_rushing_leaders', 'nfl_receiving_leaders', 'nfl_rookie_report', 'nfl_fantasy_studs', 'nfl_defense_wins', 'nfl_this_season']) {
  for (const e of byId.get(id)?.entries ?? []) {
    if (/(?<!more than |nearly |about )(?<![\d,])\d[\d,]{2,} (?:(?:passing|rushing|receiving) )?yards\b/.test(e.clue) || /finished with \d,\d{3}\./.test(e.clue)) fail(`${byId.get(id)!.title}: an exact season yardage: ${e.clue}`);
    if (/(?<!more than |about )(?<![\d.])\d+(?:\.5)? sacks\b/.test(e.clue)) fail(`${byId.get(id)!.title}: an exact season sack total: ${e.clue}`);
  }
}
// Three games of 1999 and 2000 are missing from the stats, so no total is quoted for those six teams:
// Kurt Warner's 1999 came out as 38 touchdown passes and 4,044 yards (he threw 41 for 4,353).
for (const c of cats) {
  for (const e of c.entries) {
    if (e.answer === 'Kurt Warner' && /\b1999\b/.test(e.clue) && /\b38 touchdown passes|4,044|39 total touchdowns|more than 4,000 passing/.test(e.clue)) fail(`${c.title}: Kurt Warner's 1999 is a game short: ${e.clue}`);
    // The row of that game spelled him "Kurt Waner", which cost him a start.
    const starts = e.answer === 'Kurt Warner' && /\b1999\b/.test(e.clue) ? e.clue.match(/start(?:ed|ing) (\d+) games/) : null;
    if (starts && starts[1] !== '16') fail(`${c.title}: Kurt Warner started all 16 games in 1999: ${e.clue}`);
    if (/Kurt Waner|Justin Herbery|Jay Rosburg/.test(`${e.clue} ${e.answer} ${(e as any).distractors?.join(' ') ?? ''}`)) fail(`${c.title}: a misspelled name from the game rows: ${e.clue}`);
  }
}

// Positions come from the roster of the season the clue is about. The stats files give every season a
// player's latest listing, which called Myles Garrett, a defensive end through 2025, a linebacker.
for (const c of cats) {
  for (const e of c.entries) {
    const year = Number(e.clue.match(/\b(20[12]\d)\b/)?.[1] ?? 0);
    if (e.answer === 'Myles Garrett' && year >= 2017 && year <= 2025 && /\blinebacker\b/.test(e.clue)) fail(`${c.title}: Myles Garrett was a defensive end in ${year}: ${e.clue}`);
    // In a clue about sacks an edge rusher listed at linebacker is a "pass rusher".
    if (/this (?:[A-Z0-9]\w+ )?linebacker (?:led the NFL with more than \d+ sacks|racked up more than \d+ sacks|sacked the quarterback)|this (?:[A-Z0-9]\w+ )?linebacker in \d{4}: more than \d+ sacks/.test(e.clue)) fail(`${c.title}: a sack clue calls him a linebacker: ${e.clue}`);
  }
}

// Trades, draft-day trades and transfers: clues that were true on paper and pointed at the wrong
// team or school.
{
  const trades = byId.get('nfl_blockbuster_trades')?.entries ?? [];
  // A trade clue names a team the player played for. Terrell Owens went from the 49ers to the Eagles
  // in 2004; he was a Raven for twelve days in between and never wore the uniform.
  for (const e of trades) {
    if (/Terrell Owens/.test(e.clue) && /2004/.test(e.clue) && (/Ravens/.test(e.clue) || e.answer !== 'Philadelphia Eagles')) fail(`Trade Winds: Terrell Owens went from the 49ers to the Eagles in 2004: ${e.clue} => ${e.answer}`);
  }
  // The rule must not lose a player who sat out the season before he was dealt.
  if (!trades.some((e) => /Rob Gronkowski/.test(e.clue) && /New England Patriots/.test(e.clue) && e.answer === 'Tampa Bay Buccaneers')) fail('Trade Winds: the 2020 Rob Gronkowski trade from the Patriots to the Buccaneers is gone');

  // "Which team drafted him" is a trick when he was traded on draft day and never played for that team.
  for (const c of cats) {
    if (!c.id.startsWith('nfl_drafted_by_')) continue;
    for (const e of c.entries) if (/Steve Wisniewski/.test(e.clue) && e.answer === 'Dallas Cowboys') fail(`${c.title}: Steve Wisniewski never played for the Cowboys: ${e.clue}`);
  }

  // A transfer's college clue says it wants the school he finished at, and never offers his first
  // school as a wrong answer.
  const TRANSFERS = [['Russell Wilson', 'Wisconsin', 'North Carolina State'], ['Puka Nacua', 'BYU', 'Washington'], ['Joe Burrow', 'LSU', 'Ohio State'], ['Jalen Hurts', 'Oklahoma', 'Alabama']];
  for (const id of ['nfl_colleges_classic', 'nfl_colleges_modern']) {
    for (const e of byId.get(id)?.entries ?? []) {
      const said = /transferred to this school/.test(e.clue);
      for (const [who, school, first] of TRANSFERS) {
        if (!e.clue.includes(who)) continue;
        if (e.answer !== school || !said) fail(`${who} transferred to ${school}, and the clue should say so: ${e.clue} => ${e.answer}`);
        if (((e as any).distractors ?? []).includes(first)) fail(`${who} also played at ${first}, which is offered as a wrong answer: ${e.clue}`);
      }
      // An old roster's "Texas A&amp;M" is one school, not a transfer.
      if (said && /Von Miller|Mike Evans/.test(e.clue)) fail(`not a transfer: ${e.clue}`);
    }
  }
}

// Finals come from the big-game categories, never draft rounds, colleges or jersey numbers.
const POOR_FINAL = /lasted until this round|played (?:his|their) college ball|jersey number|shipped|in this stadium|in this building|final score/;
const LINEMAN_RESUME = /^This [\w.&' ]*?(?:tackle|guard|center|nose tackle|offensive lineman) was (?:a |an |the )/;
for (let i = 0; i < 300; i++) {
  const f = getFreshFinalShowdownClue(new Set(), new Set());
  if (/^Round \d+$/.test(f.correctAnswer) || POOR_FINAL.test(f.clue)) {
    fail(`poor Final: ${f.clue}`);
    break;
  }
}

// A bank whose levels mean the same in every column also says which clues are big and famous enough
// for a Final (`final: true`). Check every one of them, not a sample.
if (bank.levels === 'absolute') {
  const finals = getChampionshipFinalClues();
  const answers = new Set(finals.map((f) => f.correctAnswer));
  const split = new Map<string, number>();
  for (const f of finals) {
    split.set(f.category, (split.get(f.category) ?? 0) + 1);
    const kind = f.kind ?? '';
    if (['number', 'score', 'year', 'college', 'stadium'].includes(kind) || /^[\d\s-]+$|^Round \d/.test(f.correctAnswer)) fail(`a Final whose answer is a ${kind || 'number'}: ${f.clue} => ${f.correctAnswer}`);
    if (POOR_FINAL.test(f.clue)) fail(`poor Final: ${f.clue}`);
    if (f.categoryId === 'nfl_who_am_i' && LINEMAN_RESUME.test(f.clue) && !/defensive tackle/.test(f.clue)) fail(`a lineman's draft resume as a Final: ${f.clue} => ${f.correctAnswer}`);
    if (f.difficulty < 2 || f.difficulty > 4) fail(`a Final at level ${f.difficulty}: ${f.clue}`);
  }
  for (const who of ['Michael Carter', 'Ron Stone']) if (answers.has(who)) fail(`${who} is not a household name, but is a Final`);
  if (finals.length < 100) fail(`only ${finals.length} bank clues are fit for a Final, expected at least 100`);
  if (split.size < 6) fail(`Finals come from only ${split.size} columns`);
  console.log(`Finals from the bank: ${finals.length} (${[...split].map(([title, n]) => `${title.toLowerCase()} ${n}`).join(', ')})`);
}

// Draft and college lookups were 41% of the bank once: they may not creep back over a quarter of it.
if (byId.get('nfl_who_am_i')?.entries.some((e) => /^I /.test(e.clue))) {
  const lookups = cats.filter((c) => /^nfl_(drafted_by_|colleges_|draft_steals$|number_one_picks$|common_thread$)/.test(c.id));
  const share = lookups.reduce((n, c) => n + c.entries.length, 0) / bank.questionCount;
  if (share > 0.25) fail(`draft and college clues are ${(100 * share).toFixed(0)}% of the bank, a quarter at most`);
  for (const c of lookups) if (/drafted_by|colleges/.test(c.id) && c.entries.length > 220) fail(`${c.title} has ${c.entries.length} questions, 200 or so at most`);
  // Pro Bowls are a career's: "8 Pro Bowls with the Falcons" was wrong for Deion Sanders.
  for (const c of lookups) for (const e of c.entries) if (/Pro Bowls with the/.test(e.clue)) fail(`${c.title}: Pro Bowls credited to one team: ${e.clue}`);
}

// Frozen Tundra and Under Center must not give their answers away or lean on one name.
{
  const cold = (byId.get('nfl_frozen_tundra')?.entries ?? []) as { clue: string; answer: string }[];
  if (cold.some((e) => /this quarterback/.test(e.clue))) {
    const answers = new Map<string, number>();
    for (const e of cold) {
      answers.set(e.answer, (answers.get(e.answer) ?? 0) + 1);
      if (/\b1 degrees/.test(e.clue)) fail(`Frozen Tundra: wrong plural: ${e.clue}`);
      // One man is named at most, the loser: "beat Peyton Manning and the Colts".
      if (/[A-Z][\w.'-]+ and this team/.test(e.clue)) fail(`Frozen Tundra: the clue names the winner's quarterback: ${e.clue}`);
      if (/this quarterback/.test(e.clue) && /: [\w ]+ \d+, [\w ]+ \d+/.test(e.clue)) fail(`Frozen Tundra: the clue names the winner: ${e.clue}`);
    }
    for (const [who, n] of answers) if (n > cold.length * 0.1) fail(`Frozen Tundra: ${who} is ${n} of ${cold.length} answers`);
  }
  const center = byId.get('nfl_playoff_qbs')?.entries ?? [];
  if (center.some((e) => /under center/.test(e.clue))) {
    for (const e of center) if (/^He started \d+ games at quarterback/.test(e.clue)) fail(`Under Center: a bare lookup: ${e.clue}`);
    // Carson Palmer started that playoff game and was hurt on his first pass; the game rows name his backup.
    if (center.some((e) => /2005 Bengals/.test(e.clue) && e.answer === 'Jon Kitna')) fail('Under Center: Carson Palmer started the 2005 Bengals playoff game');
    if (!center.some((e) => /Carson Wentz/.test(e.clue) && /Super Bowl LII/.test(e.clue) && e.answer === 'Nick Foles')) fail('Under Center: the Nick Foles clue is missing');
  }
}

// Who Am I? is told in hints, each one a different fact, and the last one says the position and the team.
// Mostly names a table can come up with, with a small share of deep cuts for the bottom row.
{
  const who = (byId.get('nfl_who_am_i')?.entries ?? []) as { clue: string; answer: string; hints?: string[]; difficulty: number }[];
  if (who.some((e) => /^I /.test(e.clue))) {
    for (const e of who) {
      const h = e.hints ?? [];
      if (h.length < 3 || h.length > 5 || new Set(h).size !== h.length) fail(`Who Am I?: ${h.length} hints: ${e.clue}`);
      if (h.join(' ') !== e.clue) fail(`Who Am I?: the hints don't add up to the clue: ${e.clue}`);
      if (h.slice(0, -1).some((x) => x.length > 130)) fail(`Who Am I?: a hint too long to read in time: ${e.clue}`);
      const last = e.answer.replace(/ (Jr\.|Sr\.|I{2,3}|IV)$/, '').split(' ').pop()!;
      if (new RegExp(`\\b${last}\\b`).test(e.clue)) fail(`Who Am I?: the clue says his name: ${e.clue} => ${e.answer}`);
    }
    const deep = who.filter((e) => e.difficulty === 5).length;
    if (deep > who.length * 0.10) fail(`Who Am I? has ${deep} deep cuts`);
  }
}

// The hand-written Finals are the best: at least 60% of the time while there are unseen ones.
{
  const draws = 3000;
  let byHand = 0;
  for (let i = 0; i < draws; i++) if (getFreshFinalShowdownClue(new Set(), new Set()).id.startsWith('final_')) byHand++;
  if (byHand / draws < 0.6) fail(`only ${((100 * byHand) / draws).toFixed(0)}% of Finals are hand-written`);
  console.log(`Hand-written Finals: ${((100 * byHand) / draws).toFixed(0)}% of ${draws} draws`);
}

if (problems.length) {
  console.error(`question bank: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 25)) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`question bank ok: ${bank.questionCount} questions in ${cats.length} categories`);
