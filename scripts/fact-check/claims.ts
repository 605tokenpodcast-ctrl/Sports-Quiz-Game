/** Reading the claims out of a clue's words, and holding them against the raw rows. */
import { ALL_NAMES, Data, Game, Row, clubNamed, clubOf, eraOf, fullName, key, n } from './data';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Any team name a clue can use. */
export const TEAM = `(?:[Tt]he )?\\b((?:${ALL_NAMES.map(esc).join('|')}|Washington))\\b`;
export const POS = '(quarterback|running back|fullback|receiver|tight end|linebacker|cornerback|safety|defensive back|defensive end|defensive tackle|nose tackle|pass rusher|edge rusher|interior defender|kicker|punter|guard|tackle|center|offensive lineman|defensive lineman|return man|two-way player)';
export const COUNT = '(more than|nearly|about|just)? ?\\$?([\\d,]+(?:\\.\\d+)?)';
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twice: 2, once: 1, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7 };
export const num = (s: string) => WORDS[s.toLowerCase()] ?? Number(s.replace(/[$,]/g, ''));

/** "more than 1,600", "nearly 900", "about 700": is that a fair way to put this value? */
export function fits(value: number, how: string | undefined, said: number): boolean {
  if (how === 'more than') return value > said && value <= Math.max(said * 1.2, said + (said >= 100 && said % 100 === 0 ? 99 : 9));
  if (how === 'nearly') return value < said && value >= Math.min(said * 0.93, said >= 100 ? said - 30 : said);
  if (how === 'about') return Math.abs(value - said) <= Math.max(said * 0.03, said >= 30 && said < 200 ? 5 : 0);
  return value === said;
}

