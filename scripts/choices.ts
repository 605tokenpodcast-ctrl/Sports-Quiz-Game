/**
 * Fair wrong answers for the question builder. A wrong answer that can't be right gives the
 * right one away: a 2020s passer among 1980s names, a kicker among quarterbacks. This file knows
 * who played what and when, and add() in build-nfl-questions.ts runs every clue through fairChoices.
 */
import { SAME_FIRST_NAMES } from '../judging';
import { FRANCHISE_NAMES } from '../triviaEngine';
import { seededRandom } from '../utils/episode';
import { numbersAround, scoresAround } from '../utils/spread';
import { nameKey } from './grading';

type Row = Record<string, string>;
const num = (s: string | undefined) => Number(s) || 0;

/** Someone in the data: every position group he was listed at, and his first and last season. */
export interface Someone {
  names: string[];
  groups: string[];
  first: number;
  last: number;
}

const GROUPS: Record<string, string> = {
  QB: 'QB', RB: 'RB', FB: 'RB', HB: 'RB', WR: 'WR', TE: 'TE', T: 'OL', G: 'OL', C: 'OL', OL: 'OL', OT: 'OL', OG: 'OL',
  DE: 'DL', DT: 'DL', NT: 'DL', DL: 'DL', LB: 'LB', OLB: 'LB', ILB: 'LB', MLB: 'LB',
  DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB', K: 'K', PK: 'K', P: 'P', LS: 'LS',
};
// What a clue calls the man it is after. A "pass rusher" is a lineman or a linebacker.
const SAID: [RegExp, string[]][] = [
  [/quarterback|passer/i, ['QB']], [/running back|fullback|halfback/i, ['RB']], [/tight end/i, ['TE']], [/receiver/i, ['WR', 'TE']],
  [/pass rusher|edge rusher/i, ['DL', 'LB']], [/linebacker/i, ['LB']], [/defensive (end|tackle|lineman)|nose tackle/i, ['DL']],
  [/defensive back|cornerback|safety/i, ['DB']], [/offensive lineman|tackle|guard|center/i, ['OL']], [/kicker/i, ['K']], [/punter/i, ['P']],
];

/** The season being played, for clues that say "this season" or "Week 14" and no year. */
export interface ClueFacts {
  clue: string;
  categoryId: string;
  season: number;
  /** People the clue fits too, or nearly (the other quarterbacks who started for that team that season): never a wrong answer. */
  fitsToo?: string[];
}

/** The seasons a clue is about, first and last, or null when it names none. */
export function seasonsOf({ clue, categoryId, season }: ClueFacts): [number, number] | null {
  const years = [...clue.matchAll(/\b(19[2-9]\d|20[0-4]\d)\b/g)].map((m) => Number(m[1])).filter((y) => y <= season);
  const digits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
  for (const m of clue.matchAll(/Super Bowl ([IVXL]+)\b/g)) {
    const n = [...m[1]].map((c) => digits[c]);
    years.push(1965 + n.reduce((sum, v, i) => sum + (v < (n[i + 1] ?? 0) ? -v : v), 0));
  }
  if (!years.length && /^nfl_(this_week|this_season|waiver)/.test(categoryId)) years.push(season);
  return years.length ? [Math.min(...years), Math.max(...years)] : null;
}

