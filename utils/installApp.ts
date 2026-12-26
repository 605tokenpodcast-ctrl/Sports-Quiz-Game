/**
 * Home screen install ("Install as an app").
 *
 * Android Chrome/Edge/Samsung Internet fire `beforeinstallprompt` once the game can be
 * installed; we keep that event so the start screen's "Install as an app" link can open the
 * real install prompt. iPhone Safari has no prompt, so the link shows the Share > Add to Home
 * Screen steps instead. Nothing shows once the game runs as an installed app.
 *
 * The service worker (public/sw.js) is only registered in the published build, so the dev
 * server and the other browser tests never run against a saved copy, and only on the host's
 * page: a friend's phone or the stream screen would download the question bank for nothing.
 */

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}

let deferred: InstallPromptEvent | null = null;
let installedNow = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function isRunningInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & {standalone?: boolean}).standalone === true
  );
}

export type InstallPlatform = 'prompt' | 'ios' | 'manual';

export interface InstallState {
  installed: boolean;
  platform: InstallPlatform;
}

export function getInstallState(): InstallState {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  return {
    installed: installedNow || isRunningInstalled(),
    platform: deferred ? 'prompt' : ios ? 'ios' : 'manual',
  };
}

export function onInstallChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Opens the browser's install prompt. Returns true if the player installed. */
export async function promptInstall(): Promise<boolean> {
  const ev = deferred;
  if (!ev) return false;
  deferred = null;
  await ev.prompt();
  const {outcome} = await ev.userChoice.catch(() => ({outcome: 'dismissed' as const}));
  if (outcome === 'accepted') installedNow = true;
  notify();
  return outcome === 'accepted';
}

/** Call once at start-up, before the first render, so the early install event isn't missed. */
export function setUpInstallApp(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // We show our own link instead of the browser's mini bar.
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installedNow = true;
    deferred = null;
    notify();
  });
  const isHostPage = !/[?#&]role=/.test(window.location.search + window.location.hash);
  if (import.meta.env.PROD && isHostPage && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'}).catch(() => {});
    });
  }
}
