/**
 * The judge: is what a player typed or said the right answer?
 *
 * The rules, in plain words:
 *  - The answer itself always counts, however it is capitalized or punctuated, with or
 *    without "the", and wrapped in "who is ...", "what is ...", "I think it's ...".
 *  - People: the last name alone counts. When a first name comes with it, it has to be the
 *    same name: "Pat" for Patrick, "T J" for T.J., "Jon" for John, one slip in a long name.
 *    "Jim" is not John.
 *  - Teams: the nickname or the city alone counts (not a city two teams share), and a team
 *    that moved counts under each of its names.
 *  - Stadiums: the part that isn't "Stadium" or "Field" counts ("Lambeau"), unless two
 *    stadiums in the bank share it. "Stadium" alone never does.
 *  - Numbers, years and scores need the exact digits, said any way ("ninety eight yards").
 *  - Everything else is matched word for word, a small spelling slip in a word forgiven.
 *  - A reply that fits one of the clue's own wrong choices at least as well as it fits the
 *    answer is wrong, and so is a slip that spells another name the bank knows.
 *
 * What kind of thing an answer is comes with the clue (`kind`, from the question builder).
 */
import {collegeAliases} from './colleges';
import {
  AnswerKind,
  FIRST_NAME_GROUPS,
  FRANCHISE_NAMES,
  PEER_BANKS,
  QuestionClue,
  SHARED_TEAM_CITIES,
  TEAM_NICKNAMES,
  TriviaCategory,
  getAllCompiledCategories,
  isNameSuffix,
  kindOfClue,
  sanitizeAnswerChoice,
} from './triviaEngine';

// ===========================================================================
// WORDS: how an answer and a reply are read before they are compared
// ===========================================================================

/** A lookup table with nothing inherited, so a typed "constructor" or "toString" finds nothing in it. */
const table = <T>(entries: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), entries);

