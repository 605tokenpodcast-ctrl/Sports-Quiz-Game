// Judges every clue in the real bank the way the game does, typed and spoken, and fails on any miss.
// Usage: npx tsx tests/judging-battery.ts [bank.json]
//   JUDGE_REPO=/another/checkout runs the same battery against that code (before/after numbers).
//   JUDGE_SHOW=20 prints that many misses per check (default 8).
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const REPO = (process.env.JUDGE_REPO || fileURLToPath(new URL('..', import.meta.url))).replace(/\/$/, '');
const bankPath = process.argv[2] || `${REPO}/public/questions/nfl.json`;
const SHOW = Number(process.env.JUDGE_SHOW || 8);

const NICKNAMES = [
  'Cardinals', 'Falcons', 'Ravens', 'Bills', 'Panthers', 'Bears', 'Bengals', 'Browns', 'Cowboys', 'Broncos', 'Lions', 'Packers',
  'Texans', 'Colts', 'Jaguars', 'Chiefs', 'Raiders', 'Chargers', 'Rams', 'Dolphins', 'Vikings', 'Patriots', 'Saints', 'Giants',
  'Jets', 'Eagles', 'Steelers', '49ers', 'Seahawks', 'Buccaneers', 'Titans', 'Commanders', 'Oilers', 'Redskins',
];
const SHARED_CITIES = ['New York', 'Los Angeles'];
// First names a player might put in front of the right last name. None of them may pass for another.
const COMMON_FIRST_NAMES = [
  'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph', 'Thomas', 'Charles', 'Chris', 'Daniel', 'Matthew',
  'Anthony', 'Mark', 'Steven', 'Paul', 'Andrew', 'Josh', 'Kevin', 'Brian', 'George', 'Tim', 'Ron', 'Jeff', 'Ryan', 'Gary', 'Nick',
  'Eric', 'Jon', 'Larry', 'Justin', 'Scott', 'Brandon', 'Ben', 'Sam', 'Greg', 'Frank', 'Alex', 'Ray', 'Pat', 'Jack', 'Jerry', 'Tyler',
  'Aaron', 'Adam', 'Zach', 'Doug', 'Peter', 'Kyle', 'Bo', 'Jay', 'Jim', 'Joe', 'Bob', 'Tom', 'Dan', 'Mike', 'Matt', 'Tony', 'Drew',
  'Curt', 'Kurt', 'Marcus', 'Jalen', 'Eli', 'Peyton', 'Emmitt', 'Barry', 'Rob', 'Hue', 'Terry', 'Troy', 'Brett', 'Cam', 'Lamar',
];
// Short forms the brief names as the same first name, for a checkout that doesn't export its own table.
const FALLBACK_SAME_NAMES = [
  ['pat', 'patrick'], ['matt', 'matthew'], ['mike', 'michael'], ['jon', 'john'], ['steve', 'steven', 'stephen'], ['bill', 'william', 'will', 'billy'],
  ['bob', 'robert', 'rob', 'bobby'], ['tom', 'thomas', 'tommy'], ['joe', 'joseph', 'joey'], ['dan', 'daniel', 'danny'], ['dave', 'david'],
  ['chris', 'christopher'], ['tony', 'anthony'], ['jim', 'james', 'jimmy'], ['ben', 'benjamin'], ['nick', 'nicholas'], ['zach', 'zachary', 'zack'],
  ['josh', 'joshua'], ['drew', 'andrew', 'andy'], ['sam', 'samuel'], ['alex', 'alexander'], ['greg', 'gregory'], ['jeff', 'jeffrey'], ['ron', 'ronald'],
  ['tim', 'timothy'], ['ray', 'raymond'], ['larry', 'lawrence'], ['jerry', 'gerald'], ['doug', 'douglas'], ['pete', 'peter'], ['charles', 'charlie', 'chuck'],
  ['rich', 'richard', 'rick', 'dick'], ['eric', 'erik'], ['brian', 'bryan'], ['mark', 'marc'], ['kurt', 'curt'], ['cam', 'cameron'],
];

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const inWords = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));

function editDistance(a: string, b: string): number {
  const row = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(row[j] + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = row[j];
      row[j] = next;
    }
  }
  return row[b.length];
}

interface Check {
  must: boolean;
  /** What the judge should say: true = accept. */
  want: boolean;
  tries: number;
  misses: string[];
}

