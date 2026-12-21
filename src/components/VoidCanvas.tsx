import { useEffect, useMemo, useRef, useState } from 'react';
import { KIND_COLOR_MAP, SIGNAL_KINDS, type SignalKind } from '../../shared/schema';
import { classifyFragment, parseTaggedFragment } from '../utils/localClusterer';

export interface IgnitionOrigin {
  x: number;
  y: number;
}

interface VoidCanvasProps {
  fragments: string[];
  phase: 'SWEEP' | 'IGNITION';
  floodlight: boolean;
  reducedMotion: boolean;
  ignitionOrigin: IgnitionOrigin;
  onIgniteAt: (origin: IgnitionOrigin) => void;
}

interface FragmentLayout {
  id: number;
  text: string;
  explicitKind: SignalKind | null;
  previewKind: SignalKind;
  xNorm: number; // 0..1 within safe rect
  yNorm: number; // 0..1 within safe rect
  rotation: number; // -5.5..5.5 deg
  driftPhase: number;
  driftAmpX: number;
  driftAmpY: number;
  driftSpeed: number;
}

interface DustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
}

const ANCHOR_LABELS: Record<SignalKind, string> = {
  action: 'Actions',
  idea: 'Ideas',
  question: 'Questions',
  blocker: 'Blockers',
  signal: 'Signals',
};

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed || 1337;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 10000) / 10000;
  };
}

