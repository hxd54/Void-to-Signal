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
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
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
import { KindIcon } from './KindMark';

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
  { kind: 'action', title: 'Actions', addPlaceholder: 'Add an action…' },
  { kind: 'routine', title: 'Routines', addPlaceholder: 'Add a daily or weekly routine…' },
  { kind: 'idea', title: 'Ideas', addPlaceholder: 'Add an idea…' },
  { kind: 'question', title: 'Open Questions', addPlaceholder: 'Add a question…' },
  { kind: 'blocker', title: 'Blockers', addPlaceholder: 'Add a blocker…' },
  { kind: 'signal', title: 'Notes', addPlaceholder: 'Add a note…' },
];

const WINDOW_LABELS: Record<RoutineTimeWindow, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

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
        className={`border-b border-[var(--hairline)] px-3.5 py-3 last:border-b-0 sm:px-5 transition-colors ${
          isDone ? 'bg-[#171815]' : 'bg-[#1C1C1A] hover:bg-[#21211E]'
        }`}
      >
        <div className="flex flex-wrap items-start gap-2.5 sm:flex-nowrap sm:items-center">
          {kind === 'action' && (
            <GripVertical className="mt-1 hidden sm:block sm:mt-0 h-3.5 w-3.5 shrink-0 cursor-grab text-[#9D9A91]/45" />
          )}

          {isAction || isRoutine ? (
            <button
              type="button"
              onClick={() => (isRoutine ? onToggleRoutineToday(node.id) : onToggleAction(node.id))}
              className={`mt-0.5 sm:mt-0 flex h-5 w-5 sm:h-[18px] sm:w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
                isDone
                  ? 'border-[#5EA88A] bg-[#5EA88A]/20 text-[#5EA88A]'
                  : isRoutine
                    ? 'border-[#7C9CBF]/60 hover:border-[#7C9CBF]'
                    : 'border-[#9D9A91]/60 hover:border-[#F4F2EC]'
              }`}
              aria-label={isDone ? `Mark "${node.label}" incomplete` : `Mark "${node.label}" complete`}
            >
              {isDone && <Check className="h-3 w-3" strokeWidth={2.5} />}
            </button>
          ) : (
            <span className="mt-1 sm:mt-0 shrink-0">
              <KindIcon kind={kind} className="h-4 w-4" />
            </span>
          )}

          {/* Main title + metadata */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onJumpToFieldNode(node.id)}
                className={`text-left text-[15px] sm:text-[14px] font-medium leading-snug transition-colors hover:text-[#F26430] ${
                  isDone ? 'text-[#9D9A91] line-through' : 'text-[#F4F2EC]'
                }`}
              >
                {node.label}
              </button>
              {isBlocked && (
                <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#D96B6B]/14 px-1.5 py-0.5 text-[11px] font-medium text-[#D96B6B]">
                  Blocked
                </span>
              )}
              {isRoutine && node.routine && (
                <span className="text-[12px] text-[#9D9A91]">
                  {formatRoutineSchedule(node.routine)}
                </span>
              )}
            </div>

            {/* Linked node chips */}
            {connectedEdges.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {connectedEdges.map((edge) => {
                  const isOut = edge.from === node.id;
                  const otherId = isOut ? edge.to : edge.from;
                  const other = nodeById.get(otherId);
                  if (!other) return null;
                  const otherKind = clusterById.get(other.clusterId)?.kind ?? 'signal';
                  return (
                    <span
                      key={edge.id}
                      className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--hairline)] bg-[#141413] px-2 py-1 text-[12px] text-[#9D9A91]"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpToFieldNode(other.id)}
                        className="flex items-center gap-1.5 hover:text-[#F26430]"
                        title={`${isOut ? '→' : '←'} ${edge.relation}`}
                      >
                        <span className="opacity-60">{edge.bidirectional ? '↔' : isOut ? '→' : '←'}</span>
                        <span
                          className="h-1.5 w-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: KIND_COLOR_MAP[otherKind] }}
                          aria-hidden="true"
                        />
                        <span className="max-w-[140px] truncate text-[#F4F2EC]/88">{other.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveEdge(edge.id)}
                        className="ml-0.5 flex h-5 w-5 items-center justify-center rounded-[5px] text-[#9D9A91]/70 hover:bg-[#262622] hover:text-[#F26430]"
                        aria-label="Remove link"
                        title="Remove link"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right compact controls */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 pt-0.5 sm:pt-0">
            {isRoutine && node.routine && (
              <div className="hidden md:flex items-center gap-1 mr-1" title="Last 7 days">
                {last7Keys.map((dk) => {
                  const hit = node.routine!.history.includes(dk);
                  return (
                    <span
                      key={dk}
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: hit ? '#5EA88A' : 'rgba(244, 242, 236, 0.14)',
                      }}
                    />
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => cyclePriority(node)}
              title="Tap to cycle priority (P1 → P2 → P3)"
              className={`min-h-[34px] sm:min-h-[28px] rounded-[7px] border px-2 font-mono-signal text-[11px] transition-colors ${
                node.priority === 1
                  ? 'border-[#F26430]/55 bg-[#F26430]/14 font-medium text-[#F26430]'
                  : node.priority === 2
                    ? 'border-[var(--hairline-strong)] bg-[#141413] text-[#F4F2EC]'
                    : 'border-[var(--hairline)] bg-[#141413] text-[#9D9A91]'
              }`}
            >
              P{node.priority}
            </button>

            <button
              type="button"
              onClick={() => cycleEffort(node)}
              title="Tap to cycle time estimate"
              className="min-h-[34px] sm:min-h-[28px] min-w-[40px] rounded-[7px] border border-[var(--hairline)] bg-[#141413] px-2 text-center font-mono-signal text-[11px] text-[#9D9A91] transition-colors hover:text-[#F4F2EC]"
            >
              {node.effort ?? '—'}
            </button>

            <button
              type="button"
              onClick={() =>
                setExpandedChecklist((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
              }
              title="Toggle sub-tasks"
              className={`flex min-h-[34px] sm:min-h-[28px] items-center gap-1.5 rounded-[7px] border px-2 font-mono-signal text-[11px] transition-colors ${
                openSub
                  ? 'border-[#F4F2EC] bg-[#F4F2EC] text-[#0B0B0A]'
                  : 'border-[var(--hairline)] bg-[#141413] text-[#9D9A91] hover:text-[#F4F2EC]'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              {checklist.length > 0 && (
                <span>
                  {subDone}/{checklist.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onDeleteNode(node.id)}
              title="Delete"
              className="flex h-[34px] w-[34px] sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91]/70 transition-colors hover:bg-[#D96B6B]/12 hover:text-[#D96B6B]"
              aria-label={`Delete ${node.label}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Expanded inline checklist */}
        {openSub && (
          <div className="mt-3 ml-2 sm:ml-10 space-y-2 border-l border-[var(--hairline-strong)] pl-3.5">
            {checklist.map((item) => (
              <div key={item.id} className="flex items-center gap-2.5 text-[13.5px]">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChecklist(
                      node.id,
                      checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c))
                    )
                  }
                  className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    item.done
                      ? 'border-[#5EA88A] bg-[#5EA88A]/20 text-[#5EA88A]'
                      : 'border-[#9D9A91]/60'
                  }`}
                >
                  {item.done && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                </button>
                <span className={`flex-1 leading-snug ${item.done ? 'text-[#9D9A91] line-through' : 'text-[#F4F2EC]'}`}>
                  {item.text}
                </span>
                <button
                  type="button"
                  onClick={() => onPromoteChecklistItem(node.id, item.id)}
                  className="flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] text-[#9D9A91] hover:bg-[#262622] hover:text-[#F26430]"
                  title="Promote to standalone Action"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Promote</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChecklist(
                      node.id,
                      checklist.filter((c) => c.id !== item.id)
                    )
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#9D9A91]/65 hover:text-[#D96B6B]"
                  aria-label="Remove sub-task"
                >
                  <X className="h-3.5 w-3.5" />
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
              className="flex items-center overflow-hidden rounded-[9px] border border-[var(--hairline)] bg-[#141413]"
            >
              <input
                type="text"
                value={newSubDraft[node.id] ?? ''}
                onChange={(e) => setNewSubDraft((prev) => ({ ...prev, [node.id]: e.target.value }))}
                placeholder="Add a sub-task…"
                className="flex-1 bg-transparent px-3 py-2 text-base sm:text-[13px] text-[#F4F2EC] placeholder-[#9D9A91]/60 outline-none"
              />
              <button
                type="submit"
                className="flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center border-l border-[var(--hairline)] text-[#9D9A91] hover:text-[#F4F2EC]"
                aria-label="Add sub-task"
              >
                <Plus className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className="fixed inset-0 top-[56px] sm:top-[62px] z-10 overflow-y-auto soft-scroll warm-canvas-bg bg-[#141413] px-3.5 pb-28 pt-5 sm:px-8 sm:pt-7 md:pb-20"
      aria-label="List view"
    >
      <div className="mx-auto max-w-[920px] space-y-5">
        {/* Header */}
        <div className="flex flex-col gap-4 border-b border-[var(--hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-[24px] sm:text-[28px] font-semibold tracking-[-0.02em] leading-tight text-[#F4F2EC]">
              {graph.title}
            </h1>
            <p className="mt-1 text-[14px] text-[#9D9A91] leading-relaxed">{graph.summary}</p>
          </div>
          <button
            type="button"
            onClick={onAutoPrioritize}
            className="warm-primary-btn flex min-h-[42px] sm:h-9 shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 text-[13.5px] font-medium whitespace-nowrap"
            title="Sort actions by how many thoughts they connect to or unblock"
          >
            <Sparkles className="h-4 w-4" />
            Prioritize by Links
          </button>
        </div>

        {/* Grouped Sections */}
        {SECTION_META.map(({ kind, title, addPlaceholder }) => {
          const items = nodesByKind.get(kind) ?? [];
          const isCollapsed = Boolean(collapsed[kind]);
          const accent = KIND_COLOR_MAP[kind];

          return (
            <div
              key={kind}
              className="overflow-hidden rounded-[14px] border border-[var(--hairline)] bg-[#1C1C1A]"
            >
              {/* Section header */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[#181816] px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [kind]: !prev[kind] }))}
                  className="flex min-h-[32px] items-center gap-2.5 text-left"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-[#9D9A91]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[#9D9A91]" />
                  )}
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: accent }}
                    aria-hidden="true"
                  />
                  <span className="text-[16px] font-semibold tracking-[-0.01em] text-[#F4F2EC]">
                    {title}
                  </span>
                  <span className="font-mono-signal text-[12px] text-[#9D9A91]">
                    {items.length}
                  </span>
                </button>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[#9D9A91]">
                  <KindIcon kind={kind} className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{KIND_LABEL_MAP[kind]}</span>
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
                    className="flex items-center border-b border-[var(--hairline)] bg-[#151513]"
                  >
                    <input
                      type="text"
                      value={draftBySection[kind] ?? ''}
                      onChange={(e) =>
                        setDraftBySection((prev) => ({ ...prev, [kind]: e.target.value }))
                      }
                      placeholder={addPlaceholder}
                      className="flex-1 bg-transparent px-4 py-3 text-base sm:text-[13.5px] text-[#F4F2EC] placeholder-[#9D9A91]/55 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!(draftBySection[kind] ?? '').trim()}
                      className="flex h-11 sm:h-10 items-center gap-1.5 border-l border-[var(--hairline)] px-4 text-[13px] font-medium text-[#F4F2EC] transition-colors hover:bg-[#1C1C1A] disabled:opacity-35"
                    >
                      <Plus className="h-4 w-4 text-[#F26430]" />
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
                            <div className="flex items-center justify-between border-b border-[var(--hairline)] bg-[#171715] px-4 py-2 text-[12px] font-medium text-[#9D9A91] sm:px-5">
                              <span>{WINDOW_LABELS[win]}</span>
                              <span className="font-mono-signal text-[11px]">{winItems.length}</span>
                            </div>
                            {winItems.map((node) => renderNodeRow(node, kind))}
                          </div>
                        );
                      })}
                    </div>
                  ) : items.length > 0 ? (
                    <div>{items.map((node) => renderNodeRow(node, kind))}</div>
                  ) : (
                    <p className="px-4 py-4 text-[13px] text-[#9D9A91]/65 sm:px-5">
                      Nothing here yet — add one above.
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
