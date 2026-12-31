/**
 * How hard a clue really is, on one scale for the whole bank:
 *
 *   1  nearly every NFL fan gets it        4  a hard one for the table's expert
 *   2  most regular fans                   5  a deep cut
 *   3  a fan who follows the league closely
 *
 * build-nfl-questions.ts used to cut every column into fifths, so a column of gimmes still had
 * a "hard" fifth (Lambeau Field on a top tile) and a column of deep cuts an "easy" one. Here
 * each clue gets a score from what makes a fact hard for a fan: the kind of question, how
 * famous the answer and the people it names are, how long ago it was, and how exact the answer
 * must be. The score rounds to a level, the same way in every column, so a column that is all
 * hard or all easy says so.
 *
 * The builder fills the fame tables (the "Fame" block of main) and calls grade() from add().
 * The clue's key says which template wrote it; everything else is read from the clue itself,
 * so the column sections of the builder don't have to pass anything along.
 */

export type Group = 'QB' | 'RB' | 'WR' | 'TE' | 'OL' | 'DL' | 'LB' | 'DB' | 'ST' | 'COACH';

interface Person {
  /** 0 a household name ... 3 a deep cut. */
  fame: number;
  group?: Group;
  /** The last season he played or coached. */
  last?: number;
  /** Seasons with each team, by nickname ("Raiders" in Oakland and Las Vegas alike). */
  teams: Map<string, number>;
}

export interface GradeInput {
  /** The column id, "nfl_super_bowl". */
  categoryId: string;
  /** The builder's key for the fact, "sb_2012_qb": its start names the template. */
  key: string;
  clue: string;
  answer: string;
  /** The level the template asked for (used for templates this file doesn't know, and a few that say something with it). */
  base: number;
}

