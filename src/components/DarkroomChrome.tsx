/**
 * Static analog film grain overlay (inline SVG feTurbulence, never animated per-frame)
 * and 1px inset drafting margin frame with minimal corner `+` crop-mark registration ticks.
 */
export function FilmGrainOverlay() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[1] h-full w-full opacity-[0.045]"
      xmlns="http://www.w3.org/2000/svg"
    >
      <filter id="hxd-film-grain">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.85"
          numOctaves="2"
          stitchTiles="stitch"
        />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#hxd-film-grain)" />
    </svg>
  );
}

export function DraftingCropFrame({ inset = 12 }: { inset?: number }) {
  const px = `${inset}px`;
  const tickClass =
    'pointer-events-none fixed z-[18] font-mono-signal text-[11px] leading-none text-[#ECEAE2]/35 select-none';

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed z-[17] border border-[var(--hairline)]"
        style={{ inset: px }}
      />
      <span aria-hidden="true" className={tickClass} style={{ top: inset - 5, left: inset - 3 }}>
        +
      </span>
      <span aria-hidden="true" className={tickClass} style={{ top: inset - 5, right: inset - 3 }}>
        +
      </span>
      <span aria-hidden="true" className={tickClass} style={{ bottom: inset - 6, left: inset - 3 }}>
        +
      </span>
      <span aria-hidden="true" className={tickClass} style={{ bottom: inset - 6, right: inset - 3 }}>
        +
      </span>
    </>
  );
}
