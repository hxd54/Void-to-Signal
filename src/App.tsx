import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Target,
  Timer,
  X,
} from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  MAX_NODES,
  SIGNAL_KINDS,
  createDefaultRoutineConfig,
  getTodayDateKey,
  isRoutineDueToday,
  type ChecklistItem,
  type EffortEstimate,
  type EngineName,
  type RoutineConfig,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
  type SignalNode,
  type SynthesizeResponse,
} from '../shared/schema';
import { IntroScreen } from './components/IntroScreen';
import { TopBar, type WorkspaceViewMode } from './components/TopBar';
import {
  UnifiedStage,
  computeRadialClusterLayout,
  type IgnitionOrigin,
  type RippleTrigger,
} from './components/UnifiedStage';
import { InspectorPanel } from './components/InspectorPanel';
import { LedgerView } from './components/LedgerView';
import { ExportDrawer } from './components/ExportDrawer';
import { MapsDrawer } from './components/MapsDrawer';
import { MobileBottomNav, MoreOptionsSheet } from './components/MobileBottomNav';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { VoiceInputButton } from './components/VoiceInputButton';
import {
  addEdgeSafe,
  autoPrioritizeByLinks,
  ensureClusterForKind,
  pruneEmptyClusters,
  removeEdgeById,
  reverseEdgeById,
  rewireEdgeEndpoint,
  updateEdgeById,
} from './utils/graphOps';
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
  subscribeStorageQuotaWarning,
  updateCachedCompletedActions,
  type NodePosition,
  type SavedMapRecord,
} from './utils/storage';
import {
  downloadBackupBundle,
  localStorageAdapter,
  readBackupFileSafely,
} from './utils/storageAdapter';
import { decodeShareLinkFromHash } from './utils/shareLink';
import { playIgnitionChime, playSoftPulse } from './utils/audio';

type AppPhase = 'INTRO' | 'SWEEP' | 'IGNITION' | 'SIGNAL';

interface UndoSnapshot {
  graph: SignalGraph;
  positions: Record<string, NodePosition>;
  completedActionIds: string[];
  rawText: string;
}