/** "XLII" -> 42, for Super Bowl numbers (0 when it isn't a Roman numeral). */
function romanNumber(word: string): number {
  if (!/^(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(word) || !word) return 0;
  const values: Record<string, number> = {i: 1, v: 5, x: 10, l: 50, c: 100};
  let total = 0;
  for (let i = 0; i < word.length; i++) {
    const now = values[word[i]];
    total += now < (values[word[i + 1]] ?? 0) ? -now : now;
  }
  return total;
}

/**
 * The words of an answer or a reply the way the judge compares them: lower case, no
 * punctuation, no "the". "T.J." and "t j" both read "tj", "A&M" and "a and m" both read
 * "am", "St. Louis" reads "saint louis" and "Ohio St." reads "ohio state", "forty niners"
 * reads "niners", "4th" reads "4". Brackets are read like any punctuation: "Miami (Ohio)"
 * reads "miami ohio". (A name shown on a card has had its bracketed note taken off already.)
 */
const I_VERBS = new Set(['think', 'guess', 'believe', 'say', 'said', 'would', 'am', 'know', 'dont', 'mean']);

export function judgeWords(raw: string, numerals = true): string[] {
  const text = (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // accents
    .replace(/[.'`"\u2018\u2019\u201c\u201d]/g, '') // T.J. -> tj, O'Connell -> oconnell
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1') // 1,234 -> 1234
    .replace(/@/g, ' at ')
    .replace(/\s*&\s*/g, (m) => (m.length > 1 ? ' ' : '')) // AT&T -> att, William & Mary -> william mary
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!text) return [];
  const words = text.split(' ');
  const out: string[] = [];
  let spelling = false; // the last word so far is letters said one at a time ("t j")
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    if (w === 'the' || w === 'and') continue;
    if (/^\d+(st|nd|rd|th)$/.test(w)) w = w.replace(/\D+$/, '');
    else if (w === 'st') w = i === words.length - 1 ? 'state' : 'saint';
    else if (w === '49ers' || w === '49er' || w === '9ers' || w === 'niner' || w === 'fortyniners') w = 'niners';
    const prev = out[out.length - 1];
    // "forty niners", "49 ers", "forty nine ers"
    if (w === 'niners' && (prev === 'forty' || prev === '40')) {
      out[out.length - 1] = 'niners';
      continue;
    }
    if (w === 'ers' && prev === '49') {
      out[out.length - 1] = 'niners';
      continue;
    }
    if (w === 'ers' && prev === 'nine' && out[out.length - 2] === 'forty') {
      out.splice(out.length - 2, 2, 'niners');
      continue;
    }
    // "Super Bowl XLII" is Super Bowl 42, so the number has to be the right one.
    if (prev === 'bowl' && out[out.length - 2] === 'super' && romanNumber(w)) w = String(romanNumber(w));
    // A letter said on its own ("t j"), but not the "I" of "I think".
    const letter = /^[a-z]$/.test(w) && !(w === 'i' && I_VERBS.has(words[i + 1]));
    if (letter && spelling) {
      out[out.length - 1] += w;
      continue;
    }
    spelling = letter;
    out.push(w);
  }
  if (out.length > 1 && (out[0] === 'a' || out[0] === 'an')) out.shift();
  // A sequel or a king's number at the end reads the same in Roman numerals and digits:
  // "Spider-Man III" is "Spider-Man 3", "Rocky 3" is "Rocky III". Only a numeral of two or
  // more letters, so the "I" of "The King and I" and the "X" of "Malcolm X" stay words.
  // No sequel is numbered 50 or more, and the "Li" of "Chun-Li" is a name.
  const last = out[out.length - 1];
  if (numerals && out.length > 1 && last.length > 1 && /^[ivx]+$/.test(last) && romanNumber(last)) out[out.length - 1] = String(romanNumber(last));
  return out;
}

const squeeze = (raw: string) => judgeWords(raw).join('');

// What people say around an answer. Longest first, and never the whole reply.
const LEAD_INS: string[][] = [
  'who is', 'who are', 'who was', 'who were', 'whos', 'what is', 'what are', 'what was', 'what were', 'whats',
  'where is', 'wheres', 'when is', 'when was', 'is it', 'was it', 'it is', 'it was', 'its', 'it has to be', 'it must be',
  'it would be', 'that is', 'thats', 'that was', 'that would be', 'this is', 'i think', 'i believe', 'i guess', 'i say',
  'i would say', 'id say', 'ill say', 'ill go with', 'im going with', 'i am going with', 'im going to say', 'im gonna say',
  'lets go with', 'lets say', 'going with', 'go with', 'gotta be', 'got to be', 'has to be', 'must be', 'would be',
  'my answer is', 'answer is', 'my guess is', 'final answer', 'um', 'uh', 'er', 'hmm', 'ok', 'okay', 'oh', 'well', 'so',
  'yeah', 'maybe', 'probably', 'is', 'it', 'be',
]
  .map((p) => p.split(' '))
  .sort((a, b) => b.length - a.length);
const SIGN_OFFS: string[][] = [
  'i think', 'i guess', 'i believe', 'i say', 'i would say', 'is it', 'isnt it', 'final answer', 'for sure', 'maybe', 'probably', 'right', 'please',
]
  .map((p) => p.split(' '))
  .sort((a, b) => b.length - a.length);

/** The reply without "who is", "I think it's" in front or "I think", "right?" behind. */
function withoutPhrasing(words: string[]): string[] {
  let out = words;
  for (let again = true; again; ) {
    again = false;
    for (const lead of LEAD_INS) {
      if (out.length > lead.length && lead.every((w, i) => out[i] === w)) {
        out = out.slice(lead.length);
        again = true;
        break;
      }
    }
  }
  for (let again = true; again; ) {
    again = false;
    for (const end of SIGN_OFFS) {
      const at = out.length - end.length;
      if (at > 0 && end.every((w, i) => out[at + i] === w)) {
        out = out.slice(0, at);
        again = true;
        break;
      }
    }
  }
  // "what is a Hail Mary": the article goes with the phrasing.
  if (out.length < words.length && out.length > 1 && (out[0] === 'a' || out[0] === 'an')) out = out.slice(1);
  return out;
}

/** The ways to read a reply: as said, and without the phrasing around it. */
function readings(raw: string): string[][] {
  const said = judgeWords(raw);
  if (!said.length) return [];
  const plain = withoutPhrasing(said);
  const out = plain.length === said.length ? [said] : [said, plain];
  // "Mt. Everest" is Mount Everest. Read both ways, because "mt" can also be "M&T"
  // ("mt bank stadium"), and that has to keep counting too.
  for (const words of [...out]) if (words.includes('mt')) out.push(words.map((w) => (w === 'mt' ? 'mount' : w)));
  return out;
}

// ===========================================================================
// SPELLING SLIPS
// ===========================================================================

/** How many slips apart two spellings are: a letter added, dropped or changed, or two swapped. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let before: number[] = [];
  let prev: number[] = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur: number[] = [i];
    for (let j = 1; j <= n; j++) {
      let best = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2] + 1);
      cur[j] = best;
    }
    before = prev;
    prev = cur;
  }
  return prev[n];
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

/**
 * How well a typed word stands for a name's word: 1 when it is that word, less for a slip
 * ("cheifs") or a word cut short ("mahome"), 0 when it is some other word.
 */
function wordScore(typed: string, word: string, threshold: number): number {
  if (typed === word) return 1;
  if (!typed || !word) return 0;
  const longer = Math.max(typed.length, word.length);
  if (Math.abs(typed.length - word.length) <= (1 - threshold) * longer) {
    const sim = similarity(typed, word);
    if (sim >= threshold) return sim;
  }
  if (typed.length >= 3 && typed.length >= word.length * 0.7 && word.includes(typed)) return typed.length / word.length;
  return 0;
}

// Little words that can go missing from a name without making it another name ("Legion of Boom").
const LINK_WORDS = new Set(['of', 'in', 'at', 'on', 'n', 'for']);

/**
 * How well a reply says a name made of words (a school, a stadium, a play): 1 for the name
 * itself. Each word may carry a slip, but it has to be that word, so "South Carolina" is not
 * North Carolina; and a whole word left off or added names something else, so "North
 * Carolina" is not North Carolina State. 0 when it doesn't say the name.
 */
function phraseScore(input: string[], name: string[], threshold: number): number {
  if (input.join('') === name.join('')) return 1;
  const x = input.filter((w) => !LINK_WORDS.has(w));
  const y = name.filter((w) => !LINK_WORDS.has(w));
  if (!x.length || !y.length) return 0;
  if (x.join('') === y.join('')) return 0.99;
  const fewer = x.length < y.length && x.every((w) => y.includes(w));
  const more = x.length > y.length && y.every((w) => x.includes(w));
  if (fewer || more) return 0;
  const xs = x.join(' ');
  const ys = y.join(' ');
  if (x.length === y.length) {
    if (x.every((w, i) => wordScore(w, y[i], threshold) > 0)) {
      const sim = similarity(xs, ys);
      if (sim >= threshold) return Math.min(sim, 0.98);
    }
  } else {
    // The words fall differently ("met life" for MetLife), so compare the letters, strictly.
    const sim = similarity(x.join(''), y.join(''));
    if (sim >= Math.max(threshold, 0.85)) return Math.min(sim, 0.98);
  }
  // Cut short: "immaculate recep".
  if (xs.length >= 3 && xs.length >= ys.length * 0.7 && ys.includes(xs)) return xs.length / ys.length;
  return 0;
}

// ===========================================================================
// HOW WELL A REPLY FITS A NAME
// ===========================================================================

// A reply is scored against the answer and against each wrong choice, and the best fit wins.
const EXACT = 1; // the name itself
const SAME = 0.95; // the name another way: "Pat" for Patrick, "KC" for Kansas City
const SHORT = 0.9; // a short form that stands for it: the last name, the nickname, the city
const SLIP = 0.89; // times how alike they are: a misspelling never beats any of the above

interface Hit {
  score: number;
  /** What was matched. Two names matched through the same shared form (one last name) tie. */
  form: string;
}

interface Person {
  is: 'person';
  all: string;
  first: string[];
  /** Other first names the bank lists for them ("thomas" for Tom Brady). */
  firsts: string[];
  last: string;
  /** The last name word by word: one for most, two for "Clinton-Dix". */
  lastParts: string[];
  /** "saint" in Amon-Ra St. Brown: part of the last name, often left off. */
  particle: string;
  suffix: string;
  phrases: string[][];
}
interface TeamName {
  city: string[];
  nick: string;
  all: string;
}
interface Team {
  is: 'team';
  names: TeamName[];
  phrases: string[][];
}
interface Stadium {
  is: 'stadium';
  phrases: string[][];
  /** The parts that aren't "Stadium" or "Field", when no other stadium shares them. */
  parts: string[][];
}
interface Phrase {
  is: 'phrase';
  phrases: string[][];
  /** A college: "University of Alabama" and "Ohio State University" are the school. */
  school?: boolean;
}
type Thing = Person | Team | Stadium | Phrase;

const better = (a: Hit | null, score: number, form: string): Hit | null => (score > 0 && (!a || score > a.score) ? {score, form} : a);

/** Listed names said in full: the name itself, or a slip away from it. */
function matchPhrases(input: string[], phrases: string[][], threshold: number, best: Hit | null = null): Hit | null {
  for (const p of phrases) {
    const s = phraseScore(input, p, threshold);
    best = better(best, s === 1 ? EXACT : SLIP * s, `name:${p.join('')}`);
  }
  return best;
}

// ---- People ---------------------------------------------------------------------------

// Spellings that are one first name to the judge. They stay apart in personKey(), which
// tells people apart for repeats; here a reply only has to mean the right person.
export const SAME_FIRST_NAMES: string[][] = [
  ...FIRST_NAME_GROUPS,
  ['jon', 'john'], ['sean', 'shawn', 'shaun'], ['brian', 'bryan'], ['eric', 'erik'], ['marc', 'mark'], ['jeff', 'geoff'],
  ['alan', 'allen', 'allan'], ['cris', 'chris', 'kris'], ['darrell', 'darryl', 'daryl', 'darrel'], ['stefon', 'stephon', 'stefan'],
  ['dick', 'richard'], ['art', 'arthur'], ['doug', 'douglas'], ['marv', 'marvin'], ['gene', 'eugene'], ['lou', 'louis'],
  ['ernie', 'ernest'], ['stan', 'stanley'], ['norm', 'norman'], ['cliff', 'clifford'],
];
// Everyday first names. With the names in the bank, these are what a slip in a short first
// name must not spell: "Tim Brady" and "Ron Gruden" are other people.
const COMMON_FIRST_NAMES =
  'al bo cal cam dan don ed eli gus hal hue ian ike jay jeb jed jim joe jon kam ken kim kip kirk kurt curt lee len leo lou mac mel max ned pat ray rex rob rod ron roy sam sid stu tad ted tim tom ty van vic wes zac zeke abe ace art ben bob bud cy del dom doc dee drew duke earl fred gabe gary gene glen greg hank jack jake jeff joel joey john josh juan judd karl kyle lane luke lynn mark matt mike neil nick noah noel otto paul pete phil reed rich rick ross russ ryan sean seth stan todd tony trey troy walt will zach adam alan alex andy bart bert bill brad bret carl chad clay cody cole dale dana dave dean dick dirk doug eric evan'.split(
    ' '
  );
const sameFirstName = (a: string, b: string) => a === b || SAME_FIRST_NAMES.some((g) => g.includes(a) && g.includes(b));

const LAST_NAME_PARTICLES = new Set(['saint', 'de', 'del', 'di', 'da', 'la', 'le', 'van', 'von', 'der']);
// What a reply may end a name with, and the suffix it stands for.
const SUFFIX_SAID: Record<string, string> = table({
  jr: 'jr', junior: 'jr', sr: 'sr', senior: 'sr', ii: 'ii', second: 'ii', '2': 'ii', iii: 'iii', third: 'iii', '3': 'iii',
  iv: 'iv', fourth: 'iv', '4': 'iv', v: 'v',
});

function personOf(name: string, aliases: string[]): Person | Phrase {
  const spoken = sanitizeAnswerChoice(name).trim().split(/\s+/);
  let suffix = '';
  // "Odell Beckham Jr." goes by "Beckham": the ending isn't the last name.
  while (spoken.length > 2 && isNameSuffix(spoken[spoken.length - 1])) suffix = judgeWords(spoken.pop()!).join('');
  const words = judgeWords(spoken.join(' '));
  const lastWords = judgeWords(spoken[spoken.length - 1]).length;
  if (words.length < 2 || !lastWords || lastWords >= words.length) return {is: 'phrase', phrases: uniquePhrases([name, ...aliases])};
  const first = words.slice(0, -lastWords);
  let particle = '';
  if (first.length > 1 && LAST_NAME_PARTICLES.has(first[first.length - 1])) particle = first.pop()!;
  const person: Person = {
    is: 'person',
    all: judgeWords(name).join(''),
    first,
    firsts: [],
    last: words.slice(-lastWords).join(''),
    lastParts: words.slice(-lastWords),
    particle,
    suffix,
    phrases: [],
  };
  for (const alias of aliases) {
    const a = judgeWords(alias);
    const text = a.join('');
    if (!text || text === person.all || text === person.last || text === particle + person.last) continue;
    // "thomas brady" lists another first name; "tb12" and "broadway joe" stand on their own.
    let listedFirst = '';
    for (let k = 1; k < a.length && !listedFirst; k++) {
      const end = a.slice(-k).join('');
      if (end === person.last || end === particle + person.last) listedFirst = a.slice(0, -k).join('');
    }
    if (listedFirst) person.firsts.push(listedFirst);
    else person.phrases.push(a);
  }
  return person;
}

/** How a typed first name fits: the same name, a form of it, an initial, or one slip. */
function firstNameFit(typed: string, p: Person, firstNames: Set<string>): {score: number; edits: number} | null {
  const own = p.first.join('');
  if (typed === own) return {score: EXACT, edits: 0};
  // Part of a longer first name: "joe" for Mean Joe Greene, "too tall" for Ed "Too Tall" Jones.
  for (let i = 0; i < p.first.length; i++) {
    for (let j = i + 1; j <= p.first.length; j++) {
      if (j - i < p.first.length && p.first.slice(i, j).join('') === typed) return {score: SAME, edits: 0};
    }
  }
  if (p.firsts.includes(typed)) return {score: SAME, edits: 0};
  // A form of their own first name only: "Jon" is short for Jonathan and a spelling of John,
  // but John Taylor is not Jonathan Taylor.
  if ([own, p.first[0]].some((n) => sameFirstName(typed, n))) return {score: SAME, edits: 0};
  // An initial, or the initials of a two-part first name.
  if (typed.length === 1 && typed === own[0]) return {score: SHORT, edits: 0};
  if (p.first.length > 1 && typed === p.first.map((w) => w[0]).join('')) return {score: SHORT, edits: 0};
  // One slip in a long name is a slip. In a short one it is only a slip when it doesn't
  // spell another first name: "tpm" is Tom, "Tim" is someone else. Initials have to be right.
  if (own.length >= 3 && editDistance(typed, own) === 1 && (own.length >= 5 || !firstNames.has(typed))) return {score: 0, edits: 1};
  return null;
}

function matchPerson(input: string[], p: Person, threshold: number, firstNames: Set<string>, turned = false): Hit | null {
  if (input.join('') === p.all) return {score: EXACT, form: `name:${p.all}`};
  let best = matchPhrases(input, p.phrases, threshold);
  let words = input;
  let suffix = '';
  const said = SUFFIX_SAID[words[words.length - 1]];
  if (words.length > 1 && said && (said !== 'v' || p.suffix === 'v')) {
    suffix = said;
    words = words.slice(0, -1);
  }
  // "Sr." typed for a "Jr." is a different man when both are on offer; no suffix is just short.
  const suffixFit = suffix === p.suffix ? 1 : suffix ? 0.85 : 0.97;
  for (const long of p.particle ? [true, false] : [false]) {
    const lastName = long ? p.particle + p.last : p.last;
    const lastParts = long ? [p.particle, ...p.lastParts] : p.lastParts;
    const nameWords = lastParts.length;
    for (let k = 1; k <= Math.min(words.length, 3); k++) {
      const typedWords = words.slice(-k);
      const typedLast = typedWords.join('');
      const typedFirst = words.slice(0, -k).join('');
      // Words run together are the last name only when they spell it ("mc caffrey"), unless it has that many words.
      if (typedLast !== lastName && k > nameWords) continue;
      // Word for word when the words line up: "Dan Dyke" is not a slip of "Van Dyke".
      if (typedLast !== lastName && k > 1 && k === nameWords && !typedWords.every((w, i) => wordScore(w, lastParts[i], threshold) > 0)) continue;
      if (!typedFirst) {
        const s = wordScore(typedLast, lastName, threshold);
        best = better(best, s === 1 ? Math.min(SHORT, suffixFit) : SLIP * s, `last:${p.last}`);
        continue;
      }
      const fit = firstNameFit(typedFirst, p, firstNames);
      if (!fit) continue;
      const edits = editDistance(typedLast, lastName);
      const cutShort = typedLast.length >= 3 && typedLast.length >= lastName.length * 0.7 && lastName.includes(typedLast);
      if (edits > Math.max(1, Math.floor((1 - threshold) * lastName.length)) && !cutShort) continue;
      if (!edits && !fit.edits) {
        best = better(best, Math.min(fit.score, suffixFit), `name:${p.all}`);
      } else {
        // The first name is right or one slip off, so only the slips count against the whole name.
        const sim = 1 - (edits + fit.edits) / (typedFirst.length + 1 + Math.max(typedLast.length, lastName.length));
        if (sim >= threshold) best = better(best, SLIP * sim, `name:${p.all}`);
      }
    }
  }
  // "Brady, Tom": the last name first.
  if (!best && !turned && input.length === 2) {
    const hit = matchPerson([input[1], input[0]], p, threshold, firstNames, true);
    if (hit) return {score: Math.min(hit.score, SAME), form: hit.form};
  }
  return best;
}

// ---- Teams ----------------------------------------------------------------------------

const NICKNAME_WORDS = [...TEAM_NICKNAMES, 'Football Team'].map((n) => judgeWords(n));
const SHARED_CITIES = new Set([...SHARED_TEAM_CITIES].map(squeeze));

function teamNameOf(name: string): TeamName | null {
  const words = judgeWords(name);
  if (!words.length) return null;
  const nick = NICKNAME_WORDS.find((n) => words.length >= n.length && n.every((w, i) => words[words.length - n.length + i] === w));
  // A team from outside the list ("Canton Bulldogs") still reads as a city and a nickname.
  const size = nick ? nick.length : words.length > 1 ? 1 : 0;
  if (!size) return null;
  return {city: words.slice(0, -size), nick: words.slice(-size).join(''), all: words.join('')};
}

/** Every name one franchise has gone by, the given one first. */
function franchiseNames(name: string): string[] {
  const key = squeeze(name);
  const group = FRANCHISE_NAMES.find((g) => g.some((n) => squeeze(n) === key));
  return group ? [name, ...group.filter((n) => squeeze(n) !== key)] : [name];
}

function teamOf(name: string, aliases: string[]): Team | Phrase {
  const names = franchiseNames(name).map(teamNameOf).filter((n): n is TeamName => Boolean(n));
  if (!names.length) return {is: 'phrase', phrases: uniquePhrases([name, ...aliases])};
  const own = new Set<string>(names.flatMap((n) => [n.all, n.nick, n.city.join('')]));
  // Whatever else the bank lists ("bucs", "72 dolphins"), but never a city two teams share.
  const phrases = uniquePhrases(aliases).filter((p) => !own.has(p.join('')) && !SHARED_CITIES.has(p.join('')));
  return {is: 'team', names, phrases};
}

/** "kc" for Kansas City, "stl" for St. Louis, "nyg" for the New York Giants. */
function abbreviates(typed: string, city: string[], nick: string): boolean {
  const letters = city.join('');
  if (typed.length < 2 || typed.length > 3 || typed[0] !== letters[0]) return false;
  const initials = city.map((w) => w[0]).join('');
  if (typed === initials || typed === initials + nick[0]) return true;
  let at = 0;
  for (const ch of letters) if (ch === typed[at]) at++;
  return at === typed.length;
}

// What fans call them. Read as the nickname, for the answer and for the wrong choices alike.
const TEAM_SLANG: Record<string, string> = table({
  pats: 'patriots', bucs: 'buccaneers', buccs: 'buccaneers', jags: 'jaguars', cards: 'cardinals', vikes: 'vikings', fins: 'dolphins',
  phins: 'dolphins', hawks: 'seahawks', pack: 'packers', skins: 'redskins', bolts: 'chargers', gmen: 'giants',
});

function matchTeam(said: string[], team: Team, threshold: number): Hit | null {
  const input = said.map((w) => TEAM_SLANG[w] ?? w);
  const typed = input.join('');
  let best = matchPhrases(input, team.phrases, threshold);
  for (const n of team.names) {
    if (typed === n.all) return {score: EXACT, form: `name:${n.all}`};
    const city = n.city.join('');
    // The nickname alone.
    const alone = wordScore(typed, n.nick, threshold);
    best = better(best, alone === 1 ? SHORT : SLIP * alone, `nick:${n.nick}`);
    // The city alone, unless two teams share it. Only the city in the answer itself: "Baltimore"
    // is not the Indianapolis Colts and "Houston" is not the Tennessee Titans.
    if (city && n === team.names[0] && !SHARED_CITIES.has(city)) {
      const s = phraseScore(input, n.city, threshold);
      best = better(best, s === 1 ? SHORT : SLIP * s, `city:${city}`);
    }
    // City and nickname: "kc chiefs", "kansas city cheifs", "72 dolphins".
    for (let k = 1; k <= Math.min(2, input.length - 1); k++) {
      const nickFit = wordScore(input.slice(-k).join(''), n.nick, threshold);
      if (!nickFit) continue;
      const where = input.slice(0, -k).filter((w) => !/^(\d\d|\d{4})$/.test(w)); // "72", "1972"
      if (!where.length) {
        best = better(best, nickFit === 1 ? SAME : SLIP * nickFit, `name:${n.all}`);
        continue;
      }
      if (!city) continue;
      const cityFit = where.join('') === city ? 1 : where.length === 1 && abbreviates(where[0], n.city, n.nick) ? SAME : phraseScore(where, n.city, threshold);
      if (!cityFit) continue;
      const fit = Math.min(nickFit, cityFit);
      best = better(best, fit >= SAME ? SAME : SLIP * fit, `name:${n.all}`);
    }
  }
  return best;
}

// ---- Stadiums -------------------------------------------------------------------------

// There has been one Superdome, one Metrodome, one Astrodome: the word alone names the building.
const ONE_OF_A_KIND = new Set(['superdome', 'metrodome', 'astrodome', 'silverdome', 'kingdome']);
const BUILDING_WORDS = new Set(['stadium', 'field', 'dome', 'coliseum', 'park', 'center', 'centre', 'arena', 'bowl', 'at', ...ONE_OF_A_KIND]);

/** "GEHA Field at Arrowhead Stadium" -> geha, arrowhead: what is left without the building words. */
function stadiumParts(words: string[]): string[][] {
  const parts: string[][] = [];
  let run: string[] = [];
  for (const w of [...words, 'stadium']) {
    if (!BUILDING_WORDS.has(w)) {
      run.push(w);
    } else if (run.length) {
      parts.push(run);
      run = [];
    }
  }
  return parts;
}

/** One building under a longer and a shorter name: every word of the shorter is in the longer. */
function sameBuilding(a: string[], b: string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.every((w) => w === 'at' || long.includes(w));
}

function stadiumOf(name: string, aliases: string[], sharedParts: Map<string, string[][]>, rivals: string[][]): Stadium {
  const phrases = uniquePhrases([name, ...aliases]);
  const own = phrases[0] ?? [];
  const parts: string[][] = [];
  phrases.forEach((p, i) => {
    for (const part of stadiumParts(p)) {
      const text = part.join('');
      // "Mercedes-Benz" could be the stadium or the Superdome, so there the whole name is needed.
      // A longer name of the same building ("GEHA Field at Arrowhead Stadium") is not another stadium.
      // The clue's own wrong choices count as well as the stadiums the bank knows.
      const others = [...(sharedParts.get(text) ?? []), ...rivals.filter((r) => stadiumParts(r).some((x) => x.join('') === text))];
      if (others.some((other) => !sameBuilding(other, p))) continue;
      // An older name of the building lends its part too ("reliant"), but a nickname the bank
      // lists ("LA Coliseum", "Memorial Coliseum") doesn't make "la" or "memorial" enough.
      if (i > 0 && (text.length < 3 || part.every((w) => own.includes(w)))) continue;
      if (!parts.some((x) => x.join('') === text)) parts.push(part);
    }
  });
  return {is: 'stadium', phrases, parts};
}

function matchStadium(input: string[], stadium: Stadium, threshold: number): Hit | null {
  let best = matchPhrases(input, stadium.phrases, threshold);
  if (best && best.score === EXACT) return best;
  if (input.length === 1 && ONE_OF_A_KIND.has(input[0]) && stadium.phrases.some((p) => p.includes(input[0]))) best = better(best, SHORT, `part:${input[0]}`);
  // "lambeau", "arrowhead stadium", "soldier": the building word may be missing or the wrong one.
  const said = input.filter((w) => !BUILDING_WORDS.has(w));
  if (!said.length) return best;
  for (const part of stadium.parts) {
    const s = phraseScore(said, part, threshold);
    best = better(best, s === 1 ? SHORT : SLIP * s, `part:${part.join('')}`);
  }
  if (stadium.parts.length > 1 && said.join('') === stadium.parts.map((p) => p.join('')).join('')) best = better(best, SHORT, `part:${said.join('')}`);
  return best;
}

// ---- Any kind -------------------------------------------------------------------------

function uniquePhrases(names: string[]): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const name of names) {
    const words = judgeWords(name);
    const key = words.join(' ');
    if (!words.length || seen.has(key)) continue;
    seen.add(key);
    out.push(words);
  }
  return out;
}

