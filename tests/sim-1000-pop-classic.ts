// 1,000-game consecutive repetition simulation for Pop Culture and Classic modes
// using the real engine and real question history.
import { readFileSync } from 'node:fs';

let seed = 20261231;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const DAY = 86400000;
let NOW = new Date(2026, 11, 31, 20).getTime();
Date.now = () => NOW;

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
(globalThis as any).fetch = async (url: string) => {
  try {
    const data = JSON.parse(readFileSync(new URL(`../public/${url}`, import.meta.url), 'utf8'));
    return { ok: true, json: async () => data };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const T = await import('../triviaData');
const H = await import('../utils/questionHistory');

for (const topic of ['POP', 'CLASSIC'] as const) {
  H.resetHistory();
  T.setActiveTopic(topic);
  await T.loadTopicBank(topic);
  await T.loadRemainingTopicPacks(topic);

  const seenClues = new Set<string>();
  const seenFinals = new Set<string>();
  const seenCats = new Set<string>();
  let firstClueRepeat: number | null = null;
  let firstFinalRepeat: number | null = null;
  let totalClueSlots = 0;
  let totalClueRepeats = 0;
  let totalFinalRepeats = 0;
  let hwCatsDealt = 0;
  let genCatsDealt = 0;
  const rowDiffs: number[][] = [[], [], [], [], []];
  const checkpoints: Record<number, { cumClueRepeatPct: number; gameClueRepeatPct: number; uniqueClues: number; uniqueCats: number; finalRepeats: number }> = {};

  for (let g = 1; g <= 1000; g++) {
    const s = T.dealWith(null, () => T.createFullGameSession('MEDIUM', 'FULL'));
    const boards = [...s.round1Board, ...s.round2Board];
    if (boards.length !== 12) throw new Error(`${topic} game ${g}: expected 12 categories, got ${boards.length}`);
    const ids: string[] = [];
    let gameRepeats = 0;
    for (const cat of boards) {
      seenCats.add(cat.id);
      if (cat.id.startsWith('popg_') || cat.id.startsWith('classicg_')) genCatsDealt++;
      else hwCatsDealt++;
      cat.clues.forEach((q, row) => {
        rowDiffs[row].push(q.difficulty);
        ids.push(q.id);
        totalClueSlots++;
        if (seenClues.has(q.id)) {
          totalClueRepeats++;
          gameRepeats++;
          if (firstClueRepeat === null) firstClueRepeat = g;
        }
        seenClues.add(q.id);
      });
    }
    if (seenFinals.has(s.finalClue.id)) {
      totalFinalRepeats++;
      if (firstFinalRepeat === null) firstFinalRepeat = g;
    }
    seenFinals.add(s.finalClue.id);

    T.markQuestionsSeen([...ids, s.finalClue.id]);
    T.rememberGameColumns(boards.map((c) => c.id));
    NOW += 2 * DAY;

    if (g === 50 || g === 100 || g === 500 || g === 1000) {
      checkpoints[g] = {
        cumClueRepeatPct: Number(((100 * totalClueRepeats) / totalClueSlots).toFixed(3)),
        gameClueRepeatPct: Number(((100 * gameRepeats) / ids.length).toFixed(2)),
        uniqueClues: seenClues.size,
        uniqueCats: seenCats.size,
        finalRepeats: totalFinalRepeats,
      };
    }
  }

  console.log(`\n================ ${topic} 1,000-GAME SIMULATION ================`);
  console.log(`Total available clues: ${T.getTotalAvailableQuestionCount()} | Total categories/buckets: ${T.getTotalCategoryCount()}`);
  console.log(`First clue repeat: game ${firstClueRepeat ?? 'NONE'} | First Final repeat: game ${firstFinalRepeat ?? 'NONE'}`);
  console.log(`Categories dealt: ${hwCatsDealt} hand-written + ${genCatsDealt} generated (${seenCats.size} distinct category IDs used)`);
  console.log(`Checkpoints:`, checkpoints);
  console.log(`Row difficulty averages (rows 1..5):`, rowDiffs.map((r) => Number((r.reduce((a, b) => a + b, 0) / r.length).toFixed(2))));
}
