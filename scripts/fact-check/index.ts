/**
 * The gate every clue has to pass before it goes into the game.
 *
 *   npm run fact-check                        checks the football bank that `npm run questions` just built
 *   npm run fact-check -- --prune             the same, and takes out the clues that fail (the weekly refresh)
 *   npm run fact-check -- pending <mode>      the hand-written clues nobody has checked yet (mode: pop, classic or nfl)
 *   npm run fact-check -- approve <mode> <file>   records what proves them: "hash <TAB> S or K <TAB> source and its words"
 *
 * Football: every generated clue is worked out again from the raw files by code that shares nothing with
 * the builder (rules.ts and its neighbors), and the coaches are compared with Wikipedia too. A clue no rule can
 * read counts as failed. The hand-written ones need a line in scripts/data/checked/nfl.txt.
 * Pop Culture and Classic are all written by hand: a clue without a line in checked/pop.txt or
 * classic.txt stops build-topic-banks.ts and the tests (see ledger.ts).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { COACHES_CHECKED, coachDisputes, coachesOnWikipedia, type Dispute } from './coaches';
import { Data, clubOf, key } from './data';
import { checkHistory } from './history-check';
import { badProof, bankMark, clueHash, readBook, unchecked, writeBook, writtenClues, type Book } from './ledger';
import { makeRules, runRules } from './rules';

export interface BankClue { id: string; clue: string; answer: string; distractors: string[]; aliases?: string[]; difficulty: number; kind?: string }
interface Pickem { week: string; games: { id: string; away: string; home: string }[]; results: Record<string, string> }
export interface Bank { checked?: string; questionCount: number; pickem?: Pickem; categories: { id: string; title: string; entries: BankClue[] }[] }
export interface Failed { id: string; column: string; clue: string; answer: string; why: string[] }

type Rules = ReturnType<typeof makeRules>;
const BANK = new URL('../../public/questions/nfl.json', import.meta.url);
const CACHE = new URL('../../.cache/', import.meta.url);
const LEFT_OUT = new URL('../data/checked/left-out.txt', import.meta.url);
/** More than this many failures in a week is not a few odd clues but a fault in the data or the builder: publish nothing. */
const MOST_LEFT_OUT = 60;
const LIVE = new Set(['nfl_this_season', 'nfl_head_coaches', 'nfl_stars_now']);


export function checkBank(bank: Bank, d: Data, rules: Rules, disputes: Dispute[], badSeasons: Map<number, string[]>): Failed[] {
  const book = readBook('nfl'); const failed: Failed[] = [];
  const source = new Map(writtenClues('nfl').map((c) => [`${c.clue}|${c.answer}`, c])); const byHand = new Set(['nfl_legends_lore', 'nfl_greatest_hits', 'nfl_said_it', 'nfl_nickname_game']);
  const doubted = disputes.map((x) => ({ ...x, names: [...new Set([...x.games, ...x.wiki].map(key))] }));
  for (const c of bank.categories) for (const e of c.entries) {
    let why: string[];
    if (byHand.has(c.id)) {
      const s = source.get(`${e.clue}|${e.answer}`);
      why = !s ? ['not in legends.json'] : !book.has(s.hash) ? ['nobody has checked it against a source'] : e.distractors.some((x) => !s.wrong.includes(x)) ? ['its wrong answers are not the checked ones'] : [];
    } else {
      let p: string[] | null; try { p = rules[c.id] ? runRules(rules[c.id], e, LIVE.has(c.id) ? d.season : undefined) : null; } catch (err) { p = [`the check broke: ${(err as Error).message}`]; }
      why = p ?? ['no rule can read it'];
      if (why.length && book.has(clueHash(e.clue, e.answer))) why = [];
    }
    // Coaches the two sources don't agree on: nothing about them this year goes out until they do.
    const text = key(`${e.clue} ${e.answer}`), years = [...e.clue.matchAll(/\b(?:19|20)\d\d\b/g)].map((m) => +m[0]);
    for (const x of doubted) if ((LIVE.has(c.id) || years.some((y) => y >= x.season)) && x.names.some((z) => text.includes(z))) why.push(`coach of the ${x.club} in ${x.season}: ${x.games.join(', ')} in the game files, ${x.wiki.join(', ') || 'nobody'} on Wikipedia`);
    if (c.id === 'nfl_highlight_reel' || c.id === 'nfl_comeback_kings') for (const [s, p] of badSeasons) if (years.includes(s) || years.includes(s + 1)) why.push(`${s} plays: ${p[0]}`);
    if (new Set([e.answer, ...e.distractors].map((x) => x.toLowerCase())).size !== e.distractors.length + 1) why.push('an answer choice is there twice');
    if (why.length) failed.push({ id: e.id, column: c.title, clue: e.clue, answer: e.answer, why });
  }
  return failed;
}
/**
 * Does the checker still catch mistakes? Plants a wrong answer in every tenth generated clue and
 * returns the ones it lets through, so a rule that goes blind stops the refresh.
 */
