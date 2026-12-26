// Wrong answers for number questions (years, counts, scores), spread around the right one so
// that its place among the sorted choices says nothing. The question builder and the game both use these.

/** Picks `count` of `items`, in random order. */
function sample<T>(items: T[], count: number, random: () => number): T[] {
  const left = [...items];
  const out: T[] = [];
  while (left.length && out.length < count) out.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return out;
}

/** A whole number from `lo` to `hi`, both included. */
const between = (lo: number, hi: number, random: () => number) => lo + Math.floor(random() * (hi - lo + 1));

/**
 * `count` wrong answers from the ones below and above the right one. 4-Choice shows only the first
 * three, so the right answer's place among those is drawn first (lowest to highest, all as likely),
 * then its place among them all.
 */
function drawAround<T>(below: T[], above: T[], count: number, random: () => number): T[] {
  const lead = Math.min(3, count), rest = count - lead;
  if (below.length + above.length < count) return [...sample(below, count, random), ...sample(above, count, random)];
  const leadLows = between(Math.max(0, lead - above.length), Math.min(lead, below.length), random);
  const restLows = between(Math.max(0, rest - (above.length - (lead - leadLows))), Math.min(rest, below.length - leadLows), random);
  const lows = sample(below, leadLows + restLows, random), highs = sample(above, count - leadLows - restLows, random);
  const front = [...lows.splice(0, leadLows), ...highs.splice(0, lead - leadLows)];
  return [...sample(front, lead, random), ...sample([...lows, ...highs], rest, random)];
}

/** Wrong answers for a number or a year: within `reach` steps of it, between `min` and `max`. */
export function numbersAround(
  answer: number,
  count: number,
  random: () => number,
  {min = 0, max = Infinity, step = 1, reach = 7, skip = () => false}: {min?: number; max?: number; step?: number; reach?: number; skip?: (n: number) => boolean} = {}
): number[] {
  const side = (dir: 1 | -1, far: number) =>
    Array.from({length: far}, (_, i) => answer + dir * (i + 1) * step).filter((n) => n >= min && n <= max && !skip(n));
  // Further out only when the numbers close by run out (a year close to today, a one-loss season).
  let far = reach;
  while (far < 60 && side(-1, far).length + side(1, far).length < count) far++;
  return drawAround(side(-1, far), side(1, far), count, random);
}

// Points a team often ends a game with. 1, 2, 4, 5, 8, 11 and 18 are rare enough to look made up.
const SCORES = [0, 3, 6, 7, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 48, 49, 51, 52, 55, 56];

/** Wrong final scores for "31-20": believable ones, some with more points in all and some with fewer. */
export function scoresAround(answer: string, count: number, random: () => number, skip: (score: string) => boolean = () => false): string[] {
  const m = answer.match(/^(\d+)\s*[-\u2013]\s*(\d+)$/);
  if (!m) return [];
  const [won, lost] = [Number(m[1]), Number(m[2])];
  const total = won + lost;
  const near = (n: number) => SCORES.filter((s) => s !== n && Math.abs(s - n) <= 10);
  const all = near(won).flatMap((a) => near(lost).map((b) => [a, b])).filter(([a, b]) => a > b && a + b !== total && !skip(`${a}-${b}`));
  const text = (list: number[][]) => list.map(([a, b]) => `${a}-${b}`);
  return drawAround(text(all.filter(([a, b]) => a + b < total)), text(all.filter(([a, b]) => a + b > total)), count, random);
}
