/**
 * The raw nflverse files as the fact checker reads them.
 *
 * On purpose this shares no code with build-nfl-questions.ts: the checker works each answer out again
 * from the raw rows, so a mistake in the builder can't hide by being made twice.
 */
import { stadiumThen } from '../stadium-names';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';

export type Row = Record<string, string>;

/** Franchises: every name a team has gone by, the seasons it did, and every code the files use for it. */
interface Era { city: string; nick: string; from: number; to: number }
interface Club { id: string; codes: string[]; eras: Era[] }
const club = (id: string, codes: string, ...eras: [string, string, number, number][]): Club =>
  ({ id, codes: codes.split(' '), eras: eras.map(([city, nick, from, to]) => ({ city, nick, from, to })) });
const NOW = 9999;
export const CLUBS: Club[] = [
  club('ARI', 'ARI PHO ARZ', ['St. Louis', 'Cardinals', 1960, 1987], ['Phoenix', 'Cardinals', 1988, 1993], ['Arizona', 'Cardinals', 1994, NOW]),
  club('ATL', 'ATL', ['Atlanta', 'Falcons', 1966, NOW]),
  club('BAL', 'BAL BLT', ['Baltimore', 'Ravens', 1996, NOW]),
  club('BUF', 'BUF', ['Buffalo', 'Bills', 1960, NOW]),
  club('CAR', 'CAR', ['Carolina', 'Panthers', 1995, NOW]),
  club('CHI', 'CHI', ['Chicago', 'Bears', 1922, NOW]),
  club('CIN', 'CIN', ['Cincinnati', 'Bengals', 1968, NOW]),
  club('CLE', 'CLE CLV', ['Cleveland', 'Browns', 1946, NOW]),
  club('DAL', 'DAL', ['Dallas', 'Cowboys', 1960, NOW]),
  club('DEN', 'DEN', ['Denver', 'Broncos', 1960, NOW]),
  club('DET', 'DET', ['Detroit', 'Lions', 1934, NOW]),
  club('GB', 'GB GNB', ['Green Bay', 'Packers', 1921, NOW]),
  club('HOU', 'HOU HST', ['Houston', 'Texans', 2002, NOW]),
  club('IND', 'IND', ['Baltimore', 'Colts', 1953, 1983], ['Indianapolis', 'Colts', 1984, NOW]),
  club('JAX', 'JAX JAC', ['Jacksonville', 'Jaguars', 1995, NOW]),
  club('KC', 'KC KAN', ['Kansas City', 'Chiefs', 1963, NOW]),
  club('LV', 'LV LVR OAK RAI', ['Oakland', 'Raiders', 1960, 1981], ['Los Angeles', 'Raiders', 1982, 1994], ['Oakland', 'Raiders', 1995, 2019], ['Las Vegas', 'Raiders', 2020, NOW]),
  club('LAC', 'LAC SD SDG', ['San Diego', 'Chargers', 1961, 2016], ['Los Angeles', 'Chargers', 2017, NOW]),
  club('LA', 'LA LAR RAM STL SL', ['Los Angeles', 'Rams', 1946, 1994], ['St. Louis', 'Rams', 1995, 2015], ['Los Angeles', 'Rams', 2016, NOW]),
  club('MIA', 'MIA', ['Miami', 'Dolphins', 1966, NOW]),
  club('MIN', 'MIN', ['Minnesota', 'Vikings', 1961, NOW]),
  club('NE', 'NE NWE', ['New England', 'Patriots', 1971, NOW]),
  club('NO', 'NO NOR', ['New Orleans', 'Saints', 1967, NOW]),
  club('NYG', 'NYG', ['New York', 'Giants', 1925, NOW]),
  club('NYJ', 'NYJ', ['New York', 'Jets', 1963, NOW]),
  club('PHI', 'PHI', ['Philadelphia', 'Eagles', 1933, NOW]),
  club('PIT', 'PIT', ['Pittsburgh', 'Steelers', 1940, NOW]),
  club('SF', 'SF SFO', ['San Francisco', '49ers', 1946, NOW]),
  club('SEA', 'SEA', ['Seattle', 'Seahawks', 1976, NOW]),
  club('TB', 'TB TAM', ['Tampa Bay', 'Buccaneers', 1976, NOW]),
  club('TEN', 'TEN', ['Houston', 'Oilers', 1960, 1996], ['Tennessee', 'Oilers', 1997, 1998], ['Tennessee', 'Titans', 1999, NOW]),
  club('WAS', 'WAS', ['Washington', 'Redskins', 1937, 2019], ['Washington', 'Football Team', 2020, 2021], ['Washington', 'Commanders', 2022, NOW]),
];
const byId = new Map(CLUBS.map((c) => [c.id, c]));