export function selfTest(bank: Bank, d: Data, rules: Rules): { tried: number; missed: string[] } {
  const missed: string[] = []; let tried = 0;
  for (const c of bank.categories) if (rules[c.id]) c.entries.forEach((e, i) => {
    if (i % 10 || !e.distractors.length) return;
    const wrong = { ...e, answer: e.distractors[i % e.distractors.length], distractors: [] }; tried++;
    let p: string[] | null; try { p = runRules(rules[c.id], wrong, LIVE.has(c.id) ? d.season : undefined); } catch { p = null; }
    if (p && !p.length) missed.push(`${c.title}: ${e.clue} => ${wrong.answer}`);
  });
  return { tried, missed };
}
export function checkPickem(p: Pickem | undefined, d: Data): string[] {
  if (!p) return []; const out: string[] = []; const games = new Map(d.games.map((g) => [g.id, g]));
  for (const x of p.games) { const g = games.get(x.id); if (!g || g.home !== clubOf(x.home, g.season) || g.away !== clubOf(x.away, g.season)) out.push(`Pick'em: ${x.id} is not on the schedule`); }
  for (const [id, won] of Object.entries(p.results)) { const g = games.get(id); const w = !g?.played ? 'not played' : g.hs === g.as ? 'TIE' : g.hs > g.as ? g.home : g.away; if (w !== (won === 'TIE' ? won : clubOf(won, g?.season ?? 0))) out.push(`Pick'em: ${id} was won by ${w}, not ${won}`); }
  return out;
}