export interface When { season: number; type: string; week?: number; thanksgiving?: boolean }
const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
const roman = (s: string) => [...s].reduce((t, c, i, a) => t + (ROMAN[c] < (ROMAN[a[i + 1]] ?? 0) ? -ROMAN[c] : ROMAN[c]), 0);
/** The season of a Super Bowl, by its number: LIX ended the 2024 season. */
export const superBowlSeason = (s: string) => (/^\d+$/.test(s) ? +s : roman(s)) + 1965;
export const toRoman = (v: number) => {
  let s = '';
  for (const [r, x] of [['L', 50], ['XL', 40], ['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1]] as [string, number][]) while (v >= x) { s += r; v -= x; }
  return s;
};
/** The one game day or round a text speaks of. */
export function when(text: string, now: number): When | null {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/Super Bowl ([IVXL]+|\d+)\b/))) return { season: superBowlSeason(m[1]), type: 'SB' };
  if ((m = text.match(/(Wild Card|Divisional) round after the (\d{4}) season/))) return { season: +m[2], type: m[1] === 'Divisional' ? 'DIV' : 'WC' };
  if ((m = text.match(/(?:AFC|NFC) Championship(?: Game)?(?: win over [^.]*?)? after the (\d{4}) season/))) return { season: +m[1], type: 'CON' };
  if ((m = text.match(/the (\d{4}) season's (?:AFC|NFC) title game/))) return { season: +m[1], type: 'CON' };
  if ((m = text.match(/^The biggest \w+ game of (\d{4}) came in Week (\d+)/))) return { season: +m[1], type: 'REG', week: +m[2] };
  if ((m = text.match(/Week (\d+) of (\d{4})/))) return { season: +m[2], type: 'REG', week: +m[1] };
  if ((m = text.match(/the (\d{4}) playoffs/))) return { season: +m[1], type: 'POST' };
  if ((m = text.match(/Thanksgiving (\d{4})/))) return { season: +m[1], type: 'REG', thanksgiving: true };
  if ((m = text.match(/Week (\d+)\b/))) return { season: now, type: 'REG', week: +m[1] };
  return null;
}
export function isThanksgiving(g: Game) {
  const d = new Date(g.date + 'T12:00:00Z');
  return d.getUTCMonth() === 10 && d.getUTCDay() === 4 && d.getUTCDate() >= 22 && d.getUTCDate() <= 28;
}
export function gamesAt(d: Data, w: When): Game[] {
  return d.games.filter((g) => g.season === w.season && g.played
    && (w.type === 'POST' ? g.type !== 'REG' : g.type === w.type)
    && (w.week === undefined || g.week === w.week) && (!w.thanksgiving || isThanksgiving(g)));
}
/** Games of one side: which club, against whom, its score first. */
export interface Side { g: Game; club: string; opp: string; pf: number; pa: number; home: boolean; qb: string; oppQb: string; coach: string; oppCoach: string }
export const sides = (g: Game): Side[] => [
  { g, club: g.home, opp: g.away, pf: g.hs, pa: g.as, home: true, qb: g.homeQb, oppQb: g.awayQb, coach: g.homeCoach, oppCoach: g.awayCoach },
  { g, club: g.away, opp: g.home, pf: g.as, pa: g.hs, home: false, qb: g.awayQb, oppQb: g.homeQb, coach: g.awayCoach, oppCoach: g.homeCoach },
];
/** "27-24", as winner-loser or as the side's own score first. */
export function scoreFits(s: Side, a: number, b: number, result: 'win' | 'loss' | 'tie') {
  const hi = Math.max(a, b), lo = Math.min(a, b);
  if (result === 'tie') return s.pf === s.pa && a === b && s.pf === a;
  return result === 'win' ? s.pf === hi && s.pa === lo && hi > lo : s.pf === lo && s.pa === hi && hi > lo;
}

export interface Stat { cols: string[]; how?: string; value: number; text: string }
/** Every box-score number in a text: yards, touchdowns, catches, sacks, interceptions. */
export function statLine(t: string): Stat[] {
  const out: Stat[] = [];
  const add = (cols: string[], how: string | undefined, v: string, text: string) => out.push({ cols, how: how || undefined, value: num(v), text });
  const C = COUNT, TD = '(?: and (a|\\d+) (?:total )?touchdowns?)?';
  let m: RegExpMatchArray | null;
  if ((m = t.match(new RegExp(`threw for ${C} yards${TD}`)))) { add(['passing_yards'], m[1], m[2], m[0]); if (m[3]) add(['passing_tds'], undefined, m[3], m[0]); }
  if ((m = t.match(new RegExp(`ran for ${C} yards(?: from scrimmage)?${TD}`)))) { add(['rushing_yards'], m[1], m[2], m[0]); if (m[3]) add(['rushing_tds'], undefined, m[3], m[0]); }
  if ((m = t.match(new RegExp(`caught (\\d+) passes(?: for ${C} yards)?${TD}`)))) { add(['receptions'], undefined, m[1], m[0]); if (m[3]) add(['receiving_yards'], m[2], m[3], m[0]); if (m[4]) add(['receiving_tds'], undefined, m[4], m[0]); }
  if ((m = t.match(new RegExp(`(?:had|piled up) ${C} receiving yards${TD}`)))) { add(['receiving_yards'], m[1], m[2], m[0]); if (m[3]) add(['receiving_tds'], undefined, m[3], m[0]); }
  if ((m = t.match(new RegExp(`racked up ${C} sacks`)))) add(['def_sacks'], m[1], m[2], m[0]);
  if ((m = t.match(/sacked the quarterback (\d+(?:\.\d+)?) times/))) add(['def_sacks'], undefined, m[1], m[0]);
  if ((m = t.match(/picked off (?:(?!\d)\S+ \S+ )?(\d+) passes/))) add(['def_interceptions'], undefined, m[1], m[0]);
  if ((m = t.match(/picked off [A-Z][\w.' -]+? twice/))) add(['def_interceptions'], undefined, '2', m[0]);
  return out;
}
export const statsFit = (r: Row, stats: Stat[]) => stats.every((s) => fits(Math.round(n(r, ...s.cols) * 100) / 100, s.how, s.value));
export const statText = (r: Row, stats: Stat[]) => stats.map((s) => `${s.cols.join('+')}=${n(r, ...s.cols)}`).join(', ');

const GROUPS: [RegExp, string[]][] = [
  [/^QB$/, ['quarterback']],
  [/^(RB|HB|TB|FB)$/, ['running back', 'fullback']],
  [/^WR$/, ['receiver', 'return man']], [/^(KR|PR|RS)$/, ['return man']],
  [/^TE$/, ['tight end']],
  [/^(LB|ILB|MLB)$/, ['linebacker', 'pass rusher', 'edge rusher']], [/^OLB$/, ['linebacker', 'pass rusher', 'edge rusher', 'defensive end']],
  [/^(DE|EDGE|ED)$/, ['defensive end', 'pass rusher', 'edge rusher', 'defensive lineman']],
  [/^DL$/, ['defensive end', 'defensive tackle', 'defensive lineman', 'nose tackle', 'pass rusher', 'interior defender']],
  [/^(DT|NT|IDL)$/, ['defensive tackle', 'nose tackle', 'interior defender', 'pass rusher', 'defensive lineman']],
  [/^CB$/, ['cornerback', 'defensive back']], [/^(S|FS|SS|SAF)$/, ['safety', 'defensive back']], [/^DB$/, ['defensive back', 'cornerback', 'safety']],
  [/^K$/, ['kicker']], [/^P$/, ['punter']],
  [/^(OT|T|LT|RT)$/, ['tackle', 'offensive lineman']], [/^(G|OG|LG|RG)$/, ['guard', 'offensive lineman']], [/^C$/, ['center', 'offensive lineman']],
  [/^OL$/, ['tackle', 'guard', 'center', 'offensive lineman']],
];
/** Whether a man listed at these positions can be called that. */
export const isCalled = (positions: Iterable<string>, noun: string) =>
  noun === 'two-way player' || [...positions].some((p) => GROUPS.some(([re, nouns]) => re.test(p) && nouns.includes(noun)));