/** A file's team code to the franchise. Some codes meant another team in another era. */
export function clubOf(code: string, season: number): string {
  if (code === 'BAL' && season < 1984) return 'IND';
  if (code === 'HOU' && season < 1999) return 'TEN';
  if (code === 'STL' && season < 1988) return 'ARI';
  return CLUBS.find((c) => c.codes.includes(code))?.id ?? '';
}
export const eraOf = (id: string, season: number) => byId.get(id)?.eras.find((e) => season >= e.from && season <= e.to);
/** "St. Louis Rams" for LA in 1999. */
export function fullName(id: string, season: number): string {
  const e = eraOf(id, season);
  return e ? `${e.city} ${e.nick}` : '';
}
/** A team as a clue writes it ("the 49ers", "St. Louis Rams", "Washington") to the franchise, if it went by that name that season. */
export function clubNamed(name: string, season: number): string {
  const n = name.replace(/^the /i, '').trim();
  const hits = CLUBS.filter((c) => {
    const e = eraOf(c.id, season);
    return !!e && (n === `${e.city} ${e.nick}` || n === e.nick || (n === 'Washington' && c.id === 'WAS'));
  });
  return hits.length === 1 ? hits[0].id : '';
}
export const ALL_NAMES = [...new Set(CLUBS.flatMap((c) => c.eras.flatMap((e) => [`${e.city} ${e.nick}`, e.nick])))].sort((a, b) => b.length - a.length);

export interface Game {
  id: string; season: number; type: string; week: number; date: string; weekday: string; time: string;
  home: string; away: string; hs: number; as: number; played: boolean; ot: boolean; neutral: boolean;
  temp: number | null; roof: string; stadium: string; stadiumId: string; homeQb: string; awayQb: string; homeCoach: string; awayCoach: string; spread: number;
}

/** Names the files misspell. */
const spell = (name: string) => ({ 'Klint Kubliak': 'Klint Kubiak', 'Jay Rosburg': 'Jerry Rosburg' } as Record<string, string>)[name] ?? name;
/**
 * Who really coached, where the game rows are wrong: each change was looked up on its own
 * (Wikipedia's articles on the coaches and the team seasons, 2026-12-31).
 */
const COACHES: { season: number; club: string; from: string; to: string; name: string }[] = ([
  [2000, 'ARI', '2000-10-23', '2001-02-01', 'Dave McGinnis'], [2000, 'DET', '2000-10-20', '2000-11-05', 'Bobby Ross'], [2000, 'WAS', '2000-09-19', '2000-12-03', 'Norv Turner'],
  [2007, 'ATL', '2007-12-10', '2007-12-10', 'Bobby Petrino'], [2015, 'MIA', '2015-10-05', '2016-02-01', 'Dan Campbell'], [2015, 'TEN', '2015-11-02', '2016-02-01', 'Mike Mularkey'],
  [2016, 'LA', '2016-12-12', '2017-02-01', 'John Fassel'], [2019, 'CAR', '2019-12-02', '2020-02-01', 'Perry Fewell'], [2024, 'NYJ', '2024-10-07', '2025-02-01', 'Jeff Ulbrich'],
  [2024, 'NO', '2024-11-04', '2025-02-01', 'Darren Rizzi'], [2024, 'CHI', '2024-11-29', '2025-02-01', 'Thomas Brown'], [2025, 'TEN', '2025-10-13', '2026-02-01', 'Mike McCoy'], [2025, 'NYG', '2025-11-10', '2026-02-01', 'Mike Kafka'],
] as [number, string, string, string, string][]).map(([season, club, from, to, name]) => ({ season, club, from, to, name }));