function buildFragmentLayouts(fragments: string[]): FragmentLayout[] {
  const count = Math.max(1, fragments.length);
  const cols = count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5;
  const rows = Math.ceil(count / cols);

  return fragments.map((text, idx) => {
    const rand = seededRandom(hashSeed(`${idx}:${text}`));
    const col = idx % cols;
    const row = Math.floor(idx / cols);

    const cellW = 1 / cols;
    const cellH = 1 / rows;
    const jitterX = (rand() - 0.5) * cellW * 0.58;
    const jitterY = (rand() - 0.5) * cellH * 0.52;

    const xNorm = Math.min(0.96, Math.max(0.04, (col + 0.5) * cellW + jitterX));
    const yNorm = Math.min(0.94, Math.max(0.06, (row + 0.5) * cellH + jitterY));

    const parsed = parseTaggedFragment(text);
    const displayText = parsed.text || text;

    return {
      id: idx,
      text: displayText,
      explicitKind: parsed.explicitKind,
      previewKind: parsed.explicitKind ?? classifyFragment(text),
      xNorm,
      yNorm,
      rotation: (rand() - 0.5) * 11,
      driftPhase: rand() * Math.PI * 2,
      driftAmpX: 4 + rand() * 8,
      driftAmpY: 3 + rand() * 7,
      driftSpeed: 0.35 + rand() * 0.35,
    };
  });
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function VoidCanvas({
  fragments,
  phase,
  floodlight,
  reducedMotion,
  ignitionOrigin,
  onIgniteAt,
}: VoidCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fragmentRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });

  const targetPosRef = useRef({ x: 640, y: 360 });
  const beamPosRef = useRef({ x: 640, y: 360 });
  const hasPointerRef = useRef(false);
  const floodlightRef = useRef(floodlight);
  const phaseRef = useRef(phase);
  const reducedMotionRef = useRef(reducedMotion);
  const ignitionStartRef = useRef<number | null>(null);
  const ignitionOriginRef = useRef<IgnitionOrigin>(ignitionOrigin);
  const motesRef = useRef<DustMote[]>([]);
  const lastTouchRef = useRef(false);

  const layouts = useMemo(() => buildFragmentLayouts(fragments), [fragments]);
  const layoutsRef = useRef(layouts);
  layoutsRef.current = layouts;
  floodlightRef.current = floodlight;
  phaseRef.current = phase;
  reducedMotionRef.current = reducedMotion;
  ignitionOriginRef.current = ignitionOrigin;

  useEffect(() => {
    if (phase === 'IGNITION') {
      ignitionStartRef.current = performance.now();
    } else {
      ignitionStartRef.current = null;
    }
  }, [phase]);

  // Prevent browser page zoom when user pinches inside the void canvas.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    const updateSize = () => {
      const el = containerRef.current;
      const w = el ? el.clientWidth : window.innerWidth;
      const h = el ? el.clientHeight : window.innerHeight;
      setViewport({ width: w, height: h });
      if (!hasPointerRef.current) {
        targetPosRef.current = { x: w * 0.5, y: h * 0.48 };
        beamPosRef.current = { x: w * 0.5, y: h * 0.48 };
      }
      const count = Math.min(72, Math.max(32, Math.round((w * h) / 24000)));
      motesRef.current = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.24,
        vy: -0.06 - Math.random() * 0.16,
        radius: 0.9 + Math.random() * 1.4,
        alpha: 0.22 + Math.random() * 0.45,
      }));
    };

    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    let rafId = 0;

    const getSafeRect = (w: number, h: number) => {
      const padLeft = Math.max(20, w * 0.05);
      const padRight = Math.max(20, w * 0.05);
      const padTop = 84;
      const padBottom = 112;
      return {
        left: padLeft,
        top: padTop,
        width: Math.max(160, w - padLeft - padRight),
        height: Math.max(180, h - padTop - padBottom),
      };
    };

    // Horizontal/balanced preview anchor rings for Stage B magnetic orbit.
    const getAnchorCoords = (w: number, h: number, activeKinds: SignalKind[]) => {
      const map = new Map<SignalKind, { x: number; y: number }>();
      const n = activeKinds.length;
      const cols = w < 640 ? Math.min(2, n) : Math.min(3, n);
      const rows = Math.ceil(n / cols);
      const spanX = Math.min(w * 0.62, cols * 260);
      const spanY = Math.min(h * 0.48, rows * 210);
      activeKinds.forEach((kind, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const inRow = r === rows - 1 ? n - r * cols : cols;
        const cx = w * 0.5 + (c - (inRow - 1) / 2) * (spanX / Math.max(1, cols - 0.15));
        const cy = h * 0.5 + (r - (rows - 1) / 2) * (spanY / Math.max(1, rows - 0.15));
        map.set(kind, { x: cx, y: cy });
      });
      return map;
    };

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const beam = beamPosRef.current;
      const target = targetPosRef.current;
      beam.x += (target.x - beam.x) * 0.18;
      beam.y += (target.y - beam.y) * 0.18;

      container.style.setProperty('--beam-x', `${beam.x.toFixed(1)}px`);
      container.style.setProperty('--beam-y', `${beam.y.toFixed(1)}px`);

      const isFlood = floodlightRef.current;
      const isReduced = reducedMotionRef.current;
      const isIgniting = phaseRef.current === 'IGNITION';

      const safe = getSafeRect(w, h);
      const timeSec = now * 0.001;
      const currentLayouts = layoutsRef.current;

      const ignitionElapsed =
        isIgniting && ignitionStartRef.current !== null ? now - ignitionStartRef.current : 0;

      // Stage A: 0-300ms shockwave, Stage B: 300-750ms+ magnetic lift & anchor orbit.
      const waveProgress = isIgniting ? clamp(ignitionElapsed / 320, 0, 1) : 0;
      const orbitProgress =
        isIgniting && !isReduced
          ? clamp((ignitionElapsed - 180) / 560, 0, 1)
          : isIgniting
            ? 1
            : 0;
      const orbitEased = 1 - Math.pow(1 - orbitProgress, 3);

      const presentKinds = SIGNAL_KINDS.filter((k) =>
        currentLayouts.some((l) => l.previewKind === k)
      );
      const anchorMap = getAnchorCoords(w, h, presentKinds.length > 0 ? presentKinds : ['signal']);

      // Draw faint pulsing category anchor rings during Stage B.
      if (isIgniting && orbitEased > 0.05) {
        const ringAlpha = Math.min(1, orbitEased) * (isReduced ? 0.45 : 0.65);
        for (const kind of presentKinds) {
          const anchor = anchorMap.get(kind);
          if (!anchor) continue;
          const color = KIND_COLOR_MAP[kind];
          const pulse = isReduced ? 1 : 0.94 + Math.sin(timeSec * 4.5 + kind.length) * 0.08;
          const radius = 58 * pulse;

          const halo = ctx.createRadialGradient(anchor.x, anchor.y, 4, anchor.x, anchor.y, radius * 1.45);
          halo.addColorStop(0, `${color}22`);
          halo.addColorStop(1, `${color}00`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(anchor.x, anchor.y, radius * 1.45, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = `${color}${Math.round(ringAlpha * 145).toString(16).padStart(2, '0')}`;
          ctx.lineWidth = 1.25;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.arc(anchor.x, anchor.y, radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillStyle = `${color}CC`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ANCHOR_LABELS[kind].toUpperCase(), anchor.x, anchor.y);
        }
        ctx.textAlign = 'left';
      }

      // Compute current screen positions & intensities for every fragment.
      const litPoints: Array<{ x: number; y: number; intensity: number; kind: SignalKind }> = [];
      const memberCounter = new Map<SignalKind, number>();

      for (let i = 0; i < currentLayouts.length; i++) {
        const item = currentLayouts[i];
        const dxDrift =
          isReduced || isIgniting
            ? 0
            : Math.sin(timeSec * item.driftSpeed + item.driftPhase) * item.driftAmpX;
        const dyDrift =
          isReduced || isIgniting
            ? 0
            : Math.cos(timeSec * item.driftSpeed * 0.85 + item.driftPhase) * item.driftAmpY;

        let posX = safe.left + item.xNorm * safe.width + dxDrift;
        let posY = safe.top + item.yNorm * safe.height + dyDrift;
        let rot = item.rotation;

        if (isIgniting && orbitEased > 0) {
          const anchor = anchorMap.get(item.previewKind) ?? { x: w * 0.5, y: h * 0.5 };
          const localIdx = memberCounter.get(item.previewKind) ?? 0;
          memberCounter.set(item.previewKind, localIdx + 1);
          const orbitAngle =
            (localIdx * 1.45) + (isReduced ? 0 : timeSec * 1.35 + item.id * 0.15);
          const orbitR = 68 + (localIdx % 3) * 26;
          const targetX = anchor.x + Math.cos(orbitAngle) * orbitR;
          const targetY = anchor.y + Math.sin(orbitAngle) * orbitR * 0.72;

          posX = posX + (targetX - posX) * orbitEased;
          posY = posY + (targetY - posY) * orbitEased;
          // Straighten tilts cleanly to 0deg during Stage B.
          rot = item.rotation * (1 - orbitEased);
        }

        const dist = Math.hypot(posX - beam.x, posY - beam.y);
        const beamIntensity = clamp(1 - Math.pow(dist / 260, 1.6), 0, 1);
        const intensity = isIgniting ? 1 : isFlood ? Math.max(0.86, beamIntensity) : beamIntensity;

        litPoints.push({ x: posX, y: posY, intensity, kind: item.previewKind });

        const el = fragmentRefs.current[i];
        if (el) {
          const kindColor = KIND_COLOR_MAP[item.previewKind];
          const opacity = isIgniting ? 0.94 : 0.14 + intensity * 0.86;
          const borderAlpha = 0.08 + intensity * 0.42;
          const glowAlpha = intensity * 0.24;
          const liftScale = isIgniting ? 1 + (1 - orbitEased) * 0.06 : 0.98 + intensity * 0.03;

          el.style.transform = `translate3d(${posX.toFixed(1)}px, ${posY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${rot.toFixed(2)}deg) scale(${liftScale.toFixed(3)})`;
          el.style.opacity = opacity.toFixed(3);
          el.style.borderColor =
            isIgniting && orbitEased > 0.15
              ? `${kindColor}${Math.round(90 + orbitEased * 100).toString(16).padStart(2, '0')}`
              : `rgba(56, 189, 248, ${borderAlpha.toFixed(3)})`;
          el.style.boxShadow =
            isIgniting && orbitEased > 0.15
              ? `0 0 22px ${kindColor}38`
              : intensity > 0.08
                ? `0 0 ${Math.round(14 + intensity * 18)}px rgba(56, 189, 248, ${glowAlpha.toFixed(3)})`
                : 'none';
          el.style.color =
            intensity > 0.25
              ? `rgba(241, 245, 249, ${(0.55 + intensity * 0.45).toFixed(3)})`
              : 'rgba(148, 163, 184, 0.36)';
        }
      }

      // Faint dashed preview edges in SWEEP, flickering scanning beams between matching kinds in IGNITION.
      ctx.save();
      if (!isIgniting) {
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1;
        for (let i = 0; i < litPoints.length; i++) {
          const a = litPoints[i];
          if (a.intensity < 0.2) continue;
          for (let j = i + 1; j < litPoints.length; j++) {
            const b = litPoints[j];
            if (b.intensity < 0.2) continue;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist <= 210) {
              const proximity = 1 - dist / 210;
              const alpha = Math.min(a.intensity, b.intensity) * proximity * 0.42;
              if (alpha > 0.025) {
                ctx.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.stroke();
              }
            }
          }
        }
      } else if (!isReduced && orbitEased > 0.08) {
        ctx.lineWidth = 1;
        for (let i = 0; i < litPoints.length; i++) {
          const a = litPoints[i];
          for (let j = i + 1; j < litPoints.length; j++) {
            const b = litPoints[j];
            if (a.kind !== b.kind) continue;
            const flicker = 0.25 + 0.35 * Math.sin(timeSec * 9 + i * 1.3 + j);
            if (flicker < 0.28) continue;
            const color = KIND_COLOR_MAP[a.kind];
            ctx.strokeStyle = `${color}${Math.round(flicker * 130).toString(16).padStart(2, '0')}`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // Subtle flashlight penumbra (290px) & hotspot (130px).
      if (!isFlood && !isIgniting) {
        const outer = ctx.createRadialGradient(beam.x, beam.y, 12, beam.x, beam.y, 290);
        outer.addColorStop(0, 'rgba(224, 242, 254, 0.13)');
        outer.addColorStop(0.45, 'rgba(56, 189, 248, 0.075)');
        outer.addColorStop(1, 'rgba(5, 5, 7, 0)');
        ctx.fillStyle = outer;
        ctx.fillRect(0, 0, w, h);

        const inner = ctx.createRadialGradient(beam.x, beam.y, 0, beam.x, beam.y, 130);
        inner.addColorStop(0, 'rgba(224, 242, 254, 0.13)');
        inner.addColorStop(0.6, 'rgba(56, 189, 248, 0.04)');
        inner.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = inner;
        ctx.beginPath();
        ctx.arc(beam.x, beam.y, 130, 0, Math.PI * 2);
        ctx.fill();
      } else if (isFlood && !isIgniting) {
        const ambient = ctx.createRadialGradient(
          w * 0.5,
          h * 0.48,
          40,
          w * 0.5,
          h * 0.48,
          Math.max(w, h) * 0.72
        );
        ambient.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
        ambient.addColorStop(1, 'rgba(11, 13, 18, 0.35)');
        ctx.fillStyle = ambient;
        ctx.fillRect(0, 0, w, h);
      }

      // Dust motes illuminated inside the beam.
      if (!isReduced) {
        for (const mote of motesRef.current) {
          mote.x += mote.vx;
          mote.y += mote.vy;
          if (mote.y < -8) {
            mote.y = h + 8;
            mote.x = Math.random() * w;
          }
          if (mote.x < -8) mote.x = w + 8;
          if (mote.x > w + 8) mote.x = -8;

          const dist = Math.hypot(mote.x - beam.x, mote.y - beam.y);
          const vis = isFlood || isIgniting ? 0.3 : clamp(1 - Math.pow(dist / 260, 1.5), 0, 1);
          if (vis > 0.04) {
            ctx.fillStyle = `rgba(224, 242, 254, ${(mote.alpha * vis).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(mote.x, mote.y, mote.radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Stage A expanding radial cyan shockwave turning void #050507 -> lit #0B0D12.
      if (isIgniting && ignitionStartRef.current !== null && waveProgress < 1 && !isReduced) {
        const eased = 1 - Math.pow(1 - waveProgress, 3);
        const origin = ignitionOriginRef.current;
        const maxRadius =
          Math.hypot(Math.max(origin.x, w - origin.x), Math.max(origin.y, h - origin.y)) * 1.15;
        const radius = Math.max(10, eased * maxRadius);

        const wash = ctx.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, radius);
        wash.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
        wash.addColorStop(0.76, 'rgba(11, 13, 18, 0.38)');
        wash.addColorStop(0.95, 'rgba(56, 189, 248, 0.42)');
        wash.addColorStop(1, 'rgba(5, 5, 7, 0)');
        ctx.fillStyle = wash;
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = `rgba(56, 189, 248, ${((1 - waveProgress * 0.45) * 0.9).toFixed(3)})`;
        ctx.lineWidth = 3 - waveProgress * 1.6;
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const updatePointer = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    hasPointerRef.current = true;
    targetPosRef.current = {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    lastTouchRef.current = e.pointerType === 'touch';
    updatePointer(e.clientX, e.clientY);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    lastTouchRef.current = e.pointerType === 'touch';
    updatePointer(e.clientX, e.clientY);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (phase !== 'SWEEP' || lastTouchRef.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    onIgniteAt({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };

  const maxCardWidth = viewport.width < 640 ? 156 : 210;

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      className="relative h-full w-full overflow-hidden select-none cursor-crosshair transition-colors duration-500"
      style={{
        touchAction: 'none',
        backgroundColor: phase === 'IGNITION' ? '#0B0D12' : '#050507',
      }}
      aria-label="Interactive brain-dump void canvas"
    >
      {/* Subtle architectural dot texture glowing along wave / under beam */}
      <div
        className="pointer-events-none absolute inset-0 void-grid-subtle transition-opacity duration-500"
        style={{
          opacity: phase === 'IGNITION' ? 0.72 : floodlight ? 0.55 : 0.9,
          maskImage:
            floodlight || phase === 'IGNITION'
              ? 'none'
              : 'radial-gradient(circle 280px at var(--beam-x, 50%) var(--beam-y, 50%), rgba(0,0,0,1), transparent)',
          WebkitMaskImage:
            floodlight || phase === 'IGNITION'
              ? 'none'
              : 'radial-gradient(circle 280px at var(--beam-x, 50%) var(--beam-y, 50%), rgba(0,0,0,1), transparent)',
        }}
      />

      {/* Scattered brain-dump fragments */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {layouts.map((item, idx) => (
          <div
            key={`${item.id}-${item.text.slice(0, 12)}`}
            ref={(el) => {
              fragmentRefs.current[idx] = el;
            }}
            className="absolute top-0 left-0 rounded-lg border px-3 py-2 text-[12px] leading-snug sm:px-3.5 sm:py-2.5 sm:text-[13px] font-medium will-change-transform bg-[#0B0D12]/80"
            style={{
              maxWidth: `${maxCardWidth}px`,
              opacity: 0.14,
              borderColor: 'rgba(148, 163, 184, 0.12)',
              color: 'rgba(148, 163, 184, 0.32)',
              transform: `translate3d(${viewport.width * 0.5}px, ${viewport.height * 0.5}px, 0) translate(-50%, -50%) rotate(${item.rotation}deg)`,
            }}
          >
            <span className="flex items-start gap-1.5">
              {item.explicitKind && (
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: KIND_COLOR_MAP[item.explicitKind] }}
                  aria-hidden="true"
                />
              )}
              <span>{item.text}</span>
            </span>
          </div>
        ))}
      </div>

      {/* Flashlight cone, anchor rings, scanning beams, dust motes, shockwave */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Quiet organizing label at top center of Stage B */}
      {phase === 'IGNITION' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-8 flex flex-col items-center gap-2">
          <div className="flex items-center gap-2 rounded-full border border-[#38BDF8]/35 bg-[#0B0D12]/88 px-4 py-1.5 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-[#38BDF8] shadow-[0_0_12px_rgba(56,189,248,0.9)]" />
            <p className="font-mono-signal text-[11px] tracking-[0.18em] text-[#E0F2FE]/90 uppercase">
              Clustering Signals
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
