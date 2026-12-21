import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, LocateFixed, Minus, Plus } from 'lucide-react';
import { type Cluster, type SignalGraph } from '../../shared/schema';
import type { NodePosition } from '../utils/storage';

interface SignalGraphProps {
  graph: SignalGraph;
  positions: Record<string, NodePosition>;
  completedActionIds: Set<string>;
  selectedNodeId: string | null;
  filter: string; // 'all' | 'actions' | clusterId
  focusTopIds: Set<string> | null;
  reducedMotion: boolean;
  onPositionsChange: (next: Record<string, NodePosition>) => void;
  onSelectNode: (nodeId: string | null) => void;
  onToggleAction: (nodeId: string) => void;
}

export const NODE_W = 224;
export const NODE_H = 92;

const MIN_SCALE = 0.35;
const MAX_SCALE = 2.2;

/**
 * Wide horizontal-first cluster layout tailored to desktop and mobile viewports.
 */
export function computeRadialClusterLayout(
  graph: SignalGraph,
  viewportW = 1280,
  viewportH = 720
): Record<string, NodePosition> {
  const clusters = graph.clusters;
  const count = clusters.length;
  const positions: Record<string, NodePosition> = {};
  if (count === 0) return positions;

  const isMobile = viewportW < 720;
  const cols = isMobile
    ? count <= 1
      ? 1
      : 2
    : count <= 3
      ? count
      : count === 4
        ? 2
        : 3;
  const rows = Math.ceil(count / cols);

  const clusterSizes = clusters.map((cluster) => {
    const memberCount = graph.nodes.filter((n) => n.clusterId === cluster.id).length;
    const subCols = memberCount <= 1 ? 1 : memberCount <= 4 ? 2 : 3;
    const subRows = Math.ceil(Math.max(1, memberCount) / subCols);
    return {
      memberCount,
      subCols,
      subRows,
      w: subCols * (NODE_W + 26) + 56,
      h: subRows * (NODE_H + 26) + 74,
    };
  });

  const colWidths = Array.from({ length: cols }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);
  clusterSizes.forEach((sz, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    colWidths[c] = Math.max(colWidths[c], sz.w);
    rowHeights[r] = Math.max(rowHeights[r], sz.h);
  });

  const colGap = isMobile ? 48 : Math.max(76, Math.min(130, viewportW * 0.065));
  const rowGap = isMobile ? 76 : 104;

  const totalW = colWidths.reduce((a, b) => a + b, 0) + colGap * Math.max(0, cols - 1);
  const totalH = rowHeights.reduce((a, b) => a + b, 0) + rowGap * Math.max(0, rows - 1);

  const rowYCenters: number[] = [];
  let accY = -totalH / 2;
  for (let r = 0; r < rows; r++) {
    rowYCenters.push(accY + rowHeights[r] / 2);
    accY += rowHeights[r] + rowGap;
  }

  const colXCenters: number[] = [];
  let accX = -totalW / 2;
  for (let c = 0; c < cols; c++) {
    colXCenters.push(accX + colWidths[c] / 2);
    accX += colWidths[c] + colGap;
  }

  clusters.forEach((cluster, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const sz = clusterSizes[idx];

    const itemsInRow = r === rows - 1 ? count - r * cols : cols;
    let cx = colXCenters[c];
    if (itemsInRow < cols) {
      const rowContentW =
        colWidths.slice(0, itemsInRow).reduce((a, b) => a + b, 0) +
        colGap * Math.max(0, itemsInRow - 1);
      let offset = -rowContentW / 2;
      for (let i = 0; i < c; i++) offset += colWidths[i] + colGap;
      cx = offset + colWidths[c] / 2;
    }
    const cy = rowYCenters[r] + (rows === 1 && viewportH > 680 ? 0 : 0);

    const members = graph.nodes.filter((n) => n.clusterId === cluster.id);
    members.forEach((node, mIdx) => {
      const mr = Math.floor(mIdx / sz.subCols);
      const mc = mIdx % sz.subCols;
      const membersInRow =
        mr === sz.subRows - 1 ? members.length - mr * sz.subCols : sz.subCols;
      const stepX = NODE_W + 24;
      const stepY = NODE_H + 24;
      const localX = (mc - (membersInRow - 1) / 2) * stepX;
      const localY = (mr - (sz.subRows - 1) / 2) * stepY;
      const staggerY = members.length >= 3 && mc % 2 === 1 ? 10 : -4;
      positions[node.id] = {
        x: cx + localX,
        y: cy + localY + staggerY,
      };
    });
  });

  // Gentle anti-overlap pass preserving horizontal spread.
  const ids = graph.nodes.map((n) => n.id);
  const minDx = NODE_W + 22;
  const minDy = NODE_H + 22;

  for (let step = 0; step < 36; step++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions[ids[i]];
        const b = positions[ids[j]];
        const dx = b.x - a.x || 0.5;
        const dy = b.y - a.y || 0.5;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const pushX = overlapX <= overlapY ? (dx >= 0 ? overlapX * 0.52 : -overlapX * 0.52) : 0;
          const pushY = overlapY < overlapX ? (dy >= 0 ? overlapY * 0.52 : -overlapY * 0.52) : 0;
          a.x -= pushX;
          a.y -= pushY;
          b.x += pushX;
          b.y += pushY;
        }
      }
    }
    if (!moved) break;
  }

  return positions;
}

