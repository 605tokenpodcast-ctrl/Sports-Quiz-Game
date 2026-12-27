// "New questions are ready": for a game that was left open while a newer one was published.
import {useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {useGame} from '../game/GameContext';
import type {GameTopic} from '../game/topics';

const openedAt = Date.now();

/**
 * Asks the site what it has published (build-files.json, written by vite.config.ts) and
 * compares it with what this page is running.
 */
async function findUpdate(topic: GameTopic, bank?: string): Promise<'questions' | 'game' | null> {
  if (Date.now() - openedAt < 60_000) return null; // The page itself was only just fetched.
  try {
    const res = await fetch('build-files.json', {cache: 'no-cache'});
    if (!res.ok) return null;
    const published: {entry: string; banks: Record<GameTopic, string>} = await res.json();
    if (bank && published.banks[topic] > bank) return 'questions';
    if (![...document.scripts].some((s) => s.src.endsWith(`/${published.entry}`))) return 'game';
  } catch {
    // No connection, or no list (npm run dev): nothing to offer.
  }
  return null;
}

/**
 * An installed app is often picked up again days later without loading anew, and it has no
 * reload button. The page loads its questions once, so it would go on dealing last week's.
 * Shown on the start screen and the results, never during a game, and only the player reloads:
 * nothing disappears by itself.
 */
export default function UpdateReady() {
  const {topic, bankInfo, gameState, remoteSeats} = useGame();
  const [update, setUpdate] = useState<'questions' | 'game' | null>(null);
  const bank = bankInfo?.generatedAt;

  useEffect(() => {
    let mounted = true;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      findUpdate(topic, bank).then((found) => {
        if (mounted && found) setUpdate(found);
      });
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [topic, bank]);

  if (!update) return null;
  const notes = [
    gameState.status !== 'START' && 'This closes the results.',
    Object.keys(remoteSeats).length > 0 && 'Friends may need to scan the code again.',
  ].filter(Boolean);
  return (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="w-full mb-3 min-h-[44px] px-3 py-2 rounded-xl border-2 border-amber-400 bg-amber-500/15 text-amber-200 text-xs font-black flex items-center justify-center gap-2">
      <RefreshCw className="w-4 h-4 shrink-0" />
      <span>
        {update === 'questions' ? 'New questions are ready.' : 'A new version is ready.'} Tap to update.
        {notes.length > 0 && <span className="block font-medium text-amber-100/80">{notes.join(' ')}</span>}
      </span>
    </button>
  );
}
