import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, ShieldCheck, Sparkles, Target, X } from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  MAX_NODES,
  SIGNAL_KINDS,
  type EngineName,
  type SignalGraph,
  type SignalKind,
  type SignalNode,
  type SynthesizeResponse,
} from '../shared/schema';
import { IntroScreen } from './components/IntroScreen';
import { TopBar } from './components/TopBar';
import { VoidCanvas, type IgnitionOrigin } from './components/VoidCanvas';
import {
  SignalGraph as SignalGraphView,
  computeRadialClusterLayout,
} from './components/SignalGraph';
import { InspectorPanel } from './components/InspectorPanel';
import { ExportDrawer } from './components/ExportDrawer';
import { VoiceInputButton } from './components/VoiceInputButton';
import {
  CLUSTER_TITLES,
  clusterLocally,
  splitFragments,
} from './utils/localClusterer';
import {
  DEFAULT_BRAIN_DUMP,
  getCachedEntry,
  loadWorkspace,
  saveCachedEntry,
  saveWorkspace,
  sha256Hex,
  updateCachedCompletedActions,
  type NodePosition,
} from './utils/storage';
import { decodeShareLinkFromHash } from './utils/shareLink';
import { playIgnitionChime, playSoftPulse } from './utils/audio';

type AppPhase = 'INTRO' | 'SWEEP' | 'IGNITION' | 'SIGNAL';

const API_COOLDOWN_MS = 8000;
const CHOREOGRAPHY_MIN_MS = 920;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  return reduced;
}

