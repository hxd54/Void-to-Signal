/**
 * Ultra-subtle static film grain overlay strictly for canvas backdrops.
 * Never animated per-frame so text, inputs, and buttons stay razor crisp.
 */
export function FilmGrainOverlay() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[1] h-full w-full opacity-[0.02]"
      xmlns="http://www.w3.org/2000/svg"
    >
      <filter id="hxd-warm-grain">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.8"
          numOctaves="2"
          stitchTiles="stitch"
        />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#hxd-warm-grain)" />
    </svg>
  );
}