/**
 * Computes a smooth quadratic Bezier control point that gently bows away from
 * any sibling node cards lying directly between `a` and `b`.
 */
function buildCurvedEdgePath(
  a: NodePosition,
  b: NodePosition,
  fromId: string,
  toId: string,
  allPositions: Record<string, NodePosition>,
  nodeIds: string[]
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;

  let bow = Math.min(48, len * 0.14);

  // Check if any unrelated node card sits near the midpoint segment.
  let obstaclePush = 0;
  for (const id of nodeIds) {
    if (id === fromId || id === toId) continue;
    const p = allPositions[id];
    if (!p) continue;
    const relX = p.x - mx;
    const relY = p.y - my;
    const dist = Math.hypot(relX, relY);
    if (dist < Math.max(NODE_W, NODE_H) * 0.72) {
      // Push perpendicular away from the obstructing card.
      const side = relX * nx + relY * ny;
      obstaclePush += side >= 0 ? -92 : 92;
    }
  }

  if (obstaclePush !== 0) {
    bow = Math.max(-165, Math.min(165, obstaclePush));
  }

  const cpx = mx + nx * bow;
  const cpy = my + ny * bow;
  return `M ${a.x} ${a.y} Q ${cpx} ${cpy} ${b.x} ${b.y}`;
}