/** The position groups a clue gives away with "this ... linebacker", or null. */
function groupsSaid({ clue, categoryId }: ClueFacts): string[] | null {
  // Who Am I? ends with the position ("I made my name as a Saints receiver") and has no "this": without it
  // Michael Thomas was taken for the safety of that name, and got seven defensive backs beside him.
  const said = categoryId === 'nfl_who_am_i' ? clue.trim().split(/[.?!]["”]?\s+/).slice(-1)
    // "this Rams quarterback" beats anyone else's position the clue also mentions.
    // Fantasy Studs says "The No. 1 fantasy receiver of 2019" instead.
    : (clue.replace(/\bNo\. (?=\d)/g, 'No ').match(/\b(?:this|the)\b(?:(?!\bthis\b)[^.,;:]){0,60}/gi) ?? []).filter((s) => /^(?:this|the No 1 fantasy)\b/i.test(s));
  for (const part of said) for (const [re, groups] of SAID) if (re.test(part)) return groups;
  return null;
}
const ABOUT_COACH = /\bcoach|sideline|took over|\bhired|\bfired|replac|\breins\b/i;

/** How far apart two careers may start and still count as the same era. */
export const ERA = 8;

/** A clue about the start of a career rather than a season in it. */
const ABOUT_DRAFT = /draft|\bpick\b|rookie|Combine|on the clock|off the board|name called|called the name/i;

export class People {
  /** Everyone, once each. */
  readonly all: Someone[] = [];
  private byName = new Map<string, Someone[]>();
  /** Who coached which team when: "Mike Martz|2005|Rams". */
  private coached = new Set<string>();

  constructor(all: Someone[] = [], coached: string[] = []) {
    for (const p of all) this.addOne(p);
    for (const c of coached) this.coached.add(c);
  }
  private addOne(p: Someone) {
    this.all.push(p);
    for (const key of new Set(p.names.map(nameKey))) this.byName.set(key, [...(this.byName.get(key) ?? []), p]);
  }
  private byGroup = new Map<string, Someone[]>();
  /** Everyone ever listed in one of these position groups. */
  at(groups: string[]): Someone[] {
    const key = groups.join('/');
    if (!this.byGroup.has(key)) this.byGroup.set(key, this.all.filter((p) => p.groups.some((g) => groups.includes(g))));
    return this.byGroup.get(key)!;
  }
  /** For tests/answer-options.ts, which checks the finished bank against it. */
  toJSON() {
    return { all: this.all, coached: [...this.coached] };
  }

  static fromData(d: { rosters: Map<number, Row[]>; stats: Map<number, Row[]>; draft: Row[]; games: Row[]; contracts: Row[]; teamName: (code: string, season: number) => string; season: number }): People {
    interface Raw { names: Map<string, number>; groups: Set<string>; first: number; last: number }
    const raws = new Map<string, Raw>();
    const meet = (id: string, name: string, position: string, first: number, last: number, weight = 1) => {
      if (!id || !name) return;
      let r = raws.get(id);
      if (!r) raws.set(id, (r = { names: new Map(), groups: new Set(), first: 9999, last: 0 }));
      r.names.set(name.trim(), (r.names.get(name.trim()) ?? 0) + weight);
      if (GROUPS[position]) r.groups.add(GROUPS[position]);
      if (first) r.first = Math.min(r.first, first);
      if (last) r.last = Math.max(r.last, last);
    };
    for (const r of d.draft) meet(r.gsis_id || `draft:${r.pfr_player_id || `${r.pfr_player_name}|${r.season}`}`, r.pfr_player_name, r.position, num(r.season), Math.max(num(r.season), num(r.to)));
    for (const [season, rows] of d.rosters) for (const r of rows) meet(r.gsis_id, r.full_name, r.position, season, season);
    // The stats spell names the way the clues do, so that spelling comes first.
    for (const [season, rows] of d.stats) for (const r of rows) meet(r.player_id, r.player_display_name, r.position, season, season, 50);
    const coaches = new Map<string, Someone>(), coached: string[] = [];
    for (const g of d.games) {
      const season = num(g.season);
      for (const side of ['home', 'away']) {
        if (g[`${side}_score`] !== '') meet(g[`${side}_qb_id`], g[`${side}_qb_name`], 'QB', season, season, 10);
        const coach = g[`${side}_coach`];
        if (!coach) continue;
        const c = coaches.get(coach) ?? { names: [coach], groups: ['COACH'], first: season, last: season };
        coaches.set(coach, { ...c, first: Math.min(c.first, season), last: Math.max(c.last, season) });
        coached.push(`${coach}|${season}|${franchiseKey(d.teamName(g[`${side}_team`], season))}`);
      }
    }
    // Contracts bring other spellings ("Matt Stafford"), never new people.
    for (const r of d.contracts) if (raws.has(r.gsis_id)) meet(r.gsis_id, r.player, '', 0, 0, 0);
    const players = [...raws.values()].filter((r) => r.last && r.groups.size).map((r) => ({
      names: [...r.names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n), groups: [...r.groups].sort(), first: r.first, last: r.last,
    }));
    return new People([...players, ...coaches.values()], [...new Set(coached)]);
  }

  /** The person a name means in a clue: of namesakes, the one at that position and playing then. */
  find(name: string, groups: string[] | null = null, seasons: [number, number] | null = null): Someone | undefined {
    const fit = (p: Someone) => (groups && p.groups.some((g) => groups.includes(g)) ? 2 : 0) + (seasons && p.first <= seasons[1] + 1 && p.last >= seasons[0] - 1 ? 1 : 0);
    const list = this.byName.get(nameKey(name));
    return list?.reduce((best, p) => (fit(p) > fit(best) || (fit(p) === fit(best) && p.last - p.first > best.last - best.first) ? p : best));
  }

  /** The person a clue is after and the position groups a fair wrong answer has, or null when the data doesn't know him. */
  subject(facts: ClueFacts, answer: string): { who: Someone; groups: string[]; seasons: [number, number] | null } | null {
    const seasons = seasonsOf(facts);
    const said = groupsSaid(facts);
    const coach = !said && ABOUT_COACH.test(facts.clue) ? this.find(answer, ['COACH'], seasons) : undefined;
    const who = coach?.groups.includes('COACH') ? coach : this.find(answer, said, seasons);
    if (!who) return null;
    // The word in the clue counts, unless the data never listed him there (a "receiver" on defense).
    const groups = said && who.groups.some((g) => said.includes(g)) ? said.filter((g) => said.length < 2 || said.includes('DL') || who.groups.includes(g)) : who.groups;
    return { who, groups, seasons };
  }

  /** Same kind of player, same era: could the clue be about him? */
  fits(facts: ClueFacts, s: { who: Someone; groups: string[]; seasons: [number, number] | null }, other: Someone): boolean {
    if (other === s.who || !other.groups.some((g) => s.groups.includes(g))) return false;
    // Somebody who coached that team that season too (one of them was fired) could be right.
    if (s.groups.includes('COACH') && s.seasons) {
      for (let y = s.seasons[0]; y <= s.seasons[1]; y++)
        for (const team of franchisesIn(facts.clue)) if (this.coached.has(`${other.names[0]}|${y}|${team}`)) return false;
    }
    const starts = Math.abs(other.first - s.who.first);
    // A clue about a draft or a rookie is about the start of a career; about any other season, he has to have been playing.
    if (ABOUT_DRAFT.test(facts.clue)) return starts <= ERA;
    if (s.seasons) return other.first <= s.seasons[1] && other.last >= s.seasons[0];
    return starts <= ERA;
  }
}

/** One key for a franchise under all its names: Oilers and Titans, the three Raiders. */
export function franchiseKey(team: string): string {
  const group = FRANCHISE_NAMES.find((names) => names.includes(team));
  return group ? group[group.length - 1] : team;
}
const NICKNAMES = [...new Set(['Cardinals', 'Falcons', 'Ravens', 'Bills', 'Panthers', 'Bears', 'Bengals', 'Browns', 'Cowboys', 'Broncos', 'Lions', 'Packers', 'Texans', 'Colts', 'Jaguars', 'Chiefs', 'Raiders', 'Chargers', 'Rams', 'Dolphins', 'Vikings', 'Patriots', 'Saints', 'Giants', 'Jets', 'Eagles', 'Steelers', '49ers', 'Seahawks', 'Buccaneers', 'Titans', 'Commanders', 'Redskins', 'Oilers', 'Football Team'])];
const FULL_NAME = new Map<string, string>();
/** Tells franchisesIn the full names, so that "the Rams" in a clue is the same key as "Los Angeles Rams". */
export function learnTeams(teams: string[]): void {
  for (const t of teams) for (const n of NICKNAMES) if (t.endsWith(` ${n}`)) FULL_NAME.set(n, franchiseKey(t));
}
const franchisesIn = (clue: string) => NICKNAMES.filter((n) => FULL_NAME.has(n) && new RegExp(`\\b${n}\\b`).test(clue)).map((n) => FULL_NAME.get(n)!);

/** "Matt Stafford" and "Matthew Stafford": same last name, and first names that are short for each other. */
export function samePerson(a: string, b: string): boolean {
  const [x, y] = [nameKey(a).split(' '), nameKey(b).split(' ')];
  if (x.slice(1).join(' ') !== y.slice(1).join(' ') || x.length < 2) return false;
  return x[0] === y[0] || SAME_FIRST_NAMES.some((g) => g.includes(x[0]) && g.includes(y[0]));
}

export interface ChoiceContext {
  people: People;
  /** How well known someone is, 0 (a household name) to 3. */
  fame: (name: string, groups: string[]) => number;
  /** 'AFC' or 'NFC' for a full team name in a season. */
  conference: (team: string, season: number) => string;
  /** The stadium's id in the data: one per building, whatever it was called. */
  stadiumId: (name: string) => string;
  /** True when the clue names this answer. */
  named: (clue: string, answer: string) => boolean;
}

/**
 * The 7 wrong answers for a clue, best first (4-Choice shows the first 3), from the ones its column
 * suggested. People of another position or era go, and the data fills their places with players or
 * coaches about as well known as the answer.
 */
/**
 * Players who went to prison for killing or for violent sexual crimes, or who killed someone and
 * themselves: a party game does not celebrate their touchdowns. No generated clue is about them and none
 * offers them as a wrong answer. "Kellen Winslow" is the son here: the draft file starts in 1980, after the Hall of Famer.
 */
export const LEFT_OUT = new Set(['Aaron Hernandez', 'Darren Sharper', 'Rae Carruth', 'Kellen Winslow', 'Kellen Winslow II', 'Kellen Winslow Jr.', 'Lawrence Phillips', 'Henry Ruggs III', 'Henry Ruggs', 'Jovan Belcher', 'Dave Meggett', 'Robert Rozier', 'Phillip Adams']);

export function fairChoices(ctx: ChoiceContext, facts: ClueFacts, id: string, answer: string, kind: string | undefined, wrong: string[]): string[] {
  const random = seededRandom(`choices|${id}`);
  const count = 7;
  const seasons = seasonsOf(facts);
  if (kind === 'year') return numbersAround(Number(answer), count, random, { min: 1920, max: facts.season }).map(String);
  if (kind === 'score') return scoresAround(answer, count, random);
  if (kind === 'number' && /games won/.test(facts.clue)) {
    // A season's wins can't pass the number of games.
    return numbersAround(Number(answer), count, random, { max: !seasons || seasons[0] >= 2021 ? 17 : 16 }).map(String);
  }
  const same = (a: string, b: string) =>
    a.toLowerCase() === b.toLowerCase() ||
    (kind === 'person' && samePerson(a, b)) ||
    (kind === 'team' && franchiseKey(a) === franchiseKey(b)) ||
    (kind === 'stadium' && Boolean(ctx.stadiumId(a)) && ctx.stadiumId(a) === ctx.stadiumId(b));
  const out: string[] = [];
  // Not a second Peterson beside the right one, while there are enough others: a last name alone is a right answer.
  const lastName = (n: string) => n.toLowerCase().replace(/[ ,]+(?:jr\.?|sr\.?|i{2,3}|iv|v)$/, '').split(' ').pop();
  const take = (names: string[], namesakes = false) => {
    for (const n of names) if (out.length < count && !same(n, answer) && !(kind === 'person' && LEFT_OUT.has(n)) && (namesakes || kind !== 'person' || lastName(n) !== lastName(answer)) && !facts.fitsToo?.some((f) => samePerson(f, n)) && !out.some((o) => same(o, n))) out.push(n);
  };

  if (kind === 'team') {
    // A Super Bowl or a conference title game: a team from the other conference can't be the answer.
    const own = seasons ? ctx.conference(answer, seasons[1]) : '';
    const oneConference = seasons && own && (/Super Bowl [IVXL\d]/.test(facts.clue) || new RegExp(`\\b${own}\\b`).test(facts.clue));
    if (oneConference) take(wrong.filter((t) => ctx.conference(t, seasons[1]) === own));
    take(wrong);
    return out;
  }
  const s = kind === 'person' ? ctx.people.subject(facts, answer) : null;
  if (!s) {
    take(wrong);
    take(wrong, true);
    return out;
  }
  const known = ctx.fame(answer, s.groups);
  const gap = (name: string) => Math.abs(ctx.fame(name, s.groups) - known);
  const could = (name: string) => {
    const p = ctx.people.find(name, s.groups, s.seasons);
    return Boolean(p) && ctx.people.fits(facts, s, p!);
  };
  const suggested = wrong.filter(could);
  // The others at his position in his draft class are who a fan thinks of, even the lesser known ones.
  const draft = ABOUT_DRAFT.test(facts.clue);
  const near = (name: string) => gap(name) <= (draft && ctx.people.find(name, s.groups, s.seasons)?.first === s.who.first ? 2 : 1);
  take(suggested.filter(near));
  if (out.length < count) {
    // Those who came up closest to him first, then the rest of the era.
    const others = ctx.people.at(s.groups).filter((p) => ctx.people.fits(facts, s, p) && !p.names.some((n) => ctx.named(facts.clue, n)))
      .map((p) => ({ name: p.names[0], gap: Math.abs(ctx.fame(p.names[0], s.groups) - known), far: Math.abs(p.first - s.who.first) / (draft ? 2 : 4) + random() * 2 }))
      // A name two people share is only offered when it is the right one's.
      .filter((o) => could(o.name) && ctx.fame(o.name, s.groups) < 2.9)
      .sort((a, b) => a.far - b.far);
    take(others.filter((o) => o.gap <= 1).map((o) => o.name));
    take(suggested);
    take(others.sort((a, b) => a.gap - b.gap).map((o) => o.name));
  }
  take(wrong);
  take(wrong, true);
  return out;
}