function thingOf(kind: AnswerKind, name: string, aliases: string[], known: KnownNames, rivals: string[] = []): Thing {
  if (kind === 'person') return personOf(name, aliases);
  if (kind === 'team') return teamOf(name, aliases);
  if (kind === 'stadium') return stadiumOf(name, aliases, known.stadiumParts, rivals.map((r) => judgeWords(r)));
  if (kind === 'college') return {is: 'phrase', phrases: uniquePhrases([name, ...aliases, ...collegeAliases(name)]), school: true};
  return {is: 'phrase', phrases: uniquePhrases([name, ...aliases])};
}

function matchThing(input: string[], thing: Thing, threshold: number, known: KnownNames): Hit | null {
  if (thing.is === 'person') return matchPerson(input, thing, threshold, known.firstNames);
  if (thing.is === 'team') return matchTeam(input, thing, threshold);
  if (thing.is === 'stadium') return matchStadium(input, thing, threshold);
  const best = matchPhrases(input, thing.phrases, threshold);
  if (best || !thing.school) return best;
  const school = input.filter((w) => w !== 'university' && w !== 'univ');
  if (!school.length || school.length === input.length) return best;
  const hit = matchPhrases(school, thing.phrases, threshold);
  return hit ? {score: Math.min(hit.score, SAME), form: hit.form} : null;
}