export function SignalGraph({
  graph,
  positions,
  completedActionIds,
  selectedNodeId,
  filter,
  focusTopIds,
  reducedMotion,
  onPositionsChange,
  onSelectNode,
  onToggleAction,
}: SignalGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 12 });
  const [zoom, setZoom] = useState(1);
  const [livePositions, setLivePositions] = useState<Record<string, NodePosition>>(positions);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [stageArrived, setStageArrived] = useState(reducedMotion);
  const [edgesReady, setEdgesReady] = useState(reducedMotion);

  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
  });

  const nodeDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    moved: boolean;
  } | null>(null);

  const livePositionsRef = useRef(livePositions);
  livePositionsRef.current = livePositions;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;

  useEffect(() => {
    setLivePositions(positions);
  }, [positions]);

  // Stage C arrival: glide cards from subtle floating offset into assigned slots,
  // then draw SVG edges and kick off traveling signal dots.
  useEffect(() => {
    if (reducedMotion) {
      setStageArrived(true);
      setEdgesReady(true);
      return;
    }
    setStageArrived(false);
    setEdgesReady(false);
    const raf = requestAnimationFrame(() => {
      setStageArrived(true);
    });
    const edgeTimer = setTimeout(() => {
      setEdgesReady(true);
    }, 680);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(edgeTimer);
    };
  }, [graph.title, reducedMotion]);

  const clusterById = useMemo(() => {
    const map = new Map<string, Cluster>();
    graph.clusters.forEach((c) => map.set(c.id, c));
    return map;
  }, [graph.clusters]);

  const nodeById = useMemo(() => {
    return new Map(graph.nodes.map((n) => [n.id, n]));
  }, [graph.nodes]);

  const nodeIds = useMemo(() => graph.nodes.map((n) => n.id), [graph.nodes]);

  // Zoom anchored precisely around a viewport-relative point (cx, cy).
  const zoomAtPoint = useCallback((nextScaleRaw: number, clientX?: number, clientY?: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const prevZoom = zoomRef.current;
    const nextZoom = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScaleRaw));
    if (Math.abs(nextZoom - prevZoom) < 0.0005) return;

    const anchorX = clientX !== undefined ? clientX - rect.left - rect.width / 2 : 0;
    const anchorY = clientY !== undefined ? clientY - rect.top - rect.height / 2 : 0;

    const prevPan = panRef.current;
    const ratio = nextZoom / prevZoom;
    setZoom(nextZoom);
    setPan({
      x: anchorX - (anchorX - prevPan.x) * ratio,
      y: anchorY - (anchorY - prevPan.y) * ratio,
    });
  }, []);

  const fitViewport = useCallback(() => {
    const el = containerRef.current;
    if (!el || graph.nodes.length === 0) return;
    const pts = graph.nodes.map((n) => livePositionsRef.current[n.id] ?? { x: 0, y: 0 });
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of pts) {
      minX = Math.min(minX, pt.x - NODE_W / 2);
      maxX = Math.max(maxX, pt.x + NODE_W / 2);
      minY = Math.min(minY, pt.y - NODE_H / 2 - 36);
      maxY = Math.max(maxY, pt.y + NODE_H / 2);
    }

    const contentW = Math.max(260, maxX - minX + 96);
    const contentH = Math.max(220, maxY - minY + 120);
    const availW = Math.max(280, el.clientWidth - 48);
    const availH = Math.max(260, el.clientHeight - 208);
    const nextZoom = Math.min(1.04, Math.max(MIN_SCALE, Math.min(availW / contentW, availH / contentH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    setZoom(nextZoom);
    setPan({
      x: -centerX * nextZoom,
      y: -centerY * nextZoom + 22,
    });
  }, [graph.nodes]);

  const layoutKey = `${graph.title}:${graph.clusters.map((c) => c.id).join(',')}:${graph.nodes.length}`;
  useEffect(() => {
    const raf = requestAnimationFrame(() => fitViewport());
    return () => cancelAnimationFrame(raf);
  }, [layoutKey, fitViewport]);

  // Native non-passive wheel & Safari gesture listeners to block full-page pinch zoom cleanly.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const clampedDelta = Math.max(-10, Math.min(10, e.deltaY));
        const factor = Math.exp(-clampedDelta * 0.025);
        zoomAtPoint(zoomRef.current * factor, e.clientX, e.clientY);
      } else {
        e.preventDefault();
        setPan((prev) => ({
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
      }
    };

    const onGesture = (e: Event) => {
      e.preventDefault();
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGesture, { passive: false });
    el.addEventListener('gesturechange', onGesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
    };
  }, [zoomAtPoint]);

  // Intercept Ctrl/Cmd + (+/-/0) shortcuts while viewing SIGNAL constellation.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomAtPoint(zoomRef.current * 1.15);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomAtPoint(zoomRef.current * 0.87);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        fitViewport();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomAtPoint, fitViewport]);

  const isNodeVisible = useCallback(
    (nodeId: string) => {
      if (focusTopIds) {
        return focusTopIds.has(nodeId);
      }
      if (filter === 'all') return true;
      const node = nodeById.get(nodeId);
      if (!node) return false;
      if (filter === 'actions') return node.isAction;
      return node.clusterId === filter;
    },
    [filter, focusTopIds, nodeById]
  );

  const clusterHalos = useMemo(() => {
    return graph.clusters
      .map((cluster) => {
        const members = graph.nodes
          .filter((n) => n.clusterId === cluster.id)
          .map((n) => livePositions[n.id])
          .filter((p): p is NodePosition => Boolean(p));
        if (members.length === 0) return null;
        const cx = members.reduce((sum, p) => sum + p.x, 0) / members.length;
        const cy = members.reduce((sum, p) => sum + p.y, 0) / members.length;
        const radius = Math.max(
          145,
          ...members.map((p) => Math.hypot(p.x - cx, p.y - cy) + 128)
        );
        const minTop = Math.min(...members.map((p) => p.y - NODE_H / 2));
        return { cluster, cx, cy, radius, labelY: minTop - 30 };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [graph.clusters, graph.nodes, livePositions]);

  const handleBgPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.panSurface) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    panStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      baseX: pan.x,
      baseY: pan.y,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (nodeDragRef.current) {
      const drag = nodeDragRef.current;
      const dx = (e.clientX - drag.startX) / zoomRef.current;
      const dy = (e.clientY - drag.startY) / zoomRef.current;
      if (Math.hypot(dx, dy) > 3) {
        drag.moved = true;
      }
      setLivePositions((prev) => ({
        ...prev,
        [drag.id]: {
          x: drag.baseX + dx,
          y: drag.baseY + dy,
        },
      }));
      return;
    }

    if (panStateRef.current.active) {
      const ps = panStateRef.current;
      setPan({
        x: ps.baseX + (e.clientX - ps.startX),
        y: ps.baseY + (e.clientY - ps.startY),
      });
    }
  };

  const handleCanvasPointerUp = () => {
    if (nodeDragRef.current) {
      const finished = nodeDragRef.current;
      nodeDragRef.current = null;
      setDraggingNodeId(null);
      if (finished.moved) {
        onPositionsChange(livePositionsRef.current);
      } else {
        onSelectNode(finished.id);
      }
    }
    panStateRef.current.active = false;
  };

  const startNodeDrag = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    e.stopPropagation();
    const pos = livePositionsRef.current[nodeId] ?? { x: 0, y: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraggingNodeId(nodeId);
    nodeDragRef.current = {
      id: nodeId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: pos.x,
      baseY: pos.y,
      moved: false,
    };
  };

  const handleBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.panSurface) {
      onSelectNode(null);
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handleBgPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerUp}
      onClick={handleBackgroundClick}
      className="relative h-full w-full overflow-hidden signal-grid-bg select-none cursor-grab active:cursor-grabbing"
      style={{ touchAction: 'none' }}
      data-pan-surface="true"
      aria-label="Interactive organized signal constellation"
    >
      {/* Subtle central vignette */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 48%, rgba(56, 189, 248, 0.06) 0%, rgba(5, 5, 7, 0.35) 100%)',
        }}
      />

      {/* World transform container centered at viewport midpoint */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {/* SVG layer for cluster halos & curved routed edges */}
        <svg
          className="pointer-events-none absolute overflow-visible"
          style={{ left: 0, top: 0, width: 1, height: 1 }}
        >
          <defs>
            {graph.clusters.map((cluster) => (
              <radialGradient key={`halo-${cluster.id}`} id={`halo-${cluster.id}`}>
                <stop offset="0%" stopColor={cluster.color} stopOpacity="0.14" />
                <stop offset="65%" stopColor={cluster.color} stopOpacity="0.04" />
                <stop offset="100%" stopColor={cluster.color} stopOpacity="0" />
              </radialGradient>
            ))}
          </defs>

          {/* Soft cluster fields */}
          {clusterHalos.map(({ cluster, cx, cy, radius }) => {
            const dim = focusTopIds
              ? true
              : filter !== 'all' && filter !== 'actions' && filter !== cluster.id;
            return (
              <circle
                key={cluster.id}
                cx={cx}
                cy={cy}
                r={radius}
                fill={`url(#halo-${cluster.id})`}
                style={{ opacity: dim ? 0.14 : 1, transition: 'opacity 250ms ease' }}
              />
            );
          })}

          {/* Curved edges that route gently around unrelated cards & self-draw on entry */}
          {graph.edges.map((edge, idx) => {
            const a = livePositions[edge.from];
            const b = livePositions[edge.to];
            if (!a || !b) return null;

            const fromNode = nodeById.get(edge.from);
            const accent = fromNode
              ? (clusterById.get(fromNode.clusterId)?.color ?? '#38BDF8')
              : '#38BDF8';

            const activeFrom = isNodeVisible(edge.from);
            const activeTo = isNodeVisible(edge.to);
            const edgeSelected =
              selectedNodeId === edge.from || selectedNodeId === edge.to;

            const d = buildCurvedEdgePath(
              a,
              b,
              edge.from,
              edge.to,
              livePositions,
              nodeIds
            );
            const pathOpacity = focusTopIds
              ? activeFrom && activeTo
                ? 0.72
                : 0.06
              : edgeSelected
                ? 0.92
                : activeFrom && activeTo
                  ? 0.44
                  : 0.08;

            return (
              <g
                key={`${edge.from}->${edge.to}-${idx}`}
                style={{ opacity: pathOpacity, transition: 'opacity 200ms ease' }}
              >
                <path
                  d={d}
                  fill="none"
                  stroke={accent}
                  strokeWidth={edgeSelected ? 2.1 : 1.35}
                  pathLength={1}
                  className={!reducedMotion ? 'animate-edge-draw' : undefined}
                  style={
                    !reducedMotion
                      ? { animationDelay: `${Math.min(260 + idx * 28, 620)}ms` }
                      : undefined
                  }
                />
                {!reducedMotion && edgesReady && activeFrom && activeTo && (
                  <circle r={edgeSelected ? 3.2 : 2.25} fill={accent}>
                    <animateMotion
                      dur={`${3.4 + (idx % 4) * 0.65}s`}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {/* Clean cluster title headers fading upward */}
        {clusterHalos.map(({ cluster, cx, labelY }, cIdx) => {
          const hasFocusedMember = focusTopIds
            ? graph.nodes.some((n) => n.clusterId === cluster.id && focusTopIds.has(n.id))
            : true;
          const dim = focusTopIds
            ? !hasFocusedMember
            : filter !== 'all' && filter !== 'actions' && filter !== cluster.id;
          return (
            <div
              key={`lbl-${cluster.id}`}
              className={`pointer-events-none absolute whitespace-nowrap font-mono-signal text-[11px] font-medium uppercase tracking-[0.18em] ${
                !reducedMotion ? 'animate-heading-rise' : ''
              }`}
              style={{
                left: cx,
                top: labelY,
                transform: 'translate(-50%, 0)',
                color: cluster.color,
                opacity: dim ? 0.16 : 0.92,
                animationDelay: `${180 + cIdx * 55}ms`,
                transition: 'opacity 220ms ease',
              }}
            >
              {cluster.label}
            </div>
          );
        })}

        {/* Interactive node cards gliding in via GPU spring arc */}
        {graph.nodes.map((node, idx) => {
          const pos = livePositions[node.id] ?? { x: 0, y: 0 };
          const cluster = clusterById.get(node.clusterId);
          const accent = cluster?.color ?? '#38BDF8';
          const visible = isNodeVisible(node.id);
          const isSelected = selectedNodeId === node.id;
          const isFocusedTop = focusTopIds ? focusTopIds.has(node.id) : false;
          const isDone = node.isAction && completedActionIds.has(node.id);
          const isDragging = draggingNodeId === node.id;

          // Subtle converging start offset for Stage C spring arc.
          const targetX = pos.x - NODE_W / 2;
          const targetY = pos.y - NODE_H / 2;
          const startX = stageArrived || reducedMotion ? targetX : targetX * 0.42;
          const startY = stageArrived || reducedMotion ? targetY : targetY * 0.42;
          const staggerMs = Math.min(idx * 30, 420);

          return (
            <div
              key={node.id}
              onPointerDown={(e) => startNodeDrag(e, node.id)}
              className={`pointer-events-auto absolute top-0 left-0 flex flex-col justify-between rounded-xl border px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
                isDragging ? 'cursor-grabbing z-30' : 'cursor-pointer z-10'
              }`}
              style={{
                width: `${NODE_W}px`,
                minHeight: `${NODE_H}px`,
                transform: `translate3d(${startX}px, ${startY}px, 0) scale(${stageArrived || reducedMotion ? 1 : 0.88})`,
                transition: isDragging
                  ? 'none'
                  : reducedMotion
                    ? 'opacity 180ms ease'
                    : `transform 620ms cubic-bezier(0.22, 1, 0.36, 1) ${edgesReady ? 0 : staggerMs}ms, opacity 240ms ease`,
                backgroundColor: isDone ? 'rgba(13, 17, 25, 0.72)' : 'rgba(17, 21, 30, 0.9)',
                borderColor:
                  isSelected || isFocusedTop
                    ? accent
                    : isDone
                      ? 'rgba(148, 163, 184, 0.16)'
                      : `${accent}36`,
                boxShadow: isFocusedTop
                  ? `0 0 0 1px ${accent}66, 0 0 28px ${accent}38, 0 10px 28px rgba(0, 0, 0, 0.45)`
                  : isSelected
                    ? `0 0 0 1px ${accent}55, 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 24px ${accent}2E`
                    : '0 8px 22px rgba(0, 0, 0, 0.34)',
                opacity: stageArrived || reducedMotion ? (visible ? 1 : 0.13) : 0,
                backdropFilter: 'blur(10px)',
                WebkitBackdropFilter: 'blur(10px)',
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode(node.id);
                }
              }}
            >
              <div className="flex items-start gap-2.5">
                {node.isAction && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleAction(node.id);
                    }}
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                      isDone
                        ? 'border-[#34D399] bg-[#34D399]/20 text-[#34D399]'
                        : 'border-[#94A3B8]/50 bg-transparent hover:border-[#34D399]'
                    }`}
                    aria-label={
                      isDone ? `Mark "${node.label}" incomplete` : `Mark "${node.label}" complete`
                    }
                  >
                    {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
                  </button>
                )}
                <span
                  className={`text-[13px] font-medium leading-[1.38] line-clamp-3 break-words ${
                    isDone ? 'text-[#94A3B8] line-through' : 'text-[#F1F5F9]'
                  }`}
                >
                  {node.label}
                </span>
              </div>

              <div className="mt-2 flex items-center justify-between">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: isDone ? 'rgba(148,163,184,0.35)' : accent }}
                  aria-hidden="true"
                />
                <span
                  className="flex shrink-0 items-center gap-1"
                  aria-label={`Priority ${node.priority} of 3`}
                >
                  {[1, 2, 3].map((p) => (
                    <span
                      key={p}
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          p <= node.priority ? accent : 'rgba(148, 163, 184, 0.22)',
                      }}
                    />
                  ))}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom-right compact zoom / re-center controls */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1 rounded-xl border border-[var(--border-dim)] bg-[#0B0D12]/88 p-1 backdrop-blur-md">
        <button
          type="button"
          onClick={() => zoomAtPoint(zoomRef.current * 0.85)}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/5 hover:text-[#F1F5F9]"
          aria-label="Zoom out"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[44px] text-center font-mono-signal text-[11px] text-[#94A3B8]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomAtPoint(zoomRef.current * 1.15)}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/5 hover:text-[#F1F5F9]"
          aria-label="Zoom in"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-[var(--border-dim)]" />
        <button
          type="button"
          onClick={fitViewport}
          className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-[#CBD5E1] transition-colors hover:bg-white/5 hover:text-[#F1F5F9] whitespace-nowrap shrink-0"
          aria-label="Re-center constellation"
        >
          <LocateFixed className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Re-Center</span>
        </button>
      </div>
    </div>
  );
}