export default function App() {
  const reducedMotion = usePrefersReducedMotion();

  const bootState = useMemo(() => {
    const shared =
      typeof window !== 'undefined' ? decodeShareLinkFromHash(window.location.hash) : null;
    if (shared) {
      return {
        initialPhase: 'SIGNAL' as AppPhase,
        shared,
        workspace: loadWorkspace(),
      };
    }
    return {
      initialPhase: 'INTRO' as AppPhase,
      shared: null,
      workspace: loadWorkspace(),
    };
  }, []);

  const [phase, setPhase] = useState<AppPhase>(bootState.initialPhase);
  // Start Intro input empty on first visit so users never have to delete sample text.
  const [rawText, setRawText] = useState<string>(
    bootState.shared
      ? bootState.shared.graph.nodes.map((n) => n.detail || n.label).join('\n')
      : (bootState.workspace?.rawText ?? '')
  );
  const [graphHash, setGraphHash] = useState<string | null>(
    bootState.shared ? null : (bootState.workspace?.hash ?? null)
  );
  const [graph, setGraph] = useState<SignalGraph | null>(
    bootState.shared ? bootState.shared.graph : (bootState.workspace?.graph ?? null)
  );
  const [engine, setEngine] = useState<EngineName>(
    bootState.shared ? bootState.shared.engine : (bootState.workspace?.engine ?? 'local')
  );
  const [positions, setPositions] = useState<Record<string, NodePosition>>(() => {
    if (bootState.shared) {
      return computeRadialClusterLayout(
        bootState.shared.graph,
        typeof window !== 'undefined' ? window.innerWidth : 1280,
        typeof window !== 'undefined' ? window.innerHeight : 720
      );
    }
    return bootState.workspace?.positions ?? {};
  });
  const [completedActionIds, setCompletedActionIds] = useState<Set<string>>(
    () =>
      new Set(
        bootState.shared
          ? bootState.shared.completedActionIds
          : (bootState.workspace?.completedActionIds ?? [])
      )
  );

  const [floodlight, setFloodlight] = useState(false);
  const [localOnly, setLocalOnly] = useState<boolean>(bootState.workspace?.localOnly ?? false);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(
    bootState.workspace?.audioEnabled ?? false
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [focusTop3, setFocusTop3] = useState(false);
  const [ignitionOrigin, setIgnitionOrigin] = useState<IgnitionOrigin>({ x: 640, y: 360 });
  const [toast, setToast] = useState<string | null>(null);

  // Floating "+ Add" quick bar state in SIGNAL view
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddText, setQuickAddText] = useState('');
  const [quickAddKind, setQuickAddKind] = useState<SignalKind>('idea');
  const [quickVoiceHint, setQuickVoiceHint] = useState<string | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);

  const lastApiCallRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(() => {
    if (bootState.shared) {
      showToast('Opened shared constellation link.');
    }
  }, [bootState.shared, showToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Fullscreen state sync via fullscreenchange event.
  useEffect(() => {
    const sync = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        if (!document.documentElement.requestFullscreen) {
          throw new Error('UNSUPPORTED');
        }
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      showToast('Fullscreen is blocked in the preview frame — open the app in a new tab to expand.');
    }
  }, [showToast]);

  // Persist workspace automatically in localStorage.
  useEffect(() => {
    saveWorkspace({
      rawText,
      hash: graphHash,
      graph,
      engine,
      positions,
      completedActionIds: Array.from(completedActionIds),
      localOnly,
      audioEnabled,
      updatedAt: Date.now(),
    });
  }, [rawText, graphHash, graph, engine, positions, completedActionIds, localOnly, audioEnabled]);

  // Keyboard shortcuts: F toggles Fullscreen (never hijacks Ctrl/Cmd+F), L toggles Floodlight in SWEEP.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || target?.isContentEditable;
      if (isEditable) return;

      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (key === 'l' && phase === 'SWEEP') {
        e.preventDefault();
        setFloodlight((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, handleToggleFullscreen]);

  const fragments = useMemo(() => {
    const split = splitFragments(rawText);
    return split.length > 0 ? split : splitFragments(DEFAULT_BRAIN_DUMP);
  }, [rawText]);

  const handleToggleAction = useCallback(
    (nodeId: string) => {
      setCompletedActionIds((prev) => {
        const next = new Set(prev);
        if (next.has(nodeId)) {
          next.delete(nodeId);
        } else {
          next.add(nodeId);
        }
        if (graphHash) {
          updateCachedCompletedActions(graphHash, Array.from(next));
        }
        return next;
      });
      playSoftPulse(audioEnabled);
    },
    [graphHash, audioEnabled]
  );

  // Move any node cleanly to a different category cluster (Click-to-Retag).
  const handleRetagNode = useCallback(
    (nodeId: string, nextKind: SignalKind) => {
      if (!graph) return;
      const targetNode = graph.nodes.find((n) => n.id === nodeId);
      if (!targetNode) return;

      let targetCluster = graph.clusters.find((c) => c.kind === nextKind);
      const nextClusters = [...graph.clusters];
      let isNewCluster = false;

      if (!targetCluster) {
        isNewCluster = true;
        targetCluster = {
          id: `cluster-${nextKind}-${Date.now().toString(36).slice(-3)}`,
          label: CLUSTER_TITLES[nextKind],
          kind: nextKind,
          color: KIND_COLOR_MAP[nextKind],
        };
        nextClusters.push(targetCluster);
      }

      const nextNodes = graph.nodes.map((n) =>
        n.id === nodeId
          ? { ...n, clusterId: targetCluster!.id, isAction: nextKind === 'action' }
          : n
      );

      const usedClusterIds = new Set(nextNodes.map((n) => n.clusterId));
      const prunedClusters = nextClusters.filter((c) => usedClusterIds.has(c.id));

      const nextGraph: SignalGraph = {
        ...graph,
        clusters: prunedClusters,
        nodes: nextNodes,
      };

      let nextPositions = { ...positions };
      if (isNewCluster) {
        nextPositions = computeRadialClusterLayout(
          nextGraph,
          window.innerWidth,
          window.innerHeight
        );
      } else {
        const siblings = nextNodes
          .filter((n) => n.clusterId === targetCluster!.id && n.id !== nodeId)
          .map((n) => positions[n.id])
          .filter((p): p is NodePosition => Boolean(p));
        if (siblings.length > 0) {
          const cx = siblings.reduce((s, p) => s + p.x, 0) / siblings.length;
          const cy = siblings.reduce((s, p) => s + p.y, 0) / siblings.length;
          const angle = siblings.length * 1.15;
          nextPositions[nodeId] = {
            x: cx + Math.cos(angle) * 145,
            y: cy + Math.sin(angle) * 112,
          };
        }
      }

      setGraph(nextGraph);
      setPositions(nextPositions);

      if (nextKind !== 'action' && completedActionIds.has(nodeId)) {
        setCompletedActionIds((prev) => {
          const next = new Set(prev);
          next.delete(nodeId);
          return next;
        });
      }

      if (filter !== 'all' && filter !== 'actions' && !usedClusterIds.has(filter)) {
        setFilter('all');
      }

      if (graphHash) {
        saveCachedEntry({
          hash: graphHash,
          graph: nextGraph,
          engine,
          completedActionIds: Array.from(completedActionIds),
          createdAt: Date.now(),
        });
      }
      playSoftPulse(audioEnabled);
      showToast(`Moved to ${CLUSTER_TITLES[nextKind]}`);
    },
    [graph, positions, completedActionIds, filter, graphHash, engine, audioEnabled, showToast]
  );

  // Append a new live thought directly onto the constellation with zero API calls.
  const handleQuickAddNode = useCallback(() => {
    const clean = quickAddText.trim();
    if (!clean || !graph) return;
    if (graph.nodes.length >= MAX_NODES) {
      showToast(`Maximum ${MAX_NODES} nodes reached in this constellation.`);
      return;
    }

    let targetCluster = graph.clusters.find((c) => c.kind === quickAddKind);
    const nextClusters = [...graph.clusters];
    let createdCluster = false;

    if (!targetCluster) {
      createdCluster = true;
      targetCluster = {
        id: `cluster-${quickAddKind}-${Date.now().toString(36).slice(-3)}`,
        label: CLUSTER_TITLES[quickAddKind],
        kind: quickAddKind,
        color: KIND_COLOR_MAP[quickAddKind],
      };
      nextClusters.push(targetCluster);
    }

    const newNodeId = `n-live-${Date.now().toString(36)}`;
    const newNode: SignalNode = {
      id: newNodeId,
      clusterId: targetCluster.id,
      label: clean.length <= 62 ? clean : `${clean.slice(0, 60).trimEnd()}…`,
      detail: clean.slice(0, 180),
      isAction: quickAddKind === 'action',
      priority: quickAddKind === 'blocker' ? 3 : quickAddKind === 'action' ? 2 : 1,
    };

    const nextGraph: SignalGraph = {
      ...graph,
      clusters: nextClusters,
      nodes: [...graph.nodes, newNode],
      summary: `${graph.nodes.length + 1} fragments structured into ${nextClusters.length} signal ${nextClusters.length === 1 ? 'cluster' : 'clusters'}.`,
    };

    let nextPositions = { ...positions };
    if (createdCluster) {
      nextPositions = computeRadialClusterLayout(
        nextGraph,
        window.innerWidth,
        window.innerHeight
      );
    } else {
      const siblings = graph.nodes
        .filter((n) => n.clusterId === targetCluster!.id)
        .map((n) => positions[n.id])
        .filter((p): p is NodePosition => Boolean(p));
      if (siblings.length > 0) {
        const cx = siblings.reduce((s, p) => s + p.x, 0) / siblings.length;
        const maxBottom = Math.max(...siblings.map((p) => p.y));
        nextPositions[newNodeId] = { x: cx, y: maxBottom + 118 };
      } else {
        nextPositions[newNodeId] = { x: 0, y: 0 };
      }
    }

    setGraph(nextGraph);
    setPositions(nextPositions);
    setRawText((prev) => `${prev.trimEnd()}\n[${quickAddKind}] ${clean}`.trim());
    setSelectedNodeId(newNodeId);
    setQuickAddText('');
    setQuickVoiceHint(null);
    setQuickAddOpen(false);
    playSoftPulse(audioEnabled);

    if (graphHash) {
      saveCachedEntry({
        hash: graphHash,
        graph: nextGraph,
        engine,
        completedActionIds: Array.from(completedActionIds),
        createdAt: Date.now(),
      });
    }
  }, [
    quickAddText,
    quickAddKind,
    graph,
    positions,
    audioEnabled,
    graphHash,
    engine,
    completedActionIds,
    showToast,
  ]);

  const handleEnterVoid = useCallback((nextText: string) => {
    const resolved = nextText.trim() ? nextText : DEFAULT_BRAIN_DUMP;
    setRawText(resolved);
    setSelectedNodeId(null);
    setFilter('all');
    setFocusTop3(false);
    setPhase('SWEEP');
  }, []);

  const handleIgnite = useCallback(
    async (origin?: IgnitionOrigin, textOverride?: string) => {
      if (phase === 'IGNITION') return;
      const candidateText = textOverride ?? rawText;
      const sourceText = candidateText.trim() ? candidateText : DEFAULT_BRAIN_DUMP;
      if (sourceText !== rawText) {
        setRawText(sourceText);
      }

      const resolvedOrigin = origin ?? {
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.58,
      };
      setIgnitionOrigin(resolvedOrigin);
      setPhase('IGNITION');
      setSelectedNodeId(null);
      setFilter('all');
      setFocusTop3(false);
      playIgnitionChime(audioEnabled);

      const startedAt = performance.now();
      const currentHash = await sha256Hex(sourceText);
      const cached = getCachedEntry(currentHash);

      let nextGraph: SignalGraph;
      let nextEngine: EngineName;
      let nextCompletedIds: string[];
      let notice: string | null = null;

      if (graph && graphHash === currentHash) {
        nextGraph = graph;
        nextEngine = engine;
        nextCompletedIds = Array.from(completedActionIds);
      } else if (cached) {
        nextGraph = cached.graph;
        nextEngine = cached.engine;
        nextCompletedIds =
          graphHash === currentHash
            ? Array.from(completedActionIds)
            : cached.completedActionIds;
        notice = 'Restored instantly from local cache — zero API calls.';
      } else if (localOnly) {
        nextGraph = clusterLocally(sourceText);
        nextEngine = 'local';
        nextCompletedIds = [];
      } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
        nextGraph = clusterLocally(sourceText);
        nextEngine = 'local';
        nextCompletedIds = [];
        notice = 'You appear offline — organized locally with zero data loss.';
      } else if (Date.now() - lastApiCallRef.current < API_COOLDOWN_MS) {
        nextGraph = clusterLocally(sourceText);
        nextEngine = 'local';
        nextCompletedIds = [];
        notice = 'AI cooldown active — organized locally with zero data loss.';
      } else {
        lastApiCallRef.current = Date.now();
        try {
          const res = await fetch('/api/synthesize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rawText: sourceText, mode: 'ai' }),
          });

          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }

          const data = (await res.json()) as SynthesizeResponse;
          if ('graph' in data && data.graph) {
            nextGraph = data.graph;
            nextEngine = data.engine;
            nextCompletedIds = [];
          } else {
            nextGraph = clusterLocally(sourceText);
            nextEngine = 'local';
            nextCompletedIds = [];
            notice = 'AI quota resting — organized locally with zero data loss.';
          }
        } catch {
          nextGraph = clusterLocally(sourceText);
          nextEngine = 'local';
          nextCompletedIds = [];
          notice = 'AI quota resting — organized locally with zero data loss.';
        }
      }

      // Guarantee ~920ms real-time Stage A + B choreography even for fast cached/local results.
      const elapsed = performance.now() - startedAt;
      const minDuration = reducedMotion ? 80 : CHOREOGRAPHY_MIN_MS;
      if (elapsed < minDuration) {
        await new Promise((resolve) => setTimeout(resolve, minDuration - elapsed));
      }

      const validNodeIds = new Set(nextGraph.nodes.map((n) => n.id));
      const preservedPositions =
        graphHash === currentHash && Object.keys(positions).length > 0 && graph
          ? Object.fromEntries(
              Object.entries(positions).filter(([id]) => validNodeIds.has(id))
            )
          : null;

      const finalPositions =
        preservedPositions && Object.keys(preservedPositions).length === nextGraph.nodes.length
          ? preservedPositions
          : computeRadialClusterLayout(nextGraph, window.innerWidth, window.innerHeight);

      setGraphHash(currentHash);
      setGraph(nextGraph);
      setEngine(nextEngine);
      setPositions(finalPositions);
      setCompletedActionIds(new Set(nextCompletedIds.filter((id) => validNodeIds.has(id))));

      saveCachedEntry({
        hash: currentHash,
        graph: nextGraph,
        engine: nextEngine,
        completedActionIds: nextCompletedIds.filter((id) => validNodeIds.has(id)),
        createdAt: Date.now(),
      });

      setPhase('SIGNAL');
      if (notice) showToast(notice);
    },
    [
      phase,
      rawText,
      graph,
      graphHash,
      engine,
      positions,
      completedActionIds,
      localOnly,
      audioEnabled,
      reducedMotion,
      showToast,
    ]
  );

  const handleResumeLastMap = useCallback(() => {
    if (!graph) return;
    if (Object.keys(positions).length !== graph.nodes.length) {
      setPositions(computeRadialClusterLayout(graph, window.innerWidth, window.innerHeight));
    }
    setSelectedNodeId(null);
    setFilter('all');
    setFocusTop3(false);
    setPhase('SIGNAL');
  }, [graph, positions]);

  const handleReturnToVoid = useCallback(() => {
    setSelectedNodeId(null);
    setExportOpen(false);
    setQuickAddOpen(false);
    setFocusTop3(false);
    setPhase('SWEEP');
  }, []);

  const handleStartEdit = useCallback(() => {
    setSelectedNodeId(null);
    setExportOpen(false);
    setQuickAddOpen(false);
    setPhase('INTRO');
  }, []);

  const actionNodesCount = useMemo(
    () => (graph ? graph.nodes.filter((n) => n.isAction).length : 0),
    [graph]
  );

  const completedActionsCount = useMemo(() => {
    if (!graph) return 0;
    return graph.nodes.filter((n) => n.isAction && completedActionIds.has(n.id)).length;
  }, [graph, completedActionIds]);

  const focusTopIds = useMemo<Set<string> | null>(() => {
    if (!focusTop3 || !graph) return null;
    const candidates = graph.nodes
      .filter((n) => n.isAction && !completedActionIds.has(n.id))
      .sort((a, b) => b.priority - a.priority);
    return new Set(candidates.slice(0, 3).map((n) => n.id));
  }, [focusTop3, graph, completedActionIds]);

  const activeMode = phase === 'INTRO' ? 'SWEEP' : phase;

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-[#050507] text-[#F1F5F9]">
      {/* Intro-first landing screen */}
      {phase === 'INTRO' && (
        <IntroScreen
          initialText={rawText}
          localOnly={localOnly}
          hasSavedMap={Boolean(graph && graph.nodes.length > 0)}
          savedMapTitle={graph?.title}
          isFullscreen={isFullscreen}
          reducedMotion={reducedMotion}
          onToggleLocalOnly={() => setLocalOnly((prev) => !prev)}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          onEnterVoid={handleEnterVoid}
          onOrganizeNow={(text) => void handleIgnite(undefined, text)}
          onResumeLastMap={handleResumeLastMap}
        />
      )}

      {/* Top HUD for SWEEP, IGNITION, and SIGNAL */}
      {phase !== 'INTRO' && (
        <TopBar
          mode={activeMode}
          floodlight={floodlight}
          audioEnabled={audioEnabled}
          isFullscreen={isFullscreen}
          onStartEdit={handleStartEdit}
          onToggleFloodlight={() => setFloodlight((f) => !f)}
          onToggleAudio={() => setAudioEnabled((a) => !a)}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          onOpenExport={() => setExportOpen(true)}
          onReturnToVoid={handleReturnToVoid}
        />
      )}

      {/* Interactive Void Flashlight / Stage A+B Ignition */}
      {(phase === 'SWEEP' || phase === 'IGNITION') && (
        <>
          <VoidCanvas
            fragments={fragments}
            phase={phase === 'IGNITION' ? 'IGNITION' : 'SWEEP'}
            floodlight={floodlight}
            reducedMotion={reducedMotion}
            ignitionOrigin={ignitionOrigin}
            onIgniteAt={(origin) => void handleIgnite(origin)}
          />

          {phase !== 'IGNITION' && (
            <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2.5 px-4">
              <p className="text-center font-mono-signal text-[11px] tracking-[0.06em] text-[#94A3B8]/85">
                Move to illuminate · Double-click or press Ignite to organize
              </p>
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleIgnite()}
                  className="ignite-btn flex h-10 items-center gap-2 rounded-xl px-5 text-[13.5px] font-semibold text-[#F0F9FF] whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4 text-[#38BDF8]" />
                  Ignite & Organize
                </button>
                <button
                  type="button"
                  onClick={() => setLocalOnly((prev) => !prev)}
                  aria-pressed={localOnly}
                  className={`flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-[12px] font-medium backdrop-blur-md transition-colors whitespace-nowrap shrink-0 ${
                    localOnly
                      ? 'border-[#34D399]/60 bg-[#34D399]/16 text-[#D1FAE5]'
                      : 'border-[var(--border-dim)] bg-[#0B0D12]/82 text-[#94A3B8] hover:border-[#94A3B8]/40 hover:text-[#E2E8F0]'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Local-Only (No AI)
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Organized Constellation Stage */}
      {phase === 'SIGNAL' && graph && (
        <>
          {/* Filter strip along the top below header */}
          <nav
            aria-label="Constellation filters"
            className="pointer-events-none fixed inset-x-0 top-[60px] z-20 flex items-center justify-center px-4 sm:top-[64px]"
          >
            <div className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-xl border border-[var(--border-dim)] bg-[#0B0D12]/88 p-1 backdrop-blur-md">
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setFocusTop3(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === 'all' && !focusTop3
                    ? 'bg-white/10 text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                }`}
              >
                All
                <span className="ml-1.5 font-mono-signal text-[10px] text-[#94A3B8]">
                  {graph.nodes.length}
                </span>
              </button>

              {graph.clusters.map((cluster) => {
                const count = graph.nodes.filter((n) => n.clusterId === cluster.id).length;
                const active = filter === cluster.id && !focusTop3;
                return (
                  <button
                    key={cluster.id}
                    type="button"
                    onClick={() => {
                      setFilter(cluster.id);
                      setFocusTop3(false);
                    }}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white/10 text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: cluster.color }}
                    />
                    {cluster.label}
                    <span className="font-mono-signal text-[10px] text-[#94A3B8]">{count}</span>
                  </button>
                );
              })}

              {actionNodesCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('actions');
                      setFocusTop3(false);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      filter === 'actions' && !focusTop3
                        ? 'bg-[#34D399]/18 text-[#D1FAE5]'
                        : 'text-[#94A3B8] hover:text-[#34D399]'
                    }`}
                  >
                    Actions Only
                    <span className="ml-1.5 font-mono-signal text-[10px] text-[#34D399]">
                      {completedActionsCount}/{actionNodesCount}
                    </span>
                  </button>

                  <div className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-dim)]" />

                  <button
                    type="button"
                    onClick={() => setFocusTop3((prev) => !prev)}
                    aria-pressed={focusTop3}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      focusTop3
                        ? 'bg-[#34D399]/22 text-[#D1FAE5] ring-1 ring-[#34D399]/45'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5 text-[#34D399]" />
                    Focus Top 3
                  </button>
                </>
              )}
            </div>
          </nav>

          <SignalGraphView
            graph={graph}
            positions={positions}
            completedActionIds={completedActionIds}
            selectedNodeId={selectedNodeId}
            filter={filter}
            focusTopIds={focusTopIds}
            reducedMotion={reducedMotion}
            onPositionsChange={setPositions}
            onSelectNode={setSelectedNodeId}
            onToggleAction={handleToggleAction}
          />

          <InspectorPanel
            graph={graph}
            nodeId={selectedNodeId}
            completedActionIds={completedActionIds}
            onClose={() => setSelectedNodeId(null)}
            onSelectNode={setSelectedNodeId}
            onToggleAction={handleToggleAction}
            onRetagNode={handleRetagNode}
          />

          {/* Compact bottom-left monospace engine indicator */}
          <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden sm:flex items-center gap-2 rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/86 px-3 py-1.5 backdrop-blur-md">
            <span className="font-mono-signal text-[11px] tracking-[0.08em] text-[#CBD5E1]">
              ENGINE:{' '}
              <span
                className={
                  engine === 'flash-lite'
                    ? 'text-[#38BDF8]'
                    : engine === 'gemma-4'
                      ? 'text-[#A78BFA]'
                      : 'text-[#34D399]'
                }
              >
                {engine.toUpperCase()}
              </span>
            </span>
          </div>

          {/* Floating "+ Add" quick thought pill with compact Mic */}
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex flex-col items-center gap-1.5 px-4">
            {quickAddOpen && quickVoiceHint && (
              <div className="pointer-events-auto rounded-lg border border-[var(--border-dim)] bg-[#0B0D12]/92 px-3 py-1 text-[11px] text-[#94A3B8] backdrop-blur-md">
                {quickVoiceHint}
              </div>
            )}
            {!quickAddOpen ? (
              <button
                type="button"
                onClick={() => {
                  setQuickAddOpen(true);
                  setQuickVoiceHint(null);
                  requestAnimationFrame(() => quickAddInputRef.current?.focus());
                }}
                className="pointer-events-auto flex h-10 items-center gap-1.5 rounded-full border border-[var(--border-dim)] bg-[#0B0D12]/90 px-4 text-[12.5px] font-medium text-[#E2E8F0] shadow-lg backdrop-blur-md transition-colors hover:border-[var(--border-active)] hover:text-[#F1F5F9]"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                Add
              </button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleQuickAddNode();
                }}
                className="pointer-events-auto flex w-full max-w-[580px] flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--border-active)] bg-[#0B0D12]/95 p-2 shadow-2xl backdrop-blur-xl sm:flex-nowrap"
              >
                <div className="flex items-center gap-1">
                  {SIGNAL_KINDS.filter((k) => k !== 'signal').map((k) => {
                    const color = KIND_COLOR_MAP[k];
                    const active = quickAddKind === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setQuickAddKind(k)}
                        title={KIND_LABEL_MAP[k]}
                        className="flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors whitespace-nowrap"
                        style={
                          active
                            ? {
                                borderColor: `${color}88`,
                                backgroundColor: `${color}22`,
                                color: '#F1F5F9',
                              }
                            : {
                                borderColor: 'rgba(148,163,184,0.14)',
                                color: '#94A3B8',
                              }
                        }
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                        <span className="hidden sm:inline">{KIND_LABEL_MAP[k]}</span>
                      </button>
                    );
                  })}
                </div>
                <input
                  ref={quickAddInputRef}
                  type="text"
                  value={quickAddText}
                  onChange={(e) => setQuickAddText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setQuickAddOpen(false);
                  }}
                  placeholder="Add thought and press Enter…"
                  className="min-w-[120px] flex-1 bg-transparent px-2 py-1 text-[13px] text-[#F1F5F9] placeholder-[#94A3B8]/45 outline-none"
                  aria-label="Quick add thought"
                />
                <VoiceInputButton
                  localOnly={localOnly}
                  compact
                  showModeToggle={false}
                  onFinalText={(spoken) =>
                    setQuickAddText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
                  }
                  onHint={setQuickVoiceHint}
                />
                <button
                  type="submit"
                  disabled={!quickAddText.trim()}
                  className="h-8 rounded-lg bg-[#38BDF8]/20 border border-[#38BDF8]/50 px-3 text-[12px] font-semibold text-[#E0F2FE] transition-colors hover:bg-[#38BDF8]/30 disabled:opacity-40 whitespace-nowrap"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setQuickAddOpen(false)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-white/5 hover:text-[#F1F5F9]"
                  aria-label="Close quick add"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
          </div>
        </>
      )}

      {/* Export Drawer */}
      <ExportDrawer
        open={exportOpen}
        graph={graph}
        positions={positions}
        completedActionIds={completedActionIds}
        engine={engine}
        onClose={() => setExportOpen(false)}
      />

      {/* Quiet non-blocking toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="animate-toast-rise pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[var(--border-dim)] bg-[#11151E]/95 px-4 py-2 text-[12px] font-medium text-[#E2E8F0] shadow-xl backdrop-blur-md whitespace-nowrap max-w-[92vw] truncate"
        >
          {toast}
        </div>
      )}
    </main>
  );
}