// ===========================================================================
// NUMBERS: digits must match, said any way
// ===========================================================================

const ONES: Record<string, number> = table({
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
});
const TENS: Record<string, number> = table({
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50,
});

/** Number words as digits: "twenty nine" -> 29, "three hundred five" -> 305, "two thousand ten" -> 2010, "third" -> 3. */
function numbersAsDigits(words: string[]): string[] {
  const out: string[] = [];
  // A number under 100 starting at word i: its value and how many words it took.
  const small = (i: number): [number, number] | null => {
    const w = words[i];
    if (w === undefined) return null;
    if (w in TENS) {
      const unit = words[i + 1] !== undefined && words[i + 1] in ONES ? ONES[words[i + 1]] : 0;
      return unit > 0 && unit < 10 ? [TENS[w] + unit, 2] : [TENS[w], 1];
    }
    return w in ONES ? [ONES[w], 1] : null;
  };
  // The same, with "hundred": "three hundred five".
  const upTo999 = (i: number): [number, number] | null => {
    const head = small(i);
    if (!head) return null;
    let [value, used] = head;
    if (words[i + used] === 'hundred' && value > 0 && value < 10) {
      value *= 100;
      used++;
      const rest = small(i + used);
      if (rest) {
        value += rest[0];
        used += rest[1];
      }
    }
    return [value, used];
  };
  for (let i = 0; i < words.length; ) {
    const head = upTo999(i);
    if (!head) {
      out.push(words[i++]);
      continue;
    }
    let [value, used] = head;
    if (words[i + used] === 'thousand' && value > 0 && value < 1000) {
      value *= 1000;
      used++;
      const rest = upTo999(i + used);
      if (rest) {
        value += rest[0];
        used += rest[1];
      }
    }
    out.push(String(value));
    i += used;
  }
  return out;
}

