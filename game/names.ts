// Player names typed on phones: tidied up, and told apart when two players use the same one.

/** The longest name a phone can join with. */
export const PHONE_NAME_MAX = 16;

/** A name as typed, on one line and cut to length; '' when there is nothing left. */
export function cleanPhoneName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Whole characters, so a cut never leaves half an emoji.
  let out = '';
  for (const ch of raw.replace(/[\s\p{Cc}]+/gu, ' ').trim()) {
    if (out.length + ch.length > PHONE_NAME_MAX) break;
    out += ch;
  }
  return out.trim();
}

/** The name a phone that never gave one plays under. */
export const isUnnamed = (name: string) => /^Friend( |$)/.test(name);

/**
 * The name the scoreboard shows for a seat: the player's own, with the seat number added when
 * someone else has it. Capitals don't count, since the scoreboard shows every name in capitals.
 */
export function seatName(wanted: string, seatNumber: string, others: string[]): string {
  const same = others.some((o) => o.toLowerCase() === wanted.toLowerCase());
  return same ? `${wanted} ${seatNumber}` : wanted;
}
