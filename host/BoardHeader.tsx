import {useLayoutEffect, useRef} from 'react';

/** A category name that wraps only between words: the type shrinks until its longest word fits. */
export default function BoardHeader({title, shortBoard}: {title: string; shortBoard: boolean}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const fit = () => {
      el.style.fontSize = '';
      if (!title) return;
      const cs = getComputedStyle(el);
      const ps = getComputedStyle(parent);
      const base = parseFloat(cs.fontSize);
      const available = parent.clientWidth - (parseFloat(ps.paddingLeft) || 0) - (parseFloat(ps.paddingRight) || 0);
      if (!base || available <= 0) return;
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      ctx.font = [cs.fontStyle, cs.fontWeight, base + 'px', cs.fontFamily].join(' ');
      const spacing = parseFloat(cs.letterSpacing) || 0;
      let widest = 0;
      // A hyphen already in the name is a natural place to wrap.
      for (const word of title.toUpperCase().split(/\s+/).flatMap((w) => w.split(/(?<=-)/))) {
        widest = Math.max(widest, ctx.measureText(word).width + spacing * word.length);
      }
      const room = Math.max(1, available - 1);
      if (widest > room) el.style.fontSize = Math.floor((base * room) / widest * 4) / 4 + 'px';
    };
    fit();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    observer?.observe(parent);
    window.addEventListener('resize', fit);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', fit);
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [title, shortBoard]);

  return (
    <span
      ref={ref}
      data-board-header=""
      className={[
        shortBoard ? 'text-[10px]' : 'text-[8px]',
        'board-category-title block w-full min-w-0 sm:text-[11px] md:text-xs short:text-[10px] font-black tracking-tight text-amber-300 sm:line-clamp-2 short:line-clamp-3 uppercase leading-tight',
      ].join(' ')}
      title={title}
    >
      {title}
    </span>
  );
}