const isDigits = (w: string) => /^\d+$/.test(w);
const LITTLE_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'is', 'it', 'and', 'for', 'at', 'my', 'no', 'number']);

// Words a player may say around a number without it counting against them ("I guess 7",
// "98 yards", "in 1985", "23 to 16").
const NUMBER_FILLER = new Set([
  'round', 'guess', 'maybe', 'pick', 'answer', 'it', 'was', 'be', 'would', 'like', 'er', 'hmm', 'okay', 'ok', 'yeah', 'final', 'score',
  'a', 'an', 'um', 'uh', 'is', 'its', 'i', 'think', 'say', 'number', 'to', 'in', 'about', 'around', 'exactly', 'total', 'of', 'season', 'year', 'dash',
  'yards', 'yard', 'yds', 'points', 'point', 'pts', 'touchdowns', 'touchdown', 'tds', 'td', 'wins', 'win', 'losses', 'loss', 'games', 'game',
  'sacks', 'sack', 'catches', 'receptions', 'interceptions', 'ints', 'picks', 'seconds', 'minutes', 'years', 'seasons', 'times', 'carries',
  'completions', 'passes', 'attempts', 'players', 'teams',
]);

/**
 * For answers with a number in them ("Round 7", "23-16", "1985", "Super Bowl 50"): the digits
 * must be the same, and so must the words around them. "pizza 7" is not "Round 7". A word close
 * to one of the answer's own ("rnd", "bowel") still passes, so small slips don't cost a clue.
 */
