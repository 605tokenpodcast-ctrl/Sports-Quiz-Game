/**
 * Who coached each team, from Wikipedia's articles on the team seasons. The game files are late with a
 * coach who is fired in mid-season (they were wrong for 13 teams from 2000 to 2025), and nothing else in them shows it,
 * so the coaches of a season that isn't on COACHES_CHECKED yet are compared with this second source.
 */
import { CLUBS, Data, fullName, key } from './data';

/** The coaches of every season up to this one were compared with Wikipedia, and the game rows put right (COACHES in data.ts). */
export const COACHES_CHECKED = 2025;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Each team's coaches of a season in order, or null when Wikipedia can't be reached. */
export async function coachesOnWikipedia(season: number): Promise<Map<string, string[]> | null> {
  const titles = new Map(CLUBS.map((c) => [`${season} ${fullName(c.id, season)} season`, c.id]));
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: [...titles.keys()].join('|') });
  let wait = 0;
  for (let tries = 0; tries < 6; tries++) {
    await pause(wait * 1000);
    wait = 5 * 2 ** tries;
    try {
      const r = await fetch(`https://en.wikipedia.org/w/api.php?${q}`, { headers: { 'User-Agent': 'quiz-clue-fact-check/1.0 (weekly script; read-only)' }, signal: AbortSignal.timeout(30_000) });
      // A busy hour: Wikipedia says how long to stay away.
      if (!r.ok) { wait = Math.min(120, Math.max(wait, Number(r.headers.get('retry-after')) + 1 || 0)); continue; }
      const { query } = (await r.json()) as { query: { redirects?: { from: string; to: string }[]; pages: { title: string; revisions?: { slots: { main: { content: string } } }[] }[] } };
      const from = new Map((query.redirects ?? []).map((x) => [x.to, x.from]));
      return new Map(query.pages.map((p) => [titles.get(from.get(p.title) ?? p.title) ?? '', readCoaches(p.revisions?.[0]?.slots.main.content ?? '')]));
    } catch { /* try again */ }
  }
  return null;
}
/** The names in an article's "coach" field, in order. */
export function readCoaches(text: string): string[] {
  const field = text.match(/\|\s*(?:head_?)?coach\s*=\s*(.*)/)?.[1].replace(/<ref.*?(?:\/>|<\/ref>)/g, '') ?? '';
  const links = [...field.matchAll(/\[\[(.*?)\]\]/g)].map((m) => m[1].split('|').pop()!.trim());
  return links.length ? links : field.split(/<br\s*\/?>/).map((x) => x.replace(/\(.*?\)|<.*?>/g, '').trim()).filter(Boolean);
}
/** Each team's coaches of a season in order, from the game rows. */
export function coachesInGames(d: Data, season: number): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const g of d.games.filter((x) => x.season === season && x.played).sort((a, b) => a.date.localeCompare(b.date)))
    for (const [club, who] of [[g.home, g.homeCoach], [g.away, g.awayCoach]]) { const list = m.get(club) ?? m.set(club, []).get(club)!; if (list[list.length - 1] !== who) list.push(who); }
  return m;
}
export interface Dispute { season: number; club: string; games: string[]; wiki: string[] }
/** The teams whose coaches the two sources don't agree on. */
export async function coachDisputes(d: Data, season: number, look = coachesOnWikipedia): Promise<Dispute[] | null> {
  const wiki = await look(season); if (!wiki) return null;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => key(x) === key(b[i]));
  return [...coachesInGames(d, season)].map(([club, games]) => ({ season, club, games, wiki: wiki.get(club) ?? [] })).filter((x) => !same(x.games, x.wiki));
}