async function football(prune: boolean) {
  const bank = JSON.parse(readFileSync(BANK, 'utf8')) as Bank; const d = new Data(new URL('nflverse', CACHE).pathname);
  const badSeasons = checkHistory(d); const disputes: Dispute[] = [];
  for (let s = COACHES_CHECKED + 1; s <= d.season; s++) {
    // Kept for half a day, so a second run doesn't ask Wikipedia again.
    const kept = new URL(`coaches_${s}.json`, CACHE);
    const x = await coachDisputes(d, s, async (season) => {
      if (existsSync(kept) && Date.now() - statSync(kept).mtimeMs < 12 * 3600_000) return new Map(JSON.parse(readFileSync(kept, 'utf8')) as [string, string[]][]);
      const m = await coachesOnWikipedia(season); if (m) writeFileSync(kept, JSON.stringify([...m])); return m;
    });
    if (!x) { console.error(`Can't reach Wikipedia to compare the coaches of ${s}. Nothing was changed: run it again later.`); process.exit(1); }
    disputes.push(...x);
  }
  for (const x of disputes) console.log(`Coaches of the ${x.club} in ${x.season}: ${x.games.join(', ')} in the game files, ${x.wiki.join(', ') || 'nobody'} on Wikipedia`);
  for (const [s, p] of badSeasons) console.log(`history.json, ${s}:\n  ${p.slice(0, 10).join('\n  ')}`);
  const rules = makeRules(d), proof = selfTest(bank, d, rules); console.log(`Planted ${proof.tried} wrong answers, ${proof.tried - proof.missed.length} caught.`);
  if (proof.missed.length > proof.tried / 50) { console.error(`The checker misses too much. Nothing was changed.\n${proof.missed.slice(0, 20).join('\n')}`); process.exit(1); }
  const failed = checkBank(bank, d, rules, disputes, badSeasons), picks = checkPickem(bank.pickem, d);
  for (const f of failed) console.log(`${f.id} ${f.column}: ${f.clue} => ${f.answer}\n    ${f.why.join('; ')}`);
  for (const p of picks) console.log(p);
  const all = bank.categories.reduce((n, c) => n + c.entries.length, 0);
  const said = `${all - failed.length} of ${all} football clues passed the fact check, ${failed.length} did not.`; console.log(said);
  mkdirSync(CACHE, { recursive: true }); writeFileSync(new URL('fact-check.json', CACHE), JSON.stringify(failed));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n\n${failed.map((f) => `- ${f.column}: ${f.clue} (${f.answer}): ${f.why.join('; ')}`).join('\n')}\n`);
  if (picks.length || (failed.length && !prune) || failed.length > MOST_LEFT_OUT) { console.error(prune && !picks.length ? `More than ${MOST_LEFT_OUT} clues failed: something is wrong with the data or the builder. Nothing was changed.` : 'The bank is not ready.'); process.exit(1); }
  const out = new Set(failed.map((f) => f.id));
  for (const c of bank.categories) c.entries = c.entries.filter((e) => !out.has(e.id));
  bank.questionCount = all - failed.length; bank.checked = bankMark(bank);
  writeFileSync(BANK, JSON.stringify(bank));
  writeFileSync(LEFT_OUT, `# Football clues the last refresh left out because they failed the fact check (made by scripts/fact-check).\n${failed.map((f) => `${f.id}\t${f.column}\t${f.clue}\t${f.answer}\t${f.why.join('; ')}\n`).join('')}`);
}

function approve(book: Book, file: string) {
  const known = new Map<string, { clue: string; answer: string }>(writtenClues(book).map((c) => [c.hash, c])); const old = readBook(book); const problems: string[] = [];
  // Football clues that no rule can read, but that someone looked up.
  const failed = new URL('fact-check.json', CACHE); if (book === 'nfl' && existsSync(failed)) for (const f of JSON.parse(readFileSync(failed, 'utf8')) as Failed[]) known.set(clueHash(f.clue, f.answer), f);
  const today = new Date().toISOString().slice(0, 10); let added = 0;
  for (const l of readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim() || l.startsWith('#')) continue;
    const [hash, how = '', proof = ''] = l.split('\t'); const c = known.get(hash); const bad = c ? badProof(c, how, proof) : 'no clue has this hash (was it changed after the check?)';
    if (bad) problems.push(`${hash} ${c?.answer ?? ''}: ${bad}`); else { old.set(hash, { hash, date: today, how: how as 'S' | 'K', answer: c!.answer, proof }); added++; }
  }
  if (problems.length) { console.error(`Nothing was recorded.\n${problems.join('\n')}`); process.exit(1); }
  // Lines of clues that are gone, in the order of the source files. Football keeps the ones about generated clues.
  const kept = [...writtenClues(book).map((c) => c.hash).filter((h) => old.has(h)), ...(book === 'nfl' ? [...old.keys()].filter((h) => !writtenClues(book).some((c) => c.hash === h)) : [])];
  writeBook(book, [...new Set(kept)].map((h) => old.get(h)!)); console.log(`${added} recorded, ${unchecked(book).length} still to check`);
}

if (process.argv[1]?.replace(/\/index\.ts$/, '').endsWith('fact-check')) {
  const [what, mode, file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const book = mode as Book; if (what && !['pop', 'classic', 'nfl'].includes(book)) { console.error('Say which mode: pop, classic or nfl'); process.exit(1); }
  if (what === 'pending') for (const c of unchecked(book)) console.log(`${c.hash}\t${c.where}\t${c.clue}\t= ${c.answer}\tX ${c.wrong.join('; ')}${c.also.length ? `\tALSO ${c.also.join('; ')}` : ''}`);
  else if (what === 'approve') approve(book, file);
  else await football(process.argv.includes('--prune'));
}