function saysNumber(input: string[], answer: string[]): boolean {
  const want = numbersAsDigits(answer);
  const got = numbersAsDigits(input);
  // "07" is 7.
  const wantDigits = want.filter(isDigits).map((d) => String(Number(d)));
  const gotDigits = got.filter(isDigits).map((d) => String(Number(d)));
  // "nineteen eighty five" is 1985 and "twelve thirty four" is 1,234.
  const sameDigits = gotDigits.join(' ') === wantDigits.join(' ') || (wantDigits.length === 1 && gotDigits.length === 2 && gotDigits.join('') === wantDigits[0]);
  if (!sameDigits) return false;
  const known = want.filter((w) => !isDigits(w));
  return got.every((w) => isDigits(w) || NUMBER_FILLER.has(w) || known.includes(w) || known.some((k) => k.length >= 3 && w.length >= 3 && similarity(w, k) >= 0.6));
}

// ===========================================================================
// WHAT THE BANK KNOWS: other real names, so a slip isn't taken for one
// ===========================================================================

interface KnownNames {
  /** Every answer and wrong choice, by kind, letters only. */
  names: Map<AnswerKind, Set<string>>;
  firstNames: Set<string>;
  /** A stadium name's part ("mercedesbenz") -> the stadium names in the bank that have it, as words. */
  stadiumParts: Map<string, string[][]>;
}
let knownFor: TriviaCategory[] | null = null;
let known: KnownNames | null = null;

function knownNames(): KnownNames {
  const categories = getAllCompiledCategories();
  if (known && knownFor === categories) return known;
  const names = new Map<AnswerKind, Set<string>>();
  const firstNames = new Set<string>([...SAME_FIRST_NAMES.flat(), ...COMMON_FIRST_NAMES]);
  const partOwners = new Map<string, string[][]>();
  const done = new Set<string>();
  const add = (kind: AnswerKind, name: string) => {
    // The same names come round again and again (32 teams across thousands of clues): read each once.
    if (done.has(`${kind}|${name}`)) return;
    done.add(`${kind}|${name}`);
    const words = judgeWords(sanitizeAnswerChoice(name));
    if (!words.length) return;
    if (!names.has(kind)) names.set(kind, new Set());
    names.get(kind)!.add(words.join(''));
    if (kind === 'person' && words.length > 1) {
      firstNames.add(words[0]);
      // Without the "Jr." too.
      if (words.length > 2 && SUFFIX_SAID[words[words.length - 1]]) names.get(kind)!.add(words.slice(0, -1).join(''));
    }
  };
  for (const person of [PEER_BANKS.nfl_qb, PEER_BANKS.nfl_rb, PEER_BANKS.nfl_wr_te, PEER_BANKS.nfl_defense, PEER_BANKS.nfl_coaches].flat()) add('person', person);
  for (const team of [...PEER_BANKS.nfl_teams, ...FRANCHISE_NAMES.flat()]) {
    add('team', team);
    const name = teamNameOf(team);
    if (name) names.get('team')!.add(name.nick);
  }
  for (const cat of categories) {
    for (const q of cat.clues) {
      const kind = q.kind ?? 'other';
      add(kind, q.correctAnswer);
      for (const d of q.distractors) add(kind, d);
      if (kind !== 'stadium') continue;
      // The wrong choices are stadiums too: "Mercedes-Benz" could be either building.
      for (const name of [q.correctAnswer, ...q.distractors]) {
        const words = judgeWords(sanitizeAnswerChoice(name));
        for (const part of stadiumParts(words)) {
          const owners = partOwners.get(part.join('')) ?? [];
          if (!owners.some((o) => o.join(' ') === words.join(' '))) owners.push(words);
          partOwners.set(part.join(''), owners);
        }
      }
    }
  }
  knownFor = categories;
  known = {names, firstNames, stadiumParts: partOwners};
  return known;
}

// ===========================================================================
// THE VERDICT
// ===========================================================================

