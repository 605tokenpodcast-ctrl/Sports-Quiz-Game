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
