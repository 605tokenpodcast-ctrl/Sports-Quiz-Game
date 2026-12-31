/**
 * Small wording helpers for the question builder, kept apart from it so they can be tested
 * (tests/builder-facts.ts): the builder itself can't be imported without running a whole build.
 */

/** Schools and leagues a host spells out, where the first letter's name starts with a vowel sound: "an LSU product". */
const SPELLED_OUT = /^(?:LSU|SMU|N\.C\.|NC|NFL|NFC|MVP|NCAA|SEC|FBS|FCS|FIU|FAU|HBCU|XFL)(?![A-Za-z])/;

/**
 * Should "a" in front of this word be "an"? "Eagles", "Ohio", "85-yard", "11-5", "LSU": yes.
 * "one-handed" ("wun"), "Ouachita" ("WASH-i-taw"), "110-yard", "USC", "Utah": no.
 * Words that start with U are left as the template wrote them: the ones the builder fills in
 * (UCLA, USC, Utah, UNLV) all take "a", and "undrafted" against "unanimous" can't be told apart by rule.
 */
export function takesAn(word: string): boolean {
  if (/^(?:8\d*|11|18)(?!\d)/.test(word)) return true; // eight, eighty-five, eleven, eighteen
  if (/^(?:one|once)(?![a-z])/i.test(word) || /^(?:eu|ew)/i.test(word) || /^Ouachita/.test(word)) return false;
  return /^[aeio]/i.test(word) || SPELLED_OUT.test(word);
}

/**
 * "a" becomes "an" where the next word needs it: "an 85-yard", "an Alabama product", "an Eagles
 * mainstay", "an LSU product". Templates write "a" and this puts it right once the name or number is in.
 * A capital "A" is only taken for the article at the start of a sentence ("Texas A&M" and "Plan A" are not).
 */
export const fixArticles = (text: string) =>
  text.replace(/\b([Aa]) (?=(\S+))/g, (all: string, a: string, word: string, at: number) => {
    const before = text.slice(0, at);
    const isArticle = a === 'a' ? /(?:^|[\s("“‘])$/.test(before) : /(?:^|[.:!?]["”’)]*\s)$/.test(before);
    return isArticle && takesAn(word) ? `${a}n ` : all;
  });

/**
 * A season's yardage, said so that the clue stays true when the source is a few yards off. The totals
 * are added up from play-by-play and can miss the official figure by a little: Arian Foster's 2010 is
 * 1,614 here and 1,616 in the record book, Mike Anderson's 2000 is 1,500 here and 1,487 there.
 * "more than 1,600" when it clears the hundred by 10 or more, "nearly 1,700" from 25 to 10 under it,
 * "about 1,500" within 10 either side.
 */
export function roughYards(yards: number): string {
  const say = (n: number) => n.toLocaleString('en-US');
  const near = Math.round(yards / 100) * 100;
  if (yards < 100 || Math.abs(yards - near) < 10) return `about ${say(yards < 100 ? Math.round(yards / 10) * 10 : near)}`;
  return yards % 100 >= 75 ? `nearly ${say(near)}` : `more than ${say(Math.floor(yards / 100) * 100)}`;
}

/**
 * A season's sacks, said so that half a sack either way keeps the clue true (Elvis Dumervil's 2009
 * is 16.5 here and 17 in the record book): "more than 16" for 16.5, and "about 12" for 12, which a
 * fan who knows he had 12 would not hear in "more than 11".
 */
export const roughSacks = (sacks: number): string => (Number.isInteger(sacks) ? `about ${sacks}` : `more than ${Math.floor(sacks)}`);

/** A count added up from play-by-play is one to three off the official one (Jon Kitna was sacked 51 times in
    2007, not 48), so "the most in the league" from such counts needs a lead no miscount can turn around. */
export const COUNT_LEAD = 3;
/** Sacks taken are the worst of them: Matt Cassel has 44 for 2008 here and 47, the league high, in the record book. */
export const SACKED_LEAD = 5;
/** Sacks and interceptions made are closer: nine careers in ten add up to the official total within half a sack or a pick. */
export const SACK_LEAD = 1.5;
export const PICK_LEAD = 2;

/** Such a count as a round floor that holds either way: 48 is "more than 40", 64 "more than 60". '' when too small to be worth saying. */
export function roughCount(n: number): string {
  return n >= 20 ? `more than ${Math.floor((n - COUNT_LEAD - 1) / 5) * 5}` : '';
}
