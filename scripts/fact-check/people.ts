import { Data, Row, clubOf, key, n } from './data';

/** One man under two names: a nickname the files use, or a name he took later. */
export const ALSO: [string, string][] = [['Kenny Gainwell', 'Kenneth Gainwell'], ['P.J. Walker', 'Phillip Walker'], ['Thad Lewis', 'Thaddeus Lewis'], ['Mike Vick', 'Michael Vick'], ['Gabriel Davis', 'Gabe Davis'], ['Matt Stafford', 'Matthew Stafford'], ['Robby Anderson', 'Robbie Chosen'], ['Domanick Davis', 'Domanick Williams'], ['Jim L. Mora', 'Jim Mora'], ['Jim E. Mora', 'Jim Mora'], ['Herm Edwards', 'Herman Edwards'], ['Josh Hines-Allen', 'Josh Allen'], ['Mitch Trubisky', 'Mitchell Trubisky'], ['Cam Ward', 'Cameron Ward'], ['Sauce Gardner', 'Ahmad Gardner'], ['Chad Johnson', 'Chad Ochocinco'], ['Pacman Jones', 'Adam Jones'], ['Darius Leonard', 'Shaquille Leonard'], ['Chandler Jones', 'Chler Jones']];
const others = new Map<string, string[]>();
for (const [a, b] of ALSO) for (const [x, y] of [[a, b], [b, a]]) others.set(key(x), [...(others.get(key(x)) ?? []), key(y)]);
/** The keys a name can be filed under, its own first. */
export const keysOf = (name: string) => [key(name), ...(others.get(key(name)) ?? [])];
export const samePerson = (a: string, b: string) => keysOf(a).includes(key(b));

/** Career facts about players, worked out from rosters, stats and the draft file. */
export class People {
  constructor(private d: Data) {}
  private memo = new Map<string, unknown>();
  private once<T>(k: string, f: () => T): T { if (!this.memo.has(k)) this.memo.set(k, f()); return this.memo.get(k) as T; }
  /** Season -> name -> rows of the roster. */
  roster(season: number): Map<string, Row[]> {
    return this.once(`r${season}`, () => {
      const m = new Map<string, Row[]>();
      for (const r of this.d.roster(season)) for (const k of new Set([key(r.full_name), key(`${r.football_name || r.first_name}${r.last_name}`)])) m.set(k, [...(m.get(k) ?? []), r]);
      this.d.forget(`roster_${season}.csv`);
      return m;
    });
  }
  reg(season: number): Map<string, Row[]> {
    return this.once(`s${season}`, () => {
      const m = new Map<string, Row[]>();
      for (const r of this.d.reg(season)) { const k = key(r.player_display_name); m.set(k, [...(m.get(k) ?? []), r]); }
      return m;
    });
  }
  positions(name: string, season?: number): Set<string> {
    const out = new Set<string>();
    const own = key(name);
    const found = (k: string) => {
    const years = season ? [season - 1, season, season + 1] : Array.from({ length: this.d.season - 1979 }, (_, i) => 1980 + i);
    for (const y of years) {
      for (const r of (y >= 1980 && y <= this.d.season ? this.roster(y).get(k) : undefined) ?? []) for (const p of [r.position, r.depth_chart_position, r.ngs_position]) if (p) out.add(p);
      if (y >= 1999 && y <= this.d.season) for (const r of this.reg(y).get(k) ?? []) out.add(r.position);
    }
    for (const r of this.d.rows('draft_picks.csv')) if (key(r.pfr_player_name) === k) out.add(r.position);
    };
    for (const k of keysOf(name)) if (!out.size) found(k);
    void own;
    return out;
  }
  /** The clubs whose roster a man (known by id) was on, season by season, from 1980. */
  clubs(id: string): Map<number, Set<string>> {
    const all = this.once('clubs', () => {
      const m = new Map<string, Map<number, Set<string>>>();
      const add = (pid: string, y: number, c: string) => {
        if (!pid || !c) return;
        const mine = m.get(pid) ?? new Map<number, Set<string>>(); m.set(pid, mine);
        mine.set(y, (mine.get(y) ?? new Set()).add(c));
      };
      // A roster also lists men who were cut, or signed for a day to retire: they were not on the team that year.
      for (let y = 1980; y <= this.d.season; y++) for (const rows of this.roster(y).values()) for (const r of rows) {
        if (!/^(RET|UFA|RFA|CUT|TRD|TRC|TRT)$/.test(r.status)) for (const pid of [r.gsis_id, r.pfr_id]) add(pid, y, clubOf(r.team, y));
      }
      for (const y of this.d.seasons) for (const r of this.d.week(y)) add(r.player_id, y, clubOf(r.team, y));
      return m;
    });
    return all.get(id) ?? new Map();
  }
  draft(name: string): Row[] {
    const m = this.once('draft', () => {
      const x = new Map<string, Row[]>();
      for (const r of this.d.rows('draft_picks.csv')) { const k = key(r.pfr_player_name); x.set(k, [...(x.get(k) ?? []), r]); }
      return x;
    });
    return keysOf(name).map((k) => m.get(k)).find(Boolean) ?? [];
  }
  /** Every regular-season row of a man, by his id. */
  career(id: string): Row[] {
    const m = this.once('career', () => {
      const x = new Map<string, Row[]>();
      for (const y of this.d.seasons) for (const r of this.d.reg(y)) x.set(r.player_id, [...(x.get(r.player_id) ?? []), r]);
      return x;
    });
    return m.get(id) ?? [];
  }
  total(id: string, ...cols: string[]) { return this.career(id).reduce((s, r) => s + n(r, ...cols), 0); }
}