interface Target {
  kind: AnswerKind;
  /** The answer's words when it is judged by its digits. */
  numbers: string[] | null;
  /** For a title or name with a number in it ("One Direction"), outside football: its telling words, one of which has to be said. */
  titleWords: string[];
  /** The other accepted names of an answer judged by its digits ("1d", "t2"), as words. */
  otherNames: string[][];
  exact: string;
  /** The answer's letters with no spaces and its Roman numerals left alone: "richardiii". */
  letters: string;
  answer: Thing;
  wrong: {name: string; thing: Thing}[];
  /** Wrong choices that are the answer under another name (a fault in the bank, never held against a reply). */
  sameAsAnswer: string[];
  known: KnownNames;
}
const targets = new WeakMap<QuestionClue, Target>();

function targetFor(clue: QuestionClue): Target {
  const names = knownNames();
  const cached = targets.get(clue);
  if (cached && cached.known === names) return cached;
  const kind = kindOfClue(clue);
  // The name as the card shows it: a note in brackets is not part of the answer.
  const shown = sanitizeAnswerChoice(clue.correctAnswer);
  const words = judgeWords(shown);
  const named = kind === 'person' || kind === 'team' || kind === 'college' || kind === 'stadium';
  const answer = thingOf(kind, shown, clue.aliases || [], names, (clue.distractors || []).map(sanitizeAnswerChoice));
  const numbers = !named && numbersAsDigits(words).some(isDigits) ? words : null;
  const target: Target = {
    kind,
    numbers,
    // In football a bare "7" is Round 7. Elsewhere "two" is not "A Tale of Two Cities".
    titleWords: numbers && kind === 'other' && clue.sport !== 'NFL' ? numbersAsDigits(numbers).filter((w) => !isDigits(w) && !LITTLE_WORDS.has(w)) : [],
    otherNames: numbers ? (clue.aliases || []).map((a) => judgeWords(a)).filter((a) => a.length > 0) : [],
    exact: words.join(''),
    letters: judgeWords(shown, false).join(''),
    answer,
    wrong: [],
    sameAsAnswer: [],
    known: names,
  };
  for (const listed of clue.distractors || []) {
    const name = sanitizeAnswerChoice(listed);
    const said = judgeWords(name);
    if (!said.length) continue;
    // The same franchise under its other name, or a name the bank itself lists as right.
    if (target.numbers && isOtherName(said, target.otherNames, 1)) {
      target.sameAsAnswer.push(listed);
      continue;
    }
    const asAnswer = target.numbers ? null : matchThing(said, answer, 0.75, names);
    if (said.join('') === target.exact || (asAnswer && asAnswer.score === EXACT)) target.sameAsAnswer.push(listed);
    else if (!target.numbers) target.wrong.push({name, thing: thingOf(kind, name, [], names)});
  }
  targets.set(clue, target);
  return target;
}

/** The clue's wrong choices that the judge counts as right: the answer under another name. */
export function wrongChoicesThatAreRight(clue: QuestionClue): string[] {
  return targetFor(clue).sameAsAnswer;
}

/** Whether the reply is one of an answer's other names. A name without a number in it may be misspelt a little. */
function isOtherName(input: string[], names: string[][], threshold: number): boolean {
  const typed = input.join('');
  const digits = numbersAsDigits(input);
  return names.some((name) => {
    if (name.join('') === typed || numbersAsDigits(name).join(' ') === digits.join(' ')) return true;
    return typed.length >= 5 && !/\d/.test(typed + name.join('')) && !digits.some(isDigits) && similarity(typed, name.join('')) >= Math.max(threshold, 0.8);
  });
}

const NOT_THE_LAST_NAME: Record<string, Set<string>> = table({
  mspacman: new Set(['pacman']),
  ladymacbeth: new Set(['macbeth']),
  shortround: new Set(['short']),
  artemis2: new Set(['artemis']),
});

function accepts(input: string[], target: Target, threshold: number): boolean {
  const typed = input.join('');
  if (typed === target.exact) return true;
  // A title in front of a name that is someone else: "Pac-Man" is not Ms. Pac-Man, and
  // "Macbeth" is not Lady Macbeth, even though a last name alone usually counts.
  if (NOT_THE_LAST_NAME[target.exact]?.has(typed)) return false;
  if (target.numbers) {
    if (target.otherNames.some((name) => name.join('') === typed)) return true;
    // Where the answer ends in a number, so does the reply: "Grand Theft Auto V" is number 5, not a
    // slip in Grand Theft Auto VI, and "Maroon V" is Maroon 5.
    const end = input[input.length - 1];
    if (input.length > 1 && /^[ivx]$/.test(end) && isDigits(numbersAsDigits(target.numbers).pop() ?? '')) input = [...input.slice(0, -1), String(romanNumber(end))];
    if (isOtherName(input, target.otherNames, threshold)) return true;
    const said = numbersAsDigits(input).filter((w) => !isDigits(w));
    const titled = target.titleWords.length === 0 || said.some((w) => target.titleWords.some((t) => similarity(w, t) >= 0.6));
    return titled && saysNumber(input, target.numbers);
  }
  const hit = matchThing(input, target.answer, threshold, target.known);
  if (!hit) return false;
  if (hit.score >= EXACT) return true;
  // One of the clue's own wrong choices fits at least as well: then that is what was said.
  // The same shared form goes to the answer, so "Johnson" still counts with two Johnsons on offer.
  for (const wrong of target.wrong) {
    const other = matchThing(input, wrong.thing, threshold, target.known);
    if (other && (other.score > hit.score || (other.score === hit.score && other.form !== hit.form))) return false;
  }
  // A slip that spells another name the bank knows is that name: "Drew Lock" is not a
  // misspelt Andrew Luck, and "Samford" is not Stanford.
  if (hit.score < SHORT && target.known.names.get(target.kind)?.has(typed)) return false;
  return true;
}

/**
 * Whether a typed (or, in typed games, spoken) reply is the clue's answer. `threshold` is how
 * alike a misspelt word has to be to the real one (0.75: one slip in four letters).
 */
export function checkTypedAnswer(input: string, clue: QuestionClue, threshold = 0.75): boolean {
  // A phone's copy of the clue has no answer in it: nothing to judge, and no work to do there.
  if (!input || !input.trim() || !clue.correctAnswer) return false;
  const target = targetFor(clue);
  const said = readings(input);
  if (said.some((words) => accepts(words, target, threshold))) return true;
  // Typed without the space, "RichardIII" is still Richard III.
  const letters = judgeWords(input, false);
  if ([letters, withoutPhrasing(letters)].some((words) => words.join('') === target.letters)) return true;
  return threshold < 1 && said.some((words) => acceptsTitleSlip(words, target, clue, threshold));
}

