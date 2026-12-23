// The halftime screen between Round 1 and Round 2: standings, each player's best clue, and who
// picks first in Round 2.
import type {Contestant, ContestantId} from './types';

export interface Halftime {
  rows: {id: ContestantId; name: string; score: number; best?: {value: number; category: string}}[];
  picker: ContestantId;
  /** When the screen goes away by itself (host clock). */
  endsAt: number;
}

export const HALFTIME_MS = 10000;

export function buildHalftime(
  lineup: ContestantId[],
  contestants: Record<ContestantId, Contestant>,
  log: {round: string; value: number; category: string; right: string[]}[],
  picker: ContestantId,
  now: number
): Halftime {
  const rows = lineup
    .map((id) => {
      const c = contestants[id];
      const mine = log.filter((l) => l.round === 'ROUND_1' && l.right.includes(c.name));
      const best = mine.reduce<{value: number; category: string} | undefined>(
        (b, l) => (!b || l.value > b.value ? {value: l.value, category: l.category} : b),
        undefined
      );
      return {id, name: c.name, score: c.score, best};
    })
    .sort((a, b) => b.score - a.score);
  return {rows, picker, endsAt: now + HALFTIME_MS};
}
