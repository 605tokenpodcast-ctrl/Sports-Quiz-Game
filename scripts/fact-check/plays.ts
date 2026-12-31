/**
 * Rules for the clues that come from play-by-play: this week's stories, the Highlight Reel and the
 * Comeback Kings. Every play is read again from the raw rows (or, for a finished season, from
 * history.json, whose seasons were each held against the raw rows: see history-check.ts).
 */
import { readFileSync } from 'node:fs';
import { Data, Game, Row, clubNamed, clubOf, key, n } from './data';
import { POS, Side, TEAM, gamesAt, num, scoreFits, sides, statLine, statsFit, when } from './claims';

export interface Score {
  game: string; play: string; week: number; playerId: string; player: string; club: string; opp: string; yards: number;
  how: 'pass' | 'run' | 'int' | 'fumble' | 'kickoff' | 'punt' | 'other'; qb: string; qbId: string; qtr: number; left: number; halfLeft: number;
  /** Points behind before the play (0 = level, less = ahead). */ behind: number;
  /** The scorer's side was never level or behind again. */ forGood: '' | 'td' | 'kick' | 'two'; air: number; lateral: boolean; deep: boolean; lane: string;
}
const PLAY_COLUMNS = ['play_id', 'game_id', 'week', 'season_type', 'home_team', 'away_team', 'posteam', 'defteam', 'qtr', 'quarter_seconds_remaining', 'half_seconds_remaining', 'desc', 'play_type', 'yards_gained', 'air_yards', 'pass_length', 'run_location',
  'touchdown', 'td_team', 'td_player_id', 'return_yards', 'interception', 'interception_player_id', 'passer_player_id', 'fumbled_1_player_id', 'field_goal_result', 'kick_distance', 'kicker_player_id', 'sack', 'sack_player_id', 'half_sack_1_player_id', 'half_sack_2_player_id',
  'extra_point_attempt', 'two_point_attempt', 'total_home_score', 'total_away_score', 'home_score', 'away_score', 'play_deleted'];
export const playRows = (d: Data, season: number) => d.columns(`pbp_${season}.csv.gz`, PLAY_COLUMNS);

