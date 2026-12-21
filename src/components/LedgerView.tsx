import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  ListChecks,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  EFFORT_OPTIONS,
  KIND_CODE_MAP,
  KIND_GLYPH_MAP,
  ROUTINE_TIME_WINDOWS,
  formatRoutineSchedule,
  getLast7DateKeys,
  isRoutineDoneToday,
  type ChecklistItem,
  type EffortEstimate,
  type RoutineTimeWindow,
  type SignalGraph,
  type SignalKind,
  type SignalNode,
} from '../../shared/schema';
import { getBlockedNodeIds } from '../utils/graphOps';

interface LedgerViewProps {
  graph: SignalGraph;
  completedActionIds: Set<string>;
  onJumpToFieldNode: (nodeId: string) => void;
  onToggleAction: (nodeId: string) => void;
  onToggleRoutineToday: (nodeId: string) => void;
  onSetPriority: (nodeId: string, priority: 1 | 2 | 3) => void;
  onSetEffort: (nodeId: string, effort: EffortEstimate | undefined) => void;
  onUpdateChecklist: (nodeId: string, checklist: ChecklistItem[]) => void;
  onPromoteChecklistItem: (nodeId: string, itemId: string) => void;
  onAddQuickNode: (kind: SignalKind, text: string, timeWindow?: RoutineTimeWindow) => void;
  onDeleteNode: (nodeId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onReorderActions: (orderedActionIds: string[]) => void;
  onAutoPrioritize: () => void;
}

const SECTION_META: Array<{ kind: SignalKind; title: string; addPlaceholder: string }> = [
  { kind: 'action', title: 'Actions', addPlaceholder: '+ Add action…' },
  { kind: 'routine', title: 'Routines', addPlaceholder: '+ Add daily/weekly routine…' },
  { kind: 'idea', title: 'Ideas & Concepts', addPlaceholder: '+ Add idea…' },
  { kind: 'question', title: 'Open Questions', addPlaceholder: '+ Add question…' },
  { kind: 'blocker', title: 'Blockers', addPlaceholder: '+ Add blocker…' },
  { kind: 'signal', title: 'Signals', addPlaceholder: '+ Add signal…' },
];

export function LedgerView({
  graph,
  completedActionIds,
  onJumpToFieldNode,
  onToggleAction,
  onToggleRoutineToday,
  onSetPriority,
  onSetEffort,
  onUpdateChecklist,
  onPromoteChecklistItem,
  onAddQuickNode,
  onDeleteNode,
  onRemoveEdge,
  onReorderActions,
  onAutoPrioritize,
}: LedgerViewProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expandedChecklist, setExpandedChecklist] = useState<Record<string, boolean>>({});
  const [draftBySection, setDraftBySection] = useState<Record<string, string>>({});
  const [newSubDraft, setNewSubDraft] = useState<Record<string, string>>({});
  const [dragActionId, setDragActionId] = useState<string | null>(null);