const API_COOLDOWN_MS = 8000;
const CHOREOGRAPHY_MIN_MS = 280;
const MAX_UNDO_STACK = 30;
const FOCUS_15_TOTAL_SEC = 15 * 60;

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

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
    const workspace = loadWorkspace();
    const savedMaps = localStorageAdapter.listMaps();
    if (shared) {
      return {
        initialPhase: 'SIGNAL' as AppPhase,
        shared,
        workspace,
        savedMaps,
      };
    }
    return {
      initialPhase: 'INTRO' as AppPhase,
      shared: null,
      workspace,
      savedMaps,
    };
  }, []);

  const [phase, setPhase] = useState<AppPhase>(bootState.initialPhase);
  const [activeMapId, setActiveMapId] = useState<string | null>(
    bootState.shared ? null : (bootState.workspace?.activeMapId ?? null)
  );
  const [savedMaps, setSavedMaps] = useState<SavedMapRecord[]>(bootState.savedMaps);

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
  const [chaosView, setChaosView] = useState(false);
  const [localOnly, setLocalOnly] = useState<boolean>(bootState.workspace?.localOnly ?? false);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(
    bootState.workspace?.audioEnabled ?? false
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('FIELD');
  const [exportOpen, setExportOpen] = useState(false);
  const [mapsOpen, setMapsOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [showEdgeLabels, setShowEdgeLabels] = useState(false);
  const [autoEditNodeId, setAutoEditNodeId] = useState<string | null>(null);
  const [focusLinkSearchSeq, setFocusLinkSearchSeq] = useState(0);
  const [focusCameraRequest, setFocusCameraRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [focusTop3, setFocusTop3] = useState(false);
  const [ignitionOrigin, setIgnitionOrigin] = useState<IgnitionOrigin>({ x: 640, y: 360 });
  const [toast, setToast] = useState<string | null>(null);
  const [rippleTrigger, setRippleTrigger] = useState<RippleTrigger | null>(null);

  // Focus 15m countdown state
  const [focus15NodeId, setFocus15NodeId] = useState<string | null>(null);
  const [focus15RemainingSec, setFocus15RemainingSec] = useState<number>(FOCUS_15_TOTAL_SEC);
  const [focus15Paused, setFocus15Paused] = useState(false);

  // Full in-memory Undo / Redo history stack
  const undoStackRef = useRef<UndoSnapshot[]>([]);
  const redoStackRef = useRef<UndoSnapshot[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // Floating "+ Add" quick bar state in SIGNAL view
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddText, setQuickAddText] = useState('');
  const [quickAddKind, setQuickAddKind] = useState<SignalKind>('idea');
  const [quickVoiceHint, setQuickVoiceHint] = useState<string | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);

  const lastApiCallRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rippleSeqRef = useRef(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const emitRipple = useCallback((nodeId: string) => {
    rippleSeqRef.current += 1;
    setRippleTrigger({ nodeId, seq: rippleSeqRef.current });
  }, []);

  const pushUndoSnapshot = useCallback(
    (snapGraph?: SignalGraph | null, snapPositions?: Record<string, NodePosition>) => {
      const g = snapGraph ?? graph;
      if (!g) return;
      const snapshot: UndoSnapshot = {
        graph: g,
        positions: { ...(snapPositions ?? positions) },
        completedActionIds: Array.from(completedActionIds),
        rawText,
      };
      undoStackRef.current = [...undoStackRef.current.slice(-(MAX_UNDO_STACK - 1)), snapshot];
      redoStackRef.current = [];
      setCanUndo(true);
      setCanRedo(false);
    },
    [graph, positions, completedActionIds, rawText]
  );

  const syncShelfRecord = useCallback(
    (
      nextId: string,
      nextGraph: SignalGraph,
      nextRawText: string,
      nextHash: string | null,
      nextEngine: EngineName,
      nextPositions: Record<string, NodePosition>,
      nextCompleted: string[]
    ) => {
      const existing = localStorageAdapter.getMap(nextId);
      const record: SavedMapRecord = {
        id: nextId,
        title: existing?.title ?? nextGraph.title,
        rawText: nextRawText,
        hash: nextHash,
        graph: { ...nextGraph, title: existing?.title ?? nextGraph.title },
        engine: nextEngine,
        positions: nextPositions,
        completedActionIds: nextCompleted,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      setSavedMaps(localStorageAdapter.saveMap(record).maps);
    },
    []
  );

  const persistGraphEdits = useCallback(
    (
      nextGraph: SignalGraph,
      nextPositions: Record<string, NodePosition>,
      nextCompletedIds: string[],
      nextRawText = rawText
    ) => {
      if (graphHash) {
        saveCachedEntry({
          hash: graphHash,
          graph: nextGraph,
          engine,
          completedActionIds: nextCompletedIds,
          createdAt: Date.now(),
        });
      }
      if (activeMapId) {
        syncShelfRecord(
          activeMapId,
          nextGraph,
          nextRawText,
          graphHash,
          engine,
          nextPositions,
          nextCompletedIds
        );
      }
    },
    [graphHash, engine, rawText, activeMapId, syncShelfRecord]
  );

  useEffect(() => {
    if (bootState.shared) {
      showToast('Opened shared constellation link.');
    }
  }, [bootState.shared, showToast]);

  useEffect(() => {
    return subscribeStorageQuotaWarning((message) => {
      showToast(message);
    });
  }, [showToast]);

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
      activeMapId,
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
  }, [
    activeMapId,
    rawText,
    graphHash,
    graph,
    engine,
    positions,
    completedActionIds,
    localOnly,
    audioEnabled,
  ]);

  const handleUndo = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) {
      setCanUndo(false);
      return;
    }
    if (graph) {
      redoStackRef.current.push({
        graph,
        positions: { ...positions },
        completedActionIds: Array.from(completedActionIds),
        rawText,
      });
      setCanRedo(true);
    }
    setCanUndo(undoStackRef.current.length > 0);
    setGraph(prev.graph);
    setPositions(prev.positions);
    setCompletedActionIds(new Set(prev.completedActionIds));
    setRawText(prev.rawText);
    if (selectedNodeId && !prev.graph.nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
    if (selectedEdgeId && !prev.graph.edges.some((e) => e.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
    persistGraphEdits(prev.graph, prev.positions, prev.completedActionIds, prev.rawText);
    showToast('Undid last change');
  }, [graph, positions, completedActionIds, rawText, selectedNodeId, selectedEdgeId, persistGraphEdits, showToast]);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) {
      setCanRedo(false);
      return;
    }
    if (graph) {
      undoStackRef.current.push({
        graph,
        positions: { ...positions },
        completedActionIds: Array.from(completedActionIds),
        rawText,
      });
      setCanUndo(true);
    }
    setCanRedo(redoStackRef.current.length > 0);
    setGraph(next.graph);
    setPositions(next.positions);
    setCompletedActionIds(new Set(next.completedActionIds));
    setRawText(next.rawText);
    persistGraphEdits(next.graph, next.positions, next.completedActionIds, next.rawText);
    showToast('Redid change');
  }, [graph, positions, completedActionIds, rawText, persistGraphEdits, showToast]);

  // Complete an action node (used by Focus 15m finish and checkbox).
  const handleCompleteFocus15 = useCallback(() => {
    if (!focus15NodeId || !graph) {
      setFocus15NodeId(null);
      return;
    }
    const targetId = focus15NodeId;
    pushUndoSnapshot();
    const next = new Set(completedActionIds);
    next.add(targetId);
    const nextArr = Array.from(next);
    setCompletedActionIds(next);
    if (graphHash) {
      updateCachedCompletedActions(graphHash, nextArr);
    }
    persistGraphEdits(graph, positions, nextArr);
    setFocus15NodeId(null);
    setFocus15Paused(false);
    setFocus15RemainingSec(FOCUS_15_TOTAL_SEC);
    emitRipple(targetId);
    playIgnitionChime(audioEnabled);
    showToast('Action cleared! Nice focus.');
  }, [
    focus15NodeId,
    graph,
    positions,
    completedActionIds,
    graphHash,
    audioEnabled,
    pushUndoSnapshot,
    persistGraphEdits,
    emitRipple,
    showToast,
  ]);

  // Focus 15m 1-second tick.
  useEffect(() => {
    if (!focus15NodeId || focus15Paused) return;
    const timer = window.setInterval(() => {
      setFocus15RemainingSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [focus15NodeId, focus15Paused]);

  useEffect(() => {
    if (focus15NodeId && focus15RemainingSec === 0) {
      handleCompleteFocus15();
    }
  }, [focus15NodeId, focus15RemainingSec, handleCompleteFocus15]);

  // Deferred keyboard shortcuts effect (declared below mutation callbacks via refs).
  const keyActionsRef = useRef({
    deleteNode: (_id: string) => {},
    removeEdge: (_id: string) => {},
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || target?.isContentEditable;
      if (isEditable) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (phase === 'SIGNAL') {
          if (e.shiftKey) {
            if (redoStackRef.current.length > 0) {
              e.preventDefault();
              handleRedo();
            }
          } else if (undoStackRef.current.length > 0) {
            e.preventDefault();
            handleUndo();
          }
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        if (phase === 'SIGNAL' && redoStackRef.current.length > 0) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (key === 'f') {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (key === 'v' && phase === 'SIGNAL') {
        e.preventDefault();
        setViewMode((prev) => (prev === 'FIELD' ? 'LEDGER' : 'FIELD'));
      } else if (key === 'c' && phase === 'SIGNAL' && viewMode === 'FIELD' && !chaosView) {
        e.preventDefault();
        setLinkMode((prev) => {
          const next = !prev;
          setLinkSourceId(null);
          if (next) showToast('Connect mode on — tap source then target');
          return next;
        });
      } else if (key === 'l' && (phase === 'SWEEP' || (phase === 'SIGNAL' && chaosView))) {
        e.preventDefault();
        setFloodlight((prev) => !prev);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        phase === 'SIGNAL' &&
        viewMode === 'FIELD' &&
        !chaosView
      ) {
        if (selectedEdgeId) {
          e.preventDefault();
          keyActionsRef.current.removeEdge(selectedEdgeId);
          setSelectedEdgeId(null);
        } else if (selectedNodeId) {
          e.preventDefault();
          keyActionsRef.current.deleteNode(selectedNodeId);
        }
      } else if (key === 'escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (linkMode) {
          setLinkMode(false);
          setLinkSourceId(null);
        } else if (selectedEdgeId) {
          setSelectedEdgeId(null);
        } else if (focus15NodeId) {
          setFocus15NodeId(null);
        } else if (selectedNodeId) {
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    phase,
    viewMode,
    chaosView,
    focus15NodeId,
    linkMode,
    selectedEdgeId,
    selectedNodeId,
    shortcutsOpen,
    handleUndo,
    handleRedo,
    handleToggleFullscreen,
    showToast,
  ]);

  const fragments = useMemo(() => {
    const split = splitFragments(rawText);
    return split.length > 0 ? split : splitFragments(DEFAULT_BRAIN_DUMP);
  }, [rawText]);

  const handlePositionsChange = useCallback(
    (next: Record<string, NodePosition>, commitUndo = false) => {
      if (commitUndo) {
        pushUndoSnapshot(graph, positions);
      }
      setPositions(next);
      if (commitUndo && graph && activeMapId) {
        syncShelfRecord(
          activeMapId,
          graph,
          rawText,
          graphHash,
          engine,
          next,
          Array.from(completedActionIds)
        );
      }
    },
    [
      graph,
      positions,
      activeMapId,
      rawText,
      graphHash,
      engine,
      completedActionIds,
      pushUndoSnapshot,
      syncShelfRecord,
    ]
  );

  const handleToggleAction = useCallback(
    (nodeId: string) => {
      pushUndoSnapshot();
      setCompletedActionIds((prev) => {
        const next = new Set(prev);
        const nowDone = !next.has(nodeId);
        if (nowDone) {
          next.add(nodeId);
          emitRipple(nodeId);
        } else {
          next.delete(nodeId);
        }
        const nextArr = Array.from(next);
        if (graphHash) {
          updateCachedCompletedActions(graphHash, nextArr);
        }
        if (graph && activeMapId) {
          syncShelfRecord(activeMapId, graph, rawText, graphHash, engine, positions, nextArr);
        }
        return next;
      });
      playSoftPulse(audioEnabled);
    },
    [
      graph,
      positions,
      activeMapId,
      rawText,
      graphHash,
      engine,
      audioEnabled,
      pushUndoSnapshot,
      emitRipple,
      syncShelfRecord,
    ]
  );

  const handleRetagNode = useCallback(
    (nodeId: string, nextKind: SignalKind) => {
      if (!graph) return;
      const targetNode = graph.nodes.find((n) => n.id === nodeId);
      if (!targetNode) return;

      pushUndoSnapshot();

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
          ? {
              ...n,
              clusterId: targetCluster!.id,
              isAction: nextKind === 'action',
              ...(nextKind === 'routine' && !n.routine
                ? { routine: createDefaultRoutineConfig() }
                : {}),
            }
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

      const nextCompleted = new Set(completedActionIds);
      if (nextKind !== 'action' && nextCompleted.has(nodeId)) {
        nextCompleted.delete(nodeId);
        setCompletedActionIds(nextCompleted);
      }

      setGraph(nextGraph);
      setPositions(nextPositions);

      if (filter !== 'all' && filter !== 'actions' && filter !== 'routine_due' && !usedClusterIds.has(filter)) {
        setFilter('all');
      }

      persistGraphEdits(nextGraph, nextPositions, Array.from(nextCompleted));
      playSoftPulse(audioEnabled);
      showToast(`Moved to ${CLUSTER_TITLES[nextKind]}`);
    },
    [
      graph,
      positions,
      completedActionIds,
      filter,
      audioEnabled,
      pushUndoSnapshot,
      persistGraphEdits,
      showToast,
    ]
  );

  const handleEditNode = useCallback(
    (nodeId: string, nextLabel: string, nextDetail: string, nextNotes?: string) => {
      if (!graph) return;
      const existing = graph.nodes.find((n) => n.id === nodeId);
      if (!existing) return;
      if (
        existing.label === nextLabel &&
        existing.detail === nextDetail &&
        (existing.notes ?? undefined) === nextNotes
      ) {
        return;
      }

      pushUndoSnapshot();
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                label: nextLabel,
                detail: nextDetail,
                notes: nextNotes,
              }
            : n
        ),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleInlineEditNode = useCallback(
    (nodeId: string, nextLabel: string) => {
      if (!graph) return;
      const existing = graph.nodes.find((n) => n.id === nodeId);
      if (!existing || existing.label === nextLabel) return;
      handleEditNode(
        nodeId,
        nextLabel.slice(0, 80),
        existing.detail === existing.label ? nextLabel.slice(0, 220) : existing.detail,
        existing.notes
      );
    },
    [graph, handleEditNode]
  );

  const handleSetPriority = useCallback(
    (nodeId: string, priority: 1 | 2 | 3) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, priority } : n)),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleSetEffort = useCallback(
    (nodeId: string, effort: EffortEstimate | undefined) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, effort } : n)),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleUpdateChecklist = useCallback(
    (nodeId: string, checklist: ChecklistItem[]) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === nodeId ? { ...n, checklist: checklist.length > 0 ? checklist : undefined } : n
        ),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleToggleRoutineToday = useCallback(
    (nodeId: string) => {
      if (!graph) return;
      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      pushUndoSnapshot();
      const today = getTodayDateKey();
      const cfg = node.routine ?? createDefaultRoutineConfig();
      const already = cfg.history.includes(today) || cfg.lastDoneDate === today;
      const nextHistory = already
        ? cfg.history.filter((d) => d !== today)
        : Array.from(new Set([...cfg.history, today])).sort();
      const nextLast = already
        ? nextHistory.length > 0
          ? nextHistory[nextHistory.length - 1]
          : undefined
        : today;
      const nextRoutine: RoutineConfig = {
        ...cfg,
        history: nextHistory,
        lastDoneDate: nextLast,
      };
      if (!already) emitRipple(nodeId);
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, routine: nextRoutine } : n)),
      };
      setGraph(nextGraph);
      playSoftPulse(audioEnabled);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, emitRipple, persistGraphEdits]
  );

  const handleUpdateRoutine = useCallback(
    (nodeId: string, routine: RoutineConfig) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, routine } : n)),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleAddEdge = useCallback(
    (from: string, to: string, relation?: string) => {
      if (!graph) return;
      const res = addEdgeSafe(graph, from, to, relation);
      if (!res.edge) {
        if (res.reason === 'duplicate') showToast('Link already exists');
        return;
      }
      pushUndoSnapshot();
      setGraph(res.graph);
      playSoftPulse(audioEnabled);
      persistGraphEdits(res.graph, positions, Array.from(completedActionIds));
      showToast(`Linked (${res.edge.relation})`);
    },
    [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleRemoveEdge = useCallback(
    (edgeId: string) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph = removeEdgeById(graph, edgeId);
      setGraph(nextGraph);
      if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
      showToast('Unlinked');
    },
    [graph, positions, completedActionIds, selectedEdgeId, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleReverseEdge = useCallback(
    (edgeId: string) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph = reverseEdgeById(graph, edgeId);
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleUpdateEdge = useCallback(
    (edgeId: string, patch: Partial<Pick<SignalEdge, 'relation' | 'bidirectional'>>) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextGraph = updateEdgeById(graph, edgeId, patch);
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleRewireEdge = useCallback(
    (edgeId: string, end: 'from' | 'to', newNodeId: string | null) => {
      if (!graph) return;
      if (!newNodeId) {
        handleRemoveEdge(edgeId);
        return;
      }
      const nextGraph = rewireEdgeEndpoint(graph, edgeId, end, newNodeId);
      if (!nextGraph) return;
      pushUndoSnapshot();
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
      showToast('Rewired link');
    },
    [graph, positions, completedActionIds, handleRemoveEdge, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleCreateLinkedNode = useCallback(
    (
      sourceId: string,
      kind: SignalKind,
      direction: 'out' | 'in',
      labelOverride?: string,
      worldPosOverride?: NodePosition
    ) => {
      if (!graph) return;
      if (graph.nodes.length >= MAX_NODES) {
        showToast(`Maximum ${MAX_NODES} slips reached.`);
        return;
      }
      pushUndoSnapshot();
      const { clusters, targetCluster } = ensureClusterForKind(graph, kind);
      const newNodeId = `n-link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
      const title =
        labelOverride?.trim() ||
        (kind === 'routine' ? 'New routine' : kind === 'action' ? 'New action' : `New ${KIND_LABEL_MAP[kind].toLowerCase()}`);
      const newNode: SignalNode = {
        id: newNodeId,
        clusterId: targetCluster.id,
        label: title.slice(0, 80),
        detail: title.slice(0, 220),
        isAction: kind === 'action',
        priority: kind === 'blocker' ? 1 : kind === 'action' || kind === 'routine' ? 2 : 3,
        ...(kind === 'routine' ? { routine: createDefaultRoutineConfig() } : {}),
      };
      const baseGraph: SignalGraph = {
        ...graph,
        clusters,
        nodes: [...graph.nodes, newNode],
      };
      const from = direction === 'out' ? sourceId : newNodeId;
      const to = direction === 'out' ? newNodeId : sourceId;
      const wired = addEdgeSafe(baseGraph, from, to).graph;
      const srcPos = positions[sourceId] ?? { x: 0, y: 0 };
      const nextPositions = {
        ...positions,
        [newNodeId]: worldPosOverride ?? { x: srcPos.x + 265, y: srcPos.y + 42 },
      };
      setGraph(wired);
      setPositions(nextPositions);
      setSelectedNodeId(newNodeId);
      setAutoEditNodeId(labelOverride ? null : newNodeId);
      persistGraphEdits(wired, nextPositions, Array.from(completedActionIds));
      playSoftPulse(audioEnabled);
    },
    [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handlePromoteChecklistItem = useCallback(
    (nodeId: string, itemId: string) => {
      if (!graph) return;
      const parent = graph.nodes.find((n) => n.id === nodeId);
      const sub = parent?.checklist?.find((i) => i.id === itemId);
      if (!parent || !sub) return;
      if (graph.nodes.length >= MAX_NODES) {
        showToast(`Maximum ${MAX_NODES} slips reached.`);
        return;
      }
      pushUndoSnapshot();
      const { clusters, targetCluster } = ensureClusterForKind(graph, 'action');
      const newNodeId = `n-pro-${Date.now().toString(36)}`;
      const newNode: SignalNode = {
        id: newNodeId,
        clusterId: targetCluster.id,
        label: sub.text.slice(0, 80),
        detail: `Promoted from: ${parent.label}`,
        isAction: true,
        priority: parent.priority,
      };
      const nextNodes = graph.nodes
        .map((n) =>
          n.id === nodeId
            ? {
                ...n,
                checklist: n.checklist?.filter((i) => i.id !== itemId),
              }
            : n
        )
        .concat(newNode);
      const wired = addEdgeSafe(
        { ...graph, clusters, nodes: nextNodes },
        parent.id,
        newNodeId,
        'enables'
      ).graph;
      const srcPos = positions[parent.id] ?? { x: 0, y: 0 };
      const nextPositions = {
        ...positions,
        [newNodeId]: { x: srcPos.x + 265, y: srcPos.y + 84 },
      };
      const nextCompleted = new Set(completedActionIds);
      if (sub.done) nextCompleted.add(newNodeId);
      setGraph(wired);
      setPositions(nextPositions);
      setCompletedActionIds(nextCompleted);
      persistGraphEdits(wired, nextPositions, Array.from(nextCompleted));
      showToast('Promoted sub-task to Action');
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleDuplicateNode = useCallback(
    (nodeId: string) => {
      if (!graph) return;
      const src = graph.nodes.find((n) => n.id === nodeId);
      if (!src) return;
      if (graph.nodes.length >= MAX_NODES) {
        showToast(`Maximum ${MAX_NODES} slips reached.`);
        return;
      }
      pushUndoSnapshot();
      const newNodeId = `n-dup-${Date.now().toString(36)}`;
      const clone: SignalNode = {
        ...src,
        id: newNodeId,
        label: `${src.label.slice(0, 72)} (copy)`,
        checklist: src.checklist?.map((i) => ({ ...i, id: `${i.id}-c` })),
        routine: src.routine ? { ...src.routine, history: [] } : undefined,
      };
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: [...graph.nodes, clone],
      };
      const srcPos = positions[nodeId] ?? { x: 0, y: 0 };
      const nextPositions = {
        ...positions,
        [newNodeId]: { x: srcPos.x + 42, y: srcPos.y + 124 },
      };
      setGraph(nextGraph);
      setPositions(nextPositions);
      setSelectedNodeId(newNodeId);
      persistGraphEdits(nextGraph, nextPositions, Array.from(completedActionIds));
      showToast('Duplicated card');
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleSplitLinesIntoCards = useCallback(
    (nodeId: string) => {
      if (!graph) return;
      const src = graph.nodes.find((n) => n.id === nodeId);
      if (!src) return;
      const lines = `${src.detail}\n${src.notes ?? ''}`
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      if (lines.length < 2) return;
      const avail = MAX_NODES - graph.nodes.length;
      if (avail <= 0) {
        showToast(`Maximum ${MAX_NODES} slips reached.`);
        return;
      }
      pushUndoSnapshot();
      const created: SignalNode[] = [];
      let nextGraph: SignalGraph = { ...graph };
      const nextPositions = { ...positions };
      const basePos = positions[nodeId] ?? { x: 0, y: 0 };
      lines.slice(0, avail).forEach((line, idx) => {
        const nid = `n-spl-${Date.now().toString(36)}-${idx}`;
        const n: SignalNode = {
          id: nid,
          clusterId: src.clusterId,
          label: line.slice(0, 80),
          detail: line.slice(0, 220),
          isAction: src.isAction,
          priority: src.priority,
        };
        created.push(n);
        nextPositions[nid] = { x: basePos.x + 265, y: basePos.y + (idx - 0.5) * 116 };
      });
      nextGraph = { ...nextGraph, nodes: [...nextGraph.nodes, ...created] };
      created.forEach((n) => {
        nextGraph = addEdgeSafe(nextGraph, src.id, n.id, 'part of').graph;
      });
      setGraph(nextGraph);
      setPositions(nextPositions);
      persistGraphEdits(nextGraph, nextPositions, Array.from(completedActionIds));
      showToast(`Split into ${created.length} linked cards`);
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleLinkClickNode = useCallback(
    (nodeId: string, shiftKey: boolean) => {
      if (!linkSourceId) {
        setLinkSourceId(nodeId);
        showToast('Source picked — now tap target card');
        return;
      }
      if (linkSourceId === nodeId) {
        setLinkSourceId(null);
        return;
      }
      handleAddEdge(linkSourceId, nodeId);
      if (!shiftKey) {
        setLinkSourceId(null);
      }
    },
    [linkSourceId, handleAddEdge, showToast]
  );

  const handleReorderActions = useCallback(
    (orderedActionIds: string[]) => {
      if (!graph) return;
      pushUndoSnapshot();
      const rankById = new Map(orderedActionIds.map((id, idx) => [id, idx]));
      const nextGraph: SignalGraph = {
        ...graph,
        nodes: graph.nodes.map((n) =>
          rankById.has(n.id) ? { ...n, rank: rankById.get(n.id) } : n
        ),
      };
      setGraph(nextGraph);
      persistGraphEdits(nextGraph, positions, Array.from(completedActionIds));
    },
    [graph, positions, completedActionIds, pushUndoSnapshot, persistGraphEdits]
  );

  const handleAutoPrioritize = useCallback(() => {
    if (!graph) return;
    pushUndoSnapshot();
    const res = autoPrioritizeByLinks(graph, completedActionIds);
    setGraph(res.graph);
    persistGraphEdits(res.graph, positions, Array.from(completedActionIds));
    playSoftPulse(audioEnabled);
    showToast(
      `Prioritized: ${res.p1Count} P1 urgent${res.blockedCount > 0 ? `, ${res.blockedCount} blocked` : ''}`
    );
  }, [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, persistGraphEdits, showToast]);

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      if (!graph) return;
      pushUndoSnapshot();
      const nextNodes = graph.nodes.filter((n) => n.id !== nodeId);
      const nextClusters = pruneEmptyClusters(graph.clusters, nextNodes);
      const nextEdges = graph.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
      const usedClusterIds = new Set(nextClusters.map((c) => c.id));
      const nextGraph: SignalGraph = {
        ...graph,
        clusters: nextClusters,
        nodes: nextNodes,
        edges: nextEdges,
        summary: `${nextNodes.length} ${nextNodes.length === 1 ? 'fragment' : 'fragments'} structured into ${nextClusters.length} signal ${nextClusters.length === 1 ? 'cluster' : 'clusters'}.`,
      };
      const nextPositions = { ...positions };
      delete nextPositions[nodeId];
      const nextCompleted = new Set(completedActionIds);
      nextCompleted.delete(nodeId);

      setGraph(nextGraph);
      setPositions(nextPositions);
      setCompletedActionIds(nextCompleted);
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
      if (linkSourceId === nodeId) setLinkSourceId(null);
      if (focus15NodeId === nodeId) setFocus15NodeId(null);
      if (filter !== 'all' && filter !== 'actions' && filter !== 'routine_due' && !usedClusterIds.has(filter)) {
        setFilter('all');
      }
      persistGraphEdits(nextGraph, nextPositions, Array.from(nextCompleted));
      showToast('Removed card (Ctrl+Z to undo)');
    },
    [
      graph,
      positions,
      completedActionIds,
      selectedNodeId,
      linkSourceId,
      focus15NodeId,
      filter,
      pushUndoSnapshot,
      persistGraphEdits,
      showToast,
    ]
  );

  useEffect(() => {
    keyActionsRef.current = {
      deleteNode: handleDeleteNode,
      removeEdge: handleRemoveEdge,
    };
  }, [handleDeleteNode, handleRemoveEdge]);

  const handleLedgerQuickAdd = useCallback(
    (kind: SignalKind, text: string) => {
      if (!graph) return;
      const clean = text.trim();
      if (!clean) return;
      if (graph.nodes.length >= MAX_NODES) {
        showToast(`Maximum ${MAX_NODES} slips reached.`);
        return;
      }
      pushUndoSnapshot();
      const { clusters, targetCluster, created } = ensureClusterForKind(graph, kind);
      const newNodeId = `n-ldg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
      const newNode: SignalNode = {
        id: newNodeId,
        clusterId: targetCluster.id,
        label: clean.slice(0, 80),
        detail: clean.slice(0, 220),
        isAction: kind === 'action',
        priority: kind === 'blocker' ? 1 : kind === 'action' || kind === 'routine' ? 2 : 3,
        ...(kind === 'routine' ? { routine: createDefaultRoutineConfig() } : {}),
      };
      const nextGraph: SignalGraph = {
        ...graph,
        clusters,
        nodes: [...graph.nodes, newNode],
      };
      let nextPositions = { ...positions };
      if (created) {
        nextPositions = computeRadialClusterLayout(nextGraph, window.innerWidth, window.innerHeight);
      } else {
        const siblings = graph.nodes
          .filter((n) => n.clusterId === targetCluster.id)
          .map((n) => positions[n.id])
          .filter((p): p is NodePosition => Boolean(p));
        nextPositions[newNodeId] =
          siblings.length > 0
            ? {
                x: siblings.reduce((s, p) => s + p.x, 0) / siblings.length,
                y: Math.max(...siblings.map((p) => p.y)) + 118,
              }
            : { x: 0, y: 0 };
      }
      setGraph(nextGraph);
      setPositions(nextPositions);
      persistGraphEdits(nextGraph, nextPositions, Array.from(completedActionIds));
      playSoftPulse(audioEnabled);
    },
    [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleDoubleClickAdd = useCallback(
    (worldX: number, worldY: number) => {
      if (!graph) return;
      if (graph.nodes.length >= MAX_NODES) {
        showToast(`Maximum ${MAX_NODES} nodes reached in this constellation.`);
        return;
      }

      pushUndoSnapshot();
      const targetKind: SignalKind = 'idea';
      let targetCluster = graph.clusters.find((c) => c.kind === targetKind);
      const nextClusters = [...graph.clusters];
      if (!targetCluster) {
        targetCluster = {
          id: `cluster-${targetKind}-${Date.now().toString(36).slice(-3)}`,
          label: CLUSTER_TITLES[targetKind],
          kind: targetKind,
          color: KIND_COLOR_MAP[targetKind],
        };
        nextClusters.push(targetCluster);
      }

      const newNodeId = `n-drop-${Date.now().toString(36)}`;
      const newNode: SignalNode = {
        id: newNodeId,
        clusterId: targetCluster.id,
        label: 'New thought',
        detail: 'Double-click or edit here to capture your note.',
        isAction: false,
        priority: 1,
      };

      const nextGraph: SignalGraph = {
        ...graph,
        clusters: nextClusters,
        nodes: [...graph.nodes, newNode],
        summary: `${graph.nodes.length + 1} fragments structured into ${nextClusters.length} signal ${nextClusters.length === 1 ? 'cluster' : 'clusters'}.`,
      };
      const nextPositions = {
        ...positions,
        [newNodeId]: { x: worldX, y: worldY },
      };

      setGraph(nextGraph);
      setPositions(nextPositions);
      setSelectedNodeId(newNodeId);
      setAutoEditNodeId(newNodeId);
      persistGraphEdits(nextGraph, nextPositions, Array.from(completedActionIds));
      playSoftPulse(audioEnabled);
    },
    [graph, positions, completedActionIds, audioEnabled, pushUndoSnapshot, persistGraphEdits, showToast]
  );

  const handleQuickAddNode = useCallback(() => {
    const clean = quickAddText.trim();
    if (!clean || !graph) return;
    if (graph.nodes.length >= MAX_NODES) {
      showToast(`Maximum ${MAX_NODES} nodes reached in this constellation.`);
      return;
    }

    pushUndoSnapshot();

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
      priority: quickAddKind === 'blocker' ? 1 : quickAddKind === 'action' || quickAddKind === 'routine' ? 2 : 3,
      ...(quickAddKind === 'routine' ? { routine: createDefaultRoutineConfig() } : {}),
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

    const nextRaw = `${rawText.trimEnd()}\n[${quickAddKind}] ${clean}`.trim();
    setGraph(nextGraph);
    setPositions(nextPositions);
    setRawText(nextRaw);
    setSelectedNodeId(newNodeId);
    setQuickAddText('');
    setQuickVoiceHint(null);
    setQuickAddOpen(false);
    playSoftPulse(audioEnabled);
    persistGraphEdits(nextGraph, nextPositions, Array.from(completedActionIds), nextRaw);
  }, [
    quickAddText,
    quickAddKind,
    graph,
    positions,
    rawText,
    completedActionIds,
    audioEnabled,
    pushUndoSnapshot,
    persistGraphEdits,
    showToast,
  ]);

  const handleStartFocus15 = useCallback(
    (nodeId?: string) => {
      if (!graph) return;
      let targetId = nodeId;
      if (!targetId) {
        const topAction = graph.nodes
          .filter((n) => n.isAction && !completedActionIds.has(n.id))
          .sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0))[0];
        if (!topAction) {
          showToast('All actions are already cleared!');
          return;
        }
        targetId = topAction.id;
      }
      setChaosView(false);
      setSelectedNodeId(null);
      setQuickAddOpen(false);
      setFocus15NodeId(targetId);
      setFocus15RemainingSec(FOCUS_15_TOTAL_SEC);
      setFocus15Paused(false);
      playSoftPulse(audioEnabled);
    },
    [graph, completedActionIds, audioEnabled, showToast]
  );

  const handleEnterVoid = useCallback((nextText: string) => {
    const resolved = nextText.trim() ? nextText : DEFAULT_BRAIN_DUMP;
    setRawText(resolved);
    setSelectedNodeId(null);
    setFilter('all');
    setFocusTop3(false);
    setChaosView(false);
    setFocus15NodeId(null);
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
      setChaosView(false);
      setFocus15NodeId(null);
      undoStackRef.current = [];
      setCanUndo(false);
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

      const elapsed = performance.now() - startedAt;
      const minDuration = reducedMotion ? 60 : CHOREOGRAPHY_MIN_MS;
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

      const cleanCompleted = nextCompletedIds.filter((id) => validNodeIds.has(id));
      const nextMapId =
        graphHash === currentHash && activeMapId ? activeMapId : `map-${Date.now().toString(36)}`;

      setActiveMapId(nextMapId);
      setGraphHash(currentHash);
      setGraph(nextGraph);
      setEngine(nextEngine);
      setPositions(finalPositions);
      setCompletedActionIds(new Set(cleanCompleted));

      saveCachedEntry({
        hash: currentHash,
        graph: nextGraph,
        engine: nextEngine,
        completedActionIds: cleanCompleted,
        createdAt: Date.now(),
      });

      syncShelfRecord(
        nextMapId,
        nextGraph,
        sourceText,
        currentHash,
        nextEngine,
        finalPositions,
        cleanCompleted
      );

      // Immediately transition into SIGNAL so the unified stage runs Beat 2 -> Beat 3 -> Beat 4 smoothly!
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
      activeMapId,
      localOnly,
      audioEnabled,
      reducedMotion,
      syncShelfRecord,
      showToast,
    ]
  );

  const handleSelectSavedMap = useCallback((record: SavedMapRecord) => {
    setActiveMapId(record.id);
    setRawText(record.rawText);
    setGraphHash(record.hash);
    setGraph(record.graph);
    setEngine(record.engine);
    setPositions(
      Object.keys(record.positions).length === record.graph.nodes.length
        ? record.positions
        : computeRadialClusterLayout(record.graph, window.innerWidth, window.innerHeight)
    );
    setCompletedActionIds(new Set(record.completedActionIds));
    setSelectedNodeId(null);
    setFilter('all');
    setFocusTop3(false);
    setChaosView(false);
    setFocus15NodeId(null);
    undoStackRef.current = [];
    setCanUndo(false);
    setPhase('SIGNAL');
  }, []);

  const handleRenameSavedMap = useCallback(
    (id: string, nextTitle: string) => {
      const { maps: updated } = localStorageAdapter.renameMap(id, nextTitle);
      setSavedMaps(updated);
      if (id === activeMapId && graph) {
        setGraph({ ...graph, title: nextTitle.trim().slice(0, 60) });
      }
    },
    [activeMapId, graph]
  );

  const handleDeleteSavedMap = useCallback(
    (id: string) => {
      const { maps: updated } = localStorageAdapter.deleteMap(id);
      setSavedMaps(updated);
      if (id === activeMapId) {
        setActiveMapId(null);
      }
    },
    [activeMapId]
  );

  const handleBackupAllMaps = useCallback(() => {
    const bundle = localStorageAdapter.exportAll();
    if (bundle.maps.length === 0) {
      showToast('No saved maps to back up yet.');
      return;
    }
    downloadBackupBundle(bundle);
    showToast(
      `Downloaded backup (${bundle.maps.length} ${bundle.maps.length === 1 ? 'map' : 'maps'})`
    );
  }, [showToast]);

  const handleImportBackupFile = useCallback(
    async (file: File): Promise<{ ok: true; message: string } | { ok: false; error: string }> => {
      const parsed = await readBackupFileSafely(file);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }

      const result = localStorageAdapter.importBundle(parsed.data, savedMaps);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      setSavedMaps(result.maps);
      const target = result.importedRecords[0];
      if (target) {
        handleSelectSavedMap(target);
        setViewMode('FIELD');
      }
      setMapsOpen(false);
      setExportOpen(false);

      const count = result.importedRecords.length;
      const baseMsg = `Restored ${count} ${count === 1 ? 'map' : 'maps'}`;
      const message = result.quotaExceeded
        ? `${baseMsg} (browser storage full — delete older maps or keep your backup file)`
        : result.skippedCount > 0
          ? `${baseMsg} (${result.skippedCount} skipped)`
          : baseMsg;
      showToast(message);
      return { ok: true, message };
    },
    [savedMaps, handleSelectSavedMap, showToast]
  );

  const handleResumeLastMap = useCallback(() => {
    if (!graph) return;
    if (Object.keys(positions).length !== graph.nodes.length) {
      setPositions(computeRadialClusterLayout(graph, window.innerWidth, window.innerHeight));
    }
    setSelectedNodeId(null);
    setFilter('all');
    setFocusTop3(false);
    setChaosView(false);
    setFocus15NodeId(null);
    setPhase('SIGNAL');
  }, [graph, positions]);

  const handleReturnToVoid = useCallback(() => {
    setSelectedNodeId(null);
    setExportOpen(false);
    setMapsOpen(false);
    setQuickAddOpen(false);
    setFocusTop3(false);
    setChaosView(false);
    setFocus15NodeId(null);
    setPhase('SWEEP');
  }, []);

  const handleStartEdit = useCallback(() => {
    setSelectedNodeId(null);
    setExportOpen(false);
    setMapsOpen(false);
    setQuickAddOpen(false);
    setChaosView(false);
    setFocus15NodeId(null);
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

  const routinesCount = useMemo(() => {
    if (!graph) return 0;
    const rIds = new Set(graph.clusters.filter((c) => c.kind === 'routine').map((c) => c.id));
    return graph.nodes.filter((n) => rIds.has(n.clusterId)).length;
  }, [graph]);

  const routinesDueCount = useMemo(() => {
    if (!graph) return 0;
    const rIds = new Set(graph.clusters.filter((c) => c.kind === 'routine').map((c) => c.id));
    return graph.nodes.filter((n) => rIds.has(n.clusterId) && isRoutineDueToday(n.routine)).length;
  }, [graph]);

  const focusTopIds = useMemo<Set<string> | null>(() => {
    if (!focusTop3 || !graph) return null;
    const candidates = graph.nodes
      .filter((n) => n.isAction && !completedActionIds.has(n.id))
      .sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0));
    return new Set(candidates.slice(0, 3).map((n) => n.id));
  }, [focusTop3, graph, completedActionIds]);

  const activeMode = phase === 'INTRO' ? 'SWEEP' : phase;
  const stagePhase: 'SWEEP' | 'ORGANIZING' | 'SIGNAL' =
    phase === 'IGNITION' ? 'ORGANIZING' : phase === 'SIGNAL' ? 'SIGNAL' : 'SWEEP';

  const openQuickAdd = useCallback(() => {
    setQuickAddOpen(true);
    setQuickVoiceHint(null);
    requestAnimationFrame(() => quickAddInputRef.current?.focus());
  }, []);

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-[#0B0B0A] text-[#F4F2EC]">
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
          onRestoreFile={handleImportBackupFile}
        />
      )}

      {/* Top HUD for SWEEP, IGNITION, and SIGNAL */}
      {phase !== 'INTRO' && (
        <TopBar
          mode={activeMode}
          viewMode={viewMode}
          floodlight={floodlight}
          audioEnabled={audioEnabled}
          isFullscreen={isFullscreen}
          savedMapsCount={savedMaps.length}
          onStartEdit={handleStartEdit}
          onChangeViewMode={(next) => {
            setViewMode(next);
            setSelectedEdgeId(null);
            setLinkMode(false);
            setLinkSourceId(null);
          }}
          onOpenMaps={() => setMapsOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onToggleFloodlight={() => setFloodlight((f) => !f)}
          onToggleAudio={() => setAudioEnabled((a) => !a)}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          onOpenExport={() => setExportOpen(true)}
          onOpenQuickAdd={openQuickAdd}
          onOpenMoreSheet={() => setMoreSheetOpen(true)}
          onReturnToVoid={handleReturnToVoid}
        />
      )}

      {/* SINGLE UNIFIED 60FPS STAGE kept mounted across SWEEP -> ORGANIZING -> SIGNAL */}
      {phase !== 'INTRO' && (phase !== 'SIGNAL' || viewMode === 'FIELD') && (
        <UnifiedStage
          phase={stagePhase}
          fragments={fragments}
          graph={graph}
          positions={positions}
          completedActionIds={completedActionIds}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          linkMode={linkMode}
          linkSourceId={linkSourceId}
          showEdgeLabels={showEdgeLabels}
          filter={filter}
          focusTopIds={focusTopIds}
          floodlight={floodlight}
          chaosView={chaosView}
          reducedMotion={reducedMotion}
          ignitionOrigin={ignitionOrigin}
          canUndo={canUndo}
          canRedo={canRedo}
          rippleTrigger={rippleTrigger}
          focusCameraRequest={focusCameraRequest}
          focus15NodeId={focus15NodeId}
          focus15RemainingSec={focus15RemainingSec}
          focus15TotalSec={FOCUS_15_TOTAL_SEC}
          focus15Paused={focus15Paused}
          onIgniteAt={(origin) => void handleIgnite(origin)}
          onPositionsChange={handlePositionsChange}
          onSelectNode={setSelectedNodeId}
          onSelectEdge={setSelectedEdgeId}
          onLinkClickNode={handleLinkClickNode}
          onToggleLinkMode={() => {
            setLinkMode((prev) => {
              const next = !prev;
              setLinkSourceId(null);
              if (next) showToast('Connect mode on — tap source then target');
              return next;
            });
          }}
          onSwitchToList={() => {
            setViewMode('LEDGER');
            setSelectedEdgeId(null);
            setLinkMode(false);
            setLinkSourceId(null);
          }}
          onToggleAction={handleToggleAction}
          onToggleRoutineToday={handleToggleRoutineToday}
          onInlineEditNode={handleInlineEditNode}
          onDoubleClickAdd={handleDoubleClickAdd}
          onAddEdge={handleAddEdge}
          onRemoveEdge={handleRemoveEdge}
          onReverseEdge={handleReverseEdge}
          onUpdateEdge={handleUpdateEdge}
          onRewireEdge={handleRewireEdge}
          onSpawnLinkedAt={(sourceId, kind, wx, wy) =>
            handleCreateLinkedNode(sourceId, kind, 'out', undefined, { x: wx, y: wy })
          }
          onOpenLinkPickerForNode={(nid) => {
            setSelectedNodeId(nid);
            setFocusLinkSearchSeq((s) => s + 1);
          }}
          onDuplicateNode={handleDuplicateNode}
          onDeleteNode={handleDeleteNode}
          onStartFocus15={(id) => handleStartFocus15(id)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onToggleChaosView={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
            setLinkMode(false);
            setLinkSourceId(null);
            setFocus15NodeId(null);
            setChaosView((prev) => !prev);
          }}
        />
      )}

      {/* Synced [LEDGER] structured todo, routine & priority workbench */}
      {phase === 'SIGNAL' && graph && viewMode === 'LEDGER' && (
        <LedgerView
          graph={graph}
          completedActionIds={completedActionIds}
          onJumpToFieldNode={(nid) => {
            setViewMode('FIELD');
            setSelectedNodeId(nid);
            setFocusCameraRequest({ nodeId: nid, seq: Date.now() });
          }}
          onToggleAction={handleToggleAction}
          onToggleRoutineToday={handleToggleRoutineToday}
          onSetPriority={handleSetPriority}
          onSetEffort={handleSetEffort}
          onUpdateChecklist={handleUpdateChecklist}
          onPromoteChecklistItem={handlePromoteChecklistItem}
          onAddQuickNode={handleLedgerQuickAdd}
          onDeleteNode={handleDeleteNode}
          onRemoveEdge={handleRemoveEdge}
          onReorderActions={handleReorderActions}
          onAutoPrioritize={handleAutoPrioritize}
        />
      )}

      {/* SWEEP bottom actions */}
      {phase === 'SWEEP' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 px-4 pb-[max(24px,env(safe-area-inset-bottom))]">
          <p className="text-center text-[13px] text-[#9D9A91]">
            Sweep to illuminate · Tap Organize to arrange your thoughts
          </p>
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleIgnite()}
              className="warm-primary-btn flex min-h-[44px] sm:h-10 items-center gap-2 rounded-[10px] px-5 text-[14px] font-medium whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-4 w-4" />
              Organize Thoughts
            </button>
            <button
              type="button"
              onClick={() => setLocalOnly((prev) => !prev)}
              aria-pressed={localOnly}
              className={`flex min-h-[44px] sm:h-10 items-center gap-2 rounded-[10px] border px-4 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                localOnly
                  ? 'border-[#5EA88A]/50 bg-[#1C1C1A] text-[#5EA88A]'
                  : 'border-[var(--hairline)] bg-[#141413]/95 text-[#9D9A91] hover:border-[var(--hairline-strong)] hover:text-[#F4F2EC]'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              {localOnly ? 'Local-Only: On' : 'Local-Only: Off'}
            </button>
          </div>
        </div>
      )}

      {/* SIGNAL overlays (Map mode) */}
      {phase === 'SIGNAL' && graph && viewMode === 'FIELD' && (
        <>
          {/* Soft rounded filter strip */}
          {!focus15NodeId && !chaosView && (
            <nav
              aria-label="Map filters"
              className="pointer-events-none fixed inset-x-0 top-[56px] z-20 flex items-center justify-center px-3 sm:px-6 sm:top-[62px]"
            >
              <div className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-[12px] border border-[var(--hairline)] bg-[#1C1C1A]/95 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setFocusTop3(false);
                  }}
                  className={`flex min-h-[34px] sm:min-h-[30px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === 'all' && !focusTop3
                      ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                      : 'text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]'
                  }`}
                >
                  <span>All</span>
                  <span className="font-mono-signal text-[11px] opacity-70">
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
                      className={`flex min-h-[34px] sm:min-h-[30px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                          : 'text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]'
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: KIND_COLOR_MAP[cluster.kind] }}
                        aria-hidden="true"
                      />
                      <span>{cluster.label}</span>
                      <span className="font-mono-signal text-[11px] opacity-65">{count}</span>
                    </button>
                  );
                })}

                {routinesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('routine_due');
                      setFocusTop3(false);
                    }}
                    className={`flex min-h-[34px] sm:min-h-[30px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      filter === 'routine_due' && !focusTop3
                        ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                        : 'text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]'
                    }`}
                  >
                    <span>Due Today</span>
                    <span className="font-mono-signal text-[11px] opacity-70">
                      {routinesDueCount}
                    </span>
                  </button>
                )}

                {actionNodesCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('actions');
                        setFocusTop3(false);
                      }}
                      className={`flex min-h-[34px] sm:min-h-[30px] items-center rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        filter === 'actions' && !focusTop3
                          ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                          : 'text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]'
                      }`}
                    >
                      Actions
                    </button>

                    <span className="px-2 font-mono-signal text-[11px] text-[#5EA88A] whitespace-nowrap shrink-0">
                      {completedActionsCount}/{actionNodesCount} done
                    </span>

                    <button
                      type="button"
                      onClick={() => setFocusTop3((prev) => !prev)}
                      aria-pressed={focusTop3}
                      className={`flex min-h-[34px] sm:min-h-[30px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        focusTop3
                          ? 'bg-[#F26430] text-[#0B0B0A]'
                          : 'text-[#F4F2EC] hover:bg-[#262622]'
                      }`}
                    >
                      <Target className="h-3.5 w-3.5" />
                      Top 3
                    </button>

                    {completedActionsCount < actionNodesCount && (
                      <button
                        type="button"
                        onClick={() => handleStartFocus15()}
                        className="flex min-h-[34px] sm:min-h-[30px] items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium text-[#F4F2EC] transition-colors hover:bg-[#F26430] hover:text-[#0B0B0A] whitespace-nowrap shrink-0"
                        title="Start 15-minute focus timer on your top action"
                      >
                        <Timer className="h-3.5 w-3.5" />
                        Focus 15m
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setShowEdgeLabels((prev) => !prev)}
                  aria-pressed={showEdgeLabels}
                  className={`flex min-h-[34px] sm:min-h-[30px] items-center rounded-[8px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    showEdgeLabels
                      ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                      : 'text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]'
                  }`}
                >
                  Labels
                </button>
              </div>
            </nav>
          )}

          {/* Inspector Panel (Desktop drawer / Mobile bottom sheet) */}
          {!focus15NodeId && !chaosView && (
            <InspectorPanel
              graph={graph}
              nodeId={selectedNodeId}
              completedActionIds={completedActionIds}
              autoEditNodeId={autoEditNodeId}
              focusLinkSearchSeq={focusLinkSearchSeq}
              onAutoEditHandled={() => setAutoEditNodeId(null)}
              onClose={() => setSelectedNodeId(null)}
              onSelectNode={(id, center) => {
                setSelectedNodeId(id);
                if (center) setFocusCameraRequest({ nodeId: id, seq: Date.now() });
              }}
              onToggleAction={handleToggleAction}
              onToggleRoutineToday={handleToggleRoutineToday}
              onUpdateRoutine={handleUpdateRoutine}
              onRetagNode={handleRetagNode}
              onEditNode={handleEditNode}
              onSetPriority={handleSetPriority}
              onSetEffort={handleSetEffort}
              onUpdateChecklist={handleUpdateChecklist}
              onPromoteChecklistItem={handlePromoteChecklistItem}
              onDuplicateNode={handleDuplicateNode}
              onSplitLinesIntoCards={handleSplitLinesIntoCards}
              onDeleteNode={handleDeleteNode}
              onAddEdge={handleAddEdge}
              onRemoveEdge={handleRemoveEdge}
              onReverseEdge={handleReverseEdge}
              onUpdateEdge={handleUpdateEdge}
              onCreateLinkedNode={(srcId, kind, dir, lbl) =>
                handleCreateLinkedNode(srcId, kind, dir, lbl)
              }
              onStartFocus15={(id) => handleStartFocus15(id)}
            />
          )}

          {/* Focus 15m floating timer bar */}
          {focus15NodeId && !chaosView && (
            <div className="pointer-events-none fixed inset-x-0 bottom-[max(24px,env(safe-area-inset-bottom))] z-30 flex justify-center px-4 md:bottom-8">
              <div className="pointer-events-auto flex items-center gap-1 rounded-[14px] border border-[var(--hairline-strong)] bg-[#1C1C1A] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
                <span className="min-w-[82px] px-3 text-center font-mono-signal text-[19px] font-medium tracking-[0.04em] text-[#F4F2EC]">
                  {formatTimer(focus15RemainingSec)}
                </span>
                <button
                  type="button"
                  onClick={() => setFocus15Paused((p) => !p)}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-medium text-[#F4F2EC] hover:bg-[#262622]"
                >
                  {focus15Paused ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#5EA88A]" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-[#F26430]" />
                      Pause
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCompleteFocus15}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-[#5EA88A] px-4 text-[13px] font-medium text-[#0B0B0A] hover:opacity-90"
                >
                  <Check className="h-4 w-4" strokeWidth={2.4} />
                  Done
                </button>
                <button
                  type="button"
                  onClick={() => setFocus15NodeId(null)}
                  className="flex min-h-[40px] items-center rounded-[10px] px-3 text-[13px] font-medium text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]"
                >
                  Exit
                </button>
              </div>
            </div>
          )}

          {/* Bottom-left subtle mono engine pill (desktop only) */}
          {!focus15NodeId && (
            <div className="pointer-events-none fixed bottom-5 left-5 z-20 hidden md:flex items-center gap-2 rounded-[9px] border border-[var(--hairline)] bg-[#1C1C1A]/90 px-3 py-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: chaosView ? '#F26430' : '#5EA88A' }}
                aria-hidden="true"
              />
              <span className="font-mono-signal text-[11px] text-[#9D9A91]">
                {chaosView ? 'void view' : engine}
              </span>
            </div>
          )}

          {/* Desktop bottom-center "+ Add thought" pill */}
          {!focus15NodeId && !chaosView && !quickAddOpen && (
            <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 hidden md:flex justify-center px-4">
              <button
                type="button"
                onClick={openQuickAdd}
                className="pointer-events-auto warm-ghost-btn flex h-9 items-center gap-1.5 rounded-[10px] bg-[#1C1C1A]/95 px-4 text-[13px] font-medium"
                title="Or double-click empty map space to drop a thought"
              >
                <Plus className="h-4 w-4 text-[#F26430]" />
                Add thought
              </button>
            </div>
          )}
        </>
      )}

      {/* Quick Add Bar (Desktop floating pill / Mobile bottom sheet) */}
      {phase === 'SIGNAL' && graph && quickAddOpen && !focus15NodeId && !chaosView && (
        <>
          <div
            className="fixed inset-0 z-40 bg-[#0B0B0A]/60 md:hidden"
            onClick={() => setQuickAddOpen(false)}
            aria-hidden="true"
          />
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 md:bottom-5 md:px-4">
            {quickVoiceHint && (
              <div className="pointer-events-auto rounded-[9px] border border-[var(--hairline)] bg-[#1C1C1A] px-3 py-1.5 text-[12px] text-[#9D9A91]">
                {quickVoiceHint}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleQuickAddNode();
              }}
              className="animate-sheet-up md:animate-none pointer-events-auto flex w-full flex-col gap-3 rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] p-4 pb-[max(20px,env(safe-area-inset-bottom))] md:max-w-[640px] md:flex-row md:items-center md:gap-2 md:rounded-[14px] md:border md:p-2 md:pb-2"
            >
              <div className="mx-auto -mt-1 h-1 w-10 rounded-full bg-[#F4F2EC]/20 md:hidden" aria-hidden="true" />
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-1 md:shrink-0">
                {SIGNAL_KINDS.filter((k) => k !== 'signal').map((k) => {
                  const active = quickAddKind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setQuickAddKind(k)}
                      className={`flex min-h-[34px] md:min-h-[28px] items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                          : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: KIND_COLOR_MAP[k] }}
                        aria-hidden="true"
                      />
                      {KIND_LABEL_MAP[k]}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-1 items-center gap-2">
                <input
                  ref={quickAddInputRef}
                  type="text"
                  value={quickAddText}
                  onChange={(e) => setQuickAddText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setQuickAddOpen(false);
                  }}
                  placeholder="Write a thought…"
                  className="min-w-0 flex-1 rounded-[10px] border border-[var(--hairline)] bg-[#141413] px-3 py-2.5 text-base md:border-0 md:bg-transparent md:px-2 md:py-1.5 md:text-[13.5px] text-[#F4F2EC] placeholder-[#9D9A91]/55 outline-none"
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
                  className="warm-primary-btn min-h-[42px] md:h-9 rounded-[10px] px-4 text-[13.5px] font-medium disabled:opacity-40 whitespace-nowrap"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setQuickAddOpen(false)}
                  className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#9D9A91] hover:bg-[#262622] hover:text-[#F4F2EC]"
                  aria-label="Close quick add"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* Mobile 4-item Bottom Navigation Bar (Map | List | + Add | More) */}
      {phase === 'SIGNAL' &&
        graph &&
        !focus15NodeId &&
        !chaosView &&
        !selectedNodeId &&
        !selectedEdgeId &&
        !quickAddOpen && (
          <MobileBottomNav
            viewMode={viewMode}
            onChangeViewMode={(next) => {
              setViewMode(next);
              setSelectedEdgeId(null);
              setLinkMode(false);
              setLinkSourceId(null);
            }}
            onOpenQuickAdd={openQuickAdd}
            onOpenMore={() => setMoreSheetOpen(true)}
          />
        )}

      {/* Mobile More Options Bottom Sheet */}
      <MoreOptionsSheet
        open={moreSheetOpen}
        audioEnabled={audioEnabled}
        isFullscreen={isFullscreen}
        savedMapsCount={savedMaps.length}
        canUndo={canUndo}
        canRedo={canRedo}
        onClose={() => setMoreSheetOpen(false)}
        onOpenMaps={() => setMapsOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onStartEdit={handleStartEdit}
        onToggleAudio={() => setAudioEnabled((a) => !a)}
        onToggleFullscreen={() => void handleToggleFullscreen()}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {/* Saved Maps Drawer / Mobile Sheet */}
      <MapsDrawer
        open={mapsOpen}
        maps={savedMaps}
        activeMapId={activeMapId}
        onClose={() => setMapsOpen(false)}
        onSelectMap={handleSelectSavedMap}
        onRenameMap={handleRenameSavedMap}
        onDeleteMap={handleDeleteSavedMap}
        onBackupAll={handleBackupAllMaps}
        onImportFile={handleImportBackupFile}
      />

      {/* Export Drawer / Mobile Sheet */}
      <ExportDrawer
        open={exportOpen}
        graph={graph}
        positions={positions}
        completedActionIds={completedActionIds}
        engine={engine}
        onClose={() => setExportOpen(false)}
        onImportFile={handleImportBackupFile}
      />

      {/* Shortcuts Sheet */}
      <ShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Warm subtle toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="animate-toast-rise pointer-events-none fixed bottom-[calc(82px+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-[10px] border border-[var(--hairline-strong)] bg-[#1C1C1A] px-4 py-2.5 text-[13px] text-[#F4F2EC] shadow-[0_8px_24px_rgba(0,0,0,0.4)] whitespace-nowrap max-w-[92vw] truncate md:bottom-20"
        >
          {toast}
        </div>
      )}
    </main>
  );
}
