// Settings the host remembers on this device (localStorage). Storage can be blocked (private
// browsing), in which case reads give the default and writes are quietly skipped.
export const SETTING_KEYS = {
  hostPlays: 'host_plays',
  readAloud: 'read_aloud',
  footballRules: 'football_rules',
  hailMary: 'hail_mary',
  categoryDraft: 'category_draft',
  aiLevel: 'quiz_ai_difficulty',
  answerMode: 'answer_mode',
  gameLength: 'game_length',
  setupSeen: 'setup_seen',
} as const;

export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The setting just isn't remembered.
  }
}

/** An on/off setting stored as "on" / "off". `fallback` is what a device with nothing stored uses. */
export const readOnOff = (key: string, fallback: boolean): boolean => {
  const v = readSetting(key);
  return v === 'on' ? true : v === 'off' ? false : fallback;
};
export const writeOnOff = (key: string, on: boolean): void => writeSetting(key, on ? 'on' : 'off');
