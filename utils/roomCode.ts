// Room codes name the PeerJS room a game is hosted in. The code is also the only thing a
// stranger would have to guess to join before kickoff, so it is long and random: 8 characters
// from 32 (about a trillion codes), skipping look-alikes (0/O, 1/I) so it is easy to read out.
export const ROOM_PREFIX = 'SPORT-';
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 8;

/** Random numbers from the browser's crypto source, falling back to Math.random where there is none. */
function randomIndexes(count: number, range: number): number[] {
  const bytes = new Uint8Array(count);
  const c = (globalThis as {crypto?: Crypto}).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < count; i++) bytes[i] = Math.floor(Math.random() * 256);
  // 256 is a multiple of 32, so there is no modulo bias.
  return Array.from(bytes, (b) => b % range);
}

/** A fresh room code such as "SPORT-K7QX2M9D". */
export function newRoomCode(): string {
  return ROOM_PREFIX + randomIndexes(ROOM_CODE_LENGTH, ROOM_ALPHABET.length).map((i) => ROOM_ALPHABET[i]).join('');
}

/** What a typed or linked code is looked up as. Any code works, so old 4-digit links still join. */
export const normalizeRoomCode = (input: string): string => input.toUpperCase().trim();
