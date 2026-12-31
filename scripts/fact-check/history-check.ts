/**
 * Holds the seasons of scripts/data/history.json (the Highlight Reel and Comeback Kings) against the raw
 * play-by-play. A finished season never changes, so once it has been checked its hash goes into
 * scripts/data/checked/history.txt and the 15 MB file isn't needed again.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Data, clubOf, key } from './data';
import { HISTORY, byGame, comeback, playRows, touchdowns } from './plays';

type Play = { gameId: string; playId: string; kind: string; player: string; playerId: string; team: string; opp: string; yards: number; qb: string; qtr: number; secondsLeft: number; trailedBy: number; goAhead: string; playoff: boolean; week: number };
type Season = { season: number; plays: Play[]; comebacks: { gameId: string; winner: string; deficit: number; qbId: string; qb: string }[] };
const FILE = new URL('../data/checked/history.txt', import.meta.url);
const hashOf = (s: Season) => createHash('sha1').update(JSON.stringify(s)).digest('hex').slice(0, 12);

/** Mike Vick is Michael Vick. */
const sameMan = (a: string, b: string) => a[0] === b[0] && key(a.split(' ').slice(1).join(' ')) === key(b.split(' ').slice(1).join(' '));

function problems(d: Data, s: Season): string[] {
  const out: string[] = []; const rows = playRows(d, s.season); const games = byGame(rows);
  const names = new Map(d.week(s.season).map((r) => [r.player_id, r.player_display_name]));
  const tds = new Map(touchdowns(rows, s.season, (id) => names.get(id) ?? '').map((t) => [`${t.game} ${t.play}`, t]));
  const HOW: Record<string, string> = { pickSix: 'int', fumbleTd: 'fumble', kickReturnTd: 'kickoff', puntReturnTd: 'punt' };
  for (const p of s.plays) {
    const bad = (what: string) => out.push(`${s.season} ${p.gameId} ${p.player}, ${p.kind}: ${what}`);
    const t = tds.get(`${p.gameId} ${p.playId}`); if (!t) { bad('no such touchdown'); continue; }
    if (t.playerId !== p.playerId) bad(`scored by ${t.player}`); if (t.club !== clubOf(p.team, s.season)) bad(`scored for ${t.club}`); if (t.opp !== clubOf(p.opp, s.season)) bad(`against ${t.opp}`);
    if (t.yards !== p.yards) bad(`${t.yards} yards, not ${p.yards}`); if (t.lateral) bad('there was a lateral'); if (t.qtr !== p.qtr) bad(`quarter ${t.qtr}`); if (t.week !== p.week) bad(`week ${t.week}`);
    if (HOW[p.kind] ? t.how !== HOW[p.kind] : t.how !== 'pass' && t.how !== 'run') bad(`it was a ${t.how}`); if (p.qb && t.qb && !sameMan(p.qb, t.qb)) bad(`the quarterback was ${t.qb}`);
    if (p.kind === 'hailMary' && (t.halfLeft > 15 || t.air < 30)) bad(`${t.halfLeft} seconds left, ${t.air} yards in the air`);
    if (p.kind === 'clutchTd' && (t.left !== p.secondsLeft || t.behind !== p.trailedBy || t.forGood !== p.goAhead)) bad(`${t.left} s left, behind by ${t.behind}, ahead by "${t.forGood}"`);
  }
  for (const c of s.comebacks) {
    const g = games.get(c.gameId); if (!g) { out.push(`${c.gameId}: no such game`); continue; }
    const b = comeback(g, s.season); if (b.club !== clubOf(c.winner, s.season)) out.push(`${c.gameId}: won by ${b.club}`); if (b.deficit !== c.deficit) out.push(`${c.gameId}: down by ${b.deficit}, not ${c.deficit}`);
    const top = [...b.throws].sort((x, y) => y[1] - x[1])[0]?.[0]; if (c.qbId && top !== c.qbId) out.push(`${c.gameId}: ${c.qb} did not lead it`);
  }
  return out;
}
/** Checks the seasons that aren't on file. Returns the seasons that can't be trusted, and why. */
export function checkHistory(d: Data, record = true): Map<number, string[]> {
  const file = JSON.parse(readFileSync(HISTORY, 'utf8')) as { seasons: Season[] };
  const known = new Set(existsSync(FILE) ? readFileSync(FILE, 'utf8').split('\n').map((l) => l.split('\t').slice(0, 2).join(' ')) : []);
  const bad = new Map<number, string[]>(); const lines: string[] = [];
  for (const s of file.seasons) {
    const id = `${s.season} ${hashOf(s)}`; if (known.has(id)) { lines.push(id); continue; }
    const p = d.has(`pbp_${s.season}.csv.gz`) ? problems(d, s) : ['its play-by-play is not here to check it with'];
    if (p.length) bad.set(s.season, p); else lines.push(id);
    d.forget(`pbp_${s.season}.csv.gz`);
  }
  if (record) writeFileSync(FILE, `# Seasons of history.json that were held against the raw play-by-play: see scripts/fact-check/history-check.ts.\n${lines.map((l) => l.replace(' ', '\t')).join('\n')}\n`);
  return bad;
}
