// Player names typed on phones: tidied up, and told apart when two players use the same one.

/** The longest name a phone can join with. */
export const PHONE_NAME_MAX = 16;

/**
 * Without the characters nobody can see (a zero-width space, a mark that flips the text's direction).
 * The joiner stays between two emoji, where it makes one picture of them.
 */
const visibleOnly = (raw: string): string =>
  raw.replace(/(\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*\u200D(?=\p{Extended_Pictographic}))|\p{Cf}/gu, (_, joined?: string) => joined ?? '');

/** A name as typed, on one line and cut to length; '' when there is nothing left. */
export function cleanPhoneName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Whole characters, so a cut never leaves half an emoji.
  let out = '';
  for (const ch of visibleOnly(raw).replace(/[\s\p{Cc}]+/gu, ' ').trim()) {
    if (out.length + ch.length > PHONE_NAME_MAX) break;
    out += ch;
  }
  // A joiner whose second emoji was cut off joins nothing.
  return out.replace(/\u200D+$/, '').trim();
}

/** The name a phone that never gave one plays under. */
export const isUnnamed = (name: string) => /^Friend( |$)/.test(name);

/**
 * What makes two names the same: capitals don't count, since the scoreboard shows every name in
 * capitals, and neither does the "(P1)" it adds to the host's, which the season table leaves out.
 * A phone that never gave a name has only that to tell it apart ("Friend (P2)").
 */
export const nameKey = (name: string): string => {
  const plain = visibleOnly(name).trim().toLowerCase();
  return isUnnamed(name) ? plain : plain.replace(/\s*\(p\d\)$/, '');
};

/**
 * The name the scoreboard shows for a seat: the player's own, with the seat number added when
 * someone else has it, or the next number up that nobody has.
 */
export function seatName(wanted: string, seatNumber: string, others: string[]): string {
  const taken = new Set(others.map(nameKey));
  if (!taken.has(nameKey(wanted))) return wanted;
  let n = Number(seatNumber);
  while (taken.has(nameKey(`${wanted} ${n}`))) n++;
  return `${wanted} ${n}`;
}
