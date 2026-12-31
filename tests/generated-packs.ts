// Automated tests for the Pop Culture and Classic data-driven packs,
// quality gates, on-the-fly category synthesis, and episode determinism.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clueLeaksAnswer,
  isCleanAnswer,
  isCleanLabel,
  isSafeText,
  loadTopicPacks,
  materializeTuple,
  validateGeneratedClue,
  type CompactPack,
  type PackManifest,
} from '../game/generatedPacks';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
(globalThis as any).fetch = async (url: string) => {
  try {
    return { ok: true, json: async () => JSON.parse(readFileSync(new URL(`../public/${url}`, import.meta.url), 'utf8')) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

// 1. Quality gate unit checks
assert.equal(isSafeText('Normal trivia clue about a movie'), true);
assert.equal(isSafeText('Contains explicit pornographic content'), false);
assert.equal(isSafeText('Museum at Auschwitz'), false);
assert.equal(isCleanLabel('Q12345'), false);
assert.equal(isCleanLabel('List of films'), false);
assert.equal(isCleanLabel('Inception (film)'), false);
assert.equal(isCleanLabel('Inception'), true);
assert.equal(isCleanAnswer('1994', 'year'), true);
assert.equal(isCleanAnswer('2099', 'year'), false);
assert.equal(isCleanAnswer('Unknown', 'other'), false);
assert.equal(clueLeaksAnswer('Who directed the 2010 film Inception?', 'Inception', 'other'), true);
assert.equal(clueLeaksAnswer('Born Salvador Dalí i Domènech, who is this?', 'Salvador Dalí', 'person'), true);
assert.equal(clueLeaksAnswer('Who directed the 2010 film Inception?', 'Christopher Nolan', 'person'), false);
assert.notEqual(validateGeneratedClue('Who directed Inception?', 'Inception', ['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'other'), null);
assert.notEqual(validateGeneratedClue('Who directed the 2010 film Inception?', 'Christopher Nolan', ['A', 'A', 'C', 'D', 'E', 'F', 'G'], 'person'), null);
assert.notEqual(validateGeneratedClue('Who directed the 2010 film Inception?', 'Christopher Nolan', ['A', 'B', 'C'], 'person'), null);
console.log('ok   quality gate unit checks');

// 2. Verify EVERY SINGLE clue in POP and CLASSIC packs passes the quality gate!
for (const topic of ['POP', 'CLASSIC'] as const) {
  const slug = topic.toLowerCase();
  const manifest: PackManifest = JSON.parse(readFileSync(new URL(`../public/questions/packs/${slug}/manifest.json`, import.meta.url), 'utf8'));
  const pools: Record<string, string[]> = JSON.parse(readFileSync(new URL(`../public/questions/packs/${slug}/pools.json`, import.meta.url), 'utf8'));
  assert.ok(manifest.packs.length >= 10, `${topic} should have split packs`);
  let total = 0;
  const seenIds = new Set<string>();
  for (const entry of manifest.packs) {
    assert.ok(entry.bytes < 450_000, `${entry.file} exceeds phone-friendly chunk limit (${entry.bytes} bytes)`);
    const pack: CompactPack = JSON.parse(readFileSync(new URL(`../public/questions/packs/${slug}/${entry.file}`, import.meta.url), 'utf8'));
    pack.pools = pools;
    for (const row of pack.rows) {
      const q = materializeTuple(topic, pack, row, 'Test', 'test');
      assert.ok(q, `failed to materialize ${entry.file} row ${row[0]}`);
      assert.ok(!seenIds.has(q.id), `duplicate generated clue id ${q.id}`);
      seenIds.add(q.id);
      assert.ok(q.difficulty >= 1 && q.difficulty <= 5, `invalid difficulty ${q.difficulty}`);
      const err = validateGeneratedClue(q.clue, q.correctAnswer, q.distractors, q.kind ?? 'other');
      assert.equal(err, null, `${topic} ${q.id} failed quality gate: ${err} | ${q.clue} => ${q.correctAnswer}`);
      total++;
    }
  }
  assert.equal(total, manifest.totalClues, `${topic} manifest clue count mismatch`);
  assert.ok(total >= 50_000, `${topic} expected >= 50,000 generated clues, got ${total}`);
  console.log(`ok   ${topic}: all ${total} generated clues passed quality gates across ${manifest.packs.length} packs`);
}

// 3. Episode-code determinism with generated packs
const T = await import('../triviaData');
const H = await import('../utils/questionHistory');
for (const topic of ['POP', 'CLASSIC'] as const) {
  await loadTopicPacks(topic, { loadAll: true });
  T.setActiveTopic(topic);
  await T.loadTopicBank(topic);
  const deal = () => {
    let n = 42;
    const s = T.dealWith(() => (n = (n * 16807) % 2147483647) / 2147483647, () => T.createFullGameSession('MEDIUM', 'FULL'));
    return JSON.stringify([s.round1Board, s.round2Board, s.finalClue].flat().map((x) => x.id));
  };
  H.resetHistory();
  const a = deal();
  const b = deal();
  assert.equal(a, b, `${topic} episode code deal must be deterministic`);
}
console.log('ok   generated packs episode determinism');