async function main() {
  const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
  (globalThis as any).fetch = async () => ({ok: true, json: async () => bank});
  // Wrong choices are padded at random when the bank loads. A fixed seed makes a run repeatable;
  // JUDGE_SEED tries another draw.
  let seed = Number(process.env.JUDGE_SEED || 1) >>> 0;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const T: any = await import(`${REPO}/triviaData.ts`);
  await T.loadExternalQuestionBank();
  const all: any[] = T.getActiveCategories().flatMap((c: any) => c.clues);
  const rawEntries = new Map<string, any>();
  for (const c of bank.categories ?? []) for (const e of c.entries ?? []) if (e.id) rawEntries.set(e.id, e);
  const withKind = [...rawEntries.values()].filter((e) => e.kind).length;

  const kindOf = (q: any): string =>
    T.kindOfClue ? T.kindOfClue(q) : q.categoryId?.startsWith('nfl_colleges_') ? 'college' : T.answerKind(q.correctAnswer);
  const sameNames: string[][] = T.SAME_FIRST_NAMES ?? FALLBACK_SAME_NAMES;
  const sameFirst = (a: string, b: string) => a === b || sameNames.some((g) => g.includes(a) && g.includes(b));
  const plain = (s: string) => s.toLowerCase().replace(/[.']/g, '').replace(/&/g, s.includes(' & ') ? ' ' : '').replace(/[^a-z0-9]+/g, ' ').trim();

  const checks = new Map<string, Check>();
  const record = (name: string, must: boolean, want: boolean, got: boolean, note: () => string) => {
    let c = checks.get(name);
    if (!c) checks.set(name, (c = {must, want, tries: 0, misses: []}));
    c.tries++;
    if (got !== want) c.misses.push(note());
  };
  const typed = (input: string, q: any): boolean => T.checkTypedAnswer(input, q, 0.75);
  const mic = (said: string, q: any): boolean => typed(T.pickSpokenTypedAnswer([said], q, 0.75), q);
  const right = (name: string, input: string, q: any, must = true) => {
    const note = (how: string) => () => `${how} "${input}" for "${q.correctAnswer}" [${q.id} ${q.categoryId}]`;
    record(`right: ${name}, typed`, must, true, typed(input, q), note('typed'));
    record(`right: ${name}, mic`, must, true, mic(input, q), note('said'));
  };
  const wrong = (name: string, input: string, q: any, must = true) =>
    record(`wrong: ${name}, typed`, must, false, typed(input, q), () => `typed "${input}" for "${q.correctAnswer}" [${q.id} ${q.categoryId}]`);

  // Stadium short names, and which of them more than one stadium in the bank goes by.
  const stadiumShort = (name: string) => name.match(/^(.*) (Stadium|Field|Dome|Superdome|Coliseum)$/);
  const shortOwners = new Map<string, Set<string>>();
  for (const q of all) {
    if (!stadiumShort(q.correctAnswer) || ['person', 'team', 'college'].includes(kindOf(q)) && T.kindOfClue) continue;
    for (const name of [q.correctAnswer, ...q.distractors]) {
      const m = stadiumShort(name);
      if (!m) continue;
      const key = plain(m[1]);
      if (!shortOwners.has(key)) shortOwners.set(key, new Set());
      shortOwners.get(key)!.add(plain(name));
    }
  }
  // Every person the bank names, by last name: the other real players a reply could mean.
  const lastNameOf = (name: string) => {
    const words = name.trim().split(/\s+/);
    while (words.length > 2 && /^(jr|sr|ii|iii|iv|v)\.?$/i.test(words[words.length - 1])) words.pop();
    return words.length > 1 ? words[words.length - 1] : '';
  };
  const peopleByLast = new Map<string, Set<string>>();
  for (const q of all) {
    if (kindOf(q) !== 'person') continue;
    for (const name of [q.correctAnswer, ...q.distractors]) {
      const last = plain(lastNameOf(name));
      if (!last) continue;
      if (!peopleByLast.has(last)) peopleByLast.set(last, new Set());
      peopleByLast.get(last)!.add(name);
    }
  }

  const kinds = new Map<string, number>();
  const bankFaults: string[] = [];
  for (const q of all) {
    const answer: string = q.correctAnswer;
    const kind = kindOf(q);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const lower = answer.toLowerCase();

    // (a) The answer itself, the ways people write it.
    right('exact', answer, q);
    right('lowercase', lower, q);
    right('no punctuation', plain(answer), q);
    right('"the ..."', `the ${lower}`, q);
    right(kind === 'person' ? '"who is ..."' : '"what is ..."', `${kind === 'person' ? 'who is' : 'what is'} ${lower}`, q);
    right('trailing "?"', `${lower}?`, q);

    if (kind === 'person') {
      const last = lastNameOf(answer);
      const first = plain(answer.trim().split(/\s+/)[0]);
      // A wrong choice that reads the same as the last word ("The Catch" on the Helmet Catch clue) wins it.
      const lastIsWrongChoice = q.distractors.some((d: string) => plain(d).replace(/^the /, '') === plain(last));
      if (last && !lastIsWrongChoice) {
        right('last name', last, q);
        right('last name, lowercase', last.toLowerCase(), q);
        // One letter left out of a long last name is still a typo.
        if (last.length >= 7) right('one typo in the last name', answer.replace(last, last.slice(0, 3) + last.slice(4)), q, false);
        // (c) The right last name behind somebody else's first name.
        for (const other of COMMON_FIRST_NAMES) {
          const o = other.toLowerCase();
          if (sameFirst(o, first) || (first.length >= 5 && editDistance(o, first) <= 1)) continue;
          // A name the bank itself lists as right ("thomas brady") is not somebody else.
          if ((q.aliases ?? []).some((a: string) => plain(a).split(' ')[0] === o)) continue;
          if (plain(answer).split(' ').slice(0, -1).includes(o)) continue;
          wrong('another first name + the last name', `${other} ${last}`, q);
        }
        // Another real player with the same last name, by full name.
        for (const other of peopleByLast.get(plain(last)) ?? []) {
          const o = plain(other).split(' ')[0];
          if (plain(other) === plain(answer) || sameFirst(o, first) || (first.length >= 5 && editDistance(o, first) <= 1)) continue;
          if ((q.aliases ?? []).some((a: string) => plain(a) === plain(other))) continue;
          wrong('another real player with that last name', other, q);
        }
      }
    }

    if (kind === 'team') {
      const nick = NICKNAMES.find((n) => answer.endsWith(` ${n}`));
      const city = nick ? answer.slice(0, -nick.length - 1) : '';
      if (nick && /^[A-Za-z. ]+$/.test(city)) {
        right('team nickname', nick.toLowerCase(), q);
        if (SHARED_CITIES.includes(city)) wrong('a city two teams share', city, q);
        else right('team city', city.toLowerCase(), q);
        if (nick === '49ers') right('"forty niners"', 'forty niners', q);
      }
    }

    const stadium = kind !== 'person' || !T.kindOfClue ? stadiumShort(answer) : null;
    if (stadium && kind !== 'team' && kind !== 'college') {
      const shared = (shortOwners.get(plain(stadium[1]))?.size ?? 0) > 1;
      if (shared) wrong('a stadium name two stadiums share', stadium[1], q);
      else right('stadium short name', stadium[1].toLowerCase(), q);
      // Unless the clue's writer listed it ("the Coliseum" for the Los Angeles Memorial Coliseum).
      const listed = (q.aliases ?? []).some((a: string) => plain(a).replace(/^the /, '') === plain(stadium[2]));
      // There is only one Superdome, so that word alone is an answer.
      if (stadium[2] === 'Superdome') right('"superdome"', 'superdome', q);
      else if (!listed) wrong('the building word alone', stadium[2], q);
    }

    if (/^\d{1,2}$/.test(answer)) {
      right('number in words', inWords(Number(answer)), q);
      right('number + unit', `${answer} yards`, q);
      wrong('another number', String(Number(answer) + 1), q);
    }
    const round = answer.match(/^Round (\d)$/);
    if (round) {
      right('"round three"', `round ${inWords(Number(round[1]))}`, q);
      wrong('unrelated word + the number', `pizza ${round[1]}`, q);
    }

    // (b) None of the clue's own wrong choices, typed exactly.
    const same: string[] = T.wrongChoicesThatAreRight ? T.wrongChoicesThatAreRight(q) : [];
    // What the bank file itself lists as wrong but the judge counts as right.
    for (const d of rawEntries.get(q.id)?.distractors ?? []) {
      if (!typed(d, q)) continue;
      const shown = q.distractors.some((x: string) => plain(x) === plain(d));
      bankFaults.push(`${q.id} "${answer}" lists "${d}" (${shown ? 'still on the card' : 'the game leaves it off the card'})`);
    }
    for (const d of q.distractors) {
      if (same.includes(d)) continue;
      wrong('own wrong choice', d, q);
    }

    // (d) Mic with choices: saying an option picks that option.
    for (const [mode, label] of [['STANDARD', '4-choice'], ['HARD', '8-choice']] as const) {
      const options: string[] = T.buildQuestionOptions(q, mode);
      for (const o of options) {
        const note = (said: string) => () => `said "${said}" on [${options.join(' | ')}] [${q.id}]`;
        record(`mic ${label}: the option, exactly`, true, true, T.matchSpokenOption([o], options) === o, note(o));
        record(`mic ${label}: the option, lowercase`, true, true, T.matchSpokenOption([o.toLowerCase()], options) === o, note(o.toLowerCase()));
      }
    }
  }

  console.log(`Bank: ${bankPath}`);
  console.log(`Code: ${REPO}`);
  console.log(`${all.length} clues, ${withKind} of them with a "kind" from the builder. Kinds: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}`);
  console.log('');
  let failed = 0;
  for (const [name, c] of [...checks].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ok = c.tries - c.misses.length;
    const bad = c.misses.length > 0;
    if (bad && c.must) failed++;
    const rate = `${c.want ? 'accepted' : 'rejected'} ${ok} of ${c.tries} (${((100 * ok) / c.tries).toFixed(1)}%)`;
    console.log(`${!bad ? 'ok  ' : c.must ? 'FAIL' : 'info'} ${name}: ${rate}`);
    for (const m of c.misses.slice(0, SHOW)) console.log(`       ${m}`);
    if (c.misses.length > SHOW) console.log(`       ... and ${c.misses.length - SHOW} more`);
  }
  console.log('');
  console.log(`${bankFaults.length} wrong choices in the bank file are the answer under another name (a fault in the bank, not held against a reply):`);
  for (const f of bankFaults) console.log(`       ${f}`);
  console.log('');
  console.log(failed ? `FAILED: ${failed} checks have misses` : 'judging battery ok');
  if (failed) process.exit(1);
}

main();
