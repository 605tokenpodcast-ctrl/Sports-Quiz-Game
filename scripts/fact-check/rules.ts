/** One rule per way a football clue is written: it works the answer out again and names every mistake. */
import { CLUBS, Data, Game, Row, clubNamed, clubOf, eraOf, fullName, key, n } from './data';
import { COUNT, POS, Side, Stat, TEAM, When, fits, gamesAt, isCalled, isThanksgiving, num, scoreFits, sides, statLine, statText, statsFit, superBowlSeason, toRoman, when } from './claims';
import { People, samePerson } from './people';
import { Tools, comebackClue, history, playRows, touchdownClue, touchdowns, weekClue } from './plays';
import { whoClue } from './who';

export interface Clue { id: string; clue: string; answer: string; distractors: string[]; aliases?: string[]; kind?: string }
type M = RegExpMatchArray;
interface Rule { re: RegExp; check: (m: M, c: Clue) => string[] }
const rx = (s: string) => new RegExp(`^${s}$`);
const S = '([^,]+?)';               // a person's name
const N = '(\\d+)';
const REC = '(\\d+-\\d+(?:-\\d+)?)';
const YEAR = '(\\d{4})';
const SCORE = '(\\d+)-(\\d+)';

export function makeRules(d: Data): Record<string, Rule[]> {
  const people = new People(d);
  const now = d.season;
  /** The last season played to its end, the Super Bowl included. */
  const lastDone = d.games.some((g) => g.season === now && g.type === 'SB' && g.played) ? now : now - 1;
  const played = d.games.filter((g) => g.played);
  const allSides = played.flatMap(sides);
  const bySeason = new Map<number, Side[]>();
  for (const s of allSides) bySeason.set(s.g.season, [...(bySeason.get(s.g.season) ?? []), s]);
  const thisWeek = Math.max(...played.filter((g) => g.season === now && g.type === 'REG').map((g) => g.week));
  const memo = new Map<string, unknown>();
  const once = <T,>(k: string, f: () => T): T => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k) as T; };

  // ---- seasons ------------------------------------------------------------------------------
  interface Year { club: string; w: number; l: number; t: number; pf: number; pa: number; div: string; rank: number; coach: Map<string, number>; qb: Map<string, number>; lastCoach: string; firstCoach: string; post: Side[] }
  const DIV: Record<string, string> = {};
  for (const [name, ids] of Object.entries({ 'AFC East': 'BUF MIA NE NYJ', 'AFC North': 'BAL CIN CLE PIT', 'AFC South': 'HOU IND JAX TEN', 'AFC West': 'DEN KC LV LAC', 'NFC East': 'DAL NYG PHI WAS', 'NFC North': 'CHI DET GB MIN', 'NFC South': 'ATL CAR NO TB', 'NFC West': 'ARI LA SF SEA' })) for (const id of ids.split(' ')) DIV[id] = name;
  const year = (season: number): Map<string, Year> => once(`y${season}`, () => {
    const out = new Map<string, Year>();
    for (const s of bySeason.get(season) ?? []) {
      const y = out.get(s.club) ?? { club: s.club, w: 0, l: 0, t: 0, pf: 0, pa: 0, div: DIV[s.club], rank: 0, coach: new Map(), qb: new Map(), lastCoach: '', firstCoach: '', post: [] as Side[] };
      out.set(s.club, y);
      if (s.g.type !== 'REG') { y.post.push(s); y.lastCoach = s.coach; continue; }
      if (s.pf > s.pa) y.w++; else if (s.pf < s.pa) y.l++; else y.t++;
      y.pf += s.pf; y.pa += s.pa;
      y.firstCoach ||= s.coach; y.lastCoach = s.coach;
      y.coach.set(s.coach, (y.coach.get(s.coach) ?? 0) + 1);
      y.qb.set(s.qb, (y.qb.get(s.qb) ?? 0) + 1);
    }
    for (const y of out.values()) y.post.sort((a, b) => a.g.week - b.g.week);
    return out;
  });
  const rec = (y: Year) => `${y.w}-${y.l}${y.t ? `-${y.t}` : ''}`;
  const pct = (y: Year) => (y.w + y.t / 2) / (y.w + y.l + y.t || 1);
  /** How a season ended, in the words the clues use. */
  const ending = (y: Year): string => {
    const last = y.post[y.post.length - 1];
    if (!last) return 'missed';
    const won = last.pf > last.pa;
    if (last.g.type === 'SB') return won ? 'won SB' : 'lost SB';
    return last.g.type;
  };
  const saysEnding = (t: string, season: number): string | null => {
    const m = t.match(/Super Bowl ([IVXL]+|\d+)/);
    if (m) { if (superBowlSeason(m[1]) !== season) return 'wrong Super Bowl number'; return /lost/.test(t) ? 'lost SB' : 'won SB'; }
    if (/one win short of the Super Bowl/.test(t)) return 'CON';
    if (/Divisional round/.test(t)) return 'DIV';
    if (/Wild Card round/.test(t)) return 'WC';
    return null;
  };
  const most = (m: Map<string, number>) => { const e = [...m].sort((a, b) => b[1] - a[1]); return e.length > 1 && e[0][1] === e[1][1] ? '' : e[0]?.[0] ?? ''; };
  const same = (a: string, b: string) => (/^\d/.test(a) ? a === b : samePerson(a, b));

  // ---- answers ------------------------------------------------------------------------------
  /** Team answers: the right franchise under the name it had then, and no wrong answer that is it too. */
  const teamIs = (c: Clue, season: number, club: string, alsoRight: (club: string) => boolean = () => false): string[] => {
    const p: string[] = [];
    if (!club) return ['no team fits the clue'];
    if (c.answer !== fullName(club, season)) p.push(`answer should be ${fullName(club, season)}, not ${c.answer}`);
    const years = [season, ...[...c.clue.matchAll(/\b(?:19|20)\d\d\b/g)].map((m) => +m[0])]; const from = Math.min(...years), to = Math.max(...years);
    for (const x of c.distractors) {
      const o = CLUBS.find((k) => k.eras.some((e) => `${e.city} ${e.nick}` === x))?.id;
      if (!o) p.push(`wrong answer "${x}" is no team`);
      else if (o === club) p.push(`wrong answer "${x}" is the same franchise`);
      else if (alsoRight(o)) p.push(`wrong answer "${x}" also fits`);
      else if (!CLUBS.find((k) => k.id === o)!.eras.some((e) => `${e.city} ${e.nick}` === x && e.from <= to && e.to >= from)) p.push(`wrong answer "${x}" was not a team in ${season}`);
    }
    return p;
  };
  const nounOk = (name: string, noun: string, season?: number) => isCalled(people.positions(name, season), noun) ? [] : [`${name} is not listed as a ${noun} (${[...people.positions(name, season)].join('/')})`];
  const oneOf = (c: Clue, right: string[], what: string): string[] => {
    const p: string[] = [];
    if (!right.some((r) => same(r, c.answer))) p.push(`${what}: should be ${right.join(' or ') || 'nobody'}, not ${c.answer}`);
    if (right.length > 1) p.push(`${what}: more than one answer fits (${right.join(', ')})`);
    for (const x of c.distractors) if (right.some((r) => same(r, x))) p.push(`wrong answer "${x}" also fits`);
    return p;
  };
  const club = (name: string, season: number, p: string[]): string => { const c = clubNamed(name, season); if (!c) p.push(`no team called ${name} in ${season}`); return c; };

  // ---- one game: when, who against whom, the score, the stat line -----------------------------
  const RESULT = new RegExp(`(?:in )?an? ${SCORE} (win over|loss to|tie with|win) ?(?:${TEAM})?`);
  const gameOf = (text: string, mine: string | null, p: string[]): Side[] => {
    const w = when(text, now);
    if (!w) { p.push('no game named'); return []; }
    let xs = gamesAt(d, w).flatMap(sides);
    if (mine) xs = xs.filter((s) => s.club === mine);
    const r = text.match(RESULT);
    if (r) {
      const how = r[3].startsWith('loss') ? 'loss' : r[3].startsWith('tie') ? 'tie' : 'win';
      xs = xs.filter((s) => scoreFits(s, +r[1], +r[2], how) && (!r[4] || clubNamed(r[4], w.season) === s.opp));
    }
    if (!xs.length) p.push('no such game, score or opponent');
    if (/ at home\b| in front of his home fans/.test(text) && xs.some((s) => !s.home || s.g.neutral)) p.push('was not a home game');
    if (/ on the road\b/.test(text) && xs.some((s) => s.home || s.g.neutral)) p.push('was not a road game');
    const tv = text.match(/(Monday|Thursday|Sunday) Night Football/);
    if (tv && xs.some((s) => s.g.weekday !== tv[1] || (s.g.time && +s.g.time.split(':')[0] < 17 && !(s.g.season < 2006 && s.g.time === '09:00')))) p.push(`was not a ${tv[1]} night game (${xs[0]?.g.weekday} ${xs[0]?.g.time})`);
    const conf = text.match(/(AFC|NFC) (?:Championship|title game)|'s (AFC|NFC) title/);
    if (conf && xs.some((s) => DIV[s.club].slice(0, 3) !== (conf[1] ?? conf[2]))) p.push('wrong conference');
    return xs;
  };
  const weekRows = (s: Side): Row[] => once(`w${s.g.id}`, () => d.week(s.g.season).filter((r) => +r.week === s.g.week && (clubOf(r.team, s.g.season) === s.club || clubOf(r.team, s.g.season) === s.opp)));
  /** "this Rams quarterback threw for 391 yards ... in a 49-37 win over the Vikings": the man, his line and the game. */
  const statGame = (c: Clue, text: string): string[] => {
    const p: string[] = [];
    const who = text.match(new RegExp(`[Tt]his ${TEAM} ${POS}`));
    const w = when(text, now);
    const line = statLine(text);
    if (!w || !line.length) return ['could not read the stat line'];
    const mine = who ? club(who[1], w.season, p) : null;
    const xs = gameOf(text, mine, p);
    if (xs.length !== 1) { if (xs.length) p.push('more than one game fits'); return p; }
    const rows = weekRows(xs[0]).filter((r) => clubOf(r.team, w.season) === xs[0].club);
    const me = rows.filter((r) => same(r.player_display_name, c.answer));
    if (!me.length) return [...p, `${c.answer} has no stats in that game`];
    if (!me.some((r) => statsFit(r, line))) p.push(`stat line is off: ${me.map((r) => statText(r, line)).join(' | ')}`);
    const others = rows.filter((r) => !same(r.player_display_name, c.answer) && statsFit(r, line) && (!who || isCalled([r.position], who[2])));
    if (others.length) p.push(`also fits: ${others.map((r) => r.player_display_name).join(', ')}`);
    if (who) p.push(...nounOk(c.answer, who[2], w.season));
    const best = text.match(/the biggest (passing|rushing|receiving|sack) game of (\d{4}|that season)|^The biggest (passing|rushing|receiving|sack) game of (\d{4})/);
    if (best) {
      const col = { passing: 'passing_yards', rushing: 'rushing_yards', receiving: 'receiving_yards', sack: 'def_sacks' }[best[1] ?? best[3]]!;
      const all = d.week(w.season).filter((r) => r.season_type === 'REG').map((r) => ({ v: n(r, col), r })).sort((a, b) => b.v - a.v);
      const top = all.filter((x) => x.v === all[0].v);
      if (top.length > 1) p.push(`${top.length} games share the season high: ${top.map((x) => x.r.player_display_name).join(', ')}`);
      if (!same(top[0].r.player_display_name, c.answer)) p.push(`the season high was ${top[0].r.player_display_name}`);
    }
    return p;
  };
  /** Did he throw most of his team's passes in that game? Only then can a clue call the game his. */
  const ranIt = (s: Side, share = 0.5): string[] => {
    const rows = weekRows(s).filter((r) => clubOf(r.team, s.g.season) === s.club); const all = rows.reduce((a, r) => a + n(r, 'attempts'), 0); const mine = rows.filter((r) => same(r.player_display_name, s.qb)).reduce((a, r) => a + n(r, 'attempts'), 0);
    return mine >= 10 && mine >= all * share ? [] : [`${s.qb} threw ${mine} of ${all} passes`];
  };
  /** The stadium of a game: the name it had that day, every other name of it accepted, and no wrong answer that is the same building or was not in use. */
  const building = (c: Clue, g: Game): string[] => {
    const p = c.answer === g.stadium ? [] : [`stadium was ${g.stadium}`]; const inUse = d.games.filter((x) => Math.abs(x.season - g.season) <= 1);
    for (const x of c.distractors) { const y = inUse.filter((z) => z.stadium === x); if (!y.length) p.push(`wrong answer "${x}" was no stadium then`); if (d.games.some((z) => z.stadium === x && z.stadiumId === g.stadiumId)) p.push(`wrong answer "${x}" is the same building`); }
    for (const x of new Set(d.games.filter((z) => z.stadiumId === g.stadiumId && !/Tottenham/.test(z.stadium)).map((z) => z.stadium.toLowerCase()))) if (!c.aliases?.includes(x)) p.push(`"${x}" should count as right too`);
    return p;
  };
  const game: Rule = { re: /.*/, check: (_m, c) => statGame(c, c.clue) };

  // ---- rules by column ------------------------------------------------------------------------
  const sb = (c: Clue): { s: Side; season: number } | null => {
    const w = when(c.clue, now); if (!w) return null;
    const g = d.games.find((x) => x.type === 'SB' && x.season === w.season && x.played);
    if (!g) return null;
    const win = sides(g).find((s) => s.pf > s.pa)!;
    return { s: win, season: w.season };
  };
  const superBowl: Rule = {
    re: /.*/, check: (_m, c) => {
      const x = sb(c); const p: string[] = [];
      if (!x) return ['no Super Bowl named'];
      const { s: win, season } = x; const lose = sides(win.g).find((s) => s.club !== win.club)!;
      const score = `${win.pf}-${win.pa}`;
      let t = c.clue;
      const isStat = statLine(t).length > 0 || /yards|passes for/.test(t);
      // every score, team, quarterback and stadium in the words must belong to this game
      for (const m of t.matchAll(/(\d+)-(\d+)/g)) if (m[0] !== score) p.push(`score was ${score}`);
      const saidYear = t.match(/the (\d{4}) (?:season|[A-Z4])/); if (saidYear && +saidYear[1] !== season) p.push('wrong season');
      for (const m of t.matchAll(new RegExp(TEAM, 'g'))) { if (m[1] === 'Washington' || /^ Stadium/.test(t.slice(m.index! + m[0].length))) continue; const k = clubNamed(m[1], season); if (k !== win.club && k !== lose.club) p.push(`${m[1]} did not play in it`); }
      const inIt = (name: string) => t.includes(name);
      if (/ at (?:the )?[A-Z]/.test(t) && !t.includes(` at ${win.g.stadium}`) && !t.includes(` at the ${win.g.stadium}`)) p.push(`stadium was ${win.g.stadium}`);
      if (/(stadium|building)[.,]/.test(t) && !isStat && /this (stadium|building)/.test(t)) return [...p, ...building(c, win.g)];
      if (/final score/.test(t)) { for (const x2 of c.distractors) if (x2 === score) p.push('wrong answer is right'); if (c.answer !== score) p.push(`score was ${score}`); if (!inIt(fullName(win.club, season))) p.push('winner not named'); const by = t.match(/ behind (.+?) over /); if (by) p.push(...(same(by[1], win.qb) ? ranIt(win) : ['winning quarterback is wrong'])); return p; }
      if (isStat && /(ran for|receiving|rusher)/.test(t)) {
        const col = /receiving|passes for/.test(t) ? 'receiving_yards' : 'rushing_yards';
        const rows = weekRows(win).filter((r) => n(r, col) > 0).sort((a, b) => n(b, col) - n(a, col));
        const v = n(rows[0], col); const lead = rows.filter((r) => n(r, col) === v);
        p.push(...oneOf(c, lead.map((r) => r.player_display_name), 'leader'));
        const said = t.match(/(?:had|with|for|:) (\d+)\b/); if (!said || +said[1] !== v) p.push(`yards were ${v}`);
        const who = t.match(new RegExp(`[Tt]his ${TEAM} ${POS}`)); const own = clubOf(lead[0].team, season);
        if (who) { if (clubNamed(who[1], season) !== own) p.push('wrong team'); p.push(...nounOk(c.answer, who[2], season)); }
        const won = own === win.club; if (/ win over /.test(t) !== won) p.push('win/loss is wrong');
        if (c.distractors.some((x2) => rows.some((r) => same(r.player_display_name, x2) && n(r, col) === v))) p.push('tie');
        return p;
      }
      if (/head coach|Gatorade/.test(t)) { if (/lost|losing/.test(t)) p.push('unread'); if (!new RegExp(win.g.id ? eraOf(win.club, season)!.nick : '').test(t.split(/ (?:beat|won) /)[0])) p.push('winner not named first'); return [...p, ...oneOf(c, [win.coach], 'winning coach')]; }
      if (/[Tt]his [\w ]*?quarterback|He quarterbacked/.test(t)) {
        const loser = /lost to|watched|losing side/.test(t);
        const named = t.match(/^([A-Z][\w.' ]+?) hoisted/); if (named && !same(named[1], win.qb)) p.push('winning quarterback is wrong');
        const watched = t.match(/watched (.+?) and the/); if (watched && !same(watched[1], win.qb)) p.push('winning quarterback is wrong');
        const and = t.match(/win over the \S+ and (.+?) in Super/); if (and) p.push(...(same(and[1], lose.qb) ? ranIt(lose) : ['losing quarterback is wrong'])); if (!loser) p.push(...ranIt(win));
        const own = t.match(new RegExp(`(?:This ${TEAM} quarterback|got ${TEAM} to|for ${TEAM} and lost|the \\d{4} ([\\w9]+) to a|led ${TEAM} past)`));
        const o = own && (own[1] ?? own[2] ?? own[3] ?? own[4] ?? own[5]);
        if (o && clubNamed(o, season) !== (loser ? lose.club : win.club)) p.push('team is on the wrong side');
        return [...p, ...oneOf(c, [loser ? lose.qb : win.qb], 'starting quarterback')];
      }
      if (/[Tt]his team/.test(t)) {
        const loser = /beat this team|came up short|this team lost/.test(t);
        const q = t.match(/^([A-Z][\w.' ]+?) and this team/); if (q) p.push(...(same(q[1], loser ? lose.qb : win.qb) ? ranIt(loser ? lose : win) : ['quarterback is wrong']));
        return [...p, ...teamIs(c, season, loser ? lose.club : win.club, (o) => o === win.club || o === lose.club)];
      }
      return ['unread'];
    },
  };

  const champ = (conf: string, season: number) => allSides.find((s) => s.g.type === 'CON' && s.g.season === season && DIV[s.club].startsWith(conf) && s.pf > s.pa);
  const conference: Rule = {
    re: /.*after the (\d{4}) season.*/, check: (y, c) => {
      const p: string[] = []; const m = ['', c.clue.match(/\b(AFC|NFC)\b/)?.[1] ?? '', y[1]]; const season = +m[2]; const win = champ(m[1], season);
      if (!win) return ['no such game'];
      const lose = sides(win.g).find((s) => s.club !== win.club)!; const t = c.clue;
      for (const x of t.matchAll(/(\d+)-(\d+)/g)) if (x[0] !== `${win.pf}-${win.pa}`) p.push(`score was ${win.pf}-${win.pa}`);
      const teams = [...t.matchAll(new RegExp(TEAM, 'g'))].map((x) => clubNamed(x[1], season));
      if (teams.some((x) => x !== win.club && x !== lose.club)) p.push('a team that did not play in it');
      const q = t.match(/behind (.+?)\.$|With (.+?) at quarterback/); if (q) p.push(...(same(q[1] ?? q[2], win.qb) ? ranIt(win) : [`winning quarterback was ${win.qb}`]));
      if (/final score/.test(t)) { if (teams[0] !== win.club) p.push('winner is not first'); const score = `${win.pf}-${win.pa}`; if (c.answer !== score) p.push(`score was ${score}`); if (c.distractors.includes(score)) p.push('a wrong answer is right'); return p; }
      if (/This quarterback started for a losing/.test(t)) return [...p, ...oneOf(c, [lose.qb], 'losing quarterback')];
      if (/This head coach lost/.test(t)) return [...p, ...oneOf(c, [lose.coach], 'losing coach')];
      if (/this team lost|over this team|win over this team/.test(t)) return [...p, ...(teams[0] !== win.club ? ['wrong winner'] : []), ...teamIs(c, season, lose.club, (o) => o === win.club)];
      if (/went to this team|this team won/i.test(t)) return [...p, ...(teams[0] !== lose.club ? ['wrong loser'] : []), ...teamIs(c, season, win.club, (o) => o === lose.club)];
      return ['unread'];
    },
  };

  const shared = (y: Year) => { const v = [...y.coach.values()].sort((a, b) => b - a); return v.slice(1).reduce((a, b) => a + b, 0) > 1; };
  const fitsYear = (season: number, r: string, end: string | null, extra: (y: Year) => boolean) => [...year(season).values()].filter((y) => rec(y) === r && (!end || ending(y) === end) && extra(y));
  const records: Rule[] = [
    { re: rx(`He was the head coach (?:when|of) the ${YEAR} (.+?)(?: went|, who went) ${REC}(.*)\\.`), check: (m, c) => {
      const season = +m[1]; const p: string[] = []; const id = club(m[2], season, p); const y = year(season).get(id); if (!y) return p;
      if (rec(y) !== m[3]) p.push(`record was ${rec(y)}`);
      if (m[4]) { const e = saysEnding(m[4], season); if (e !== ending(y)) p.push(`season ended: ${ending(y)}`); }
      const cs = [...y.coach.entries()]; if (shared(y)) p.push(`shared the season: ${cs.map((x) => x.join(' ')).join(', ')}`);
      for (const x of c.distractors) if (cs.some(([z]) => same(z, x))) p.push(`wrong answer "${x}" coached them that season too`);
      return [...p, ...oneOf(c, [most(y.coach)], 'coach')]; } },
    { re: rx(`The number of regular-season games won by the ${YEAR} (.+?), coached by ${S}\\.`), check: (m, c) => {
      const p: string[] = []; const y = year(+m[1]).get(club(m[2], +m[1], p)); if (!y) return p;
      if (!same(most(y.coach), m[3])) p.push('coach is wrong'); if (+c.answer !== y.w) p.push(`they won ${y.w}`); if (c.distractors.includes(String(y.w))) p.push('a wrong answer is right'); return p; } },
    { re: rx(`(?:Coached by ([^,]+), t|With ([^,]+?) (?:under center|at quarterback(?: and ([^,]+?) on the sideline)?), t|T)his team (?:went|limped to an?|stumbled to a league-worst) ${REC}(.*)\\.`), check: (m, c) => {
      const season = +c.clue.match(/in (\d{4})/)![1]; const p: string[] = []; const e = saysEnding(m[5], season);
      const ok = fitsYear(season, m[4], e, (y) => (!m[1] || !shared(y) && same(most(y.coach), m[1])) && (!m[2] || same(most(y.qb), m[2])) && (!m[3] || same(most(y.coach), m[3])));
      const ys = [...year(season).values()];
      if (/league-worst/.test(c.clue)) { const lo = Math.min(...ys.map(pct)); const worst = ys.filter((y) => pct(y) === lo); if (worst.length > 1 || worst[0] !== ok[0]) p.push(`worst: ${worst.map((y) => y.club + ' ' + rec(y))}`); }
      if (/NFL's best record/.test(c.clue)) { const hi = Math.max(...ys.map(pct)); const top = ys.filter((y) => pct(y) === hi); if (top.length > 1 || top[0] !== ok[0]) p.push(`best: ${top.map((y) => y.club + ' ' + rec(y))}`); }
      if (/NFL's best record/.test(c.clue) === false && !e && /but|and went on/.test(m[5])) p.push('ending not read');
      if (ok.length !== 1) return [...p, `fits ${ok.length} teams`];
      return [...p, ...teamIs(c, season, ok[0].club, (o) => ok.some((y) => y.club === o))]; } },
  ];

  // ---- leaders --------------------------------------------------------------------------------
  const COL: [RegExp, string[], string?][] = [
    [/rushing touchdowns/, ['rushing_tds']], [/rushing yards/, ['rushing_yards']],
    [/receiving yards|led the league's tight ends/, ['receiving_yards']], [/touchdown catches/, ['receiving_tds']], [/\bcatches\b|caught more passes/, ['receptions']],
    [/touchdown passes/, ['passing_tds']], [/passing yards/, ['passing_yards']], [/threw more interceptions|passes to the wrong team/, ['passing_interceptions']], [/sacked/, ['sacks_suffered']],
    [/(?:more than|about) [\d.]+ sacks|sacks, the most|led the NFL in sacks/, ['def_sacks']], [/interceptions|picked off more/, ['def_interceptions']], [/fumbles/, ['def_fumbles_forced']],
  ];
  const leaders = (season: number, cols: string[], who?: (r: Row) => boolean) => d.reg(season).filter((r) => !who || who(r)).map((r) => ({ name: r.player_display_name, v: Math.round(n(r, ...cols) * 100) / 100, r })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const leader: Rule = {
    re: /.*?\b(\d{4})\b.*/, check: (m, c) => {
      const t = c.clue; const season = +t.match(/\b(\d{4})\b(?! (?:rushing|receiving|passing))/)![1]; const p: string[] = [];
      const col = COL.find(([re]) => re.test(t)); if (!col) return ['no stat read'];
      const who = t.match(new RegExp(`[Tt]his ${TEAM} ${POS}`)); if (!who) return ['no player read'];
      const own = club(who[1], season, p);
      const te = /[Nn]o tight end|league's tight ends/.test(t), back = /[Nn]o running back|any back/.test(t);
      const L = leaders(season, col[1], te ? (r) => r.position === 'TE' : back ? (r) => ['RB', 'FB', 'HB'].includes(r.position) : undefined);
      const first = L.filter((x) => x.v === L[0].v); const rest = L.filter((x) => x.v < L[0].v); const second = rest.filter((x) => x.v === rest[0].v);
      const isSecond = /^Only /.test(t) || /was the runner-up/.test(t);
      const lead = t.match(/^Only (.+?) (?:finished|scored)|^([A-Z][^,]+?) led the league in/); const ahead = t.match(/ahead of (.+?)\.$/);
      if (isSecond) {
        if (first.length > 1) p.push(`tie for first: ${first.map((x) => x.name)}`);
        const said = lead && (lead[1] ?? lead[2]); if (!said || !same(said, first[0].name)) p.push(`the leader was ${first[0].name}`);
        p.push(...oneOf(c, second.map((x) => x.name), 'second'));
      } else p.push(...oneOf(c, first.map((x) => x.name), 'leader'));
      if (ahead && !(second.length === 1 && same(second[0].name, ahead[1]))) p.push(`second was ${second.map((x) => x.name)}`);
      const mine = (isSecond ? second : first)[0];
      if (mine) {
        if (clubOf(mine.r.recent_team, season) !== own && !d.week(season).some((r) => r.player_id === mine.r.player_id && clubOf(r.team, season) === own)) p.push(`${mine.name} played for ${mine.r.recent_team}`);
        const teams = new Set(d.week(season).filter((r) => r.player_id === mine.r.player_id && r.season_type === 'REG').map((r) => clubOf(r.team, season))); if (teams.size > 1) p.push(`${mine.name} played for ${[...teams]} that season`);
        const said = t.match(/(more than|nearly|about) ([\d,.]+)(?!\d)/); if (said && !fits(mine.v, said[1], num(said[2].replace(/[.,]$/, '')))) p.push(`value was ${mine.v}`);
      }
      return [...p, ...nounOk(c.answer, who[2], season)];
    },
  };
  const defense: Rule[] = [
    { re: rx(`(?:No defense was stingier in ${YEAR} than this team's, which gave up only ${N} points all season under ${S}|This team's defense allowed just ${N} points in ${YEAR}, the fewest in the NFL, (?:but|and) it (.+))\\.`), check: (m, c) => {
      const season = +(m[1] ?? m[5]), pts = +(m[2] ?? m[4]); const ys = [...year(season).values()].sort((a, b) => a.pa - b.pa); const p: string[] = [];
      if (ys[0].pa === ys[1].pa) p.push('tie'); if (ys[0].pa !== pts) p.push(`fewest was ${ys[0].pa}`);
      if (m[3] && !same(most(ys[0].coach), m[3])) p.push('coach is wrong');
      if (m[6]) { const e = saysEnding(m[6], season) ?? (/missed/.test(m[6]) ? 'missed' : null); if (e !== ending(ys[0])) p.push(`season ended ${ending(ys[0])}`); }
      return [...p, ...teamIs(c, season, ys[0].club)]; } },
    leader,
  ];

  // ---- this season ----------------------------------------------------------------------------
  const onNow = (name: string, id: string) => (people.roster(now).get(key(name)) ?? []).filter((r) => clubOf(r.team, now) === id && !/^(CUT|RET|TRD|TRC|TRT|UFA|RFA)$/.test(r.status));
  const upTo = `Through Week ${N}(?: of ${YEAR})?, `;
  const season: Rule[] = [
    { re: rx(`Coached by ${S}, this team has the NFL's (best|worst) record through Week ${N} of ${YEAR}, at ${REC}\\.`), check: (m, c) => {
      const ys = [...year(now).values()]; const v = (m[2] === 'best' ? Math.max : Math.min)(...ys.map(pct)); const top = ys.filter((y) => pct(y) === v); const p: string[] = [];
      if (+m[4] !== now || +m[3] !== thisWeek) p.push('wrong week'); if (top.length > 1) p.push('tie'); if (rec(top[0]) !== m[5]) p.push(`record ${rec(top[0])}`); if (!same(top[0].lastCoach, m[1])) p.push(`coach ${top[0].lastCoach}`);
      return [...p, ...teamIs(c, now, top[0].club)]; } },
    { re: rx(`${upTo}this ${TEAM} ${POS} leads the NFL (?:with|in) (.+)\\.`), check: (m, c) => {
      const p: string[] = []; if (+m[1] !== thisWeek) p.push('wrong week'); const col = COL.find(([re]) => re.test(m[5])); if (!col) return ['no stat'];
      const L = leaders(now, col[1]); const top = L.filter((x) => x.v === L[0].v); p.push(...oneOf(c, top.map((x) => x.name), 'leader'));
      const s = m[5].match(/(more than|nearly|about) ([\d,]+)/); if (s && !fits(top[0].v, s[1], num(s[2]))) p.push(`value ${top[0].v}`);
      if (!onNow(c.answer, club(m[3], now, p)).length) p.push('not on that roster now'); return [...p, ...nounOk(c.answer, m[4], now)]; } },
    { re: rx(`${upTo}this (since-departed )?${POS}( still)? leads ${TEAM} with (.+)\\.`), check: (m, c) => {
      const p: string[] = []; if (+m[1] !== thisWeek) p.push('wrong week'); const id = club(m[6], now, p);
      const col = COL.find(([re]) => re.test(m[7])) ?? (/sacks/.test(m[7]) ? [/x/, ['def_sacks']] as typeof COL[0] : undefined); if (!col) return ['no stat'];
      const by = new Map<string, { name: string; v: number; pos: string }>();
      for (const r of d.week(now)) if (r.season_type === 'REG' && clubOf(r.team, now) === id) { const e = by.get(r.player_id) ?? { name: r.player_display_name, v: 0, pos: r.position }; e.v += n(r, ...col[1]); by.set(r.player_id, e); }
      const L = [...by.values()].filter((x) => x.v > 0).sort((a, b) => b.v - a.v); const top = L.filter((x) => x.v === L[0].v);
      p.push(...oneOf(c, top.map((x) => x.name), 'team leader'));
      const s = m[7].match(new RegExp(COUNT)); if (s && !fits(top[0].v, s[1], num(s[2]))) p.push(`value ${top[0].v}`);
      const here = onNow(c.answer, id).length > 0; if (here === !!m[3]) p.push(here ? 'is still on the roster' : 'is no longer on the roster');
      return [...p, ...nounOk(c.answer, m[4], now)]; } },
  ];
  const SCHOOL: Record<string, string> = {
    'ole miss': 'mississippi', 'southern california': 'usc', 'southern methodist': 'smu', 'brigham young': 'byu', 'texas christian': 'tcu', 'miami fl': 'miami', 'miami oh': 'miami ohio',
    'nc state': 'north carolina state', 'ucf': 'central florida', 'pitt': 'pittsburgh', 'louisiana state': 'lsu', 'cal': 'california', 'connecticut': 'uconn', 'nevada las vegas': 'unlv', 'boston col': 'boston college',
    'alabama birmingham': 'uab', 'ala birmingham': 'uab', 'texas el paso': 'utep', citadel: 'the citadel', 'miss valley state': 'mississippi valley state', 's f austin': 'stephen f austin', 'sf austin': 'stephen f austin', 'west michigan': 'western michigan', 'east michigan': 'eastern michigan',
    'cent michigan': 'central michigan', 'middle tenn state': 'middle tennessee state', 'middle tennessee': 'middle tennessee state', 'southern mississippi': 'southern miss', 'south florida': 'usf', 'tennessee chattanooga': 'chattanooga', 'la lafayette': 'louisiana lafayette', 'louisiana': 'louisiana lafayette',
    'east carolina': 'east carolina', 'ga southern': 'georgia southern', 'n illinois': 'northern illinois', 'northern ill': 'northern illinois', 'florida intl': 'fiu', 'florida international': 'fiu', 'florida atlantic': 'fau', 'texas san antonio': 'utsa', 'california los angeles': 'ucla', 'tex am kingsville': 'texas am kingsville', 'texas ai': 'texas am kingsville', 'north west state la': 'northwestern state', 'virginia commonwealth': 'vcu', 'south eastern louisiana': 'southeastern louisiana',
  };
  const school = (s: string) => {
    const f = s.toLowerCase().replace(/^miami \((fl|oh)[a-z]*\.?\)/, 'miami $1').replace(/\([^)]*\)/g, ' ').replace(/^miami of ohio/, 'miami oh').replace(/&/g, '').replace(/\bst\.?\s*$/, 'state').replace(/\bcol\.?$/, 'college')
      .replace(/^university of | university$/g, ' ').replace(/[^a-z ]/g, (x) => (x === "'" ? '' : ' ')).replace(/\s+/g, ' ').trim();
    return SCHOOL[f] ?? f;
  };
  const schoolSame = (a: string, b: string) => school(a) === school(b);
  const schoolsOf = (name: string, pick?: (r: Row) => boolean): string[] => {
    const out = new Set<string>();
    for (const r of people.draft(name)) if (!pick || pick(r)) out.add(r.college);
    if (!pick) for (const r of [now, now - 1].flatMap((y) => people.roster(y).get(key(name)) ?? [])) for (const s of (r.college || '').split(';')) if (s.trim()) out.add(s.trim());
    return [...out];
  };
  const POSX = POS.replace('(', '(?:').replace(/^\(\?:/, '(?:');
  const PN = `(?:${POSX.slice(3, -1)})`;
  const cap = (s: string) => s.replace(/\(quarterback/, '([Qq]uarterback').replace(/\|([a-z])/g, (_x: string, a: string) => `|[${a.toUpperCase()}${a}]`);
  const BIGPOS = cap(POS);
  const stars: Rule[] = [
    { re: rx(`(?:In ${YEAR}, you'll find ${POS} (.+?), an? (.+?) product, on this team's roster|${BIGPOS} (.+?), who played college ball at (.+?), suits up for this team in ${YEAR})\\.`), check: (m, c) => {
      const p: string[] = []; const pos = (m[2] ?? m[5]).toLowerCase(), name = m[3] ?? m[6], school = m[4] ?? m[7]; if (+(m[1] ?? m[8]) !== now) p.push('wrong season');
      return [...p, ...plays(c, name, pos), ...(schoolsOf(name).some((s) => schoolSame(s, school)) ? [] : [`college is ${schoolsOf(name)}, not ${school}`])]; } },
    { re: rx(`(?:Quarterbacks facing this team in ${YEAR} have to find ${POS} (.+?), who has|Throw at your own risk: ${POS} (.+?), who has|${BIGPOS} (.+?), who has) (?:picked off )?${COUNT} (sacks|passes|interceptions) through Week ${N}(?: of ${YEAR})?(?:, (?:wears this team's uniform|plays for this team)(?: in ${YEAR})?)?\\.`), check: (m, c) => {
      const p: string[] = []; const pos = (m[2] ?? m[4] ?? m[6]).toLowerCase(), name = m[3] ?? m[5] ?? m[7];
      if (+m[11] !== thisWeek) p.push('wrong week');
      const rows = (people.reg(now).get(key(name)) ?? []); const col = m[10] === 'sacks' ? 'def_sacks' : 'def_interceptions';
      if (!rows.some((r) => fits(n(r, col), m[8], num(m[9])))) p.push(`value ${rows.map((r) => n(r, col))}`);
      return [...p, ...plays(c, name, pos)]; } },
    { re: rx(`This ${POS}, (?:drafted out of (.+?) in the (\\w+) round in ${YEAR}|undrafted out of (.+?)), has put up (?:(\\d+) catch(?:es)? for )?${COUNT} yards( from scrimmage)?(?: and (\\d+) touchdown(?:s| catch| catches)?)? through Week ${N} of ${YEAR}\\.`), check: (m, c) => {
      const p: string[] = []; if (+m[11] !== thisWeek || +m[12] !== now) p.push('wrong week');
      const ok = d.reg(now).filter((r) => isCalled([r.position], m[1]) && (!m[6] || n(r, 'receptions') === +m[6]) && fits(m[9] ? n(r, 'rushing_yards', 'receiving_yards') : n(r, 'receiving_yards'), m[7], num(m[8])) && (m[9] ? n(r, 'rushing_tds', 'receiving_tds') : n(r, 'receiving_tds')) === +(m[10] ?? 0)
        && (!m[2] || people.draft(r.player_display_name).some((x) => +x.season === +m[4] && +x.round === num(m[3]) && schoolSame(x.college, m[2]))));
      return [...p, ...oneOf(c, ok.map((r) => r.player_display_name), 'player')]; } },
    { re: rx(`This quarterback, (?:drafted out of (.+?) in the (\\w+) round in ${YEAR}|undrafted out of (.+?)), has put up ${COUNT} passing yards(?: and (\\d+) total touchdowns?)? through Week ${N} of ${YEAR}\\.`), check: (m, c) => {
      const p: string[] = []; if (+m[8] !== thisWeek || +m[9] !== now) p.push('wrong week');
      const ok = d.reg(now).filter((r) => r.position === 'QB' && fits(n(r, 'passing_yards'), m[5], num(m[6])) && n(r, 'passing_tds', 'rushing_tds', 'receiving_tds') === +(m[7] ?? 0) && (!m[1] || people.draft(r.player_display_name).some((x) => +x.season === +m[3] && +x.round === num(m[2]) && schoolSame(x.college, m[1]))));
      return [...p, ...oneOf(c, ok.map((r) => r.player_display_name), 'player')]; } },
  ];
  function plays(c: Clue, name: string, pos: string): string[] {
    const p: string[] = [];
    const rows = (people.roster(now).get(key(name)) ?? []).filter((r) => isCalled([r.position, r.depth_chart_position, r.ngs_position], pos));
    const on = [...new Set(rows.map((r) => clubOf(r.team, now)))];
    if (!rows.length) return [`${name} (${pos}) is on no roster`];
    // Two men of one name: the one with stats this season is meant.
    const lastWeek = d.week(now).filter((r) => key(r.player_display_name) === key(name) && isCalled([r.position], pos)).sort((a, b) => +b.week - +a.week)[0];
    const latest = lastWeek ? clubOf(lastWeek.team, now) : '';
    if (on.length > 1) p.push(`${name} is on ${on}`);
    if (latest && !on.includes(latest)) p.push(`last played for ${latest}, roster says ${on}`);
    const gone = rows.filter((r) => /^(CUT|RET|TRD|TRC|TRT|UFA|RFA)$/.test(r.status)); if (gone.length === rows.length) p.push(`${name} has status ${rows.map((r) => r.status)}`);
    return [...p, ...teamIs(c, now, latest || on[0], (o) => on.includes(o))];
  }
  const coachNow = (id: string) => { const g = d.games.filter((x) => x.season === now && (x.home === id || x.away === id)).sort((a, b) => a.date.localeCompare(b.date)); const next = g.find((x) => !x.played && (x.home === id ? x.homeCoach : x.awayCoach)); const last = [...g].reverse().find((x) => x.played); const y = last!; return { last: y.home === id ? y.homeCoach : y.awayCoach, next: next ? (next.home === id ? next.homeCoach : next.awayCoach) : '' }; };
  const isCoach = (name: string, id: string) => same(coachNow(id).last, name) ? [] : [`${id} is coached by ${coachNow(id).last}`];
  const coaches: Rule[] = [
    { re: rx(`(?:In ${YEAR}, this team's head coach is (.+)|(.+) runs the sideline for this team in ${YEAR})\\.`), check: (m, c) => { const name = m[2] ?? m[3]; const p = +(m[1] ?? m[4]) === now ? [] : ['wrong season']; const id = CLUBS.find((k) => same(coachNow(k.id).last, name))?.id ?? ''; return [...p, ...teamIs(c, now, id)]; } },
    // Once the regular season is over the clues speak of it in the past.
    { re: rx(`(?:He (coached|finished the regular season as head coach of) ${TEAM} in ${YEAR}(?:, when they went ${REC})?|${TEAM}, ${REC} in ${YEAR}, (took their orders from|ended the regular season under) this head coach|(.+) ran the sideline for this team in ${YEAR}|In ${YEAR}, this team (was coached by|finished the regular season under) (.+))\\.`), check: (m, c) => {
      const p: string[] = []; const name = m[9] ?? m[13] ?? c.answer; if (+(m[3] ?? m[7] ?? m[10] ?? m[11]) !== now) p.push('wrong season'); if ([...year(now).values()].some((y) => y.w + y.l + y.t < (now >= 2021 ? 16 : 15))) p.push('the regular season is not over');
      const id = m[2] ?? m[5] ? club((m[2] ?? m[5]).replace(/^The /, ''), now, p) : CLUBS.find((k) => same(coachNow(k.id).last, name))?.id ?? ''; const y = year(now).get(id); if (!y) return [...p, `${name} coaches nobody`];
      if ((m[4] ?? m[6]) && rec(y) !== (m[4] ?? m[6])) p.push(`record ${rec(y)}`); const how = m[1] ?? m[8] ?? m[12]; if (how && /finished|ended/.test(how) !== y.coach.size > 1) p.push(`coaches: ${[...y.coach].map((x) => x.join(' '))}`);
      return [...p, ...(m[9] || m[13] ? teamIs(c, now, id) : [...isCoach(c.answer, id), ...(c.distractors.some((x) => same(x, coachNow(id).last)) ? ['a wrong answer is right'] : [])])]; } },
    { re: rx(`(?:He's the head coach of ${TEAM}, ${REC} through Week ${N} of ${YEAR}|${TEAM}, ${REC} through Week ${N}, take their orders from this head coach in ${YEAR})\\.`), check: (m, c) => { const p: string[] = []; const id = club((m[1] ?? m[5]).replace(/^The /, ''), now, p); if (+(m[3] ?? m[7]) !== thisWeek || +(m[4] ?? m[8]) !== now) p.push('wrong week'); const y = year(now).get(id)!; if (rec(y) !== (m[2] ?? m[6])) p.push(`record ${rec(y)}`); return [...p, ...isCoach(c.answer, id), ...(c.distractors.some((x) => same(x, coachNow(id).last)) ? ['a wrong answer is right'] : [])]; } },
    { re: rx(`This man (?:is an NFL head coach in ${YEAR}|finished the ${YEAR} regular season as an NFL head coach)\\. In (Week \\d+ of \\d{4}|.+?), he coached the team that beat ${TEAM} ${SCORE}\\.`), check: (m, c) => { const w = when(m[3], now)!; const p: string[] = []; const lost = club(m[4], w.season, p); const xs = gamesAt(d, w).flatMap(sides).filter((s) => s.opp === lost && s.pf === +m[5] && s.pa === +m[6]); if (+(m[1] ?? m[2]) !== now) p.push('wrong season'); if (xs.length !== 1) return ['no such game']; if (!CLUBS.some((k) => same(coachNow(k.id).last, c.answer))) p.push('coaches nobody now'); return [...p, ...oneOf(c, [xs[0].coach], 'coach')]; } },
  ];

  // ---- stadiums -------------------------------------------------------------------------------
  const homeOf = (id: string, s: number) => { const m = new Map<string, number>(); for (const g of d.games) if (g.season === s && g.home === id && !g.neutral && g.type === 'REG') m.set(g.stadium, (m.get(g.stadium) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const roofOf = (id: string) => { const g = d.games.filter((x) => x.season === now && x.home === id && !x.neutral); return [...new Set(g.map((x) => x.roof))]; };
  const roofFits = (t: string, id: string) => { const r = roofOf(id); if (/outdoors/.test(t)) return r.includes('outdoors') ? [] : [`roof is ${r}`]; if (/under a dome/.test(t)) return r.includes('dome') ? [] : [`roof is ${r}`]; return !/dome/i.test(t) && r.every((x) => x === 'outdoors') ? [`could say ${r}`] : []; };
  const stadiums: Rule[] = [
    { re: rx(`${TEAM} played (most of )?their ${YEAR} home games in this stadium\\.`), check: (m, c) => { const p: string[] = []; const s = +m[3]; const id = club(m[1].replace(/^The /, ''), s, p); const h = homeOf(id, s); if (h.length > 1 && h[1][1] >= h[0][1] / 2) p.push(`split: ${h}`); if ((h.length > 1) !== !!m[2]) p.push(`home games: ${h}`); return [...p, ...building(c, d.games.find((g) => g.season === s && g.home === id && g.stadium === h[0]?.[0])!)]; } },
    { re: rx(`(?:${TEAM} call this stadium home|Home games for ${TEAM} are played(?: outdoors| under a dome)? in this building)\\.`), check: (m, c) => { const p: string[] = []; const id = club((m[1] ?? m[2]).replace(/^The /, ''), now, p); const h = homeOf(id, now)[0]?.[0] ?? ''; return [...p, ...(/call this/.test(c.clue) ? [] : roofFits(c.clue, id)), ...building(c, d.games.find((g) => g.season === now && g.home === id && g.stadium === h)!)]; } },
    { re: rx(`(?:This team plays its home games(?: outdoors| under a dome)? at (.+)|(.+?) is where this team plays(?: outdoors| under a dome)? on Sundays)\\.`), check: (m, c) => { const st = (m[1] ?? m[2]).replace(/^[Tt]he /, ''); const ids = CLUBS.filter((k) => homeOf(k.id, now)[0]?.[0] === st).map((k) => k.id); if (ids.length !== 1) return [`${ids.length} teams play at ${st}`]; return [...roofFits(c.clue, ids[0]), ...teamIs(c, now, ids[0])]; } },
  ];

  // ---- turkey day, prime time, cold games -------------------------------------------------------
  const teamGame = (c: Clue, t: string): string[] => {
    const p: string[] = []; const w = when(t, now)!; let xs = gamesAt(d, w).flatMap(sides);
    const sc = t.match(/(\d+)-(\d+)/); if (!sc) return ['no score'];
    const lost = /was one to forget|got carved up|feasted on this team|losing side/.test(t);
    xs = xs.filter((s) => (lost ? s.pf < s.pa : s.pf > s.pa) && Math.max(s.pf, s.pa) === +sc[1] && Math.min(s.pf, s.pa) === +sc[2]);
    const opp = [...t.matchAll(new RegExp(TEAM, 'g'))].map((x) => clubNamed(x[1].replace(/^The /, ''), w.season)).filter(Boolean); xs = xs.filter((s) => opp.includes(s.opp));
    if (xs.length !== 1) return [`${xs.length} games fit`]; const s = xs[0];
    if (/ at home\b/.test(t) && (!s.home || s.g.neutral)) p.push('not at home'); if (/ on the road\b/.test(t) && (s.home || s.g.neutral)) p.push('not on the road');
    const q = t.match(/with (.+?) at quarterback|Thanksgiving \d{4}, (.+?) and this team/); if (q) p.push(...(same(q[1] ?? q[2], s.qb) ? ranIt(s) : [`quarterback was ${s.qb}`]));
    const oq = t.match(/beat(?:ing)? (.+?) and the/); if (oq) p.push(...(same(oq[1], s.oppQb) ? ranIt(sides(s.g).find((z) => z.club === s.opp)!) : [`their quarterback was ${s.oppQb}`]));
    p.push(...cold(t, s.g));
    return [...p, ...teamIs(c, w.season, s.club, (o) => o === s.opp)];
  };
  const cold = (t: string, g: Game): string[] => { const m = t.match(/(\d+)(?:[- ]degrees?|(?: |-)below(?:-| )zero)/); if (!m) return []; const v = /below/.test(t) ? -m[1] : +m[1]; return g.temp === v ? [] : [`temperature in the data is ${g.temp}`]; };
  const teamAsked = /\b[Tt]his team\b/;
  const thanksgiving: Rule[] = [{ re: /.*this team.*/i, check: (_m, c) => teamAsked.test(c.clue) ? teamGame(c, c.clue) : statGame(c, c.clue) }, game];
  const frozen: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; if (teamAsked.test(t)) return teamGame(c, t);
    const p: string[] = []; const w = when(t, now)!; const sc = t.match(/(\d+)-(\d+)/)!; const lost = /losing side/.test(t);
    const opp = clubNamed(t.match(new RegExp(lost ? `against ${TEAM}` : `(?:and|beat) ${TEAM} ${SCORE}`))?.[1] ?? '', w.season);
    const xs = gamesAt(d, w).flatMap(sides).filter((s) => s.opp === opp && (lost ? s.pf < s.pa : s.pf > s.pa) && Math.max(s.pf, s.pa) === +sc[1] && Math.min(s.pf, s.pa) === +sc[2]);
    if (xs.length !== 1) return [`${xs.length} games fit`]; const s = xs[0]; p.push(...cold(t, s.g));
    const oq = t.match(/beat (.+?) and the/); if (oq) p.push(...(same(oq[1], s.oppQb) ? ranIt(sides(s.g).find((z) => z.club === s.opp)!) : [`their quarterback was ${s.oppQb}`])); if (!lost) p.push(...ranIt(s));
    if (/his home fans/.test(t) && (!s.home || s.g.neutral)) p.push('not at home');
    const at = t.match(/ at ([A-Z][^.]*?)(?: in | on |\.)/); if (at && !/kickoff/.test(at[1]) && at[1] !== s.g.stadium) p.push(`stadium was ${s.g.stadium}`); if (at && s.home) p.push('was the home team');
    return [...p, ...oneOf(c, [s.qb], 'starting quarterback'), ...(c.distractors.some((x) => same(x, s.oppQb)) ? ['the other quarterback is a wrong answer'] : [])]; } }];

  // ---- quarterbacks of a season -----------------------------------------------------------------
  const under: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; const p: string[] = []; const starts = (name: string) => [...new Set(d.seasons)].flatMap((s) => [...year(s).values()].filter((y) => [...y.qb.keys()].some((q) => same(q, name))).map((y) => ({ s, y, k: [...y.qb].find(([q]) => same(q, name))![1] })));
    const past = (name: string) => starts(name);
    const yearOf = (re: RegExp) => +(t.match(re)?.[1] ?? 0);
    let m: M | null;
    const po = (y: Year) => y.post[0]?.qb ?? '';
    if ((m = t.match(rx(`(?:(.+?) was ${TEAM} starter (\\d+) times in (\\d{4}), but this quarterback started their playoff opener|(.+?) started (\\d+) games for the (\\d{4}) (.+?), but this quarterback got the call when the playoffs began)\\. They (.+)\\.`)))) {
      const s = +(m[4] ?? m[7]); const y = year(s).get(club(m[2] ?? m[8], s, p)); if (!y) return p; const k = [...y.qb].find(([q]) => same(q, m![1] ?? m![5]))?.[1]; if (k !== +(m[3] ?? m[6])) p.push(`he started ${k}`);
      if (saysEnding(m[9], s) !== ending(y)) p.push(`ended ${ending(y)}`); return [...p, ...oneOf(c, [po(y)], 'playoff starter')];
    }
    const s = yearOf(/the (\d{4}) (?!season when|season was)/) || yearOf(/(?:in|season,|of) (\d{4})\b/) || yearOf(/\b(\d{4})\b/);
    // who the clue's team is: by nickname in the words
    const named = [...t.matchAll(new RegExp(TEAM, 'g'))].map((x) => clubNamed(x[1].replace(/^The /, ''), s)).filter(Boolean); if (new Set(named).size !== 1) return [`teams read: ${named}`];
    const y = year(s).get(named[0])!; const cond: string[] = [];
    const recs = [...t.matchAll(/(\d+-\d+(?:-\d+)?)/g)].map((x) => x[1]); if (recs.length && !recs.includes(rec(y))) cond.push(`record ${rec(y)}`);
    const wins = t.match(/won (\d+) games/); if (wins && +wins[1] !== y.w) cond.push(`won ${y.w}`);
    const end = saysEnding(t, s); if (end && end !== ending(y)) cond.push(`ended ${ending(y)}`); if (!y.post.length && /playoff/.test(t)) cond.push('no playoffs');
    const co = t.match(/^(.+?)'s \d{4} /); if (co && !same(co[1], most(y.coach))) cond.push('coach');
    const main = most(y.qb); const mainN = y.qb.get(main); const gs = t.match(/started (\d+) games/); if (gs && +gs[1] !== mainN) cond.push(`started ${mainN}`);
    const mine = past(c.answer);
    if (/rookie|fresh out of/.test(t)) { const dr = people.draft(c.answer); if (mine[0]?.s !== s || (dr.length && !dr.some((x) => +x.season === s))) cond.push('not a rookie'); const sch = t.match(/fresh out of (.+?) when/); if (sch && !schoolsOf(c.answer).some((z) => schoolSame(z, sch[1]))) cond.push(`college ${schoolsOf(c.answer)}`); }
    if (/new in town|first season with/.test(t)) { if (mine.some((x) => x.s < s && x.y.club === y.club) || !mine.some((x) => x.s < s)) cond.push('not new'); }
    if (/last as an NFL starter|never started another season|last ride/.test(t) && mine.some((x) => x.s > s)) cond.push(`started again in ${mine.filter((x) => x.s > s).map((x) => x.s)}`);
    if (/never got back|only (?:one )?season/.test(t)) { const ps = new Set(allSides.filter((x) => x.g.type !== 'REG' && same(x.qb, c.answer)).map((x) => x.g.season)); if (ps.size !== 1 || !ps.has(s)) cond.push(`playoff starts in ${[...ps]}`); if (mine.some((x) => x.s === now)) cond.push('is still starting games'); const dr = people.draft(c.answer); if (dr.some((x) => +x.season < 1999)) cond.push('career began before 1999'); }
    const jump = t.match(/(?:jumped from|makes:) (\d+-\d+(?:-\d+)?)(?: to| one season, )/); if (jump && rec(year(s - 1).get(y.club)!) !== jump[1]) cond.push(`season before ${rec(year(s - 1).get(y.club)!)}`);
    const since = t.match(/hadn't been to the playoffs since the (\d{4}) season/); const wait = t.match(/wait of (\d+) years/);
    if (since || wait) { let k = s - 1; while (k >= 1999 && !(year(k).get(y.club)?.post.length)) k--; if (since && +since[1] !== k) cond.push(`last playoffs ${k}`); if (wait && s - k !== +wait[1]) cond.push(`wait was ${s - k}`); }
    const right = /playoff|Super Bowl/.test(t) && y.post.length ? [y.post[0].qb] : [main]; if (y.post.length && !same(y.post[0].qb, main)) cond.push(`playoffs ${y.post[0].qb}, season ${main}`);
    return [...p, ...cond, ...oneOf(c, right, 'quarterback')];
  } }];

  // ---- the draft ----------------------------------------------------------------------------------
  const drafts = d.rows('draft_picks.csv');
  const pickAt = (s: number, k: number) => drafts.find((r) => +r.season === s && +r.pick === k);
  const teamThen = (r: Row) => clubOf(r.team, +r.season);
  const pos = (r: Row, noun: string) => isCalled([r.position, ...people.positions(r.pfr_player_name)], noun) ? [] : [`position ${r.position}, not ${noun}`];
  const honors = (r: Row, t: string): string[] => {
    const p: string[] = []; let m: M | null;
    if (/Hall of Fame|bust of me in Canton/.test(t) && r.hof !== 'TRUE') p.push('not in the Hall of Fame');
    // A man who may play on gets no exact count: it is out of date after the next Pro Bowl.
    const playing = +r.to >= lastDone; const pb = +r.probowls;
    if (/multi-time Pro Bowl|multiple Pro Bowls|to the Pro Bowl more than once/.test(t)) { if (!playing || pb < 2) p.push(`Pro Bowls: ${pb}, last season ${r.to}`); }
    else if (/perennial Pro Bowl|at least (?:5|five) Pro Bowls/.test(t)) { if (!playing || pb < 5) p.push(`Pro Bowls: ${pb}, last season ${r.to}`); }
    else if (/has been to the Pro Bowl\b/.test(t)) { if (!playing || pb < 1) p.push(`Pro Bowls: ${pb}, last season ${r.to}`); }
    else if (playing && (/\d-time Pro Bowl|\d+ Pro Bowls|one Pro Bowl/.test(t))) p.push('he may make another Pro Bowl');
    else if ((m = t.match(/(\w+)(?:-time Pro Bowl| Pro Bowls?\b)/)) && !/^(a|one)$/i.test(m[1]) && /^(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/i.test(m[1]) && num(m[1].toLowerCase()) !== +r.probowls) p.push(`Pro Bowls: ${r.probowls}`);
    if (/one Pro Bowl/.test(t) && +r.probowls !== 1 || /a Pro Bowl nod/.test(t) && (playing ? pb < 1 : pb !== 1)) p.push(`Pro Bowls: ${r.probowls}`);
    if (/first-team All-Pro more than once/.test(t)) { if (!playing || +r.allpro < 2) p.push(`All-Pros: ${r.allpro}, last season ${r.to}`); } else if (/first-team All-Pro/.test(t) && playing) p.push('he may be an All-Pro again'); else if ((m = t.match(/first-team All-Pro (?:(\w+)(?: times)?)/)) && num(m[1]) !== +r.allpro) p.push(`All-Pros: ${r.allpro}`);
    const now2 = (col: string, said: number, what: string, statCol: string) => {
      const file = +r[col]; const live = playing;
      if (/more than/.test(t)) { const have = Math.max(file, people.total(r.gsis_id, statCol)); if (!(Math.min(file, have) > said && have < said * 1.35 + 11)) p.push(`${what}: ${file} / ${have}`); return; }
      if (live) p.push(`${what}: he is still playing, so an exact number goes stale`); const id = r.gsis_id; const rows = people.career(id); const full = rows.length && Math.min(...rows.map((x) => +x.season)) === +r.season;
      if (/sacks/.test(what) && +r.season < 1982) p.push('sacks were not counted before 1982'); if (file !== said) p.push(`${what}: ${file} in the draft file`);
      if (full) { const v = Math.round(people.total(id, statCol) * 10) / 10; if (Math.abs(v - said) > Math.max(said * 0.004, 1)) p.push(`${what}: ${v} added up from the seasons`); }
    };
    if ((m = t.match(/(?:threw|thrown) for (?:more than )?([\d,]+) yards/))) now2('pass_yards', num(m[1]), 'passing', 'passing_yards');
    if ((m = t.match(/(?:ran|run) for (?:more than )?([\d,]+) yards/)) && !/ and \d+ touch/.test(t)) now2('rush_yards', num(m[1]), 'rushing', 'rushing_yards');
    if ((m = t.match(/caught passes for (?:more than )?([\d,]+) yards/))) now2('rec_yards', num(m[1]), 'receiving', 'receiving_yards');
    if ((m = t.match(/piled up (?:more than )?([\d.]+) sacks/))) now2('def_sacks', num(m[1].replace(/\.$/, '')), 'sacks', 'def_sacks');
    if ((m = t.match(/picked off (?:more than )?(\d+) passes/))) now2('def_ints', num(m[1]), 'interceptions', 'def_interceptions');
    return p;
  };
  const SCHOOLPOS = `(.+?) ${POS}`;
  const board = (r: Row, on: string | undefined, off: string | undefined) => { const p: string[] = []; for (const [names, want] of [[on, 1], [off, -1]] as const) for (const x of names?.split(' and ') ?? []) { const o = people.draft(x).find((z) => z.season === r.season); if (!o) p.push(`${x} was not in that draft`); else if (Math.sign(+o.pick - +r.pick) !== want) p.push(`${x} went at ${o.pick}`); } return p; };
  const teamOfPick = (c: Clue, r: Row | undefined, school: string, noun: string, name: string, extra: string[] = []): string[] => { if (!r) return ['no such pick']; const p = [...extra]; if (!same(r.pfr_player_name, name)) p.push(`pick was ${r.pfr_player_name}`); if (school && !schoolSame(r.college, school)) p.push(`college ${r.college}`); return [...p, ...pos(r, noun), ...teamIs(c, +r.season, teamThen(r))]; };
  const manOfPick = (c: Clue, r: Row | undefined, team: string, noun: string, school: string | undefined, extra: string[] = []): string[] => { if (!r) return ['no such pick']; const p = [...extra]; if (clubNamed(team, +r.season) !== teamThen(r)) p.push(`team ${r.team}`); if (school && !schoolSame(r.college, school)) p.push(`college ${r.college}`); return [...p, ...pos(r, noun), ...oneOf(c, [r.pfr_player_name], 'pick'), ...honors(r, c.clue)]; };
  const byName = (name: string, s: number) => people.draft(name).find((r) => +r.season === s);
  const ORD = '(first overall|(\\d+)(?:st|nd|rd|th)(?: overall)?)'; const ordN = (a: string, b?: string) => (b ? +b : 1);
  const draft: Rule[] = [
    { re: rx(`(?:This team (?:used|spent) the (No\\. 1|first|(\\d+)(?:st|nd|rd|th)) pick of the ${YEAR} draft on ${SCHOOLPOS} (.+?))\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[3], m[2] ? +m[2] : 1), m[4], m[5], m[6]) },
    { re: rx(`${SCHOOLPOS} (.+?) was the first name called in the ${YEAR} draft, by this team\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[4], 1), m[1], m[2], m[3]) },
    { re: rx(`(?:${TEAM} made this ${POS} out of (.+?) the first pick of the ${YEAR} draft|With the first pick of the ${YEAR} draft, ${TEAM} selected this ${POS} out of ([^,]+?))(?:[.,] (?:[Hh]e|who) .+)?\\.`), check: (m, c) => manOfPick(c, pickAt(+(m[4] ?? m[5]), 1), (m[1] ?? m[6]).replace(/^The /, ''), m[2] ?? m[7], m[3] ?? m[8]) },
    { re: rx(`(\\d+) players came off the board in ${YEAR} before ${TEAM} took this ${SCHOOLPOS}, a future (.+?), in Round (\\d+)\\.`), check: (m, c) => { const r = pickAt(+m[2], +m[1] + 1); return manOfPick(c, r, m[3], m[5], m[4], r && +r.round !== +m[7] ? [`round ${r.round}`] : []); } },
    { re: rx(`${TEAM} waited until Round (\\d+) of the ${YEAR} draft \\((\\d+)(?:st|nd|rd|th) overall\\) to take this ${SCHOOLPOS}, a future (.+?)\\.`), check: (m, c) => { const r = pickAt(+m[3], +m[4]); return manOfPick(c, r, m[1].replace(/^The /, ''), m[6], m[5], r && +r.round !== +m[2] ? [`round ${r.round}`] : []); } },
    { re: rx(`The first (\\d+) rounds of the ${YEAR} draft came and went without this ${SCHOOLPOS}\\. ${TEAM} got a future (.+?) with the (\\d+)(?:st|nd|rd|th) pick\\.`), check: (m, c) => { const r = pickAt(+m[2], +m[7]); return manOfPick(c, r, m[5].replace(/^The /, ''), m[4], m[3], r && +r.round !== +m[1] + 1 ? [`round ${r.round}`] : []); } },
    { re: rx(`${SCHOOLPOS} (.+?), a future (.+?), went to ${TEAM} in this round of the ${YEAR} draft\\.`), check: (m, c) => { const r = byName(m[3], +m[6]); if (!r) return ['no such pick']; const p = [...pos(r, m[2]), ...honors(r, c.clue)]; if (!schoolSame(r.college, m[1])) p.push(`college ${r.college}`); if (clubNamed(m[5], +m[6]) !== teamThen(r)) p.push(`team ${r.team}`); if (c.answer !== `Round ${r.round}`) p.push(`round ${r.round}`); if (c.distractors.includes(`Round ${r.round}`)) p.push('a wrong answer is right'); const last = Math.max(...drafts.filter((x) => +x.season === +m[6]).map((x) => +x.round)); for (const x of c.distractors) if (+x.replace('Round ', '') > last) p.push(`${x}: there were ${last} rounds`); return p; } },
    { re: rx(`This team made ${SCHOOLPOS} (.+?) "Mr\\. Irrelevant," the (\\d+)(?:st|nd|rd|th) and final pick of the ${YEAR} draft\\.`), check: (m, c) => { const last = Math.max(...drafts.filter((r) => r.season === m[5]).map((r) => +r.pick)); return teamOfPick(c, pickAt(+m[5], +m[4]), m[1], m[2], m[3], last === +m[4] ? [] : [`last pick was ${last}`]); } },
    { re: rx(`${TEAM} were on the clock at No\\. (\\d+) in ${YEAR} and called the name of this ${SCHOOLPOS}\\.`), check: (m, c) => manOfPick(c, pickAt(+m[3], +m[2]), m[1].replace(/^The /, ''), m[5], m[4]) },
    { re: rx(`The ${YEAR} draft brought ${TEAM} this ${POS} out of (.+?), (?:the first pick of them all|(\\d+)(?:st|nd|rd|th) overall)\\.`), check: (m, c) => manOfPick(c, pickAt(+m[1], m[5] ? +m[5] : 1), m[2], m[3], m[4]) },
    { re: rx(`${TEAM} used pick No\\. (\\d+) in the ${YEAR} draft on this ${POS}\\.`), check: (m, c) => manOfPick(c, pickAt(+m[3], +m[2]), m[1].replace(/^The /, ''), m[4], undefined) },
    { re: rx(`With (.+?) still on the board, this team (?:took ${SCHOOLPOS} (.+?) (\\d+)(?:st|nd|rd|th) in ${YEAR}|made ${SCHOOLPOS} (.+?) the first pick of the ${YEAR} draft)\\.`), check: (m, c) => { const s = +(m[6] ?? m[10]); const r = pickAt(s, m[5] ? +m[5] : 1); return teamOfPick(c, r, m[2] ?? m[7], m[3] ?? m[8], m[4] ?? m[9], r ? board(r, m[1], undefined) : []); } },
    { re: rx(`(.+?) (?:was|were) off the board when this team took ${SCHOOLPOS} (.+?) (\\d+)(?:st|nd|rd|th) in ${YEAR}\\.`), check: (m, c) => { const r = pickAt(+m[6], +m[5]); return teamOfPick(c, r, m[2], m[3], m[4], r ? board(r, undefined, m[1]) : []); } },
    { re: rx(`In ${YEAR}, this team drafted ${SCHOOLPOS} (.+?) (?:with the (\\d+)(?:st|nd|rd|th) pick|(first overall))\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[1], m[5] ? +m[5] : 1), m[2], m[3], m[4]) },
    { re: rx(`${SCHOOLPOS} (.+?) heard his name called by this team, ${ORD} in ${YEAR}\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[6], ordN(m[4], m[5])), m[1], m[2], m[3]) },
    { re: rx(`${SCHOOLPOS} (.+?) (?:lasted until Round (\\d+) in ${YEAR}, when this team called his name|was still there at pick No\\. (\\d+) in ${YEAR}, and this team ended his wait)\\.`), check: (m, c) => { const r = byName(m[3], +(m[5] ?? m[7])); const x: string[] = []; if (r && m[4] && +r.round !== +m[4]) x.push(`round ${r.round}`); if (r && m[6] && +r.pick !== +m[6]) x.push(`pick ${r.pick}`); return teamOfPick(c, r, m[1], m[2], m[3], x); } },
    { re: rx(`(\\d+) players were gone in ${YEAR} before this team took a chance on ${SCHOOLPOS} (.+?)\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[2], +m[1] + 1), m[3], m[4], m[5]) },
    { re: rx(`(.+?) product (.+?), later an? ${TEAM} ${POS}, was drafted by this team in ${YEAR}\\.`), check: (m, c) => { const s = +m[5]; const r = byName(m[2], s); if (!r) return ['no such pick']; const id = CLUBS.find((k) => k.eras.some((e) => e.nick === m[3] || `${e.city} ${e.nick}` === m[3]))!.id; const cl = people.clubs(r.gsis_id).size ? people.clubs(r.gsis_id) : people.clubs(r.pfr_player_id); const x = [...cl].some(([y, t]) => y > s && t.has(id)) || people.career(r.gsis_id).some((z) => clubOf(z.recent_team, +z.season) === id) ? [] : [`never on that team? ${[...cl].map(([y, t]) => y + [...t].join('/')).join(' ')}`]; return teamOfPick(c, r, m[1], m[4], m[2], x); } },
    { re: rx(`${BIGPOS} (.+?) entered the NFL as the (\\d+)(?:st|nd|rd|th) pick of the ${YEAR} draft, when this team chose him\\.`), check: (m, c) => teamOfPick(c, pickAt(+m[4], +m[3]), '', m[1].toLowerCase(), m[2]) },
    { re: rx(`This team traded up to No\\. (\\d+) in the ${YEAR} draft to get ${SCHOOLPOS} (.+?)\\.`), check: (m, c) => { const r = pickAt(+m[2], +m[1]); const x: string[] = []; if (r) { const T = d.rows('trades.csv').filter((t) => t.pick_season === m[2] && +t.pick_number === +m[1] && clubOf(t.received, +m[2]) === teamThen(r)); if (!T.length) x.push('no trade for that pick'); else if (!T.some((t) => d.rows('trades.csv').some((u) => u.trade_id === t.trade_id && clubOf(u.gave, +m[2]) === teamThen(r) && u.pick_season === m[2] && +u.pick_number > +m[1] && +u.pick_number < +m[1] + 40))) x.push(`not a move up: gave ${d.rows('trades.csv').filter((u) => u.trade_id === T[0].trade_id && clubOf(u.gave, +m[2]) === teamThen(r)).map((u) => `${u.pick_season}#${u.pick_number}${u.pfr_name}`)}`); } return teamOfPick(c, r, m[3], m[4], m[5], x); } },
  ];
  // ---- colleges -------------------------------------------------------------------------------------
  const MASCOT: Record<string, string[]> = {
    'Tar Heels': ['North Carolina'], Trojans: ['USC'], Mustangs: ['SMU'], Hurricanes: ['Miami'], Panthers: ['Pittsburgh'], 'Fighting Irish': ['Notre Dame'], Gamecocks: ['South Carolina'], Cowboys: ['Oklahoma State', 'Wyoming'], Seminoles: ['Florida State'], Gators: ['Florida'],
    Eagles: ['Boston College', 'Eastern Michigan', 'Georgia Southern'], Bulldogs: ['Georgia', 'Mississippi State', 'Fresno State'], Orangemen: ['Syracuse'], 'Golden Bears': ['California'], Volunteers: ['Tennessee'], Wolverines: ['Michigan'], Hokies: ['Virginia Tech'], 'Horned Frogs': ['TCU'], Boilermakers: ['Purdue'], RedHawks: ['Miami of Ohio'], 'Yellow Jackets': ['Georgia Tech'],
    Sooners: ['Oklahoma'], Tigers: ['Auburn', 'Clemson', 'LSU', 'Missouri', 'Memphis'], Aggies: ['Texas A&M', 'Utah State'], Badgers: ['Wisconsin'], 'Red Raiders': ['Texas Tech'], Hawkeyes: ['Iowa'], Cardinals: ['Louisville'], Buckeyes: ['Ohio State'], 'Crimson Tide': ['Alabama'], Longhorns: ['Texas'], 'Nittany Lions': ['Penn State'], Cornhuskers: ['Nebraska'], Ducks: ['Oregon'], Bruins: ['UCLA'], Spartans: ['Michigan State'],
  };
  const colleges: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; const who = t.match(new RegExp(`${BIGPOS} ((?:[A-Z][\\w.'-]*|St\\. )(?: (?:[A-Z][\\w.'-]*|I{2,3}|IV))*)`)); if (!who) return ['no player read'];
    const noun = who[1].toLowerCase(), name = who[2]; const drafted = t.match(new RegExp(`^${TEAM} drafted .*? in (\\d{4})\\.`)); const p: string[] = [];
    const all = people.draft(name).filter((r) => isCalled([r.position, ...people.positions(name)], noun) && (!drafted || +r.season === +drafted[2])); if (!all.length) return [`${name} not in the draft file`]; const fit = all.filter((r) => !honors(r, t).length); const rs = fit.length ? fit : all;
    const r = rs.find((x) => schoolSame(x.college, c.answer)) ?? rs[0]; if (!schoolSame(r.college, c.answer)) p.push(`college is ${r.college}`); if (rs.length > 1) p.push(`${rs.length} men of that name`);
    for (const x of c.distractors) if (schoolSame(x, c.answer) || rs.some((q) => schoolSame(q.college, x))) p.push(`wrong answer "${x}" is a school of his too`);
    if (drafted && clubNamed(drafted[1].replace(/^The /, ''), +drafted[2]) !== teamThen(r)) p.push(`drafted by ${r.team}`);
    const multi = (people.roster(now).get(key(name)) ?? people.roster(now - 1).get(key(name)) ?? []).map((x) => x.college).find((x) => x?.includes(';')); if (multi && !/transferred|finished/.test(t)) p.push(`also went to: ${multi}`);
    const star = t.match(new RegExp(`(?:starred for|years with|career with) ${TEAM}`)); if (star) { const id = CLUBS.find((k) => k.eras.some((e) => e.nick === star[1]))!.id; const cl = people.clubs(r.gsis_id).size ? people.clubs(r.gsis_id) : people.clubs(r.pfr_player_id); const cnt = new Map<string, number>(); for (const [, ts] of cl) for (const x of ts) cnt.set(x, (cnt.get(x) ?? 0) + 1); const top = Math.max(0, ...cnt.values()); if ((cnt.get(id) ?? 0) < top) p.push(`most seasons elsewhere: ${[...cnt].map((x) => x.join(' ')).join(', ')}`); }
    const said = t.match(/school's ([A-Z][\w ]+?) before|school's ([A-Z][\w ]+)\.$/);
    if (said && !(MASCOT[said[1] ?? said[2]] ?? []).includes(c.answer)) p.push(`nickname to check: ${said[1] ?? said[2]}`);
    return [...p, ...honors(r, t)]; } }];
  // ---- the combine ------------------------------------------------------------------------------------
  const combine: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; const m = t.match(new RegExp(`This ${POS} out of (.+?) was clocked at (?:about )?([\\d.]+) seconds`)) ?? t.match(new RegExp(`This (.+?) ${POS} was clocked at (?:about )?([\\d.]+) seconds`)) ?? t.match(new RegExp(`The stopwatch said (?:about )?([\\d.]+) when this ${POS} out of (.+?) ran his 40`)) ?? t.match(new RegExp(`The stopwatch said (?:about )?([\\d.]+) when this (.+?) ${POS} ran his 40`)); if (!m) return ['unread'];
    const said = m.slice(1), time = +said.find((x) => /^[\d.]+$/.test(x))!, noun = said.find((x) => new RegExp(`^${POS}$`).test(x))!, school = said.find((x) => x !== noun && !/^[\d.]+$/.test(x)); const s = +t.match(/before the (\d{4}) draft/)![1]; const p: string[] = []; const wt = t.match(/at (\d{3}) pounds/);
    const by = t.match(new RegExp(`(?:${TEAM} drafted him|An? ${TEAM} draft pick)`)); const club = by && clubNamed((by[1] ?? by[2]).replace(/^The /, ''), s);
    const ok = d.rows('combine.csv').filter((r) => +r.season === s && +r.forty > 0 && (/about [\d.]+/.test(t) ? Math.abs(+r.forty - time) < 0.0501 : +r.forty === time) && (!school || schoolSame(r.school, school)) && (!wt || +r.wt === +wt[1]) && isCalled([r.pos, ...people.positions(r.player_name)], noun));
    const r = byName(c.answer, s); if (by && (!r || club !== teamThen(r))) p.push(`drafted by ${r?.team}`);
    p.push(...oneOf(c, ok.map((x) => x.player_name).filter((x) => { const q = byName(x, s); return !by || same(x, c.answer) || (q && teamThen(q) === club && !honors(q, t).length); }), 'player'));
    return [...p, ...(r ? honors(r, t) : [])]; } }];
  const idOf = (name: string): { id: string; r?: Row }[] => { const rs = people.draft(name).map((r) => ({ id: people.clubs(r.gsis_id).size ? r.gsis_id : r.pfr_player_id, r })); return rs.length ? rs : [...new Set(Array.from({ length: now - 1979 }, (_, i) => people.roster(1980 + i).get(key(name)) ?? []).flat().map((r) => r.gsis_id))].map((id) => ({ id })); };
  /** The teams a roster of that year lists the name with. A namesake with an id of his own doesn't count. */
  const listedWith = (name: string, s: number, id = '') => (people.roster(s).get(key(name)) ?? []).filter((r) => !/^00-/.test(id) || !r.gsis_id || r.gsis_id === id).map((r) => clubOf(r.team, s));
  const clubNick = (t: string) => CLUBS.filter((k) => k.eras.some((e) => e.nick === t || `${e.city} ${e.nick}` === t || (t === 'Washington' && k.id === 'WAS'))).map((k) => k.id);
  // ---- trades --------------------------------------------------------------------------------------------
  const trades: Rule[] = [{ re: rx(`(?:This team swung a ${YEAR} trade with ${TEAM} to land ${POS} (.+?)|In ${YEAR}, ${TEAM} shipped ${POS} (.+?) to this team|${BIGPOS} (.+?) changed addresses in ${YEAR}, going from ${TEAM} to this team in a trade)\\.`), check: (m, c) => {
    const s = +(m[1] ?? m[5] ?? m[11]), from = m[2] ?? m[6] ?? m[12], noun = (m[3] ?? m[7] ?? m[9]).toLowerCase(), name = m[4] ?? m[8] ?? m[10]; const p: string[] = []; const f = clubNamed(from, s);
    // Two players of one name can change teams in the same year: the position tells which one this is.
    const drafted = people.draft(name); const namesake = drafted.length > 1 ? drafted.filter((x) => isCalled([x.position], noun)).map((x) => x.pfr_player_id).filter(Boolean) : [];
    const all = d.rows('trades.csv').filter((r) => +r.season === s && same(r.pfr_name, name) && !r.pick_season && (!namesake.length || namesake.includes(r.pfr_id))).map((r) => ({ gave: clubOf(r.gave, s), received: clubOf(r.received, s) }));
    const been = new Set(idOf(name).flatMap((x) => [s, s + 1].flatMap((y) => [...(people.clubs(x.id).get(y) ?? [])])));
    const T = all.filter((r) => r.gave === f).map((r) => (been.has(r.received) ? r : { gave: f, received: all.find((q) => q.gave === r.received)?.received ?? r.received })); if (!T.length) return [`no such trade (${all.map((r) => r.gave + '>' + r.received)})`];
    if (new Set(T.map((r) => r.received)).size > 1) p.push(`traded ${T.length} times that year`);
    return [...p, ...nounOk(name, noun, s), ...teamIs(c, s, T[0].received, (o) => all.some((r) => r.received === o))]; } }];
  // ---- divisions ------------------------------------------------------------------------------------------
  const table = (season: number, div: string): Year[] => once(`t${season}${div}`, () => {
    const ys = [...year(season).values()].filter((y) => y.div === div); const S0 = (bySeason.get(season) ?? []).filter((s) => s.g.type === 'REG');
    const p2 = (xs: Side[]) => xs.length ? xs.reduce((a, s) => a + (s.pf > s.pa ? 1 : s.pf === s.pa ? 0.5 : 0), 0) / xs.length : 0;
    const crit = (group: Year[]) => (y: Year): number[] => { const ids = group.map((g) => g.club); const mine = S0.filter((s) => s.club === y.club); const others = group.filter((g) => g !== y).map((g) => new Set(S0.filter((s) => s.club === g.club).map((s) => s.opp))); const common = mine.filter((s) => others.every((o) => o.has(s.opp)));
      return [p2(mine.filter((s) => ids.includes(s.opp))), p2(mine.filter((s) => DIV[s.opp] === div)), p2(common), p2(mine.filter((s) => DIV[s.opp].slice(0, 3) === div.slice(0, 3))),
        mine.filter((s) => s.pf > s.pa).reduce((a, s) => a + pct(year(season).get(s.opp)!), 0) / (y.w || 1)]; };
    const order = (group: Year[]): Year[] => { if (group.length < 2) return group; const f = crit(group); const v = new Map(group.map((g) => [g, f(g)])); for (let i = 0; i < 5; i++) { const best = Math.max(...group.map((g) => v.get(g)![i])); const top = group.filter((g) => Math.abs(v.get(g)![i] - best) < 1e-9); if (top.length < group.length) return [...order(top), ...order(group.filter((g) => !top.includes(g)))]; } return group; };
    return [...new Set(ys.map(pct))].sort((a, b) => b - a).flatMap((v) => order(ys.filter((y) => pct(y) === v)));
  });
  const divisions: Rule[] = [
    { re: rx(`(?:The ${YEAR} ([AN]FC \\w+) crown went to this team, ${REC} under (.+?)|In ${YEAR}, this team finished on top of the ([AN]FC \\w+) at ${REC} (.+?)|(?:(.+?) and this|This) team went ${REC} to win the ${YEAR} ([AN]FC \\w+) (.+?))\\.`), check: (m, c) => {
      const s = +(m[1] ?? m[5] ?? m[11]), div = m[2] ?? m[6] ?? m[12], r = m[3] ?? m[7] ?? m[10], end = m[8] ?? m[13]; const y = table(s, div)[0]; const p: string[] = []; if (rec(y) !== r) p.push(`record ${rec(y)}`); if (m[4] && !same(m[4], most(y.coach))) p.push('coach'); if (m[9] && !same(m[9], most(y.qb))) p.push(`most starts: ${most(y.qb)}`); if (end && saysEnding(end, s) !== ending(y)) p.push(`ended ${ending(y)}`); return [...p, ...teamIs(c, s, y.club)]; } },
    { re: rx(`This quarterback started most of the games for the team that won the ${YEAR} ([AN]FC \\w+)\\.`), check: (m, c) => { const y = table(+m[1], m[2])[0]; const q = most(y.qb); const k = y.qb.get(q) ?? 0; return [...(k * 2 <= y.w + y.l + y.t ? [`started ${k}, not most`] : []), ...oneOf(c, [q], 'quarterback')]; } },
    { re: rx(`(?:Worst to first: last in the ([AN]FC \\w+) at ${REC} in ${YEAR}, this team won the division at ${REC} in ${YEAR}|What a difference a year makes: this team went from ${REC} and last place in ${YEAR} to ([AN]FC \\w+) champions in ${YEAR})\\.`), check: (m, c) => { const s = +(m[5] ?? m[9]), div = m[1] ?? m[8]; const y = table(s, div)[0]; const b = table(s - 1, div); const last = b[b.length - 1]; const p: string[] = []; if (last.club !== y.club) p.push(`last was ${last.club}`); if (rec(last) !== (m[2] ?? m[6])) p.push(`was ${rec(last)}`); if (m[4] && rec(y) !== m[4]) p.push(`then ${rec(y)}`); if (+(m[3] ?? m[7]) !== s - 1) p.push('years'); return [...p, ...teamIs(c, s, y.club)]; } },
    { re: rx(`(?:From the penthouse to the cellar: this team won the ${YEAR} ([AN]FC \\w+), then finished last in it at ${REC} in ${YEAR}|The ([AN]FC \\w+) champions of ${YEAR} hit the floor in ${YEAR}\\. This team went ${REC} and finished last in the division)\\.`), check: (m, c) => { const s = +(m[4] ?? m[7]), div = m[2] ?? m[5]; const b = table(s, div); const last = b[b.length - 1]; const p: string[] = []; if (+(m[1] ?? m[6]) !== s - 1) p.push('years'); if (table(s - 1, div)[0].club !== last.club) p.push('not champions before'); if (rec(last) !== (m[3] ?? m[8])) p.push(`was ${rec(last)}`); return [...p, ...teamIs(c, s, last.club)]; } },
    { re: rx(`(?:This team went ${REC} in ${YEAR} and still had to settle for second place in the ([AN]FC \\w+)|(\\w+) wins weren't enough for this team in ${YEAR}: at ${REC} it finished second in the ([AN]FC \\w+) and missed the playoffs)\\.`), check: (m, c) => { const s = +(m[2] ?? m[5]); const y = table(s, m[3] ?? m[7])[1]; const p: string[] = []; if (rec(y) !== (m[1] ?? m[6])) p.push(`was ${rec(y)}`); if (m[4] && (y.post.length || num(m[4]) !== y.w)) p.push('made the playoffs'); const same2 = [...year(s).values()].filter((z) => rec(z) === rec(y) && table(s, z.div)[1] === z); if (same2.length > 1 && !(m[3] ?? m[7])) p.push('two fit'); return [...p, ...teamIs(c, s, y.club)]; } },
  ];
  // ---- coaching carousel -----------------------------------------------------------------------------------
  interface Stint { club: string; name: string; from: number; to: number; games: Side[]; endedMid: boolean; startedMid: boolean }
  const stints: Stint[] = []; for (const k of CLUBS) { const xs = allSides.filter((s) => s.club === k.id).sort((a, b) => a.g.date.localeCompare(b.g.date)); let cur: Stint | null = null; for (const s of xs) { if (!cur || !same(cur.name, s.coach)) { const first = !xs.some((z) => z.g.season === s.g.season && z.g.date < s.g.date); if (cur && !first) cur.endedMid = true; cur = { club: k.id, name: s.coach, from: s.g.season, to: s.g.season, games: [], endedMid: false, startedMid: !first }; stints.push(cur); } cur.games.push(s); cur.to = s.g.season; } }
  // A one- or two-game stand-in (illness, suspension) splits a stint: join it again.
  const stint = (id: string, name: string) => { const xs = stints.filter((s) => s.club === id && same(s.name, name)); if (xs.length < 2) return xs[0]; const apart = xs.some((x, i) => i > 0 && x.from > xs[i - 1].to + 2); if (apart) return xs[0]; return { ...xs[0], to: xs[xs.length - 1].to, games: xs.flatMap((x) => x.games), endedMid: xs[xs.length - 1].endedMid }; };
  const tally = (s: Stint) => { const g = s.games.filter((x) => x.g.type === 'REG'); const w = g.filter((x) => x.pf > x.pa).length, l = g.filter((x) => x.pf < x.pa).length, t = g.length - w - l; const po = new Set(s.games.filter((x) => x.g.type !== 'REG').map((x) => x.g.season)).size; const sbs = s.games.filter((x) => x.g.type === 'SB' && x.pf > x.pa).length; return { rec: `${w}-${l}${t ? `-${t}` : ''}`, w, po, sbs }; };
  const tallyFits = (s: Stint, t: string): string[] => { const a = tally(s); const p: string[] = []; const r = t.match(/(\d+-\d+(?:-\d+)?)/); if (r && r[1] !== a.rec) p.push(`record ${a.rec}`); const w = t.match(/(\d+) wins/); if (w && +w[1] !== a.w) p.push(`wins ${a.w}`); const po = t.match(/(no|\d+) playoff trips?/); if (po && (po[1] === 'no' ? 0 : +po[1]) !== a.po) p.push(`playoff trips ${a.po}`); const b = t.match(/(a|\d+) Super Bowl titles?/); if ((b ? num(b[1]) : 0) !== a.sbs && /playoff/.test(t)) p.push(`titles ${a.sbs}`); return p; };
  const careers = (name: string) => stints.filter((s) => same(s.name, name));
  const prevOf = (id: string, s: number) => year(s - 1).get(id);
  const carousel: Rule[] = [
    { re: rx(`(?:He took over ${TEAM} in ${YEAR}, replacing (.+?)|When ${TEAM} moved on from (.+?), they handed the job to this coach in ${YEAR}|After parting ways with (.+?) during the ${YEAR} season, ${TEAM} hired this coach for ${YEAR}|${TEAM} finished the ${YEAR} season with an interim in place of (.+?), then handed the job to this coach in ${YEAR})\\.`), check: (m, c) => {
      const p: string[] = []; const s = +(m[2] ?? m[6] ?? m[10] ?? m[14]), id = club((m[1] ?? m[4] ?? m[9] ?? m[11]).replace(/^The /, ''), m[12] ? +m[12] : s, p), old = m[3] ?? m[5] ?? m[7] ?? m[13]; const y = year(s).get(id), b = prevOf(id, s); if (!y || !b) return p;
      if ((m[8] && +m[8] !== s - 1) || (m[12] && +m[12] !== s - 1)) p.push('years'); const mid = same(y.firstCoach, old) && y.coach.size === 2; const interim = /during|interim/.test(c.clue); if (mid) { /* the change came during the season the clue names */ } else if (interim) { if (same(b.lastCoach, old) || !b.coach.has([...b.coach.keys()].find((x) => same(x, old)) ?? '')) p.push(`${s - 1} coaches: ${[...b.coach].map((x) => x.join(' '))}`); } else if (!same(b.lastCoach, old)) p.push(`coach at the end of ${s - 1}: ${b.lastCoach}`); else if (b.coach.size > 1) p.push(`he was himself an interim: ${[...b.coach].map((x) => x.join(' '))}`);
      if ([...b.coach.keys()].some((x) => same(x, c.answer))) p.push(`${c.answer} was already there in ${s - 1}`); if (c.distractors.some((x) => same(x, old))) p.push('the coach before is a wrong answer'); return [...p, ...oneOf(c, [mid ? y.lastCoach : y.firstCoach], 'new coach')]; } },
    { re: rx(`In ${YEAR}, this team handed its head coaching job to (.+?), who kept it (?:through|until partway through) the ${YEAR} season\\.`), check: (m, c) => { const p: string[] = []; const xs = careers(m[2]).filter((s) => s.from === +m[1]); if (xs.length !== 1) return [`${xs.length} jobs from ${m[1]}`]; const s = stint(xs[0].club, m[2]); if (s.from !== +m[1]) p.push(`from ${s.from}`); if (s.to !== +m[3]) p.push(`to ${s.to}`); if (s.endedMid !== /partway/.test(c.clue)) p.push(`ended mid-season: ${s.endedMid}`); if (s.to === now && !s.endedMid) p.push('still there'); return [...p, ...teamIs(c, c.answer === fullName(s.club, s.to) ? s.to : +m[1], s.club)]; } },
    { re: rx(`(?:He was the head coach of (.+?) from ${YEAR} to ${YEAR}, going (.+?)|${TEAM} went (.+?) with him as head coach from ${YEAR} to ${YEAR}(, .+?))\\.`), check: (m, c) => { const p: string[] = []; const a = +(m[2] ?? m[7]), z = +(m[3] ?? m[8]); const id = club((m[1] ?? m[5]).replace(/^[Tt]he /, ''), z, p); const stays = careers(c.answer).filter((x) => x.club === id); const s = stays.find((x) => x.from === a && x.to === z) ?? stint(id, c.answer); if (!s) return [...p, 'never coached them']; if (s.from !== a || s.to !== z) p.push(`${s.from} to ${s.to}`); if (s.from === 1999 && !JOB1999[c.answer]) p.push('may have begun before 1999'); return [...p, ...tallyFits(s, c.clue), ...(c.distractors.some((x) => { const o = stint(id, x); return o && tally(o).rec === tally(s).rec; }) ? ['a wrong answer fits'] : [])]; } },
    { re: rx(`(?:He has run ${TEAM} sideline since ${YEAR}, with (.+?) through ${YEAR}|Hired in ${YEAR}, he is still the head coach of ${TEAM}, with (.+?) so far)\\.`), check: (m, c) => { const p: string[] = []; const id = club(m[1] ?? m[6], now, p); const s = stint(id, c.answer); if (!s) return ['never']; if (s.from !== +(m[2] ?? m[5])) p.push(`since ${s.from}`); p.push(...isCoach(c.answer, id)); const done = m[4] ? { ...s, games: s.games.filter((x) => x.g.season <= +m[4]) } : s; return [...p, ...tallyFits(done, m[3] ?? m[7])]; } },
    // Between seasons he may be gone tomorrow, so the clue only counts up to the season just played.
    { re: rx(`(?:He took over (?:the sideline for )?${TEAM}(?: sideline)? in ${YEAR}, and had (.+?) there|Hired in ${YEAR} as head coach of ${TEAM}, he had (.+?) with them) through the ${YEAR} (regular )?season\\.`), check: (m, c) => { const p: string[] = []; const upTo = +m[7]; const id = club(m[1] ?? m[5], upTo, p); const s = stint(id, c.answer); if (!s) return [...p, 'never']; if (s.from !== +(m[2] ?? m[4])) p.push(`since ${s.from}`); if (s.from === 1999 && !JOB1999[c.answer]) p.push('may have begun before 1999'); if (s.to < upTo || s.endedMid) p.push(`gone after ${s.to}`); const done = { ...s, games: s.games.filter((x) => x.g.season <= upTo && (!m[8] || x.g.season < upTo || x.g.type === 'REG')) }; const rings = (m[3] ?? m[6]).match(/(a|\d+) Super Bowl titles?/); if ((rings ? num(rings[1]) : 0) !== tally(done).sbs) p.push(`titles ${tally(done).sbs}`); return [...p, ...tallyFits(done, m[3] ?? m[6])]; } },
    { re: rx(`(.+?) was this team's head coach from ${YEAR} to ${YEAR}\\.`), check: (m, c) => { const xs = [...careers(m[1]), ...careers(m[1]).map((s) => stint(s.club, m[1]))].filter((s) => s.from === +m[2] && s.to === +m[3]); if (!xs.length) return [`${careers(m[1]).map((s) => `${s.club} ${s.from}-${s.to}`)}`]; return [...(xs[0].from === 1999 && !JOB1999[m[1]] ? ['may have begun before 1999'] : []), ...teamIs(c, xs[0].to, xs[0].club)]; } },
    { re: rx(`(?:He was the head coach of ${TEAM}|His time as head coach of ${TEAM} ended|(.+?) was this team's head coach|(.+?) coached his last game for this team at the end of) ?(through|until partway through|partway through|after)? ?the ${YEAR} season\\.`), check: (m, c) => { const s = +m[6]; const p: string[] = []; const mid = /partway/.test(c.clue); const name = m[3] ?? m[4] ?? c.answer; const xs = [...careers(name), ...careers(name).map((x) => stint(x.club, name))].filter((x) => x.to === s && !careers(name).some((q) => q.club === x.club && q.from === s + 1)); if (xs.length < 1) return [`${name}: ${careers(name).map((x) => `${x.club} ${x.from}-${x.to}`)}`]; if (xs[0].endedMid !== mid) p.push(`ended mid-season: ${xs[0].endedMid}`); const t = m[1] ?? m[2]; if (t) { if (club(t, s, p) !== xs[0].club) p.push('other team'); for (const x of c.distractors) if (careers(x).some((z) => z.club === xs[0].club && z.to === s)) p.push(`wrong answer "${x}" fits`); return p; } return [...p, ...teamIs(c, s, xs[0].club)]; } },
  ];
  // Men whose first season in the files (1999) really was their first with that team.
  const JOB1999: Record<string, boolean> = { 'Dick Jauron': true, 'Andy Reid': true, 'Brian Billick': true, 'Mike Holmgren': true, 'Gunther Cunningham': true, 'Chris Palmer': true, 'George Seifert': true, 'Mike Riley': true, 'Ray Rhodes': true, 'Mike Sherman': false };

  // ---- rookies ----------------------------------------------------------------------------------------------
  const rookies: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; const p: string[] = []; const s = +t.match(/as a rookie in (\d{4})|[Aa]s a rookie in (\d{4})/)!.slice(1).find(Boolean)!; const who = t.match(new RegExp(`[Tt]his ${TEAM} ${POS}`)); if (!who) return ['unread'];
    const r = byName(c.answer, s) ?? people.draft(c.answer).find((x) => +x.season === s); const first = /No\. 1 overall pick/.test(t); const pk = t.match(/(\w+)-round pick \((\d+)(?:st|nd|rd|th) overall\)/); const school = t.match(/out of (.+?)(?:, this|\.$)/)?.[1] ?? '';
    const cand = first ? pickAt(s, 1) : pk ? pickAt(s, +pk[2]) : undefined; if (!cand) return ['no pick read']; if (!same(cand.pfr_player_name, c.answer)) p.push(`pick was ${cand.pfr_player_name}`); if (pk && num(pk[1].toLowerCase()) !== +cand.round) p.push(`round ${cand.round}`); if (!schoolSame(cand.college, school)) p.push(`college ${cand.college}`); void r;
    const rows = (people.reg(s).get(key(cand.pfr_player_name)) ?? d.reg(s).filter((x) => same(x.player_display_name, c.answer))); const team = club(who[1], s, p); const me = rows.find((x) => clubOf(x.recent_team, s) === team); if (!me) return [...p, `no stats with ${who[1]}`];
    const L = statLine(t); if (!L.length) p.push('no stats read'); if (!statsFit(me, L)) p.push(statText(me, L)); return [...p, ...nounOk(c.answer, who[2], s)]; } }];
  // ---- fantasy ------------------------------------------------------------------------------------------------
  const fantasy: Rule[] = [{ re: /.*/, check: (_m, c) => {
    const t = c.clue; const s = +t.match(/\b((?:19|20)\d\d)\b/)![1]; const p: string[] = []; const noun = t.match(new RegExp(`(?:this ${TEAM} |fantasy |This )${POS}`)); if (!noun) return ['unread']; const pos1 = noun[2]; const P = { quarterback: ['QB'], 'running back': ['RB', 'FB', 'HB'], receiver: ['WR'], 'tight end': ['TE'] }[pos1]; if (!P) return ['position'];
    const rows = d.reg(s).filter((r) => P.includes(r.position)); const rank = /^Only /.test(t) ? 2 : /finished third/.test(t) ? 3 : 1; const ppr = /PPR/.test(t);
    const six = (r: Row) => n(r, 'fantasy_points') + 2 * n(r, 'passing_tds'); const forms: [string, (r: Row) => number][] = ppr ? [['PPR', (r) => n(r, 'fantasy_points_ppr')]] : [['standard', (r) => n(r, 'fantasy_points')], ['half PPR', (r) => (n(r, 'fantasy_points') + n(r, 'fantasy_points_ppr')) / 2], ['PPR', (r) => n(r, 'fantasy_points_ppr')]]; if (pos1 === 'quarterback') forms.push(['6-point passing TDs', six]);
    for (const [name, f] of forms) { const L = [...rows].sort((a, b) => f(b) - f(a)); if (!same(L[rank - 1].player_display_name, c.answer)) p.push(`${name}: No. ${rank} is ${L[rank - 1].player_display_name} (${f(L[rank - 1]).toFixed(0)}), he is No. ${L.findIndex((r) => same(r.player_display_name, c.answer)) + 1}`); const o = t.match(/^Only (.+?) scored/); if (o && !same(L[0].player_display_name, o[1])) p.push(`${name}: No. 1 is ${L[0].player_display_name}`); }
    const me = rows.find((r) => same(r.player_display_name, c.answer)); if (!me) return [...p, 'no stats']; const team = t.match(new RegExp(`(?:this |played for )${TEAM}`)); if (team && clubNamed(team[1], s) !== clubOf(me.recent_team, s)) p.push(`team ${me.recent_team}`);
    const chk = (re: RegExp, v: number, what: string) => { const m = t.match(re); if (m && !fits(v, m[1], num(m[2]))) p.push(`${what} ${v}`); }; chk(new RegExp(`${COUNT} catches`), n(me, 'receptions'), 'catches'); chk(new RegExp(`${COUNT} passing yards`), n(me, 'passing_yards'), 'passing'); chk(new RegExp(`${COUNT} yards from scrimmage`), n(me, 'rushing_yards', 'receiving_yards'), 'scrimmage'); chk(new RegExp(`catches for ${COUNT} yards`), n(me, 'receiving_yards'), 'receiving'); const td = t.match(/(\d+) (total )?touchdowns?(?! catch)/); if (td && +td[1] !== n(me, 'rushing_tds', 'receiving_tds', ...(td[2] ? ['passing_tds'] : []))) p.push(`touchdowns ${n(me, 'rushing_tds', 'receiving_tds', 'passing_tds')}`); const tc = t.match(/(\d+) touchdown catch/); if (tc && +tc[1] !== n(me, 'receiving_tds')) p.push(`touchdown catches ${n(me, 'receiving_tds')}`); return p; } }];
  // ---- suitcase club --------------------------------------------------------------------------------------------
  const suitcase: Rule[] = [
    { re: rx(`(?:After (\\d+) seasons with (?:the )?(.+?)(?:, and (?:a stop|stops) elsewhere)?, (.+?) ${POS} (.+?) played his final season, ${YEAR}, in this team's uniform|Trivia for the die-hards: (.+?) ${POS} (.+?), an? (.+?) mainstay for (\\d+) seasons, finished his career in ${YEAR} with this team)\\.`), check: (m, c) => {
      const yrs = +(m[1] ?? m[11]), old = m[2] ?? m[10], hon = m[3] ?? m[7], noun = m[4] ?? m[8], name = m[5] ?? m[9], s = +(m[6] ?? m[12]); const p: string[] = []; const who = idOf(name).find((x) => people.clubs(x.id).has(s) || (x.r && +x.r.to === s && listedWith(name, s).length)); if (!who) return [`${name}: no roster in ${s}`]; const cl = new Map(people.clubs(who.id)); if (!cl.has(s)) cl.set(s, new Set(listedWith(name, s, who.id))); const last = who.r ? +who.r.to : Math.max(...cl.keys()); if (last !== s) p.push(`on a roster in ${last}`);
      const ids = new Set(old.split(' and ').flatMap(clubNick)); const k = Array.from({ length: last - 1979 }, (_, i) => 1980 + i).filter((y) => [...(cl.get(y) ?? []), ...listedWith(name, y, who.id)].some((x) => ids.has(x))).length; if (k !== yrs) p.push(`${k} seasons with ${old}: ${[...cl].map(([y, t]) => y + [...t].join('/')).join(' ')}`); if (who.r) p.push(...honors(who.r, hon + ' .'), ...pos(who.r, noun)); return [...p, ...teamIs(c, s, [...cl.get(s)!].length === 1 ? [...cl.get(s)!][0] : clubNick(c.answer)[0] && cl.get(s)!.has(clubNick(c.answer)[0]) ? clubNick(c.answer)[0] : '', (o) => cl.get(s)!.has(o))]; } },
    { re: /.*/, check: (_m, c) => {
      const t = c.clue; const p: string[] = []; const xs = idOf(c.answer); let m: M | null;
      if ((m = t.match(/(?:between (\d{4}) and (\d{4}), his stops included |since he came into the league in (\d{4}), his stops have included |^(.+?)(?: have)? all had this well-traveled .+? on the roster (?:between (\d{4}) and|since) (\d{4}))(.*)/))) {
        const active = /have (?:all had|included)/.test(t); const list = (m[4] ?? m[7]).replace(/\.$/, '').split(/, | and /).map((x) => x.replace(/^and /, '').replace(/^[Tt]he /, '').trim()).filter(Boolean); const a = +(m[1] ?? m[3] ?? m[5] ?? m[6]), z = active ? now : +(m[2] ?? m[6]); if (/The Washington/.test(t)) p.push('"The Washington"'); const best = xs.find((x) => { const cl = people.clubs(x.id); return Math.min(...cl.keys()) === a || Math.max(...cl.keys()) === z; }) ?? xs[0]; if (!best) return ['no rosters']; const cl = people.clubs(best.id); const born = people.draft(c.answer).map((r) => +r.season); if (Math.min(...cl.keys()) !== a && !born.includes(a)) p.push(`first roster ${Math.min(...cl.keys())}`); const lastStat = Math.max(...people.career(best.id).map((r) => +r.season)); if (Math.max(...cl.keys()) !== z && lastStat !== z) p.push(`last roster ${Math.max(...cl.keys())}`);
        const had = new Set([...cl.values()].flatMap((x) => [...x])); const stats = new Set(people.career(best.id).map((r) => clubOf(r.recent_team, +r.season))); for (const x of list) { const ids = clubNick(x); if (!ids.some((i) => had.has(i))) p.push(`never on ${x}`); else if (!ids.some((i) => stats.has(i))) p.push(`never played for ${x}`); }
        for (const x of c.distractors) for (const y of idOf(x)) { const h = new Set([...people.clubs(y.id).values()].flatMap((q) => [...q])); if (list.every((q) => clubNick(q).some((i) => h.has(i)))) p.push(`wrong answer "${x}" fits`); } return p; }
      if ((m = t.match(/^(?:This (.+?) is remembered with (?:the )?(.+?), but in (.+?) you had to look for him on the (.+?) roster|Fans picture this (.+?) in an? (.+?) uniform\. In (.+?) he was wearing (.+?) colors instead|It is easy to forget, but this (.+?), a longtime (.+?) star, wore (.+?) colors in (.+?))\.$/))) {
        const what = m[1] ?? m[5] ?? m[9], old = m[2] ?? m[6] ?? m[10], ys = (m[3] ?? m[7] ?? m[12]).match(/\d{4}/g)!.map(Number), odd = m[4] ?? m[8] ?? m[11]; const oddId = clubNick(odd)[0]; const ids = new Set(old.split(' and ').flatMap(clubNick)); const best = xs.find((x) => ys.every((y) => people.clubs(x.id).get(y)?.has(oddId))); if (!best) return [`${c.answer} was not on ${odd} in ${ys}: ${xs.map((x) => [...people.clubs(x.id)].map(([y, q]) => y + [...q].join('/')).join(' '))}`];
        const cl = people.clubs(best.id); const real = [...cl].filter(([, q]) => q.has(oddId)).map(([y]) => y); if (real.filter((y) => !best.r || y <= +best.r.to || +best.r.to >= now - 1).length !== ys.length) p.push(`with ${odd} in ${real}`); if (best.r) p.push(...honors(best.r, what + ' .')); const cnt = [...cl].filter(([, q]) => [...q].some((x) => ids.has(x))).length; if (cnt < 4) p.push(`only ${cnt} seasons with ${old}`);
        // nobody else may fit: same honors, same two teams, same years
        for (const x of c.distractors) for (const y of idOf(x)) { const h = people.clubs(y.id); if (ys.every((q) => h.get(q)?.has(oddId)) && [...h.values()].filter((q) => [...q].some((i) => ids.has(i))).length >= 4) p.push(`wrong answer "${x}" fits`); } const noun = what.match(new RegExp(POS + '$')); if (noun) p.push(...nounOk(c.answer, noun[1])); return p; }
      return ['unread']; } },
  ];
  // ---- common thread ------------------------------------------------------------------------------------------------
  const three = (t: string) => t.split(/, | and /).map((x) => x.trim()).filter(Boolean);
  const thread: Rule[] = [
    { re: rx(`(?:This team's draft room hit on (.+)|(.+?) were all drafted by this team(?:, between ${YEAR} and| in) ${YEAR})\\.`), check: (m, c) => { const p: string[] = []; let who: [string, number | null][]; if (m[1]) who = three(m[1]).map((x) => { const q = x.match(/^(.+) in (\d{4})$/)!; return [q[1], +q[2]]; }); else who = three(m[2]).map((x) => [x, null]);
      const rs = who.map(([x, y]) => people.draft(x).filter((r) => y ? +r.season === y : +r.season >= +(m[3] ?? m[4]) && +r.season <= +m[4])); rs.forEach((r, i) => { if (!r.length) p.push(`${who[i][0]} not found`); }); if (p.length) return p; const ids = rs[0].map(teamThen).filter((id) => rs.every((r) => r.some((x) => teamThen(x) === id))); if (ids.length !== 1) return [`teams ${rs.map((r) => r.map((x) => x.team))}`]; const ys = rs.map((r) => +r.find((x) => teamThen(x) === ids[0])!.season); if (m[2] && (Math.min(...ys) !== +(m[3] ?? m[4]) || Math.max(...ys) !== +m[4])) p.push(`years ${ys}`); if (m[2] && m[3] === m[4]) p.push(`"between ${m[3]} and ${m[4]}" is one year`); const names = new Set(ys.map((y) => fullName(ids[0], y))); if (names.size > 1) p.push(`the team changed its name: ${[...names]}`); const ok = [...names].includes(c.answer); return [...p, ...(ok ? teamIs(c, ys.find((y) => fullName(ids[0], y) === c.answer)!, ids[0]) : [`should be ${[...names]}`])]; } },
    { re: rx(`(?:The common thread for (.+) is this school, where each of them starred before the NFL|(.+?) all played their college ball at this school)\\.`), check: (m, c) => { const p: string[] = []; for (const x of three(m[1] ?? m[2])) { const s = schoolsOf(x); if (!s.length) p.push(`${x} not found`); else if (!s.some((z) => schoolSame(z, c.answer))) p.push(`${x}: ${s}`); } for (const d2 of c.distractors) if (three(m[1] ?? m[2]).every((x) => schoolsOf(x).some((z) => schoolSame(z, d2)))) p.push(`wrong answer "${d2}" fits`); return p; } },
    { re: rx(`(?:One first round produced (.+)\\. It was the draft of this year|(.+?) were all first-round picks in this year's draft)\\.`), check: (m, c) => { const p: string[] = []; for (const x of three(m[1] ?? m[2])) if (!people.draft(x).some((r) => r.season === c.answer && r.round === '1')) p.push(`${x}: ${people.draft(x).map((r) => r.season + ' R' + r.round)}`); return p; } },
  ];
  // ---- contracts ------------------------------------------------------------------------------------------------------
  const money: Rule[] = [{ re: rx(`(?:Show him the money: this ${TEAM} ${POS} signed for \\$([\\d.]+) million over (\\d+) years? in ${YEAR}|In ${YEAR}, ${TEAM} gave this ${POS} an? (\\d+)-year, \\$([\\d.]+) million contract(?:, \\$([\\d.]+) million of it guaranteed at signing)?)\\.`), check: (m, c) => {
    const s = +(m[5] ?? m[6]), team = m[1] ?? m[7], noun = m[2] ?? m[8], yrs = +(m[4] ?? m[9]), v = +(m[3] ?? m[10]); const p: string[] = []; const nick = team.replace(/^.* (?=\S+$)/, ''); const round = (x: number) => Math.round(x * 10) / 10;
    const all = d.rows('historical_contracts.csv.gz').filter((r) => +r.year_signed === s && +r.years === yrs && round(+r.value) === v && (!m[11] || round(+r.guaranteed) === +m[11])); const who = all.filter((r) => { const ids = r.team.split('/').flatMap((z) => { const a = clubNick(z); return a.length ? a : [clubOf(z, s)]; }); return ids.some((i) => clubNick(nick).includes(i)); });
    return [...p, ...oneOf(c, [...new Set(who.map((r) => r.player))], 'contract'), ...nounOk(c.answer, noun, s)]; } }];

  // ---- play-by-play: this week, the reel, the comebacks -----------------------------------------------------------------
  const idsNamed = (name: string) => [...new Set(d.week(now).filter((r) => same(r.player_display_name, name)).map((r) => r.player_id))];
  const T: Tools = { d, now, thisWeek, same, nounOk, oneOf: (c, right, what) => oneOf(c as Clue, right, what), teamIs, gameOf, draft: (x) => people.draft(x), rosterRows: (x) => people.roster(now).get(key(x)) ?? [], schoolsOf: (x) => schoolsOf(x), schoolSame };
  const hist = () => once('history', history);
  const liveRows = () => playRows(d, now);
  const liveNames = () => once('liveNames', () => new Map(d.week(now).map((r) => [r.player_id, r.player_display_name])));
  const liveTds = () => once('liveTds', () => touchdowns(liveRows(), now, (id) => liveNames().get(id) ?? ''));
  const weekly: Rule[] = [{ re: /.*/, check: (_m, c) => touchdownClue(c, T, liveTds) ?? weekClue(c, T, liveRows, idsNamed) }];
  const reel: Rule[] = [{ re: /.*/, check: (_m, c) => touchdownClue(c, T, (y) => hist().plays.get(y) ?? []) ?? ['unread'] }];
  const kings: Rule[] = [{ re: /.*/, check: (_m, c) => comebackClue(c, T, (g) => hist().comebacks.get(g.id)) }];
  const who: Rule[] = [{ re: /.*/, check: (_m, c) => whoClue(c, { ...T, lastDone, clubs: (id) => people.clubs(id), roster: (y) => people.roster(y), clubNick, idOf, played: allSides, weekRows, leaders }) }];

  return {
    nfl_this_week: weekly, nfl_highlight_reel: reel, nfl_comeback_kings: kings, nfl_who_am_i: who,
    nfl_super_bowl: [superBowl], nfl_super_bowl_details: [superBowl], nfl_conference_title: [conference], nfl_records: records, nfl_this_season: season, nfl_playoff_qbs: under,
    nfl_rushing_leaders: [leader], nfl_receiving_leaders: [leader], nfl_passing_leaders: [leader], nfl_defense_wins: defense, nfl_head_coaches: coaches, nfl_stadiums: stadiums, nfl_stars_now: stars,
    nfl_thanksgiving: thanksgiving, nfl_prime_time: [game], nfl_playoff_heroes: [game], nfl_monster_games: [game], nfl_number_one_picks: draft, nfl_draft_steals: draft,
    nfl_drafted_by_1980s: draft, nfl_drafted_by_1990s: draft, nfl_drafted_by_2000s: draft, nfl_drafted_by_2010s: draft, nfl_drafted_by_2020s: draft, nfl_colleges_classic: colleges, nfl_colleges_modern: colleges,
    nfl_combine: combine, nfl_blockbuster_trades: trades, nfl_division_champs: divisions, nfl_coaching_carousel: carousel, nfl_rookie_report: rookies, nfl_fantasy_studs: fantasy, nfl_suitcase_club: suitcase,
    nfl_common_thread: thread, nfl_frozen_tundra: frozen, nfl_show_me_the_money: money,
  };
}
/** The problems of one clue, or null when no rule can read it. */
export function runRules(rules: Rule[], c: Clue, liveSeason?: number): string[] | null {
  for (const r of rules) {
    const m = c.clue.match(r.re);
    if (!m) continue;
    const p = r.check(m, c);
    // A clue about "now" names this season and no other.
    if (liveSeason && p) for (const y of c.clue.matchAll(/(?:through Week \d+ of|[Ii]n|uniform in|over in) ((?:19|20)\d\d)(?=[.,])/g)) if (+y[1] !== liveSeason && !/drafted out of/.test(c.clue.slice(0, y.index)) && !/he coached the team/.test(c.clue)) p.push(`says ${y[1]}`);
    return p;
  }
  return null;
}
