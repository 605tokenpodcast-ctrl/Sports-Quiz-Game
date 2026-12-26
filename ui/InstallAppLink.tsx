import {useEffect, useRef, useState} from 'react';
import {Download, X} from 'lucide-react';
import {getInstallState, onInstallChange, promptInstall} from '../utils/installApp';

/**
 * "Install as an app" link for the bottom of the start screen. Hidden once the game is
 * installed. On Android it opens the real install prompt; elsewhere it shows the steps.
 */
export default function InstallAppLink() {
  const [state, setState] = useState(getInstallState);
  const [showSteps, setShowSteps] = useState(false);
  const stepsRef = useRef<HTMLDivElement>(null);
  useEffect(() => onInstallChange(() => setState(getInstallState())), []);
  // The link is the last thing on a long menu, so the steps would open below the edge of the screen.
  useEffect(() => {
    if (showSteps) stepsRef.current?.scrollIntoView({block: 'nearest'});
  }, [showSteps]);

  if (state.installed) return null;

  const onClick = async () => {
    if (state.platform === 'prompt') {
      await promptInstall();
      setState(getInstallState());
    } else {
      setShowSteps((v) => !v);
    }
  };

  return (
    <div className="w-full mt-3 flex flex-col items-center">
      <button
        type="button"
        onClick={onClick}
        className="text-xs text-slate-300 hover:text-white underline underline-offset-2 flex items-center gap-1 min-h-[44px]">
        <Download className="w-3.5 h-3.5" />
        <span>Install as an app</span>
      </button>
      {showSteps && (
        <div
          ref={stepsRef}
          role="note"
          className="relative mt-1 w-full max-w-sm rounded-xl border border-slate-600 bg-slate-900/95 px-3 py-2 pr-10 text-[11px] leading-snug text-slate-200">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setShowSteps(false)}
            className="absolute right-0 top-0 p-3 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
          {state.platform === 'ios' ? (
            <>
              Tap the <b>Share</b> button, then <b>Add to Home Screen</b>. If voice answers don't work in the app, play in
              Safari instead.
            </>
          ) : (
            <>
              Open your browser's menu (<b>⋮</b>) and tap <b>Install app</b> or <b>Add to Home screen</b>. On a
              computer, look for the install icon at the right end of the address bar.
            </>
          )}
          <div className="mt-1 text-slate-400">
            Friends can still join by QR code without installing. The app keeps getting the weekly questions, and playing
            together still needs internet.
          </div>
        </div>
      )}
    </div>
  );
}