export interface Grade {
  /** The builder's key for the fact. */
  key: string;
  /** About 1.0 (a gimme) to 5.0 and beyond (a deep cut). */
  score: number;
  /** The score as a level, 1 to 5. */
  level: number;
  /** Good enough for a Final Showdown: a big, famous fact that is neither a gimme nor a deep cut. */
  final: boolean;
  /** How the score came about, for scripts/level-report.ts. */
  why: string;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
const letters = (name: string) => name.trim().toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ');
/** One key for "Odell Beckham Jr." and "Odell Beckham", "T.J. Watt" and "TJ Watt". */
export function nameKey(name: string): string {
  const words = name.trim().split(/\s+/);
  while (words.length > 2 && SUFFIX.test(words[words.length - 1])) words.pop();
  return letters(words.join(' '));
}

export const TEAM_NICKNAMES = [
  'Cardinals', 'Falcons', 'Ravens', 'Bills', 'Panthers', 'Bears', 'Bengals', 'Browns', 'Cowboys', 'Broncos', 'Lions',
  'Packers', 'Texans', 'Colts', 'Jaguars', 'Chiefs', 'Raiders', 'Chargers', 'Rams', 'Dolphins', 'Vikings', 'Patriots',
  'Saints', 'Giants', 'Jets', 'Eagles', 'Steelers', '49ers', 'Seahawks', 'Buccaneers', 'Titans', 'Commanders',
  'Redskins', 'Oilers', 'Football Team',
];
const NICK = `(?:${TEAM_NICKNAMES.join('|')})`;

/** One name per franchise: the Oilers are the Titans, Washington's three names are one team. */
export function teamKey(team: string): string {
  const nick = TEAM_NICKNAMES.find((n) => team === n || team.endsWith(` ${n}`)) ?? (team === 'Washington' ? 'Commanders' : '');
  return nick === 'Oilers' ? 'Titans' : nick === 'Redskins' || nick === 'Football Team' ? 'Commanders' : nick;
}

const POSITION_GROUPS: Record<string, Group> = {
  quarterback: 'QB', 'running back': 'RB', fullback: 'RB', receiver: 'WR', 'tight end': 'TE',
  tackle: 'OL', guard: 'OL', center: 'OL', 'offensive lineman': 'OL',
  'defensive end': 'DL', 'defensive tackle': 'DL', 'nose tackle': 'DL', 'defensive lineman': 'DL', 'edge rusher': 'DL',
  linebacker: 'LB', 'defensive back': 'DB', cornerback: 'DB', safety: 'DB',
  kicker: 'ST', punter: 'ST', 'long snapper': 'ST',
};
// Longest first, so "defensive tackle" isn't read as "tackle".
const POSITION = `(${Object.keys(POSITION_GROUPS).sort((a, b) => b.length - a.length).join('|')}|player)`;

// ---------------------------------------------------------------------------
// Fame from career numbers (pure, so tests can check the tiers)
// ---------------------------------------------------------------------------

/** Half a step for every threshold missed: at or past the first is 0, past none is 3. */
const tier = (points: number, steps: number[]) => {
  const at = steps.findIndex((s) => points >= s);
  return at < 0 ? 3 : at * 0.5;
};

/**
 * A drafted player's fame from his honours: Pro Bowls, first-team All-Pros, the Hall of Fame
 * and career value (Pro Football Reference's AV). Honours count for more than a long career,
 * so a 15-year starter with no Pro Bowl isn't a household name. `bonus` is for what the draft
 * data doesn't know (a quarterback's Super Bowl starts); `active` for players still on TV
 * every week.
 */
export function careerFame(o: { proBowls: number; allPro: number; hof: boolean; av: number; group?: Group; bonus?: number; active?: boolean }): number {
  const points = 2 * o.proBowls + 4 * o.allPro + (o.hof ? 12 : 0) + o.av / 20 + (o.bonus ?? 0);
  let fame = tier(points, [30, 20, 13, 8, 5, 3]);
  if (o.active && fame <= 1) fame = Math.max(0, fame - 0.5);
  // Pro Bowls come cheap at fullback and on special teams: a small career is never a big name.
  if (o.av < 30) fame = Math.max(fame, 2);
  else if (o.av < 45) fame = Math.max(fame, 1);
  const legend = points >= 32;
  // Linemen are known to far fewer fans than their honours suggest, defenders to somewhat fewer.
  if (o.group === 'OL') fame = legend ? 1 : Math.max(1.5, fame + 1.5);
  else if (o.group === 'DL' || o.group === 'LB' || o.group === 'DB') fame = legend ? 0.5 : fame + 0.5;
  else if (o.group === 'ST') fame += 1;
  return Math.min(3, fame);
}

/** A quarterback's fame from his starts and Super Bowl starts alone (the data has no honours for undrafted players). */
export function starterFame(starts: number, superBowls: number): number {
  const fame = starts >= 150 ? 1 : starts >= 100 ? 1.5 : starts >= 60 ? 2 : starts >= 30 ? 2.5 : 3;
  return Math.max(0, fame - Math.min(1, superBowls * 0.5));
}

/** Runners and receivers by career fantasy points (PPR, 1999 on), which follow the box score a fan remembers. */
export const fantasyFame = (points: number) => tier(points, [4200, 3000, 2000, 1300, 800, 400]);

/** Defenders by career sacks, interceptions and forced fumbles (1999 on); nobody is a household name on these alone. */
export const defenseFame = (points: number) => Math.min(3, 1 + tier(points, [500, 320, 200, 110, 50]));

/** A head coach by seasons on a sideline and Super Bowls reached (1999 on). */
export function coachFame(o: { seasons: number; rings: number; superBowlLosses: number; active: boolean }): number {
  return tier(o.seasons + 6 * o.rings + 3 * o.superBowlLosses + (o.active ? 2 : 0), [20, 13, 8, 5, 3, 1]);
}

/**
 * How well known this season's form makes a player, by his rank at his position (0 is the
 * best): the league's top passers, runners and receivers are on every fan's mind.
 */
export function formFame(group: Group | undefined, rank: number): number {
  const steps: Partial<Record<Group, number[]>> = { QB: [5, 10, 20, 32], RB: [3, 8, 16, 30, 50], WR: [3, 10, 24, 45, 70], TE: [0, 2, 6, 14, 28] };
  const at = (group && steps[group] ? steps[group]! : []).findIndex((n) => rank < n);
  return at < 0 ? 3 : [0.25, 0.5, 1, 1.5, 2][at];
}

/**
 * People the numbers get wrong, by more than half a step: careers that began before the data
 * does (it has coaches and starts from 1999, drafts from 1980), undrafted stars, and names far
 * bigger than their honours. Only people whose playing or coaching days are over or nearly so,
 * so this list can't go stale.
 */
export const FAME_BY_HAND: Record<string, number> = {
  // Coaches whose big years came before 1999.
  'Bill Parcells': 0, 'Jimmy Johnson': 0, 'Mike Ditka': 0, 'Joe Gibbs': 0, 'Mike Holmgren': 0.5, 'Mike Shanahan': 0,
  'Bill Cowher': 0, 'Dick Vermeil': 0.5, 'Marty Schottenheimer': 0.5, 'Dan Reeves': 1, 'Dennis Green': 1, 'George Seifert': 1,
  'Jim Mora': 1, 'John Fox': 0.5, 'Rex Ryan': 0.5, 'Jim Harbaugh': 0, 'Tony Dungy': 0, 'Jon Gruden': 0, 'Don Shula': 0, 'Tom Landry': 0,
  'Bill Walsh': 0, 'Chuck Noll': 0.5, 'Marv Levy': 0.5, 'Jeff Fisher': 0.5,
  // Quarterbacks: undrafted or pre-1980 stars, and names bigger than their numbers.
  'Joe Montana': 0, 'Steve Young': 0, 'Warren Moon': 0.5, 'Terry Bradshaw': 0, 'Kurt Warner': 0, 'Tony Romo': 0,
  'Michael Vick': 0, 'Donovan McNabb': 0, 'Cam Newton': 0, 'Andrew Luck': 0.5, 'Nick Foles': 0.5, 'Tim Tebow': 0.5,
  'Steve McNair': 0.5, 'Colin Kaepernick': 1, 'Robert Griffin': 1, 'Mark Sanchez': 1, 'Johnny Manziel': 1,
  'JaMarcus Russell': 1, 'Ryan Leaf': 1, 'Vince Young': 1, 'Doug Flutie': 0.5, 'Trent Dilfer': 1, 'Jeff Garcia': 1,
  // Defenders everyone knows (the numbers alone stop half a step short of that).
  'Lawrence Taylor': 0, 'Reggie White': 0, 'Deion Sanders': 0, 'Ray Lewis': 0, 'Ed Reed': 0, 'Troy Polamalu': 0,
  'Aaron Donald': 0, 'Von Miller': 0, 'Myles Garrett': 0, 'T.J. Watt': 0, 'Charles Woodson': 0, 'Michael Strahan': 0,
  'Brian Urlacher': 0, 'Darrelle Revis': 0, 'Warren Sapp': 0,
  // Others.
  'Walter Payton': 0, 'Bo Jackson': 0.5, 'J.J. Watt': 0, 'Jason Kelce': 0.5, 'Marshawn Lynch': 0, 'Hines Ward': 0.5,
  'John Randle': 1, 'Willie Parker': 1.5, 'Wayne Chrebet': 1.5,
  'Terrell Davis': 0, 'James Harrison': 0.5, 'Antonio Brown': 0, 'Julian Edelman': 0.5, 'Wes Welker': 0.5, 'Victor Cruz': 1,
  'Adam Vinatieri': 0.5, 'Antonio Gates': 0.5, 'Malcolm Butler': 1, 'Priest Holmes': 0.5, 'Arian Foster': 1, 'Rod Smith': 1,
};

// ---------------------------------------------------------------------------
// Stadiums (There's No Place Like Home): 0 everyone knows it ... 3 renamed last year
// ---------------------------------------------------------------------------

const STADIUM_FAME: [RegExp, number][] = [
  [/Lambeau|Arrowhead|Soldier|Mile High|Superdome|AT&T|Gillette/, 0],
  [/Lincoln Financial|Allegiant|SoFi|MetLife|Levi's|Hard Rock|Lucas Oil|U\.S\. Bank|Ford Field|Raymond James|Mercedes-Benz/, 0.5],
  [/M&T Bank|NRG|Reliant|State Farm|Bank of America/, 1],
  [/Lumen|Highmark|Nissan/, 1.5],
  [/Acrisure/, 2],
  [/Paycor|EverBank/, 2.5],
];
/** A stadium nobody has listed is a new name: treat it as hard until someone rates it. */
export const stadiumFame = (name: string) => STADIUM_FAME.find(([re]) => re.test(name))?.[1] ?? 3;

// ---------------------------------------------------------------------------
// The grader
// ---------------------------------------------------------------------------

const clampLevel = (score: number) => Math.max(1, Math.min(5, Math.round(score)));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The easiest a Final may be: a regular fan has to think about it. */
const FINAL_FROM = 2.1;
/** How much a fame step adds to a "name him" clue. */
const FAME_STEP = 0.95;
/** The fame of someone the tables have never heard of. */
const UNKNOWN = 2.7;
/** How much faster a lesser name fades with the years: stars stay known, role players are forgotten. */
const FADE: Record<Group, number> = { QB: 0.6, RB: 0.9, WR: 0.9, TE: 0.9, COACH: 0.8, DL: 1, LB: 1, DB: 1, OL: 1, ST: 1 };

/** How firmly a fan ties a person to a team: his main team, a real stint, a short stop, or no data. */
type Tie = 'main' | 'stint' | 'short' | 'unknown';
/** How much of a name's help survives when the team isn't the one he is known for. */
const TIE_HELP: Record<Tie, number> = { main: 1, stint: 0.7, short: 0.45, unknown: 0.6 };
/** How much harder "this Jets quarterback" is when fans know him as a Packer. */
const TIE_AWAY: Record<Tie, number> = { main: 0, stint: 0.35, short: 0.8, unknown: 0 };

type Shape = 'who' | 'team' | 'other';
type Hint = { group?: Group; team?: string };
type Named = { name: string; at: number; person: Person };

interface Template {
  re: RegExp;
  name: string;
  /** Finals: only templates about big games, famous seasons and famous careers. */
  final?: boolean;
  grade: (c: Ctx) => number;
}

interface Ctx {
  in: GradeInput;
  /** Notes for the report. */
  notes: string[];
  /** The fame the Final rule goes by: the answer's, or the best-known person or event of a team clue. */
  subject: number;
  shape: Shape;
}

export class Grader {
  /** Everyone by name, the best known first: "Adrian Peterson" is two running backs. */
  private people = new Map<string, Person[]>();
  /** The season being played, the last finished one, and the latest full week. */
  now = { season: new Date().getFullYear(), lastComplete: new Date().getFullYear() - 1, week: 0 };

  // ---- Filling the tables ----

  /**
   * Adds someone under every way his name is written. Add the best known first: when two
   * people share a name, the first one added is who a clue means unless its team or position
   * says otherwise. A son keeps his "Jr.", so he isn't taken for his famous father.
   */
  define(names: Iterable<string>, o: { fame: number; group?: Group; last?: number; teams?: Map<string, number> }): void {
    const person: Person = { fame: Math.max(0, Math.min(3, o.fame)), group: o.group, last: o.last, teams: new Map() };
    for (const [team, seasons] of o.teams ?? []) if (teamKey(team) && seasons > 0) person.teams.set(teamKey(team), seasons);
    const keys = new Set<string>();
    for (const name of names) if (nameKey(name).includes(' ')) keys.add(letters(name)).add(nameKey(name));
    for (const key of keys) this.people.set(key, [...(this.people.get(key) ?? []), person]);
  }

  /**
   * A head coach. A famous player who went on to coach is still a famous man, so his name as
   * a player counts for the coach too; the coach then goes ahead of a lesser-known namesake.
   */
  defineCoach(name: string, o: { fame: number; last?: number; teams?: Map<string, number> }): void {
    const player = this.candidates(name)?.[0];
    this.define([name], { ...o, fame: Math.min(o.fame, (player?.fame ?? 3) + 0.5), group: 'COACH' });
    for (const key of new Set([letters(name), nameKey(name)])) this.people.get(key)?.sort((a, b) => a.fame - b.fame);
  }

  /** Sets how well known someone is, over whatever the numbers said (adding him when the data never met him). */
  setFame(name: string, fame: number): void {
    const known = this.candidates(name);
    if (known) known[0].fame = fame;
    else this.define([name], { fame });
  }

  /** The hand-set names go in last. */
  applyHandFame(): void {
    for (const [name, fame] of Object.entries(FAME_BY_HAND)) this.setFame(name, fame);
  }

  /** Everyone in the tables, for scripts/level-report.ts. */
  table(): { name: string; fame: number; group?: Group; last?: number; teams: Record<string, number> }[] {
    const out = new Map<Person, { name: string; fame: number; group?: Group; last?: number; teams: Record<string, number> }>();
    for (const [name, list] of this.people) for (const p of list) if (!out.has(p)) out.set(p, { name, fame: p.fame, group: p.group, last: p.last, teams: Object.fromEntries(p.teams) });
    return [...out.values()];
  }

  // ---- Reading them ----

  private candidates(name: string): Person[] | undefined {
    return this.people.get(letters(name)) ?? this.people.get(nameKey(name));
  }

  /** The person a name means; with namesakes, the one who fits the team and position the clue gives. */
  find(name: string, hint: Hint = {}): Person | undefined {
    const all = this.candidates(name);
    if (!all || all.length === 1) return all?.[0];
    const team = hint.team ? teamKey(hint.team) : '';
    const fit = (p: Person) => (team && p.teams.has(team) ? 2 : 0) + (hint.group && p.group === hint.group ? 1 : 0);
    return all.reduce((best, p) => (fit(p) > fit(best) ? p : best));
  }
  fameOf(name: string, hint: Hint = {}): number | undefined {
    return this.find(name, hint)?.fame;
  }

  /** Everyone the tables know who is named in a text, in the order they appear. */
  namesIn(text: string, hint: Hint = {}): Named[] {
    const out: Named[] = [];
    for (const m of text.matchAll(/[A-Z][A-Za-z.'\-]+(?: [A-Z][A-Za-z.'\-]+){1,3}/g)) {
      const words = m[0].split(' ');
      let at = m.index!;
      for (let i = 0; i < words.length; i++) {
        // Longest stretch first, so "Kenneth Walker III" isn't cut short.
        let used = 1;
        for (let j = Math.min(words.length, i + 4); j >= i + 2; j--) {
          let name = words.slice(i, j).join(' ').replace(/'s$/, '');
          if (!/ (Jr|Sr)\.$/.test(name)) name = name.replace(/\.$/, '');
          // "defensive end Alex Smith" is not the quarterback.
          const said = text.slice(Math.max(0, at - 20), at).match(new RegExp(`${POSITION} $`, 'i'));
          const person = this.find(name, said && POSITION_GROUPS[said[1].toLowerCase()] ? { ...hint, group: POSITION_GROUPS[said[1].toLowerCase()] } : hint);
          if (!person) continue;
          out.push({ name, at, person });
          used = j - i;
          break;
        }
        at += words.slice(i, i + used).join(' ').length + 1;
        i += used - 1;
      }
    }
    return out;
  }

  /** How firmly a fan ties a person to a team. This season, everyone knows where a player is once he has been there a year. */
  tie(p: Person | undefined, team: string, current = false): Tie {
    const key = teamKey(team);
    if (!p || !p.teams.size || !key) return 'unknown';
    const own = p.teams.get(key) ?? 0;
    if (own > 0 && own >= Math.max(...p.teams.values())) return 'main';
    if (current) return own >= 2 ? 'main' : 'stint';
    return own >= 3 ? 'stint' : 'short';
  }

  /** 0 for the last few seasons, 1 a generation back (25 years), up to 1.5 for the early 1980s. */
  age(year: number): number {
    const years = this.now.season - year;
    return years <= 3 ? 0 : years <= 25 ? (years - 3) / 22 : 1 + Math.min(0.5, (years - 25) / 30);
  }

  // ---- The two common shapes ----

  /**
   * "Name him": the answer is a player or coach, and the clue says where and when. A household
   * name is easy whatever the year; a role player from 2003 is a deep cut.
   */
  private who(c: Ctx, o: { base: number; year?: number; team?: string; group?: Group; current?: boolean; ageWeight?: number; maxFame?: number; star?: number }): number {
    const said = o.group ?? this.groupIn(c.in.clue);
    const p = this.find(c.in.answer, { group: said, team: o.team });
    const fame = Math.min(p?.fame ?? UNKNOWN, o.maxFame ?? 3);
    const year = o.year ?? p?.last ?? this.now.season;
    const group = p?.group ?? said ?? 'RB';
    // Quarterbacks are remembered longest; everyone fades faster the less famous he was.
    const aged = this.age(year) * ((group === 'QB' ? 0.2 : 0.4) + FADE[group] * fame) * (o.ageWeight ?? 1);
    // "This Broncos quarterback" for Peyton Manning: a second team is a small trap for a star, a big one for a journeyman.
    const away = o.team ? TIE_AWAY[this.tie(p, o.team, o.current)] * Math.min(1, 0.7 + 0.3 * fame) : 0;
    // Today's biggest stars are gimmes even from a college and a draft slot.
    const star = o.star && fame < 0.5 && (p?.last ?? 0) >= this.now.lastComplete ? o.star : 0;
    c.subject = fame;
    c.shape = 'who';
    c.notes.push(`base ${round2(o.base)}`, `fame ${fame}${p ? '' : '?'} +${round2(FAME_STEP * fame)}`, `age(${year}) +${round2(aged)}`, ...(away ? [`not his main team +${round2(away)}`] : []), ...(star ? [`a star right now -${star}`] : []));
    return o.base + FAME_STEP * fame + aged + away - star;
  }

  /**
   * "Name this team": how hard it is with nobody named (`base`, plus the years), less what the
   * people named on the team's side give away. Tom Brady gives away the Patriots whatever the
   * year; Patrick Ramsey gives away nothing.
   */
  private team(c: Ctx, o: { base: number; year?: number; help: number; ageWeight?: number; helpers?: Named[]; event?: number; current?: boolean }): number {
    // Only famous names help: half as famous is far less than half the help.
    const helpers = (o.helpers ?? this.helpers(c.in.clue, c.in.answer)).map((h) => ({ ...h, tie: this.tie(h.person, c.in.answer, o.current) })).map((h) => ({ ...h, worth: ((3 - h.person.fame) ** 2 / 3) * TIE_HELP[h.tie] }));
    helpers.sort((a, b) => b.worth - a.worth);
    // The best-known name does most of the work; a second and third add a little.
    const worth = helpers.reduce((sum, h, i) => sum + h.worth * (i === 0 ? 1 : 0.25), 0);
    const year = o.year ?? helpers[0]?.person.last ?? this.now.season;
    // Nobody has to remember 2005 to place Brett Favre.
    const aged = this.age(year) * (o.ageWeight ?? 1) * (1 - 0.7 * Math.min(1, (helpers[0]?.worth ?? 0) / 3));
    // A clue about a season or a game is as big as that season or game, not as the quarterback it names.
    c.subject = o.event ?? (helpers.length ? helpers[0].person.fame : 3);
    c.shape = 'team';
    c.notes.push(`base ${round2(o.base)}`, helpers.length ? `${helpers.map((h) => `${h.name} (fame ${h.person.fame}, ${h.tie})`).join(', ')} -${round2(o.help * worth)}` : 'nobody named', `age(${year}) +${round2(aged)}`);
    return Math.max(0.7, o.base + aged - o.help * worth);
  }

  /** The people a team clue names on the answer's side: not "knocking off Patrick Mahomes and the Chiefs". */
  private helpers(clue: string, team: string): Named[] {
    const out: Named[] = [];
    for (const n of this.namesIn(clue, { team })) {
      const before = clue.slice(Math.max(0, n.at - 24), n.at);
      const after = clue.slice(n.at + n.name.length, n.at + n.name.length + 30);
      const rival = new RegExp(`^ and the ${NICK}\\b`).test(after) || /(?:knocking off|blanking|picked off|fumble by|miserable for|jumped an?|over the \w+ and) $/.test(before);
      if (!rival && !out.some((x) => x.person === n.person)) out.push(n);
    }
    return out;
  }

  /** Is this somebody other teams took: "Eli Manning and Philip Rivers were off the board", "With Joey Bosa still on the board"? */
  private takenElsewhere(clue: string, n: Named): boolean {
    return /^(?: and [A-Z][\w.' -]+?)? (?:was|were) off the board|^ still on the board/.test(clue.slice(n.at + n.name.length));
  }

  /** "Which team did he ...": every name in the clue is the subject, apart from players other teams drafted. */
  private playerTeam(c: Ctx, o: { base: number; help: number; year?: number; ageWeight?: number; current?: boolean; group?: Group }): number {
    return this.team(c, { ...o, helpers: this.namesIn(c.in.clue, { team: c.in.answer, group: o.group }).filter((n) => !this.takenElsewhere(c.in.clue, n)) });
  }

  /** A clue whose answer is neither a person nor a team: the note says what. */
  private other(c: Ctx, score: number, note: string): number {
    c.shape = 'other';
    c.notes.push(note);
    return score;
  }

  // ---- What the clue says ----

  /** The last year a clue mentions. */
  private yearIn(c: Ctx): number | undefined {
    const years = [...c.in.clue.matchAll(/\b((?:19|20)\d\d)\b/g)].map((m) => Number(m[1]));
    return years.length ? Math.max(...years) : undefined;
  }

  /** The season a fact belongs to: the key's when it has one ("sb_2012_qb", "hero_2013_19_NO_SEA_..."), else the last year in the clue. */
  private yearOf(c: Ctx): number {
    const inKey = c.in.key.match(/(?:^|_)((?:19|20)\d\d)(?=_|$)/);
    return inKey ? Number(inKey[1]) : this.yearIn(c) ?? this.now.season;
  }

  /** The team the answer played for, as the clue tells it: "this Colts receiver", "the 2020 Tennessee Titans", "his Patriots". */
  private teamIn(clue: string): string {
    const m =
      clue.match(new RegExp(`\\b[Tt]his (${NICK}) ${POSITION}\\b`)) ||
      clue.match(new RegExp(`\\b(?:19|20)\\d\\d (?:[A-Z][A-Za-z.]+ ){0,3}?(${NICK})\\b`)) ||
      clue.match(new RegExp(`\\b(?:his|[Tt]he|of the|for the) (?:[A-Z][A-Za-z.]+ ){0,3}?(${NICK})\\b`));
    return m ? m[1] : '';
  }

  /** What the clue calls the answer: "this Packers linebacker" is a linebacker. */
  private groupIn(clue: string): Group | undefined {
    const m = clue.match(new RegExp(`\\b[Tt]his (?:[A-Z0-9][\\w.&'\\-]* ){0,4}?${POSITION}\\b`)) || clue.match(new RegExp(`\\b${POSITION}\\b`));
    return m ? POSITION_GROUPS[m[1]] : undefined;
  }

  /** How memorable a season's record is by itself: 2 for 16-0 and 0-16, 1 for 15-1 and 1-15, else 0. */
  private recordFame(text: string): number {
    for (const m of text.matchAll(/\b(\d{1,2})-(\d{1,2})(?:-\d)?\b/g)) {
      const w = Number(m[1]), l = Number(m[2]);
      if (w + l < 14 || w + l > 17) continue;
      if (w === 0 || l === 0) return 2;
      if (w >= 15 || w <= 1) return 1;
    }
    return 0;
  }

  /** For Finals, how big a team's season was: 0 for 16-0 or 0-16, 1 for 15-1 or a trip to the Super Bowl, else 2. */
  private seasonFame(clue: string): number {
    return Math.max(0, 2 - this.recordFame(clue) - (this.stage(clue) === 2 ? 1 : 0));
  }

  /** A playoff game is remembered better than a Week 7 one, a Super Bowl best of all. */
  private stage(clue: string): number {
    return /Super Bowl/.test(clue) && !/short of the Super Bowl/.test(clue) ? 2 : /short of the Super Bowl|Championship Game|Divisional round|Wild Card round/.test(clue) ? 1 : 0;
  }

  /** The best-known person a clue names (someone unknown when it names nobody the tables know). */
  private named(c: Ctx): Person {
    const names = this.namesIn(c.in.clue);
    return names.length ? names.reduce((a, b) => (b.person.fame < a.person.fame ? b : a)).person : { fame: UNKNOWN, teams: new Map() };
  }

  /** For Finals: a regular-season comeback or a plain 13-3 isn't big enough, whoever led it. Adds nothing to the score. */
  private onlyBig(c: Ctx, big: boolean): number {
    if (!big) c.subject = 3;
    return 0;
  }

  private weeksAgo(c: Ctx): number {
    const m = c.in.clue.match(/\bWeek (\d+)\b/);
    return m && this.now.week ? Math.max(0, this.now.week - Number(m[1])) : 0;
  }

  /** A quarterback is the easiest name on a team to come up with, a kicker or a defender the hardest. */
  private byPosition(c: Ctx, qb: number, skill: number, rest = skill): number {
    const g = this.groupIn(c.in.clue);
    return g === 'QB' ? qb : !g || g === 'RB' || g === 'WR' || g === 'TE' ? skill : rest;
  }

  /** When a coach's time with a team ended: "from 2006 to 2013", "through 2003", or still going. */
  private stintEnd(c: Ctx): number {
    const m = c.in.clue.match(/\b(?:to|through|last of them in) ((?:19|20)\d\d)\b/);
    if (m) return Number(m[1]);
    const start = c.in.clue.match(/starting in ((?:19|20)\d\d)/), years = c.in.clue.match(/(\d+) seasons/);
    if (start && years) return Math.min(this.now.season, Number(start[1]) + Number(years[1]) - 1);
    return /\bsince\b|still the head coach/.test(c.in.clue) ? this.now.season : this.yearOf(c);
  }

  // ---- Templates that need more than the two shapes ----

  /** This season's head coaches: how long he has had this job matters as much as who he is. */
  private coachNow(c: Ctx, base: number): number {
    const asked = c.in.key.startsWith('coach_');
    const team = asked ? this.teamIn(c.in.clue) : c.in.answer;
    const coach = asked ? this.find(c.in.answer, { group: 'COACH', team }) : this.namesIn(c.in.clue, { group: 'COACH', team })[0]?.person;
    const here = coach?.teams.get(teamKey(team)) ?? 1;
    const fame = coach?.fame ?? UNKNOWN;
    const settled = here >= 8 ? 0 : here >= 4 ? 0.4 : here >= 2 ? 0.9 : 2;
    c.subject = fame;
    c.shape = asked ? 'who' : 'team';
    c.notes.push(`base ${base}`, `fame ${fame} +${round2(0.35 * fame)}`, `${here} season(s) here +${settled}`);
    return base + 0.35 * fame + settled;
  }

  /** Colleges: fans know where the biggest stars and the quarterbacks played, and not much else. */
  private college(c: Ctx): number {
    const p = this.named(c);
    const group = p.group ?? 'RB';
    const aged = this.age(p.last ?? this.now.season) * ((group === 'QB' ? 0.2 : 0.4) + FADE[group] * p.fame);
    const spot = group === 'QB' ? -0.4 : group === 'OL' || group === 'ST' ? 0.8 : group === 'DL' || group === 'LB' || group === 'DB' ? 0.5 : 0;
    c.shape = 'other';
    c.subject = p.fame;
    c.notes.push('base 2.3', `fame ${p.fame} +${round2(1.1 * p.fame)}`, `age(${p.last ?? '?'}) +${round2(aged)}`, ...(spot ? [`${group} ${spot > 0 ? '+' : ''}${spot}`] : []));
    return 2.3 + 1.1 * p.fame + aged + spot;
  }

  /**
   * A college clue that says what the school's teams are called: a Buckeye can only be from Ohio State,
   * a Tiger from half a dozen places. The template's level says which kind of name it is (1 or 2).
   */
  private mascot(c: Ctx): number {
    const p = this.named(c);
    c.shape = 'other';
    c.subject = p.fame;
    c.notes.push(`base ${c.in.base === 1 ? 1.1 : 1.6}`, `fame ${p.fame} +${round2(0.5 * p.fame)}`);
    return (c.in.base === 1 ? 1.1 : 1.6) + 0.5 * p.fame;
  }

  /** Three names with one thing in common: knowing one star well is most of the way there. */
  private trio(c: Ctx, base: number, step: number): number {
    const people = this.namesIn(c.in.clue).map((n) => n.person).sort((a, b) => a.fame - b.fame);
    const fames = [0, 1, 2].map((i) => people[i]?.fame ?? UNKNOWN);
    const mixed = fames[0] * 0.6 + fames[1] * 0.25 + fames[2] * 0.15;
    const last = Math.max(0, ...people.map((p) => p.last ?? 0)) || this.now.season;
    const aged = this.age(last) * 0.5;
    c.shape = 'other';
    c.subject = fames[0];
    c.notes.push(`base ${base}`, `fames ${fames.join('/')} +${round2(step * mixed)}`, `age(${last}) +${round2(aged)}`);
    return base + step * mixed + aged;
  }

  /** Win totals: 16-0 and 0-16 everyone knows; "9" for a 9-7 team nobody does. */
  private wins(c: Ctx): number {
    const year = this.yearOf(c), games = year >= 2021 ? 17 : 16, won = Number(c.in.answer);
    const known = [0, 0.6, 2][this.recordFame(`${won}-${games - won}`)];
    return this.other(c, 3.4 + this.age(year) * 0.8 - known, `a number${known ? `, a famous one -${known}` : ''}`);
  }

  // ---- The templates, by the start of the builder's key ----

  private templates: Template[] = [
    // Deep cuts for columns that otherwise run out of level-5 clues.
    { re: /^deep_conqb_/, name: 'losing quarterback of a conference final', grade: (c) => this.who(c, { base: 2.0, year: this.yearOf(c), group: 'QB', ageWeight: 1.5 }) },
    { re: /^deep_concoach_/, name: 'losing coach of a conference final', grade: (c) => this.who(c, { base: 2.0, year: this.yearOf(c), group: 'COACH', ageWeight: 1.5 }) },
    { re: /^deep_conscore_/, name: 'conference final score', grade: (c) => this.other(c, 4.6 + this.age(this.yearOf(c)) * 0.5, 'an exact score') },
    { re: /^deep_coachnow_/, name: 'current coach of one game', grade: (c) => this.other(c, 3.6 + 0.4 * (this.fameOf(c.in.answer, { group: 'COACH' }) ?? UNKNOWN), 'one game, without his team named') },
    { re: /^deep_coach_/, name: 'current coach in an older game', grade: (c) => this.other(c, 3.8 + 0.45 * (this.fameOf(c.in.answer, { group: 'COACH' }) ?? UNKNOWN) + 0.7 * this.age(Number(c.in.clue.match(/of ((?:19|20)\d\d), he coached/)?.[1] ?? this.now.season)), 'an older game, without his team named') },
    { re: /^deep_stadium_/, name: 'former home stadium', grade: (c) => this.other(c, 4.2 + 0.25 * stadiumFame(c.in.answer) + 0.3 * this.age(this.yearOf(c)), 'a stadium or a name the team no longer uses') },
    { re: /^deep_star_/, name: 'current player unnamed', grade: (c) => this.who(c, { base: 2.9, year: this.now.season, current: true }) },
    { re: /^deep_draftpick_/, name: 'recent draft pick, by slot', grade: (c) => this.who(c, { base: 2.7, year: this.yearOf(c) }) },
    { re: /^deep_draft_/, name: 'drafted by, lesser-known player', grade: (c) => this.playerTeam(c, { base: 4.4, help: 1.1, year: this.yearOf(c), ageWeight: 0.7 }) },
    { re: /^deep_college_/, name: 'college of a lesser-known Pro Bowler', grade: (c) => this.college(c) },
    { re: /^deep_who_/, name: 'Who Am I?, lesser-known Pro Bowler', grade: (c) => this.who(c, { base: this.byPosition(c, 1.35, 1.7), star: 0.3 }) },
    { re: /^deep_divqb_/, name: "division champion's quarterback", grade: (c) => this.who(c, { base: 1.9, year: this.yearOf(c), group: 'QB', ageWeight: 1.5 }) },
    { re: /^deep_fantasy_/, name: 'third-best fantasy season', grade: (c) => this.who(c, { base: 2.0, year: this.yearOf(c) }) },
    { re: /^deep_cold_/, name: 'losing quarterback in the cold', grade: (c) => this.who(c, { base: 1.9, year: this.yearOf(c), group: 'QB', ageWeight: 1.3 }) },

    // Super Bowls. Every fan knows the last few; the numerals blur after that.
    { re: /^sb_\d+_winner$/, name: 'Super Bowl winner', final: true, grade: (c) => this.team(c, { base: 1.4, year: this.yearOf(c), help: 0.45, ageWeight: 1.6, event: 0 }) },
    { re: /^sb_\d+_loser$/, name: 'Super Bowl loser', final: true, grade: (c) => this.team(c, { base: 2.1, year: this.yearOf(c), help: 0.45, ageWeight: 1.6, event: 0 }) },
    { re: /^sb_\d+_qb$/, name: 'Super Bowl quarterback', final: true, grade: (c) => this.who(c, { base: 1, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) },
    { re: /^sbloser_\d+_qb$/, name: 'losing Super Bowl quarterback', final: true, grade: (c) => this.who(c, { base: 1.4, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) },
    { re: /^sbtop_/, name: 'leading rusher or receiver of a Super Bowl', final: true, grade: (c) => this.who(c, { base: this.byPosition(c, 1.6, 1.8), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^sb_\d+_coach$/, name: 'Super Bowl coach', final: true, grade: (c) => this.who(c, { base: 1.2, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'COACH' }) },
    { re: /^sb_\d+_venue$/, name: 'Super Bowl stadium', grade: (c) => this.other(c, 3.8 + this.age(this.yearOf(c)) * 0.9, 'a stadium, by the name it had then') },
    { re: /^sb_\d+_score$/, name: 'Super Bowl score', grade: (c) => this.other(c, 4.4 + this.age(this.yearOf(c)) * 0.5, 'an exact score') },

    // Conference title games.
    { re: /^con_\d+_\w+_w$/, name: 'conference champion', grade: (c) => this.team(c, { base: 1.9, year: this.yearOf(c), help: 0.45, ageWeight: 1.5, event: 0.5 }) },
    { re: /^con_\d+_\w+_l$/, name: 'conference title loser', grade: (c) => this.team(c, { base: 2.3, year: this.yearOf(c), help: 0.45, ageWeight: 1.5, helpers: [], event: 0.5 }) },

    // Feast or Famine. 16-0 and 0-16 are famous by themselves.
    { re: /^best_\d+$/, name: 'best record', final: true, grade: (c) => this.team(c, { base: 2.6, year: this.yearOf(c), help: 0.5, event: this.seasonFame(c.in.clue) }) - this.recordFame(c.in.clue) * 0.6 },
    { re: /^worst_\d+$/, name: 'worst record', final: true, grade: (c) => this.team(c, { base: 3, year: this.yearOf(c), help: 0.5, event: this.seasonFame(c.in.clue) }) - this.recordFame(c.in.clue) * 0.75 },
    { re: /^ffteam_/, name: 'great or awful season', final: true, grade: (c) => this.team(c, { base: 3.2, year: this.yearOf(c), help: 0.65, event: this.seasonFame(c.in.clue) }) - this.recordFame(c.in.clue) * 0.5 },
    { re: /^ffcoach_/, name: 'coach of a great or awful season', final: true, grade: (c) => this.who(c, { base: 1.5, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'COACH' }) - this.recordFame(c.in.clue) * 0.5 + this.onlyBig(c, this.seasonFame(c.in.clue) <= 1) },
    { re: /^wins_/, name: 'win total', grade: (c) => this.wins(c) },

    // The Season So Far: this year's facts are fresh, so only fame matters.
    { re: /^best_\d+_now_/, name: 'best record so far', grade: (c) => this.team(c, { base: 1.6, help: 0.4, year: this.now.season, current: true }) },
    { re: /^worst_\d+_now_/, name: 'worst record so far', grade: (c) => this.team(c, { base: 2, help: 0.4, year: this.now.season, current: true }) },
    { re: /^lead_\d+_\w+_now_/, name: 'league leader so far', grade: (c) => this.who(c, { base: 1, team: this.teamIn(c.in.clue), year: this.now.season, current: true }) },
    { re: /^teamlead_/, name: "a team's leader so far", grade: (c) => this.who(c, { base: this.byPosition(c, 1, 1.3, 1.6) + 0.25 * (this.fameOf(c.in.answer) ?? UNKNOWN), team: this.teamIn(c.in.clue), year: this.now.season, current: true }) },

    // Under Center and the stat leaders: "who was the Vikings' quarterback in 2004?"
    { re: /^qbrelief_/, name: 'playoff backup', grade: (c) => this.who(c, { base: 1.4, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) },
    { re: /^qb_\d+_/, name: 'playoff quarterback', grade: (c) => this.who(c, { base: 1.1, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) },
    { re: /^lead_\d+_/, name: 'stat leader', final: true, grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.3) + (/_yards$/.test(c.in.key) ? 0 : 0.2), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },

    // Air It Out, the ones who didn't win the title: second place, the most interceptions, the most sacks taken.
    { re: /^second_\d+_/, name: 'second in the league', grade: (c) => this.who(c, { base: this.byPosition(c, 1.6, 1.8), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^catch(TE|RB)_/, name: "a position's best receiver", grade: (c) => this.who(c, { base: /^catchTE/.test(c.in.key) ? 1.3 : 1.7, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^(intlead|sacked)_\d+$/, name: 'most interceptions thrown or sacks taken', grade: (c) => this.who(c, { base: 1.8, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) },

    // Lately in the NFL: last week is fresh, two weeks back a little less so.
    { re: /^wkteam_/, name: "this week's team story", grade: (c) => this.team(c, { base: 2.2, help: 0.5, year: this.now.season, current: true }) + this.weeksAgo(c) * 0.15 },
    { re: /^wk(play)?_/, name: "this week's player story", grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.4, 1.6), team: this.teamIn(c.in.clue), year: this.now.season, current: true }) + this.weeksAgo(c) * 0.15 },

    // Sideline Bosses: a coach who has been there for years is easy, this year's hire is not.
    { re: /^coach_/, name: 'head coach now', grade: (c) => this.coachNow(c, 1) },
    { re: /^coachteam_/, name: "head coach's team now", grade: (c) => this.coachNow(c, 0.9) },

    // There's No Place Like Home.
    { re: /^stadium_/, name: 'whose stadium', grade: (c) => this.other(c, 1 + 0.7 * stadiumFame(c.in.clue), `stadium fame ${stadiumFame(c.in.clue)}`) },
    { re: /^stadiumq_/, name: 'name the stadium', grade: (c) => this.other(c, 1.3 + 0.9 * stadiumFame(c.in.answer), `stadium fame ${stadiumFame(c.in.answer)}`) },

    // Stars of Today: where this season's top 100 play. The template's level is how far down the list he is (1 to 4).
    { re: /^team_\d+_/, name: "a star's team now", grade: (c) => this.playerTeam(c, { base: 3.3 + (c.in.base - 1) * 0.2, help: 0.95, year: this.now.season, current: true }) },
    { re: /^stardef_/, name: "a top defender's team now", grade: (c) => this.playerTeam(c, { base: 3.8, help: 0.9, year: this.now.season, current: true }) },
    // The week's fantasy pickups (Lately in the NFL) are mostly names only fantasy players know.
    { re: /^waiver_/, name: 'waiver pickup', grade: (c) => this.who(c, { base: this.byPosition(c, 1.3, 1.5, 1.7), team: this.teamIn(c.in.clue), year: this.now.season, current: true }) },

    // Big games and big plays: "this Seahawks running back" in a given game.
    { re: /^prime_/, name: 'prime-time game', grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.4), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^hero_/, name: 'playoff game', final: true, grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.4) - this.stage(c.in.clue) * 0.15, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^monster_/, name: 'biggest game of a season', final: true, grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.4), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^reel_/, name: 'big play', grade: (c) => this.who(c, { base: this.byPosition(c, 1.3, 1.6) - this.stage(c.in.clue) * 0.3, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^comeback_/, name: 'comeback', final: true, grade: (c) => this.team(c, { base: 3 - this.stage(c.in.clue) * 0.4, year: this.yearOf(c), help: 0.6, event: 2 - this.stage(c.in.clue) }) },
    { re: /^comebackqb_/, name: 'comeback quarterback', final: true, grade: (c) => this.who(c, { base: 1.2, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'QB' }) + this.onlyBig(c, this.stage(c.in.clue) > 0) },
    // Detroit and Dallas host every Thanksgiving, so "at home" all but names them.
    { re: /^turkey_/, name: 'Thanksgiving winner', grade: (c) => this.team(c, { base: /at home/.test(c.in.clue) && /Lions|Cowboys/.test(c.in.answer) ? 2 : 2.9, year: this.yearOf(c), help: 0.6 }) },
    { re: /^turkeyloss_/, name: 'Thanksgiving loser', grade: (c) => this.team(c, { base: /Lions|Cowboys/.test(c.in.answer) ? 2.3 : 3.1, year: this.yearOf(c), help: 0.6, helpers: [] }) },
    { re: /^turkeyhero_/, name: 'Thanksgiving star', grade: (c) => this.who(c, { base: this.byPosition(c, 1.1, 1.4), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^cold_/, name: 'cold-game winner', grade: (c) => this.team(c, { base: 3 - this.stage(c.in.clue) * 0.4, year: this.yearOf(c), help: 0.6 }) },
    { re: /^coldqb_/, name: 'cold-game quarterback', grade: (c) => this.who(c, { base: 1.4, year: this.yearOf(c), group: 'QB' }) },

    // The draft. A first pick is remembered as a first pick, even a bust.
    { re: /^no1_\d+$/, name: 'first pick', final: true, grade: (c) => this.who(c, { base: 1.1, year: this.yearOf(c), ageWeight: 0.8, maxFame: 2 }) },
    { re: /^no1team_/, name: "first pick's team", final: true, grade: (c) => this.playerTeam(c, { base: 4, help: 0.95, year: this.yearOf(c), ageWeight: 0.5 }) },
    { re: /^lastpick_/, name: 'Mr. Irrelevant', grade: (c) => this.playerTeam(c, { base: 4.9, help: 1.3, year: this.yearOf(c), ageWeight: 0.3 }) },
    { re: /^who_/, name: 'Who Am I?', final: true, grade: (c) => this.who(c, { base: this.byPosition(c, 1.35, 1.7), star: 0.3 }) },
    { re: /^steal_/, name: 'draft steal', grade: (c) => this.who(c, { base: this.byPosition(c, 1.45, 1.8), star: 0.3 }) },
    { re: /^draftround_/, name: 'draft round', grade: (c) => this.other(c, 3.2 + 0.45 * this.named(c).fame + this.age(this.yearOf(c)) * 0.5, `a round, fame ${this.named(c).fame}`) },
    { re: /^draftteam_/, name: 'drafted by', grade: (c) => this.playerTeam(c, { base: 4.4, help: 1.1, year: this.yearIn(c), ageWeight: 0.7 }) },
    { re: /^draftwho_/, name: 'whom they drafted', grade: (c) => this.who(c, { base: this.byPosition(c, 1.6, 1.9), star: 0.5 }) },
    { re: /^mascot_/, name: 'college, by its mascot', grade: (c) => this.mascot(c) },
    { re: /^college_/, name: 'college', grade: (c) => this.college(c) },
    // The fastest ever (4.24 and under) made headlines; most years' fastest man did not.
    { re: /^forty_/, name: 'fastest 40', grade: (c) => this.who(c, { base: 2 - (Number(c.in.clue.match(/\b4\.\d\d\b/)?.[0] ?? 9) <= 4.24 ? 0.5 : 0), year: this.yearOf(c), ageWeight: 0.7 }) },
    { re: /^fast_/, name: 'a star and his 40 time', grade: (c) => this.who(c, { base: this.byPosition(c, 1.35, 1.6), star: 0.3 }) },
    { re: /^trade_/, name: 'traded to', grade: (c) => this.playerTeam(c, { base: 4.3, help: 0.9, year: this.yearIn(c), ageWeight: 0.8 }) },

    // Seasons and careers.
    { re: /^div_/, name: 'division champion', grade: (c) => this.team(c, { base: 2 - (this.stage(c.in.clue) === 2 ? 0.4 : 0), year: this.yearOf(c), help: 0.45, ageWeight: 1.3 }) },
    // The other stories of a division race. A runner-up or a team that collapsed is soon forgotten.
    { re: /^divrise_/, name: 'worst to first', grade: (c) => this.team(c, { base: 2.3, year: this.yearOf(c), help: 0.45, ageWeight: 1.3, helpers: [] }) },
    { re: /^divfall_/, name: 'first to worst', grade: (c) => this.team(c, { base: 2.9, year: this.yearOf(c), help: 0.45, ageWeight: 1.3, helpers: [] }) },
    { re: /^divsecond_/, name: 'division runner-up', grade: (c) => this.team(c, { base: 3.2, year: this.yearOf(c), help: 0.45, ageWeight: 1.3, helpers: [] }) },
    { re: /^stint_/, name: "a coach's years with a team", grade: (c) => this.who(c, { base: 1.6, year: this.stintEnd(c), team: this.teamIn(c.in.clue), group: 'COACH' }) },
    { re: /^stintteam_/, name: "a coach's team", grade: (c) => this.playerTeam(c, { base: 4, help: 0.9, year: this.stintEnd(c), ageWeight: 0.8, group: 'COACH' }) },
    { re: /^hired_/, name: 'coach hired', grade: (c) => this.who(c, { base: 1.8, year: this.yearOf(c), team: this.teamIn(c.in.clue), group: 'COACH' }) },
    { re: /^deflead_/, name: 'defensive leader', final: true, grade: (c) => this.who(c, { base: 1.4 + (/def_sacks$/.test(c.in.key) ? 0 : /interceptions$/.test(c.in.key) ? 0.2 : 0.5), year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^stingy_/, name: 'stingiest defense', final: true, grade: (c) => this.team(c, { base: 3.2 - (this.stage(c.in.clue) === 2 ? 0.6 : 0), year: this.yearOf(c), help: 0.5, event: this.seasonFame(c.in.clue) }) },
    { re: /^rookie_/, name: 'rookie season', grade: (c) => this.who(c, { base: 1.2, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^fantasy_\d+_\w+_1$/, name: 'top fantasy season', grade: (c) => this.who(c, { base: 1.2, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^fantasy_\d+_\w+_2$/, name: 'second-best fantasy season', grade: (c) => this.who(c, { base: 1.5, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },
    { re: /^suitcase_/, name: 'journeyman', grade: (c) => this.who(c, { base: 2.4 }) },
    { re: /^wrongshirt_/, name: 'a great in the wrong uniform', grade: (c) => this.who(c, { base: this.byPosition(c, 1.25, 1.5, 1.7) }) },
    { re: /^laststop_/, name: 'last uniform', grade: (c) => this.playerTeam(c, { base: 4.5, help: 1, year: this.yearIn(c), ageWeight: 0.6 }) },
    // Show Me the Money: the template's level is the size of the deal (2 for $100 million and up, to 4).
    { re: /^deal_/, name: 'big contract', grade: (c) => this.who(c, { base: this.byPosition(c, 1.3, 1.7) + (c.in.base - 3) * 0.3, year: this.yearOf(c), team: this.teamIn(c.in.clue) }) },

    // Common Thread.
    { re: /^thread_school_/, name: 'three players, one school', grade: (c) => this.trio(c, 2, 0.8) },
    { re: /^thread_team_/, name: 'three picks, one team', grade: (c) => this.playerTeam(c, { base: 4.4, help: 0.85, year: this.yearIn(c), ageWeight: 0.9 }) },
    { re: /^thread_class_/, name: 'three players, one draft year', grade: (c) => this.trio(c, 3.1, 0.6) + this.age(this.yearOf(c)) * 0.4 },
  ];

  // ---- Grading ----

  grade(input: GradeInput): Grade {
    const c: Ctx = { in: input, notes: [], subject: 3, shape: 'other' };
    const template = this.templates.find((t) => t.re.test(input.key));
    let score: number;
    if (template) score = template.grade(c);
    else {
      // A template this file hasn't met: start from the level it asked for and adjust for fame.
      score = this.find(input.answer, { group: this.groupIn(input.clue) }) ? this.who(c, { base: input.base - 1.4 }) : this.team(c, { base: input.base + 0.4, help: 0.3 });
      c.notes.unshift('unknown template');
    }
    if (!Number.isFinite(score)) {
      score = input.base;
      c.notes.push('no score: kept the template level');
    }
    const level = clampLevel(score);
    // A Final is a famous fact that is still worth a wager: no gimmes, no deep cuts. "Who Am I?" is
    // a draft resume, so only for household names; a game or a season's leader needs a star; a
    // Super Bowl, a first pick or a great team is big enough by itself for a lesser name.
    const group = c.shape === 'who' ? this.find(input.answer, { group: this.groupIn(input.clue) })?.group : undefined;
    const limit = input.key.startsWith('who_') ? 0.25 : c.shape === 'team' || /^(sb|no1)_/.test(input.key) ? 1 : 0.5;
    // Catches and forced fumbles are counted, not remembered: nobody wagers on who had 103 of them.
    const dull = /^(lead|deflead)_\d+_(receptions|def_fumbles_forced)$/.test(input.key);
    const final = Boolean(template?.final) && !dull && c.shape !== 'other' && score >= FINAL_FROM && level <= 4 && c.subject <= limit && group !== 'OL';
    return { key: input.key, score: round2(score), level, final, why: `${template?.name ?? '?'}: ${c.notes.join('; ')}` };
  }
}

/** A hand-written clue can be a Final when it is neither a gimme nor a deep cut, and its answer isn't a number or a place name. */
export function handWrittenFinal(level: number, answer: string): boolean {
  return level >= 3 && level <= 4 && !/\d/.test(answer) && !/\b(Stadium|Coliseum|Field|Dome|Superdome|Bowl)$/.test(answer);
}

// ---------------------------------------------------------------------------
// Filling the tables from the nflverse data
// ---------------------------------------------------------------------------

type Row = Record<string, string>;

export interface FameData {
  draft: Row[];
  /** Every game since 1999, played or not. */
  games: Row[];
  /** Season rosters since 1980, by season. */
  rosters: Map<number, Row[]>;
  /** Regular-season player stats since 1999, by season. */
  stats: Map<number, Row[]>;
  /** The full team name for a data code in a season (it may throw on a code it doesn't know). */
  teamName: (code: string, season: number) => string;
  season: number;
  lastComplete: number;
  week: number;
}

const GROUP_OF: Record<string, Group> = {
  QB: 'QB', RB: 'RB', FB: 'RB', HB: 'RB', WR: 'WR', TE: 'TE', T: 'OL', G: 'OL', C: 'OL', OL: 'OL', OT: 'OL', OG: 'OL',
  DE: 'DL', DT: 'DL', NT: 'DL', DL: 'DL', LB: 'LB', OLB: 'LB', ILB: 'LB', MLB: 'LB',
  DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB', K: 'ST', P: 'ST', LS: 'ST',
};

/** Works out how well known every player and coach in the data is, and where he spent his career. */
export function fillGrader(g: Grader, d: FameData): void {
  g.now = { season: d.season, lastComplete: d.lastComplete, week: d.week };
  const n = (s: string | undefined) => Number(s) || 0;
  const team = (code: string, season: number) => {
    try {
      return teamKey(d.teamName(code, season));
    } catch {
      return '';
    }
  };

  // One record per person, by the league's player id where he has one.
  interface Raw { names: Set<string>; group?: Group; last: number; teams: Map<string, number>; fame: number }
  const raws = new Map<string, Raw>();
  const raw = (id: string) => {
    let r = raws.get(id);
    if (!r) raws.set(id, (r = { names: new Set(), last: 0, teams: new Map(), fame: 3 }));
    return r;
  };
  const known = (r: Raw, fame: number) => {
    r.fame = Math.min(r.fame, fame);
  };

  // Seasons with each team, from season rosters. A season on two teams counts for both.
  const seen = new Set<string>();
  for (const [season, rows] of d.rosters)
    for (const r of rows) {
      const t = team(r.team, season);
      if (!r.gsis_id || !t || seen.has(`${r.gsis_id}|${season}|${t}`)) continue;
      seen.add(`${r.gsis_id}|${season}|${t}`);
      const p = raw(r.gsis_id);
      if (r.full_name) p.names.add(r.full_name);
      p.teams.set(t, (p.teams.get(t) ?? 0) + 1);
      if (season >= p.last) {
        p.last = season;
        p.group = GROUP_OF[r.position] ?? p.group;
      }
    }

  // Quarterbacks' starts and coaches' seasons, from the games (1999 on).
  interface Starter { name: string; starts: number; recent: number; superBowls: number; teams: Map<string, number>; last: number }
  interface Coach { seasons: Set<number>; rings: number; losses: number; teams: Map<string, Set<number>> }
  const starters = new Map<string, Starter>(), coaches = new Map<string, Coach>();
  for (const game of d.games) {
    if (game.home_score === '' || game.away_score === '' || game.home_score === undefined) continue;
    const season = n(game.season);
    for (const side of ['home', 'away'] as const) {
      const t = team(game[`${side}_team`], season);
      const other = side === 'home' ? 'away' : 'home';
      const won = n(game[`${side}_score`]) > n(game[`${other}_score`]);
      const qb = game[`${side}_qb_name`], coach = game[`${side}_coach`];
      if (qb) {
        const id = game[`${side}_qb_id`] || `qb:${qb}`;
        const s = starters.get(id) ?? { name: qb, starts: 0, recent: 0, superBowls: 0, teams: new Map<string, number>(), last: 0 };
        s.starts++;
        if (season >= d.lastComplete) s.recent++;
        if (game.game_type === 'SB') s.superBowls++;
        if (t) s.teams.set(t, (s.teams.get(t) ?? 0) + 1);
        s.last = Math.max(s.last, season);
        starters.set(id, s);
      }
      if (coach) {
        const c = coaches.get(coach) ?? { seasons: new Set<number>(), rings: 0, losses: 0, teams: new Map<string, Set<number>>() };
        c.seasons.add(season);
        if (game.game_type === 'SB') won ? c.rings++ : c.losses++;
        if (t) c.teams.set(t, (c.teams.get(t) ?? new Set<number>()).add(season));
        coaches.set(coach, c);
      }
    }
  }
  for (const [id, s] of starters) {
    const p = raw(id);
    p.names.add(s.name);
    p.group = p.group ?? 'QB';
    p.last = Math.max(p.last, s.last);
    // A season of starts is a season with the team, for quarterbacks the rosters don't have.
    for (const [t, games] of s.teams) p.teams.set(t, Math.max(p.teams.get(t) ?? 0, games / 16));
    if (p.group === 'QB') known(p, starterFame(s.starts, s.superBowls));
  }

  // Career numbers and this season's form, from the season stats (1999 on).
  const fantasy = new Map<string, number>(), defense = new Map<string, number>();
  // Early in a season one big game tops the charts, so last year's form counts until Week 6.
  const formSeasons = d.season !== d.lastComplete && d.week >= 6 ? [d.season, d.lastComplete] : [d.lastComplete];
  for (const [season, rows] of d.stats) {
    for (const r of rows) {
      if (!r.player_id) continue;
      const p = raw(r.player_id);
      if (r.player_display_name) p.names.add(r.player_display_name);
      p.group = p.group ?? GROUP_OF[r.position];
      p.last = Math.max(p.last, season);
      fantasy.set(r.player_id, (fantasy.get(r.player_id) ?? 0) + n(r.fantasy_points_ppr));
      defense.set(r.player_id, (defense.get(r.player_id) ?? 0) + 4 * n(r.def_sacks) + 5 * n(r.def_interceptions) + 2 * n(r.def_fumbles_forced) + 0.05 * n(r.def_tackles_solo) + 6 * n(r.def_tds));
    }
    if (!formSeasons.includes(season)) continue;
    const late = season === formSeasons[0] ? 0 : 0.5;
    const top = (col: string, rows: Row[]) => rows.filter((r) => r.player_id && n(r[col]) > 0).sort((a, b) => n(b[col]) - n(a[col]) || a.player_id.localeCompare(b.player_id));
    for (const group of ['QB', 'RB', 'WR', 'TE'] as const)
      top('fantasy_points_ppr', rows.filter((r) => GROUP_OF[r.position] === group)).forEach((r, i) => known(raw(r.player_id), Math.min(3, formFame(group, i) + late)));
    top('def_sacks', rows).slice(0, 25).forEach((r, i) => known(raw(r.player_id), (i < 3 ? 1 : i < 10 ? 1.5 : 2) + late));
    top('def_interceptions', rows).slice(0, 10).forEach((r, i) => known(raw(r.player_id), (i < 3 ? 1.5 : 2) + late));
  }
  for (const [id, points] of fantasy) if (['RB', 'WR', 'TE'].includes(raw(id).group ?? '')) known(raw(id), fantasyFame(points));
  for (const [id, points] of defense) if (['DL', 'LB', 'DB'].includes(raw(id).group ?? '')) known(raw(id), defenseFame(points));

  // Honours, from the draft data (1980 on).
  for (const row of d.draft) {
    if (!row.pfr_player_name) continue;
    const id = row.gsis_id || `draft:${row.pfr_player_id || `${row.pfr_player_name}|${row.season}`}`;
    const p = raw(id);
    p.names.add(row.pfr_player_name);
    const group = GROUP_OF[row.position] ?? p.group;
    p.group = p.group ?? group;
    p.last = Math.max(p.last, n(row.to));
    const active = p.last >= d.lastComplete;
    const s = starters.get(id);
    // A quarterback's Super Bowl starts, and a starting job right now, make him a bigger name than his Pro Bowls say.
    const bonus = group === 'QB' && s ? 4 * s.superBowls + (s.recent >= 8 ? 6 : 0) : 0;
    // A star defender of the 1980s and 1990s is a name for older fans.
    const faded = ['DL', 'LB', 'DB'].includes(group ?? '') && p.last <= d.season - 25 ? 0.5 : 0;
    known(p, faded + careerFame({ proBowls: n(row.probowls), allPro: n(row.allpro), hof: row.hof === 'TRUE', av: n(row.w_av), group, bonus, active }));
  }

  // The best known first, so a famous name means the famous man.
  for (const r of [...raws.values()].sort((a, b) => a.fame - b.fame || b.last - a.last)) g.define(r.names, { fame: r.fame, group: r.group, last: r.last || undefined, teams: r.teams });
  for (const [name, c] of [...coaches].sort((a, b) => b[1].seasons.size - a[1].seasons.size)) {
    const fame = coachFame({ seasons: c.seasons.size, rings: c.rings, superBowlLosses: c.losses, active: c.seasons.has(d.season) });
    g.defineCoach(name, { fame, last: Math.max(...c.seasons), teams: new Map([...c.teams].map(([t, seasons]) => [t, seasons.size])) });
  }
  g.applyHandFame();
}

/** The grader the builder uses. */
export const grader = new Grader();