export class Data {
  constructor(private dir: string) {}
  private cache = new Map<string, unknown>();
  private once<T>(key: string, make: () => T): T {
    if (!this.cache.has(key)) this.cache.set(key, make());
    return this.cache.get(key) as T;
  }
  has(file: string) { return existsSync(join(this.dir, file)); }
  rows(file: string): Row[] {
    return this.once(file, () => {
      const raw = readFileSync(join(this.dir, file));
      return parse(file.endsWith('.gz') ? gunzipSync(raw) : raw, { columns: true, skip_empty_lines: true, relax_quotes: true, relax_column_count: true }) as Row[];
    });
  }
  /** Only these columns of a file too wide to hold (play-by-play has 370). */
  columns(file: string, want: string[]): Row[] {
    return this.once(`${file}|${want.length}`, () => {
      const raw = readFileSync(join(this.dir, file)); const keep = new Set(want);
      return parse(file.endsWith('.gz') ? gunzipSync(raw) : raw, { columns: (h: string[]) => h.map((x) => (keep.has(x) ? x : false)), skip_empty_lines: true, relax_quotes: true, relax_column_count: true }) as Row[];
    });
  }
  /** Drops a big file once it has been used, so a run stays small. */
  forget(file: string) { this.cache.delete(file); }
  get seasons(): number[] {
    return this.once('seasons', () => readdirSync(this.dir).map((f) => +(f.match(/^stats_player_reg_(\d{4})\.csv$/)?.[1] ?? 0)).filter(Boolean).sort((a, b) => a - b));
  }
  get games(): Game[] {
    return this.once('gameList', () => this.rows('games.csv').map((g) => {
      const season = +g.season;
      const coach = (code: string, listed: string) =>
        COACHES.find((c) => c.season === season && c.club === clubOf(code, season) && g.gameday >= c.from && g.gameday <= c.to)?.name ?? spell(listed);
      return {
        id: g.game_id, season, type: g.game_type, week: +g.week, date: g.gameday, weekday: g.weekday, time: g.gametime,
        home: clubOf(g.home_team, season), away: clubOf(g.away_team, season), hs: +g.home_score, as: +g.away_score,
        played: g.home_score !== '' && g.home_score !== 'NA' && g.away_score !== '', ot: g.overtime === '1', neutral: g.location === 'Neutral',
        temp: g.temp === '' || g.temp === 'NA' ? null : +g.temp, roof: g.roof, stadium: stadiumThen(g.stadium_id, g.stadium, season, g.game_type), stadiumId: g.stadium_id,
        homeQb: this.starter(g.home_qb_id, g.home_qb_name, g.game_id), awayQb: this.starter(g.away_qb_id, g.away_qb_name, g.game_id), homeCoach: coach(g.home_team, g.home_coach), awayCoach: coach(g.away_team, g.away_coach), spread: +g.spread_line,
      };
    }));
  }
  /**
   * A starter under the name most of his games give him: a few rows have it mistyped. Where the name is another
   * quarterback's, the name is right and the id is the backup's (Foles, not Sudfeld, started Week 17 of 2017),
   * except in the two 2019 Panthers games that name Cam Newton, who was out hurt: Kyle Allen started those.
   */
  private starter(id: string, listed: string, game: string): string {
    if (listed === 'Cam Newton' && /^2019_(08|09)_/.test(game)) return 'Kyle Allen';
    const names = this.once('starters', () => {
      const m = new Map<string, Map<string, number>>();
      for (const g of this.rows('games.csv')) for (const [i, x] of [[g.home_qb_id, g.home_qb_name], [g.away_qb_id, g.away_qb_name]]) {
        if (!i || i === 'NA') continue;
        const c = m.get(i) ?? new Map<string, number>(); m.set(i, c.set(x, (c.get(x) ?? 0) + 1));
      }
      return new Map([...m].map(([i, c]) => [i, [...c].sort((a, b) => b[1] - a[1])[0][0]]));
    });
    const usual = names.get(id) ?? listed;
    return usual !== listed && [...names].some(([i, x]) => i !== id && x === listed) ? listed : usual;
  }
  get season() { return Math.max(...this.games.filter((g) => g.played).map((g) => g.season)); }
  reg(season: number): Row[] { return this.rows(`stats_player_reg_${season}.csv`); }
  week(season: number): Row[] { return this.rows(`stats_player_week_${season}.csv`); }
  roster(season: number): Row[] { return this.has(`roster_${season}.csv`) ? this.rows(`roster_${season}.csv`) : []; }
}
export const n = (r: Row, ...keys: string[]) => keys.reduce((s, k) => s + (Number(r[k]) || 0), 0);
/** Names compared without accents, dots, suffixes and case. */
export const key = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