export const byGame = (rows: Row[]) => {
  const m = new Map<string, Row[]>();
  for (const r of rows) if (r.play_deleted !== '1') (m.get(r.game_id) ?? m.set(r.game_id, []).get(r.game_id)!).push(r);
  return m;
};
/** The score after play i, as [the club's, the other's]. */
const scoreAt = (g: Row[], i: number, home: boolean): [number, number] => {
  const h = i < 0 ? 0 : +g[i].total_home_score || 0, a = i < 0 ? 0 : +g[i].total_away_score || 0;
  return home ? [h, a] : [a, h];
};
/** Every touchdown of a season, worked out from the raw rows. */
export function touchdowns(rows: Row[], season: number, name: (id: string) => string): Score[] {
  const out: Score[] = [];
  for (const [id, g] of byGame(rows)) g.forEach((r, i) => {
    if (r.touchdown !== '1' || !r.td_player_id || r.td_player_id === 'NA') return;
    const club = clubOf(r.td_team, season), home = clubOf(r.home_team, season) === club;
    const words = r.desc.match(/for (-?\d+) yards?, TOUCHDOWN/);
    const how = r.play_type === 'kickoff' ? 'kickoff' : r.play_type === 'punt' ? 'punt' : r.interception === '1' && r.interception_player_id === r.td_player_id ? 'int'
      : clubOf(r.posteam, season) !== club ? 'fumble' : r.play_type === 'pass' ? 'pass' : r.play_type === 'run' || r.play_type === 'qb_kneel' || (!r.play_type && /(?:up the middle|(?:left|right) (?:end|tackle|guard)) for/.test(r.desc)) ? 'run' : 'other';
    const [us, them] = scoreAt(g, i - 1, home);
    // From here on: which play put them ahead for good?
    let forGood: Score['forGood'] = '';
    const last = g.length - 1, final = scoreAt(g, last, home);
    if (final[0] > final[1]) {
      let j = last; while (j >= 0 && scoreAt(g, j, home)[0] > scoreAt(g, j, home)[1]) j--;
      const ahead = j + 1; // the first row from which they always led
      if (ahead === i) forGood = 'td';
      else if (ahead > i && g.slice(i + 1, ahead + 1).every((x) => x.extra_point_attempt === '1' || x.two_point_attempt === '1' || !/pass|run|kickoff|punt|field_goal/.test(x.play_type)))
        forGood = g[ahead].two_point_attempt === '1' ? 'two' : 'kick';
    }
    out.push({
      game: id, play: String(+r.play_id), week: +r.week, playerId: r.td_player_id, player: name(r.td_player_id), club, opp: clubOf(home ? r.away_team : r.home_team, season),
      yards: words ? +words[1] : how === 'pass' || how === 'run' ? +r.yards_gained : +r.return_yards || 0, how, qb: name(how === 'fumble' ? r.fumbled_1_player_id : r.passer_player_id), qbId: r.passer_player_id,
      qtr: +r.qtr, left: +r.quarter_seconds_remaining, halfLeft: +r.half_seconds_remaining, behind: them - us, forGood, air: +r.air_yards || 0, lateral: /lateral/i.test(r.desc), deep: r.pass_length === 'deep', lane: r.run_location,
    });
  });
  return out;
}
/** How far behind the winner of a game was at worst, and every passer of its comeback with his throws. */
export function comeback(g: Row[], season: number) {
  const last = g[g.length - 1]; const home = +last.total_home_score > +last.total_away_score; const club = clubOf(home ? last.home_team : last.away_team, season);
  const behind = g.map((_r, i) => { const [us, them] = scoreAt(g, i, home); return them - us; }); const deficit = Math.max(0, ...behind); const low = behind.lastIndexOf(deficit);
  const throws = new Map<string, number>(); g.forEach((r, i) => { if (i >= low && r.play_type === 'pass' && r.passer_player_id && r.passer_player_id !== 'NA' && clubOf(r.posteam, season) === club) throws.set(r.passer_player_id, (throws.get(r.passer_player_id) ?? 0) + 1); });
  return { club, deficit, throws };
}

interface HistoryFile { seasons: { season: number; plays: Record<string, string & number & boolean>[]; comebacks: { gameId: string; winner: string; deficit: number; qb: string }[] }[] }
export const HISTORY = new URL('../data/history.json', import.meta.url).pathname;
export function history(): { plays: Map<number, Score[]>; comebacks: Map<string, { club: string; deficit: number; qb: string }>; file: HistoryFile } {
  const file = JSON.parse(readFileSync(HISTORY, 'utf8')) as HistoryFile;
  const HOW: Record<string, Score['how']> = { pickSix: 'int', fumbleTd: 'fumble', kickReturnTd: 'kickoff', puntReturnTd: 'punt' };
  return {
    file,
    plays: new Map(file.seasons.map((s) => [s.season, s.plays.map((p): Score => ({
      game: p.gameId, play: p.playId, week: p.week, playerId: p.playerId, player: p.player, club: clubOf(p.team, s.season), opp: clubOf(p.opp, s.season), yards: p.yards, how: HOW[p.kind] ?? (p.via === 'pass' ? 'pass' : 'run'),
      qb: p.qb, qbId: '', qtr: p.qtr, left: p.secondsLeft, halfLeft: p.kind === 'hailMary' ? 0 : 1800, behind: p.trailedBy, forGood: p.goAhead as Score['forGood'], air: p.kind === 'hailMary' ? 40 : 0, lateral: false, deep: p.detail === 'deep', lane: p.detail,
    }))])),
    comebacks: new Map(file.seasons.flatMap((s) => s.comebacks.map((c) => [c.gameId, { club: clubOf(c.winner, s.season), deficit: c.deficit, qb: c.qb }] as const))),
  };
}