const NUMBER_NAMES = new Set([
  ...Object.keys(ONES), ...Object.keys(TENS), 'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'billion',
  'half', 'dozen', 'none', 'once', 'twice',
]);
const QUANTITY_WORDS = new Set([
  ...NUMBER_FILLER, ...LITTLE_WORDS, 'week', 'weeks', 'day', 'days', 'hour', 'hours', 'month', 'months', 'chapter',
  'episode', 'level', 'stage', 'phase', 'part', 'quarter', 'down', 'period', 'inning', 'place', 'super', 'bowl',
  'degrees', 'feet', 'foot', 'miles', 'mile', 'meters', 'percent', 'dollars', 'cents', 'pounds', 'people',
  'minus', 'negative', 'nothing', 'nil', 'half', 'versus', 'vs', 'tie', 'tied',
]);
const isNumberName = (w: string) => NUMBER_NAMES.has(w) || isDigits(w);

/** One slip in a spelled-out number inside a title: "One Hudnred Years of Solitude". Never a different number, and never a round, score or other quantity. */
function acceptsTitleSlip(input: string[], target: Target, clue: QuestionClue, threshold: number): boolean {
  if (!target.numbers || target.kind !== 'other') return false;
  if (NOT_THE_LAST_NAME[target.exact]?.has(input.join(''))) return false;
  const typed = numbersAsDigits(input).join(' ');
  if ((clue.distractors || []).some((d) => numbersAsDigits(judgeWords(sanitizeAnswerChoice(d))).join(' ') === typed)) return false;
  for (const name of [target.numbers, ...target.otherNames]) {
    const telling = name.filter((w) => !isNumberName(w) && !QUANTITY_WORDS.has(w));
    if (!telling.length || !name.some(isNumberName)) continue;
    // "Round 7", "Super Bowl 50" and other numbered sequences stay exact.
    if (/^(round|week|season|chapter|episode|phase|level|super bowl|score)\b/.test(name.join(' '))) continue;
    if (input.length !== name.length) continue;
    for (let i = 0; i < name.length; i++) {
      const want = name[i], got = input[i];
      if (want === got || !NUMBER_NAMES.has(want) || want.length < 4) continue;
      if (!/^[a-z]+$/.test(got) || isNumberName(got) || editDistance(got, want) !== 1) continue;
      const fixed = [...input];
      fixed[i] = want;
      const wants = numbersAsDigits(name).filter(isDigits).join(' ');
      const gets = numbersAsDigits(fixed).filter(isDigits).join(' ');
      if (wants !== gets) continue;
      if (accepts(fixed, target, threshold)) return true;
    }
  }
  return false;
}

// ===========================================================================
// SPOKEN ANSWERS (voice input)
// ===========================================================================

interface SpokenOption {
  option: string;
  words: string[];
  /** Set when the option is all digits ("13", "Round 6", "29-13"): then the digits decide. */
  numeric: boolean;
}

function spokenOption(option: string): SpokenOption {
  const words = numbersAsDigits(judgeWords(sanitizeAnswerChoice(option)));
  return {option, words, numeric: words.some(isDigits) && words.every((w) => isDigits(w) || NUMBER_FILLER.has(w))};
}

/** Whether `words` holds all of `part`, in a row. */
function holds(words: string[], part: string[]): boolean {
  for (let i = 0; i + part.length <= words.length; i++) if (part.every((w, j) => words[i + j] === w)) return true;
  return false;
}

function spokenScore(heard: string[], o: SpokenOption): number {
  if (o.numeric) return saysNumber(heard, o.words) ? 1 : 0;
  const h = heard.join(' ');
  if (h === o.words.join(' ')) return 1;
  const said = new Set(heard);
  // "Jr." and "III" aren't said: leave them out of what has to be heard, and out of the last name.
  const words = [...o.words];
  while (words.length > 2 && SUFFIX_SAID[words[words.length - 1]]) words.pop();
  const tokens = words.filter((w) => w.length >= 3);
  const tokenHits = tokens.length ? tokens.filter((w) => said.has(w)).length / tokens.length : 0;
  // Saying only a last name or a nickname ("Mahomes", "Chiefs") counts as a strong match.
  const last = words[words.length - 1] || '';
  const lastHit = last.length >= 3 && said.has(last) ? 0.85 : 0;
  return Math.max(similarity(h, o.words.join(' ')), tokenHits, lastHit);
}

/**
 * Picks the multiple-choice option a player said out loud. `heard` holds the speech
 * recognizer's guesses, best first. Returns null when nothing matches clearly enough.
 */
export function matchSpokenOption(heard: string[], options: string[]): string | null {
  const said = heard.flatMap(readings).map(numbersAsDigits);
  const choices = options.map(spokenOption);
  // 1. An option said exactly wins, however close another option is ("Texas" next to "Texas A&M").
  for (const words of said) {
    const text = words.join('');
    const exact = choices.filter((o) => (o.numeric ? saysNumber(words, o.words) : o.words.join('') === text));
    if (exact.length === 1) return exact[0].option;
  }
  // 2. Options heard whole inside a longer reply: one of them, or the longest when the others
  // are inside it too ("North Carolina" inside "North Carolina State").
  for (const words of said) {
    const inside = choices.filter((o) => !o.numeric && o.words.length && holds(words, o.words));
    if (!inside.length) continue;
    const longest = inside.reduce((a, b) => (b.words.length > a.words.length ? b : a));
    if (inside.every((o) => o === longest || holds(longest.words, o.words))) return longest.option;
  }
  // 3. Otherwise the closest option, when it is clearly closer than the rest.
  let best: string | null = null;
  let bestScore = 0;
  let runnerUp = 0;
  for (const o of choices) {
    const score = Math.max(0, ...said.map((words) => spokenScore(words, o)));
    if (score > bestScore) {
      runnerUp = bestScore;
      bestScore = score;
      best = o.option;
    } else if (score > runnerUp) {
      runnerUp = score;
    }
  }
  return best && bestScore >= 0.6 && bestScore - runnerUp >= 0.1 ? best : null;
}

/**
 * For typed-answer mode: picks which of the recognizer's guesses to submit. Prefers a
 * guess that the judge accepts, since recognizers often mishear names on the first try.
 */
export function pickSpokenTypedAnswer(heard: string[], clue: QuestionClue, threshold = 0.75): string {
  const cleaned = heard.map((h) => h.trim()).filter(Boolean);
  return cleaned.find((h) => checkTypedAnswer(h, clue, threshold)) ?? cleaned[0] ?? '';
}