  const clusterById = useMemo(
    () => new Map(graph.clusters.map((c) => [c.id, c])),
    [graph.clusters]
  );
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n])),
    [graph.nodes]
  );
  const blockedIds = useMemo(
    () => getBlockedNodeIds(graph, completedActionIds),
    [graph, completedActionIds]
  );
  const last7Keys = useMemo(() => getLast7DateKeys(), []);

  const nodesByKind = useMemo(() => {
    const map = new Map<SignalKind, SignalNode[]>();
    for (const n of graph.nodes) {
      const k = clusterById.get(n.clusterId)?.kind ?? 'signal';
      const arr = map.get(k) ?? [];
      arr.push(n);
      map.set(k, arr);
    }
    for (const [k, arr] of map.entries()) {
      arr.sort((a, b) => a.priority - b.priority || (a.rank ?? 0) - (b.rank ?? 0));
      map.set(k, arr);
    }
    return map;
  }, [graph.nodes, clusterById]);

  const cycleEffort = (node: SignalNode) => {
    if (!node.effort) {
      onSetEffort(node.id, EFFORT_OPTIONS[0]);
      return;
    }
    const idx = EFFORT_OPTIONS.indexOf(node.effort);
    onSetEffort(node.id, idx === EFFORT_OPTIONS.length - 1 ? undefined : EFFORT_OPTIONS[idx + 1]);
  };

  const cyclePriority = (node: SignalNode) => {
    const next: 1 | 2 | 3 = node.priority === 1 ? 2 : node.priority === 2 ? 3 : 1;
    onSetPriority(node.id, next);
  };

  const handleActionDrop = (targetId: string) => {
    if (!dragActionId || dragActionId === targetId) return;
    const actions = nodesByKind.get('action') ?? [];
    const ids = actions.map((a) => a.id);
    const fromIdx = ids.indexOf(dragActionId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, dragActionId);
    onReorderActions(ids);
    setDragActionId(null);
  };

  const renderNodeRow = (node: SignalNode, kind: SignalKind) => {
    const isRoutine = kind === 'routine';
    const isAction = node.isAction;
    const isDone = isRoutine
      ? isRoutineDoneToday(node.routine)
      : isAction && completedActionIds.has(node.id);
    const isBlocked = blockedIds.has(node.id);
    const checklist = node.checklist ?? [];
    const subDone = checklist.filter((i) => i.done).length;
    const openSub = Boolean(expandedChecklist[node.id]);

    const connectedEdges = graph.edges.filter((e) => e.from === node.id || e.to === node.id);

    return (
      <div
        key={node.id}
        draggable={kind === 'action'}
        onDragStart={() => {
          if (kind === 'action') setDragActionId(node.id);
        }}
        onDragOver={(e) => {
          if (kind === 'action') e.preventDefault();
        }}
        onDrop={() => {
          if (kind === 'action') handleActionDrop(node.id);
        }}
        className={`border-b border-[var(--hairline)] px-3 py-2.5 sm:px-4 transition-colors ${
          isDone ? 'bg-[#121310]' : 'bg-[#171714] hover:bg-[#1B1B17]'
        }`}
      >
        <div className="flex flex-wrap items-start gap-2.5 sm:flex-nowrap sm:items-center">
          {kind === 'action' && (
            <GripVertical className="mt-1 sm:mt-0 h-3.5 w-3.5 shrink-0 cursor-grab text-[#8E8B82]/50" />
          )}

          {(isAction || isRoutine) ? (
            <button
              type="button"
              onClick={() => (isRoutine ? onToggleRoutineToday(node.id) : onToggleAction(node.id))}
              className={`mt-0.5 sm:mt-0 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${
                isDone
                  ? 'border-[#A3B18A] bg-[#A3B18A]/20 text-[#A3B18A]'
                  : 'border-[#8E8B82] hover:border-[#ECEAE2]'
              }`}
              aria-label={isDone ? `Mark "${node.label}" incomplete` : `Mark "${node.label}" complete`}
            >
              {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
            </button>
          ) : (
            <span
              className={`mt-0.5 sm:mt-0 font-mono-signal text-[11px] shrink-0 ${
                kind === 'blocker' ? 'text-[#FF4F17]' : 'text-[#8E8B82]'
              }`}
            >
              {KIND_GLYPH_MAP[kind]}
            </span>
          )}

          {/* Main title + metadata */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onJumpToFieldNode(node.id)}
                className={`text-left text-[13.5px] font-medium leading-snug hover:text-[#FF4F17] ${
                  isDone ? 'text-[#8E8B82] line-through' : 'text-[#ECEAE2]'
                }`}
              >
                {node.label}
              </button>
              {isBlocked && (
                <span className="border border-[#FF4F17] px-1 font-mono-signal text-[8.5px] uppercase tracking-[0.08em] text-[#FF4F17]">
                  Blocked
                </span>
              )}
              {isRoutine && node.routine && (
                <span className="font-mono-signal text-[9px] uppercase tracking-[0.08em] text-[#8E8B82]">
                  {formatRoutineSchedule(node.routine)}
                </span>
              )}
            </div>

            {/* Linked node chips */}
            {connectedEdges.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {connectedEdges.map((edge) => {
                  const isOut = edge.from === node.id;
                  const otherId = isOut ? edge.to : edge.from;
                  const other = nodeById.get(otherId);
                  if (!other) return null;
                  const otherKind = clusterById.get(other.clusterId)?.kind ?? 'signal';
                  return (
                    <span
                      key={edge.id}
                      className="inline-flex items-center gap-1 border border-[var(--hairline)] bg-[#090908] px-1.5 py-0.5 font-mono-signal text-[9px] text-[#8E8B82]"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpToFieldNode(other.id)}
                        className="hover:text-[#FF4F17] flex items-center gap-1"
                        title={`${isOut ? '→' : '←'} ${edge.relation}`}
                      >
                        <span className="opacity-65">{isOut ? '→' : '←'}</span>
                        <span>[{KIND_CODE_MAP[otherKind]}]</span>
                        <span className="max-w-[140px] truncate text-[#ECEAE2]/85">{other.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveEdge(edge.id)}
                        className="ml-0.5 text-[#8E8B82]/60 hover:text-[#FF4F17]"
                        aria-label="Unlink"
                        title="Remove link"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right compact instrument stamps */}
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            {isRoutine && node.routine && (
              <div className="hidden md:flex items-center gap-0.5 mr-1" title="Last 7 days">
                {last7Keys.map((dk) => {
                  const hit = node.routine!.history.includes(dk);
                  return (
                    <span
                      key={dk}
                      className="h-2 w-2 border"
                      style={{
                        borderColor: hit ? '#A3B18A' : 'rgba(236, 234, 226, 0.2)',
                        backgroundColor: hit ? '#A3B18A' : 'transparent',
                      }}
                    />
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => cyclePriority(node)}
              title="Click to cycle priority P1 → P2 → P3"
              className={`border px-1.5 py-0.5 font-mono-signal text-[9.5px] uppercase transition-colors ${
                node.priority === 1
                  ? 'border-[#FF4F17] bg-[#FF4F17] text-[#090908] font-medium'
                  : node.priority === 2
                    ? 'border-[var(--hairline-strong)] bg-[#090908] text-[#ECEAE2]'
                    : 'border-[var(--hairline)] bg-[#090908] text-[#8E8B82]'
              }`}
            >
              P{node.priority}
            </button>

            <button
              type="button"
              onClick={() => cycleEffort(node)}
              title="Click to cycle effort estimate"
              className="border border-[var(--hairline)] bg-[#090908] px-1.5 py-0.5 font-mono-signal text-[9.5px] uppercase text-[#8E8B82] hover:text-[#ECEAE2] min-w-[36px] text-center"
            >
              {node.effort ? node.effort.toUpperCase() : '—'}
            </button>

            <button
              type="button"
              onClick={() =>
                setExpandedChecklist((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
              }
              title="Toggle sub-tasks checklist"
              className={`flex items-center gap-1 border px-1.5 py-0.5 font-mono-signal text-[9.5px] transition-colors ${
                openSub
                  ? 'border-[#ECEAE2] bg-[#ECEAE2] text-[#090908]'
                  : 'border-[var(--hairline)] bg-[#090908] text-[#8E8B82] hover:text-[#ECEAE2]'
              }`}
            >
              <ListChecks className="h-3 w-3" />
              {checklist.length > 0 && (
                <span>
                  {subDone}/{checklist.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onDeleteNode(node.id)}
              title="Delete slip"
              className="flex h-6 w-6 items-center justify-center text-[#8E8B82]/70 hover:text-[#FF4F17]"
              aria-label={`Delete ${node.label}`}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Expanded inline checklist */}
        {openSub && (
          <div className="mt-2.5 ml-6 sm:ml-10 space-y-1.5 border-l border-[var(--hairline-strong)] pl-3">
            {checklist.map((item) => (
              <div key={item.id} className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChecklist(
                      node.id,
                      checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c))
                    )
                  }
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border ${
                    item.done
                      ? 'border-[#A3B18A] bg-[#A3B18A]/20 text-[#A3B18A]'
                      : 'border-[#8E8B82]'
                  }`}
                >
                  {item.done && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                </button>
                <span className={`flex-1 ${item.done ? 'text-[#8E8B82] line-through' : 'text-[#ECEAE2]'}`}>
                  {item.text}
                </span>
                <button
                  type="button"
                  onClick={() => onPromoteChecklistItem(node.id, item.id)}
                  className="flex items-center gap-0.5 font-mono-signal text-[9px] uppercase text-[#8E8B82] hover:text-[#FF4F17]"
                  title="Promote to standalone Action"
                >
                  <ArrowUpRight className="h-2.5 w-2.5" />
                  Promote
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChecklist(
                      node.id,
                      checklist.filter((c) => c.id !== item.id)
                    )
                  }
                  className="text-[#8E8B82]/60 hover:text-[#FF4F17]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const text = (newSubDraft[node.id] ?? '').trim();
                if (!text) return;
                onUpdateChecklist(node.id, [
                  ...checklist,
                  {
                    id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                    text,
                    done: false,
                  },
                ]);
                setNewSubDraft((prev) => ({ ...prev, [node.id]: '' }));
              }}
              className="flex items-center border border-[var(--hairline)] bg-[#090908]"
            >
              <input
                type="text"
                value={newSubDraft[node.id] ?? ''}
                onChange={(e) => setNewSubDraft((prev) => ({ ...prev, [node.id]: e.target.value }))}
                placeholder="Add sub-task…"
                className="flex-1 bg-transparent px-2 py-1 text-[12px] text-[#ECEAE2] placeholder-[#8E8B82]/50 outline-none"
              />
              <button
                type="submit"
                className="flex h-6 w-6 items-center justify-center border-l border-[var(--hairline)] text-[#8E8B82] hover:text-[#ECEAE2]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </form>
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className="fixed inset-0 top-[56px] sm:top-[64px] z-10 overflow-y-auto signal-scroll drafting-grid-bg bg-[#121210] px-4 pb-20 pt-4 sm:px-8"
      aria-label="Structured Ledger view"
    >
      <div className="mx-auto max-w-[980px] space-y-6">
        {/* Ledger Header Strip */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--hairline-strong)] pb-4">
          <div>
            <p className="font-mono-signal text-[9.5px] uppercase tracking-[0.18em] text-[#8E8B82]">
              HXD / STRUCTURED LEDGER
            </p>
            <h1 className="mt-1 font-editorial text-[34px] leading-none text-[#ECEAE2]">
              {graph.title}
            </h1>
            <p className="mt-1.5 text-[13px] text-[#8E8B82]">{graph.summary}</p>
          </div>
          <button
            type="button"
            onClick={onAutoPrioritize}
            className="instrument-primary-btn flex h-9 items-center gap-2 px-4 font-mono-signal text-[10px] font-medium uppercase tracking-[0.12em] whitespace-nowrap"
            title="Sort actions client-side by link impact & blockers"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Auto-Prioritize by Links
          </button>
        </div>

        {/* Grouped Sections */}
        {SECTION_META.map(({ kind, title, addPlaceholder }) => {
          const items = nodesByKind.get(kind) ?? [];
          const isCollapsed = Boolean(collapsed[kind]);
          const isBlocker = kind === 'blocker';

          return (
            <div key={kind} className="border border-[var(--hairline)] bg-[#171714]">
              {/* Section header */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[#090908] px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [kind]: !prev[kind] }))}
                  className="flex items-center gap-2 text-left"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-[#8E8B82]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[#8E8B82]" />
                  )}
                  <span
                    className={`font-editorial italic text-[22px] leading-none ${
                      isBlocker ? 'text-[#FF4F17]' : 'text-[#ECEAE2]'
                    }`}
                  >
                    {title}
                  </span>
                  <span className="font-mono-signal text-[10px] text-[#8E8B82]">
                    ({String(items.length).padStart(2, '0')})
                  </span>
                </button>
                <span className="font-mono-signal text-[9.5px] uppercase tracking-[0.12em] text-[#8E8B82]">
                  [{KIND_CODE_MAP[kind]}] {KIND_GLYPH_MAP[kind]}
                </span>
              </div>

              {!isCollapsed && (
                <div>
                  {/* Inline add row */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = (draftBySection[kind] ?? '').trim();
                      if (!text) return;
                      onAddQuickNode(kind, text);
                      setDraftBySection((prev) => ({ ...prev, [kind]: '' }));
                    }}
                    className="flex items-center border-b border-[var(--hairline)] bg-[#121210]"
                  >
                    <input
                      type="text"
                      value={draftBySection[kind] ?? ''}
                      onChange={(e) =>
                        setDraftBySection((prev) => ({ ...prev, [kind]: e.target.value }))
                      }
                      placeholder={addPlaceholder}
                      className="flex-1 bg-transparent px-4 py-2 text-[12.5px] text-[#ECEAE2] placeholder-[#8E8B82]/55 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!(draftBySection[kind] ?? '').trim()}
                      className="flex h-9 items-center gap-1 border-l border-[var(--hairline)] px-3 font-mono-signal text-[9.5px] uppercase tracking-[0.1em] text-[#ECEAE2] hover:bg-[#171714] disabled:opacity-35"
                    >
                      <Plus className="h-3 w-3 text-[#FF4F17]" />
                      Add
                    </button>
                  </form>

                  {/* Routine time-window sub-grouping */}
                  {kind === 'routine' && items.length > 0 ? (
                    <div>
                      {ROUTINE_TIME_WINDOWS.map((win) => {
                        const winItems = items.filter(
                          (n) => (n.routine?.timeWindow ?? 'anytime') === win
                        );
                        if (winItems.length === 0) return null;
                        return (
                          <div key={win}>
                            <div className="border-b border-[var(--hairline)] bg-[#0F0F0D] px-4 py-1.5 font-mono-signal text-[9px] uppercase tracking-[0.16em] text-[#8E8B82]">
                              {win} ({String(winItems.length).padStart(2, '0')})
                            </div>
                            {winItems.map((node) => renderNodeRow(node, kind))}
                          </div>
                        );
                      })}
                    </div>
                  ) : items.length > 0 ? (
                    <div>{items.map((node) => renderNodeRow(node, kind))}</div>
                  ) : (
                    <p className="px-4 py-3 font-mono-signal text-[10px] uppercase tracking-[0.1em] text-[#8E8B82]/60">
                      Empty — add one above
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