export interface Tools {
  d: Data; now: number; thisWeek: number;
  same: (a: string, b: string) => boolean;
  nounOk: (name: string, noun: string, season?: number) => string[];
  oneOf: (c: { answer: string; distractors: string[] }, right: string[], what: string) => string[];
  teamIs: (c: { answer: string; distractors: string[]; clue: string; id: string }, season: number, club: string, also?: (c: string) => boolean) => string[];
  gameOf: (text: string, mine: string | null, p: string[]) => Side[];
  draft: (name: string) => Row[]; rosterRows: (name: string) => Row[]; schoolsOf: (name: string) => string[]; schoolSame: (a: string, b: string) => boolean;
}
type Clue = { id: string; clue: string; answer: string; distractors: string[] };
/** "in the final 30 seconds": the most and the fewest seconds left at the snap that it is said for. */
const clock = (t: string): [number, number] | null => {
  const m = t.match(/(with no time left)|in the final (?:(10|30) seconds|(minute)|two minutes)/); if (!m) return null;
  return m[1] ? [0, 0] : m[2] === '10' ? [10, 1] : m[2] === '30' ? [30, 11] : m[3] ? [60, 31] : [120, 61];
};

/** A clue about one touchdown: who, for whom, how, how far, when, and what it did to the score. */
export function touchdownClue(c: Clue, T: Tools, list: (season: number) => Score[]): string[] | null {
  const t = c.clue, p: string[] = []; const w = when(t, T.now); if (!w) return null;
  const how: Score['how'] | null = /kickoff|kicked off/.test(t) ? 'kickoff' : /punted/.test(t) ? 'punt' : /picked off|threw one right to|jumped an? /.test(t) ? 'int' : /fumble/.test(t) ? 'fumble'
    : /caught|threw a short pass|let it fly|heaved|hauled in|found this|took a pass/.test(t) ? 'pass' : /ran in|punched it|broke loose|tucked it|burst |on a \d+-yard touchdown run|could catch this/.test(t) ? 'run' : null;
  if (!how || /raced to pick up/.test(t) || !/touchdown|house|pick-six|end zone|punched it in/.test(t)) return null;
  const who = t.match(new RegExp(`[Tt]his ${TEAM} ${POS}`)) ?? null; const alone = t.match(new RegExp(`the ${TEAM} (?:trailed|were tied).*?until this ${POS}`));
  if (!who && !alone) return ['no player read']; const club = clubNamed((who ?? alone)![1], w.season), noun = (who ?? alone)![2]; if (!club) return [`no team ${(who ?? alone)![1]}`];
  const games = new Map(gamesAt(T.d, w).flatMap(sides).filter((s) => s.club === club).map((s) => [s.g.id, s])); if (games.size !== 1) return [`${games.size} games`]; const side = [...games.values()][0];
  const y = t.match(/(\d+)-yard|(\d+) yards|from (a yard|2 yards) out/); const yards = y ? +(y[1] ?? y[2] ?? (y[3] === 'a yard' ? 1 : 2)) : null;
  if (yards === null && !(how === 'fumble' || how === 'int')) p.push('no yards read');
  const fits = (x: Score) => games.has(x.game) && x.club === club && x.how === how && (yards === null || x.yards === yards);
  const all = list(w.season).filter(fits); const mine = all.filter((x) => T.same(x.player, c.answer));
  if (!mine.length) return [...p, `no such play by ${c.answer}${all.length ? `; it was ${all.map((x) => x.player)}` : ''}`];
  const x = mine[0]; if (all.some((z) => !T.same(z.player, c.answer) && T.nounOk(z.player, noun, w.season).length === 0)) p.push('another scorer fits');
  if (x.lateral) p.push('there was a lateral'); p.push(...T.nounOk(c.answer, noun, w.season)); if (c.distractors.some((z) => T.same(z, c.answer))) p.push('the answer is among the wrong answers');
  // the other names in the clue
  const opp = [...t.matchAll(new RegExp(`(?:against|beat|[Tt]he|on|behind) ${TEAM}`, 'g'))].map((m) => clubNamed(m[1], w.season)).filter((z) => z !== club); if (opp.some((z) => z !== side.opp)) p.push('wrong opponent');
  const qb = t.match(/(?:from|picked off|by) ((?!a yard|\d)[A-Z][\w.'’ -]+?)(?:,| to | and | against|\.$|\. They| with | for a| in the final)/)?.[1] ?? t.match(/(?:^|, )(?!On |In |With )([A-Z][\w.'’-]*(?: [\w.'’-]+){1,3}?) (?:found this|threw|let it fly|heaved)/)?.[1] ?? t.match(/jumped an? (.+?) pass/)?.[1];
  if (qb && !T.same(x.qb, qb)) p.push(`it was ${x.qb}, not ${qb}`); if (!qb && / from [A-Z]/.test(t)) p.push('passer not read');
  if (how === 'pass' && !qb && !/heaved|A pass found|took a pass/.test(t) && !/ from /.test(t)) p.push('no passer');
  if (/short pass|quick one/.test(t) && x.deep) p.push('it was a deep pass'); if (/let it fly|bomb/.test(t) && !x.deep) p.push('it was a short pass'); if (/up the middle/.test(t) && x.lane !== 'middle') p.push('not up the middle');
  const lane = t.match(/around the (left|right) side/); if (lane && x.lane !== lane[1]) p.push(`ran ${x.lane}`);
  if (/heaved a Hail Mary/.test(t)) { if (x.air < 30 || x.halfLeft > 15) p.push(`no Hail Mary: ${x.air} air yards, ${x.halfLeft} s left`); if (/first half/.test(t) !== (x.qtr === 2)) p.push('wrong half'); }
  const s = clock(t); if (s !== null) {
    if (x.qtr !== 4 || x.left > s[0] || x.left < s[1]) p.push(`clock: ${x.left} s of quarter ${x.qtr}`);
    const said = /extra point/.test(t) ? 'kick' : /two-point/.test(t) ? 'two' : 'td'; if (x.forGood !== said) p.push(`ahead for good by ${x.forGood || 'something else'}`);
    const tr = t.match(/trailed by (\d+)/); if (tr && x.behind !== +tr[1]) p.push(`trailed by ${x.behind}`); if (/were tied/.test(t) && x.behind !== 0) p.push('not tied');
    if (/to tie the game/.test(t) && x.behind !== 6) p.push(`trailed by ${x.behind}`);
  }
  if (/overtime/i.test(t) && (x.qtr < 5 || x.forGood !== 'td')) p.push('not an overtime winner');
  if (/ran out/.test(t) && x.halfLeft > 10) p.push('time had not run out');
  for (const m of t.matchAll(/(\d+)-(\d+)(?!-)/g)) if (!scoreFits(side, +m[1], +m[2], /loss/.test(t) ? 'loss' : 'win')) p.push(`score ${side.pf}-${side.pa}`);
  if (/the longest touchdown/.test(t)) { const long = list(w.season).filter((z) => z.how === 'pass' || z.how === 'run'); const top = Math.max(...long.map((z) => z.yards)); const tie = long.filter((z) => z.yards === top).length > 1; if (x.yards !== top) p.push(`longest was ${top}`); if (tie !== /tied for/.test(t)) p.push(tie ? 'shared the longest' : 'did not share it'); if (!/from scrimmage/.test(t)) p.push('returns were longer'); }
  const tv = t.match(/(Monday|Thursday|Sunday) Night Football/); if (tv && side.g.weekday !== tv[1]) p.push('wrong night');
  return p;
}

export function comebackClue(c: Clue, T: Tools, of: (g: Game) => { club: string; deficit: number; qb: string } | undefined): string[] {
  const t = c.clue, p: string[] = []; const w = when(t, T.now); const sc = t.match(/(\d+)-(\d+)/), pts = t.match(/led by (\d+)|[Dd]own (\d+)|an? (\d+)-point deficit/); if (!w || !sc || !pts) return ['unread'];
  const named = [...t.matchAll(new RegExp(TEAM, 'g'))].map((m) => clubNamed(m[1], w.season)).filter(Boolean);
  const xs = gamesAt(T.d, w).flatMap(sides).filter((s) => scoreFits(s, +sc[1], +sc[2], 'win') && s.pf === +sc[1] && named.every((z) => z === s.club || z === s.opp)); if (xs.length !== 1) return [`${xs.length} games fit`];
  const s = xs[0], b = of(s.g); if (!b) return ['comeback not on file']; if (b.club !== s.club) p.push('wrong side'); const deficit = +(pts[1] ?? pts[2] ?? pts[3]); if (b.deficit !== deficit) p.push(`deficit ${b.deficit}`); if (/\ban? \d+-point/.test(t) && /\ban (?!8|11|18)\d+-point|\ba (?:8|11|18)\d?-point/.test(t)) p.push('a/an');
  if (/^He was at quarterback/.test(t)) { if (named[0] !== s.club) p.push('teams swapped'); return [...p, ...T.oneOf(c, [b.qb], 'quarterback')]; }
  if (named.some((z) => z !== s.opp)) p.push('names the answer'); const q = t.match(/(?:roared|, but |points to the .+?, |\d, )((?:[A-Z][\w.'-]+ )+)and this team/)?.[1]?.trim() ?? t.match(/, (?:but )?((?:[A-Z][\w.'-]+ ){1,4})and this team/)?.[1]?.trim(); if (/ and this team/.test(t) && !q) p.push('quarterback not read'); if (q && !T.same(q, b.qb)) p.push(`led by ${b.qb}`);
  return [...p, ...T.teamIs(c, w.season, s.club, (z) => z === s.opp)];
}

/** This week's stories that are not about one touchdown. */
export function weekClue(c: Clue, T: Tools, rows: () => Row[], ids: (name: string) => string[]): string[] {
  const t = c.clue, d = T.d, p: string[] = []; const w = when(t, T.now); if (!w || w.season !== T.now) return ['no week named'];
  if (!w.week || w.week > T.thisWeek || w.week < T.thisWeek - 2) p.push('not one of the last three weeks'); const games = gamesAt(d, w); const S = games.flatMap(sides);
  const weekly = d.week(T.now).filter((r) => r.season_type === 'REG' && +r.week === w.week);
  const teamOnly = /[Tt]his team/.test(t);
  if (teamOnly) {
    const sc = t.match(/(\d+)-(\d+)/); const opp = [...t.matchAll(new RegExp(TEAM, 'g'))].map((m) => clubNamed(m[1], T.now));
    const rout = t.match(/hung (\d+) points on .+? in an? (\d+)-point rout/); let xs = S.filter((s) => s.pf > s.pa && opp.every((o) => o === s.opp)); if (sc) xs = xs.filter((s) => scoreFits(s, +sc[1], +sc[2], 'win')); if (rout) xs = xs.filter((s) => s.pf === +rout[1] && s.pf - s.pa === +rout[2]); if (!sc && !rout) return ['no score'];
    if (xs.length !== 1) return [...p, `${xs.length} games fit`]; const s = xs[0]; const dog = (z: Side) => (z.home ? -z.g.spread : z.g.spread); const margin = (g: Game) => Math.abs(g.hs - g.as);
    const qb = t.match(/(?:, |: |but |^)((?!On |In )[A-Z][\w.'-]*(?: [\w.'-]+){1,3}?) and this team/)?.[1]; if (/ and this team/.test(t) && !qb) p.push('quarterback not read');
    const tv = t.match(/(Monday|Thursday|Sunday) Night Football/); if (tv && s.g.weekday !== tv[1]) p.push('wrong night');
    let known = false;
    if (/underdogs/.test(t)) { known = true; const u = t.match(/as ([\d.]+)-point underdogs/); if (!u || dog(s) !== +u[1]) p.push(`underdogs by ${dog(s)}`); const top = Math.max(...S.filter((z) => z.pf > z.pa).map(dog)); if (/the upset of the week/.test(t) && dog(s) !== top) p.push(`the biggest was ${top}`); const oq = t.match(/knocking off (?!the )(.+?) and the/)?.[1]; if (oq && !T.same(oq, s.oppQb)) p.push(`their quarterback was ${s.oppQb}`); }
    if (/deficit/.test(t)) { known = true; const b = comeback(byGame(rows()).get(s.g.id) ?? [], T.now); if (b.deficit !== +t.match(/an? (\d+)-point deficit/)![1]) p.push(`deficit ${b.deficit}`); if (qb) { const most = [...b.throws].sort((a, z) => z[1] - a[1])[0]?.[0]; if (!ids(qb).includes(most)) p.push(`${qb} did not lead it`); } }
    else if (qb && !T.same(qb, s.qb)) p.push(`their quarterback was ${s.qb}`);
    if (/overtime/.test(t)) { known = true; if (!s.g.ot) p.push('no overtime'); } if (/shutout/.test(t)) { known = true; if (s.pa !== 0) p.push('no shutout'); const oq = t.match(/blanking (?!the )(.+?) and the/)?.[1]; if (oq && !T.same(oq, s.oppQb)) p.push(`their quarterback was ${s.oppQb}`); }
    if (rout) { known = true; if (games.some((g) => g !== s.g && margin(g) >= margin(s.g))) p.push('not the biggest rout alone'); } if (/highest-scoring/.test(t)) { known = true; if (games.some((g) => g !== s.g && g.hs + g.as >= s.pf + s.pa)) p.push('not the highest-scoring alone'); }
    const threw = (club2: string, name: string) => { const rows2 = weekly.filter((r) => clubOf(r.team, T.now) === club2); const all = rows2.reduce((a, r) => a + n(r, 'attempts'), 0), own = rows2.filter((r) => T.same(r.player_display_name, name)).reduce((a, r) => a + n(r, 'attempts'), 0); if (own < 10 || own < all / 2) p.push(`${name} threw ${own} of ${all} passes`); };
    if (qb && !/deficit/.test(t)) threw(s.club, qb); const beatenQb = t.match(/(?:knocking off|blanking) (?!the )(.+?) and the/)?.[1]; if (beatenQb) threw(s.opp, beatenQb);
    if (!known) p.push('unread'); return [...p, ...T.teamIs(c, T.now, s.club, (z) => z === s.opp)];
  }
  const who = t.match(new RegExp(`[Tt]his ${TEAM} ${POS}`)); if (!who) return ['no player read']; const club = clubNamed(who[1], T.now); const s = S.find((z) => z.club === club); if (!s) return ['they did not play'];
  p.push(...T.nounOk(c.answer, who[2], T.now)); const mine = weekly.filter((r) => clubOf(r.team, T.now) === club); const me = mine.find((r) => T.same(r.player_display_name, c.answer)); if (!me) return [...p, 'no stats that week'];
  if (c.distractors.some((x) => T.same(x, c.answer))) p.push('the answer is among the wrong answers');
  const other = [...t.matchAll(new RegExp(TEAM, 'g'))].map((m) => clubNamed(m[1], T.now)).filter((z) => z !== club); if (!other.length || other.some((z) => z !== s.opp)) { if (other.length || !/made life miserable/.test(t)) p.push('wrong opponent'); }
  for (const m of t.matchAll(/(\d+)-(\d+)/g)) if (!scoreFits(s, +m[1], +m[2], /loss/.test(t) ? 'loss' : 'win')) p.push(`score ${s.pf}-${s.pa}`);
  const tv = t.match(/(Monday|Thursday|Sunday) Night Football/); if (tv && s.g.weekday !== tv[1]) p.push('wrong night');
  const G = () => byGame(rows()).get(s.g.id) ?? []; const id = me.player_id; const td = (x: string | undefined) => (x === 'a' ? 1 : x ? +x : 0); let m: RegExpMatchArray | null; const fit: ((r: Row) => boolean)[] = [];
  if ((m = t.match(/drilled a (\d+)-yard game-winning field goal/))) { const dist = +m[1]; const g = G(); let j = g.length - 1; const up = (i: number) => { const [a, b] = scoreAt(g, i, s.home); return a > b; }; if (s.pf <= s.pa) p.push('they lost'); while (j >= 0 && up(j)) j--; const k = g[j + 1]; if (!k || k.field_goal_result !== 'made' || k.kicker_player_id !== id || +k.kick_distance !== dist) p.push(`the winner was: ${k?.desc?.slice(0, 80)}`); fit.push(() => false); return p; }
  if ((m = t.match(/longest field goal of the week, an? (\d+)-yarder/))) { const top = Math.max(...weekly.map((r) => n(r, 'fg_long'))); if (n(me, 'fg_long') !== +m[1] || top !== +m[1]) p.push(`his ${n(me, 'fg_long')}, the longest ${top}`); if (weekly.filter((r) => n(r, 'fg_long') === top).length > 1) p.push('shared'); return p; }
  if ((m = t.match(/racking up ([\d.]+) sacks/))) { if (n(me, 'def_sacks') !== +m[1]) p.push(`sacks ${n(me, 'def_sacks')}`); const q = t.match(/miserable for (.+?), racking/)![1]; if (!/ offense$/.test(q)) { const hit = G().filter((r) => r.sack === '1' && [r.sack_player_id, r.half_sack_1_player_id, r.half_sack_2_player_id].includes(id)); if (!hit.length || hit.some((r) => !ids(q).includes(r.passer_player_id))) p.push(`not all sacks were of ${q}`); } fit.push((r) => n(r, 'def_sacks') === +m![1]); }
  else if ((m = t.match(/picked off (?:(\D+?) )?(twice|three times|(\d+) (?:times|passes))/))) { const k = m[2] === 'twice' ? 2 : m[2] === 'three times' ? 3 : +m[3]; if (n(me, 'def_interceptions') !== k) p.push(`interceptions ${n(me, 'def_interceptions')}`); if (m[1]) { const hit = G().filter((r) => r.interception === '1' && r.interception_player_id === id); if (hit.length !== k || hit.some((r) => !ids(m![1]).includes(r.passer_player_id))) p.push(`not all thrown by ${m[1]}`); } fit.push((r) => n(r, 'def_interceptions') === k); }
  else if (/defensive touchdown/.test(t)) { if (!n(me, 'def_tds')) p.push('no defensive touchdown'); fit.push((r) => n(r, 'def_tds') > 0); }
  else if (/on special teams/.test(t)) { if (!n(me, 'special_teams_tds')) p.push('no special teams touchdown'); fit.push((r) => n(r, 'special_teams_tds') > 0); }
  else {
    const want: [string, number][] = [];
    if ((m = t.match(/for (\d+) touchdown passes and ([\d,]+) yards/))) want.push(['passing_tds', +m[1]], ['passing_yards', num(m[2])]); else if ((m = t.match(/threw (\d+) touchdown passes/))) want.push(['passing_tds', +m[1]]); else if ((m = t.match(/for ([\d,]+) passing yards/))) want.push(['passing_yards', num(m[1])]);
    else if ((m = t.match(/(?:ran|ran wild|running) for ([\d,]+) yards(?: and (a|\d+) touchdowns?)?/))) want.push(['rushing_yards', num(m[1])], ['rushing_tds', td(m[2])]);
    else if ((m = t.match(/(?:piled up|hauled in (\d+) catch(?:es)? for|(\d+) catch(?:es)? from .+? for) ([\d,]+) yards(?: and (a|\d+) touchdowns?)?/))) { want.push(['receiving_yards', num(m[3])], ['receiving_tds', td(m[4])]); if (m[1] ?? m[2]) want.push(['receptions', +(m[1] ?? m[2])]); const q = t.match(/(?:, )([^,]+?) kept going back/)?.[1] ?? t.match(/catch(?:es)? from (.+?) for/)?.[1]; if (q && !T.same(q, s.qb)) p.push(`their quarterback was ${s.qb}`); if (q) { const all = mine.reduce((a, r) => a + n(r, 'attempts'), 0), own = mine.filter((r) => T.same(r.player_display_name, q)).reduce((a, r) => a + n(r, 'attempts'), 0); if (own < all * 0.9) p.push(`${q} threw ${own} of ${all} passes`); } }
    const L = want.length ? [] : statLine(t); const kicks = t.match(/made (\d+) field goals/); if (kicks) want.push(['fg_made', +kicks[1]]);
    if (!want.length && !L.length) return [...p, 'unread']; for (const [col, v] of want) if (n(me, col) !== v && !(v === 0 && /running for/.test(t))) p.push(`${col} ${n(me, col)}`); if (L.length && !statsFit(me, L)) p.push('stat line is off');
    if (L.length) for (const [re, col] of [[/ran for/, 'rushing_tds'], [/caught/, 'receiving_tds'], [/threw/, 'passing_tds']] as [RegExp, string][]) if (re.test(t) && !/touchdown/.test(t.split(' after he ')[1] ?? t) && n(me, col)) p.push(`${col} left out`);
    fit.push((r) => want.every(([col, v]) => n(r, col) === v) && (!L.length || statsFit(r, L)));
  }
  if (mine.some((r) => r !== me && fit.every((f) => f(r)) && !T.nounOk(r.player_display_name, who[2], T.now).length)) p.push('a team-mate fits too');
  // the pick-up clues also tell where he came from
  if (/raced to pick up/.test(t)) {
    const dr = T.draft(c.answer).filter((r) => +r.season >= T.now - 20); const un = t.match(/undrafted in (\d{4})(?: out of (.+?))?,? after/), slot = t.match(/, (?:a|the) (.+?) pick(?: \((\d+)\w\w overall\))? in (\d{4})(?: out of (.+?))?, after/);
    if (un) { if (dr.some((r) => +r.season === +un[1])) p.push('he was drafted'); if (!T.rosterRows(c.answer).some((r) => +r.rookie_year === +un[1])) p.push('rookie year'); } else if (slot) { const r = dr.find((x) => +x.season === +slot[3]); if (!r) p.push('not in that draft'); else { const R = ['', 'first-round', 'second-round', 'third-round', 'fourth-round', 'fifth-round', 'sixth-round', 'seventh-round']; if (/^No\. 1 overall$/.test(slot[1]) ? +r.pick !== 1 : slot[1] !== R[+r.round] || +r.pick !== +slot[2]) p.push(`drafted round ${r.round}, No. ${r.pick}`); } } else if (/undrafted|pick/.test(t.split('after he')[0].replace('pick up', ''))) p.push('draft not read');
    const sch = un?.[2] ?? slot?.[4] ?? t.match(/ out of (.+?) after he/)?.[1]; if (sch && !T.schoolsOf(c.answer).some((z) => T.schoolSame(z, sch))) p.push(`school ${T.schoolsOf(c.answer)}`);
  }
  void key; return p;
}
