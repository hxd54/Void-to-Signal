import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  GripVertical,
  Link2,
  Pencil,
  Plus,
  Search,
  Split,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  EFFORT_OPTIONS,
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  RELATION_PRESETS,
  ROUTINE_CADENCES,
  ROUTINE_TIME_WINDOWS,
  SIGNAL_KINDS,
  WEEKDAY_LABELS,
  createDefaultRoutineConfig,
  getLast7DateKeys,
  isRoutineDoneToday,
  type ChecklistItem,
  type EffortEstimate,
  type RoutineCadence,
  type RoutineConfig,
  type RoutineTimeWindow,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
} from '../../shared/schema';
import { KindDotLabel } from './KindMark';

interface InspectorPanelProps {
  graph: SignalGraph;
  nodeId: string | null;
  completedActionIds: Set<string>;
  autoEditNodeId?: string | null;
  focusLinkSearchSeq?: number;
  onAutoEditHandled?: () => void;
  onClose: () => void;
  onSelectNode: (id: string, centerCamera?: boolean) => void;
  onToggleAction: (id: string) => void;
  onToggleRoutineToday: (id: string) => void;
  onUpdateRoutine: (id: string, routine: RoutineConfig) => void;
  onRetagNode: (id: string, nextKind: SignalKind) => void;
  onEditNode: (id: string, label: string, detail: string, notes?: string) => void;
  onSetPriority: (id: string, priority: 1 | 2 | 3) => void;
  onSetEffort: (id: string, effort: EffortEstimate | undefined) => void;
  onUpdateChecklist: (id: string, checklist: ChecklistItem[]) => void;
  onPromoteChecklistItem: (nodeId: string, itemId: string) => void;
  onDuplicateNode: (id: string) => void;
  onSplitLinesIntoCards: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onAddEdge: (from: string, to: string, relation?: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onReverseEdge: (edgeId: string) => void;
  onUpdateEdge: (edgeId: string, patch: Partial<Pick<SignalEdge, 'relation' | 'bidirectional'>>) => void;
  onCreateLinkedNode: (sourceId: string, kind: SignalKind, direction: 'out' | 'in', label?: string) => void;
  onStartFocus15: (id: string) => void;
}

const PRIORITY_BUTTONS: Array<{ value: 1 | 2 | 3; label: string }> = [
  { value: 1, label: 'P1' },
  { value: 2, label: 'P2' },
  { value: 3, label: 'P3' },
];

const CADENCE_LABELS: Record<RoutineCadence, string> = {
  daily: 'Daily',
  weekdays: 'Weekdays',
  weekly: 'Weekly',
  custom: 'Custom',
};

const WINDOW_LABELS: Record<RoutineTimeWindow, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

export function InspectorPanel({
  graph,
  nodeId,
  completedActionIds,
  autoEditNodeId,
  focusLinkSearchSeq,
  onAutoEditHandled,
  onClose,
  onSelectNode,
  onToggleAction,
  onToggleRoutineToday,
  onUpdateRoutine,
  onRetagNode,
  onEditNode,
  onSetPriority,
  onSetEffort,
  onUpdateChecklist,
  onPromoteChecklistItem,
  onDuplicateNode,
  onSplitLinesIntoCards,
  onDeleteNode,
  onAddEdge,
  onRemoveEdge,
  onReverseEdge,
  onUpdateEdge,
  onCreateLinkedNode,
  onStartFocus15,
}: InspectorPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDetail, setDraftDetail] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const [newSubText, setNewSubText] = useState('');
  const [dragSubIdx, setDragSubIdx] = useState<number | null>(null);

  const [linkQuery, setLinkQuery] = useState('');
  const [linkDirection, setLinkDirection] = useState<'out' | 'in'>('out');
  const linkSearchRef = useRef<HTMLInputElement | null>(null);
  const linksSectionRef = useRef<HTMLDivElement | null>(null);

  const node = nodeId ? graph.nodes.find((n) => n.id === nodeId) ?? null : null;

  useEffect(() => {
    if (!node) {
      setEditing(false);
      return;
    }
    setDraftLabel(node.label);
    setDraftDetail(node.detail);
    setDraftNotes(node.notes ?? '');
    if (autoEditNodeId && autoEditNodeId === node.id) {
      setEditing(true);
      onAutoEditHandled?.();
    } else {
      setEditing(false);
    }
  }, [node?.id, autoEditNodeId, onAutoEditHandled]);

  const jumpToLinks = () => {
    linksSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => linkSearchRef.current?.focus(), 120);
  };

  useEffect(() => {
    if (focusLinkSearchSeq && node) {
      requestAnimationFrame(() => jumpToLinks());
    }
  }, [focusLinkSearchSeq, node]);

  const clusterById = useMemo(
    () => new Map(graph.clusters.map((c) => [c.id, c])),
    [graph.clusters]
  );

  const linkCandidates = useMemo(() => {
    if (!node) return [];
    const q = linkQuery.trim().toLowerCase();
    return graph.nodes
      .filter((n) => n.id !== node.id)
      .filter((n) => {
        if (!q) return true;
        const kind = clusterById.get(n.clusterId)?.kind ?? 'signal';
        return (
          n.label.toLowerCase().includes(q) ||
          n.detail.toLowerCase().includes(q) ||
          KIND_LABEL_MAP[kind].toLowerCase().includes(q) ||
          kind.includes(q)
        );
      })
      .slice(0, 6);
  }, [graph.nodes, node, linkQuery, clusterById]);

  const last7Keys = useMemo(() => getLast7DateKeys(), []);

  if (!nodeId || !node) return null;

  const cluster = clusterById.get(node.clusterId);
  const currentKind: SignalKind = cluster?.kind ?? 'signal';
  const isRoutine = currentKind === 'routine';
  const isDone = isRoutine
    ? isRoutineDoneToday(node.routine)
    : node.isAction && completedActionIds.has(node.id);
  const routineCfg = node.routine ?? createDefaultRoutineConfig();

  const checklist = node.checklist ?? [];
  const subDoneCount = checklist.filter((i) => i.done).length;

  const outgoing = graph.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({
      edge: e,
      target: graph.nodes.find((n) => n.id === e.to),
    }))
    .filter((item): item is { edge: SignalEdge; target: NonNullable<typeof item.target> } =>
      Boolean(item.target)
    );

  const incoming = graph.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({
      edge: e,
      source: graph.nodes.find((n) => n.id === e.from),
    }))
    .filter((item): item is { edge: SignalEdge; source: NonNullable<typeof item.source> } =>
      Boolean(item.source)
    );

  const actionNodes = graph.nodes.filter((n) => n.isAction);
  const doneCount = actionNodes.filter((n) => completedActionIds.has(n.id)).length;

  const canSplit =
    `${node.detail}\n${node.notes ?? ''}`
      .split(/\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2).length >= 2;

  const startEdit = () => {
    setDraftLabel(node.label);
    setDraftDetail(node.detail);
    setDraftNotes(node.notes ?? '');
    setEditing(true);
  };

  const handleSaveEdit = () => {
    const cleanLabel = draftLabel.trim().slice(0, 80);
    const cleanDetail = draftDetail.trim().slice(0, 220) || cleanLabel;
    const cleanNotes = draftNotes.trim().slice(0, 2000) || undefined;
    if (cleanLabel) {
      onEditNode(node.id, cleanLabel, cleanDetail, cleanNotes);
    }
    setEditing(false);
  };

  const handleAddChecklist = () => {
    const text = newSubText.trim().slice(0, 120);
    if (!text) return;
    const item: ChecklistItem = {
      id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      text,
      done: false,
    };
    onUpdateChecklist(node.id, [...checklist, item]);
    setNewSubText('');
  };

  const handleReorderChecklist = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const next = [...checklist];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onUpdateChecklist(node.id, next);
  };

  const toggleRoutineDay = (dayIdx: number) => {
    const current = routineCfg.days && routineCfg.days.length > 0 ? [...routineCfg.days] : [1, 2, 3, 4, 5];
    const next = current.includes(dayIdx)
      ? current.filter((d) => d !== dayIdx)
      : [...current, dayIdx].sort((a, b) => a - b);
    onUpdateRoutine(node.id, {
      ...routineCfg,
      cadence: 'custom',
      days: next.length > 0 ? next : [dayIdx],
    });
  };

  return (
    <>
      {/* Mobile backdrop tap-to-close */}
      <div
        className="fixed inset-0 z-30 bg-[#0B0B0A]/60 md:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className="animate-drawer-in fixed inset-x-0 bottom-0 z-40 flex max-h-[84dvh] flex-col rounded-t-[20px] border-t border-[var(--hairline-strong)] bg-[#1C1C1A] pb-[max(16px,env(safe-area-inset-bottom))] md:inset-x-auto md:right-5 md:top-[110px] md:bottom-[72px] md:max-h-none md:w-[376px] md:rounded-[16px] md:border md:pb-0"
        aria-label="Thought details"
      >
        {/* Mobile drag handle */}
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#F4F2EC]/20 md:hidden" aria-hidden="true" />

        {/* Header */}
        <div className="flex items-start justify-between gap-2.5 border-b border-[var(--hairline)] px-4.5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <KindDotLabel kind={currentKind} showIcon />
              {node.priority === 1 && !isDone && (
                <span className="rounded-[5px] bg-[#F26430]/16 px-1.5 py-0.5 font-mono-signal text-[10px] font-medium text-[#F26430]">
                  P1
                </span>
              )}
              <span className="text-[12px] text-[#9D9A91]/55">·</span>
              <span className="truncate text-[12px] text-[#9D9A91]">{cluster?.label ?? 'Notes'}</span>
            </div>

            {editing ? (
              <input
                type="text"
                autoFocus
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveEdit();
                  } else if (e.key === 'Escape') {
                    setDraftLabel(node.label);
                    setDraftDetail(node.detail);
                    setDraftNotes(node.notes ?? '');
                    setEditing(false);
                  }
                }}
                maxLength={80}
                placeholder="Title…"
                className="mt-2 w-full rounded-[9px] border border-[#F26430] bg-[#141413] px-3 py-2 text-base sm:text-[15px] font-medium text-[#F4F2EC] outline-none"
                aria-label="Edit card title"
              />
            ) : (
              <h3
                onDoubleClick={startEdit}
                title="Double-click to edit"
                className={`mt-1.5 cursor-text text-[19px] font-semibold tracking-[-0.015em] leading-snug ${
                  isDone ? 'text-[#9D9A91] line-through' : 'text-[#F4F2EC]'
                }`}
              >
                {node.label}
              </h3>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 md:h-8 md:w-8 shrink-0 items-center justify-center rounded-[10px] text-[#9D9A91] transition-colors hover:bg-[#262622] hover:text-[#F4F2EC]"
            aria-label="Close details"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Touch-friendly quick action strip */}
        <div className="grid grid-cols-4 gap-1.5 border-b border-[var(--hairline)] px-4 py-2.5">
          <button
            type="button"
            onClick={jumpToLinks}
            className="flex min-h-[42px] sm:min-h-[34px] flex-col sm:flex-row items-center justify-center gap-1 rounded-[9px] border border-[var(--hairline)] bg-[#141413] px-2 text-[11.5px] sm:text-[12px] font-medium text-[#F4F2EC] transition-colors hover:border-[#F26430]/60"
          >
            <Link2 className="h-3.5 w-3.5 text-[#F26430]" />
            <span>Link</span>
          </button>
          <button
            type="button"
            onClick={startEdit}
            className="flex min-h-[42px] sm:min-h-[34px] flex-col sm:flex-row items-center justify-center gap-1 rounded-[9px] border border-[var(--hairline)] bg-[#141413] px-2 text-[11.5px] sm:text-[12px] font-medium text-[#F4F2EC] transition-colors hover:border-[var(--hairline-strong)]"
          >
            <Pencil className="h-3.5 w-3.5 text-[#9D9A91]" />
            <span>Edit</span>
          </button>
          {node.isAction && !isDone ? (
            <button
              type="button"
              onClick={() => onStartFocus15(node.id)}
              className="flex min-h-[42px] sm:min-h-[34px] flex-col sm:flex-row items-center justify-center gap-1 rounded-[9px] border border-[#F26430]/40 bg-[#F26430]/12 px-2 text-[11.5px] sm:text-[12px] font-medium text-[#F26430] transition-colors hover:bg-[#F26430]/20"
            >
              <Timer className="h-3.5 w-3.5" />
              <span>15m</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onDuplicateNode(node.id)}
              className="flex min-h-[42px] sm:min-h-[34px] flex-col sm:flex-row items-center justify-center gap-1 rounded-[9px] border border-[var(--hairline)] bg-[#141413] px-2 text-[11.5px] sm:text-[12px] font-medium text-[#F4F2EC] transition-colors hover:border-[var(--hairline-strong)]"
            >
              <Copy className="h-3.5 w-3.5 text-[#9D9A91]" />
              <span>Copy</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onDeleteNode(node.id)}
            className="flex min-h-[42px] sm:min-h-[34px] flex-col sm:flex-row items-center justify-center gap-1 rounded-[9px] border border-[var(--hairline)] bg-[#141413] px-2 text-[11.5px] sm:text-[12px] font-medium text-[#9D9A91] transition-colors hover:border-[#D96B6B]/50 hover:text-[#D96B6B]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete</span>
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto soft-scroll px-4.5 py-4 space-y-5">
          {editing && (
            <div className="space-y-3 rounded-[12px] border border-[var(--hairline)] bg-[#141413] p-3.5">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-[#9D9A91]">
                  Summary
                </label>
                <textarea
                  value={draftDetail}
                  onChange={(e) => setDraftDetail(e.target.value)}
                  rows={2}
                  maxLength={220}
                  placeholder="Short context…"
                  className="w-full resize-none rounded-[9px] border border-[var(--hairline)] bg-[#1C1C1A] px-3 py-2 text-base sm:text-[13px] leading-relaxed text-[#F4F2EC] outline-none focus:border-[#F26430]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-[#9D9A91]">
                  Notes
                </label>
                <textarea
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveEdit();
                    } else if (e.key === 'Escape') {
                      setEditing(false);
                    }
                  }}
                  rows={3}
                  maxLength={2000}
                  placeholder="Extra details, links, or lines to split into separate cards…"
                  className="w-full resize-y rounded-[9px] border border-[var(--hairline)] bg-[#1C1C1A] px-3 py-2 text-base sm:text-[13px] leading-relaxed text-[#F4F2EC] outline-none focus:border-[#F26430]"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="min-h-[38px] sm:min-h-[32px] rounded-[8px] px-3 text-[13px] text-[#9D9A91] hover:text-[#F4F2EC]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  disabled={!draftLabel.trim()}
                  className="warm-primary-btn min-h-[38px] sm:min-h-[32px] rounded-[8px] px-4 text-[13px] font-medium disabled:opacity-40"
                >
                  Save
                </button>
              </div>
            </div>
          )}

          {/* Action completion & Focus 15m */}
          {node.isAction && (
            <div className="space-y-3 rounded-[12px] border border-[var(--hairline)] bg-[#141413] p-3.5">
              <button
                type="button"
                onClick={() => onToggleAction(node.id)}
                className="flex min-h-[36px] w-full items-center gap-3 text-left"
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    isDone
                      ? 'border-[#5EA88A] bg-[#5EA88A]/20 text-[#5EA88A]'
                      : 'border-[#9D9A91]/60 bg-transparent hover:border-[#F4F2EC]'
                  }`}
                >
                  {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
                </span>
                <span className="text-[14px] font-medium text-[#F4F2EC]">
                  {isDone ? 'Completed' : 'Mark as done'}
                </span>
              </button>

              {!isDone && (
                <button
                  type="button"
                  onClick={() => onStartFocus15(node.id)}
                  className="warm-primary-btn flex min-h-[42px] sm:h-9 w-full items-center justify-center gap-2 rounded-[10px] text-[13.5px] font-medium"
                >
                  <Timer className="h-4 w-4" />
                  Focus 15 minutes
                </button>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-[#9D9A91]">
                  <span>Map progress</span>
                  <span className="font-mono-signal text-[#5EA88A]">
                    {doneCount}/{actionNodes.length}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--hairline)]">
                  <div
                    className="h-full rounded-full bg-[#5EA88A] transition-all duration-300"
                    style={{
                      width: `${actionNodes.length > 0 ? Math.round((doneCount / actionNodes.length) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Routine controls */}
          {isRoutine && (
            <div className="space-y-3.5 rounded-[12px] border border-[var(--hairline)] bg-[#141413] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onToggleRoutineToday(node.id)}
                  className="flex min-h-[36px] items-center gap-3 text-left"
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      isDone
                        ? 'border-[#5EA88A] bg-[#5EA88A]/25 text-[#5EA88A]'
                        : 'border-[#7C9CBF]/65 bg-transparent hover:border-[#7C9CBF]'
                    }`}
                  >
                    {isDone && <Check className="h-3 w-3" strokeWidth={2.6} />}
                  </span>
                  <span className="text-[14px] font-medium text-[#F4F2EC]">
                    {isDone ? 'Done today' : 'Check in today'}
                  </span>
                </button>
                <div className="flex items-center gap-1" title="Last 7 days">
                  {last7Keys.map((dk) => {
                    const hit = routineCfg.history.includes(dk);
                    return (
                      <span
                        key={dk}
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: hit ? '#5EA88A' : 'rgba(244, 242, 236, 0.14)',
                        }}
                      />
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[#9D9A91]">Schedule</p>
                <div className="grid grid-cols-4 gap-1 rounded-[10px] border border-[var(--hairline)] bg-[#1C1C1A] p-1">
                  {ROUTINE_CADENCES.map((cad) => {
                    const active = routineCfg.cadence === cad;
                    return (
                      <button
                        key={cad}
                        type="button"
                        onClick={() =>
                          onUpdateRoutine(node.id, {
                            ...routineCfg,
                            cadence: cad,
                            days:
                              cad === 'weekly'
                                ? routineCfg.days?.slice(0, 1) ?? [1]
                                : cad === 'custom'
                                  ? routineCfg.days ?? [1, 3, 5]
                                  : undefined,
                          })
                        }
                        className={`min-h-[34px] sm:min-h-[28px] rounded-[7px] text-[11.5px] font-medium transition-colors ${
                          active
                            ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                            : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                        }`}
                      >
                        {CADENCE_LABELS[cad]}
                      </button>
                    );
                  })}
                </div>

                {(routineCfg.cadence === 'custom' || routineCfg.cadence === 'weekly') && (
                  <div className="mt-2 grid grid-cols-7 gap-1">
                    {WEEKDAY_LABELS.map((lbl, dIdx) => {
                      const active = (routineCfg.days ?? [1]).includes(dIdx);
                      return (
                        <button
                          key={dIdx}
                          type="button"
                          onClick={() => {
                            if (routineCfg.cadence === 'weekly') {
                              onUpdateRoutine(node.id, { ...routineCfg, days: [dIdx] });
                            } else {
                              toggleRoutineDay(dIdx);
                            }
                          }}
                          className={`min-h-[36px] sm:min-h-[30px] rounded-[8px] border text-[12px] font-medium transition-colors ${
                            active
                              ? 'border-[#F4F2EC] bg-[#F4F2EC] text-[#0B0B0A]'
                              : 'border-[var(--hairline)] bg-[#1C1C1A] text-[#9D9A91] hover:text-[#F4F2EC]'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[#9D9A91]">Time of day</p>
                <div className="grid grid-cols-4 gap-1 rounded-[10px] border border-[var(--hairline)] bg-[#1C1C1A] p-1">
                  {ROUTINE_TIME_WINDOWS.map((win) => {
                    const active = routineCfg.timeWindow === win;
                    return (
                      <button
                        key={win}
                        type="button"
                        onClick={() => onUpdateRoutine(node.id, { ...routineCfg, timeWindow: win })}
                        className={`min-h-[34px] sm:min-h-[28px] rounded-[7px] text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                            : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                        }`}
                      >
                        {win === 'afternoon' ? 'Aftn' : WINDOW_LABELS[win]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onCreateLinkedNode(node.id, 'routine', 'out')}
                  className="warm-ghost-btn min-h-[36px] sm:min-h-[32px] rounded-[9px] text-[12px] font-medium"
                >
                  + Next Routine
                </button>
                <button
                  type="button"
                  onClick={() => onCreateLinkedNode(node.id, 'action', 'in')}
                  className="warm-ghost-btn min-h-[36px] sm:min-h-[32px] rounded-[9px] text-[12px] font-medium"
                >
                  + Prep Action
                </button>
              </div>
            </div>
          )}

          {/* Reading detail & notes */}
          {!editing && (node.detail || node.notes) && (
            <div className="space-y-2">
              <p className="text-[12px] font-medium text-[#9D9A91]">Details</p>
              <p className="text-[14px] leading-relaxed text-[#F4F2EC]/88">{node.detail}</p>
              {node.notes && (
                <p className="border-l-2 border-[var(--hairline-strong)] pl-3 text-[13px] leading-relaxed text-[#9D9A91] whitespace-pre-wrap">
                  {node.notes}
                </p>
              )}
              {canSplit && (
                <button
                  type="button"
                  onClick={() => onSplitLinesIntoCards(node.id)}
                  className="warm-ghost-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] px-3 text-[12px] font-medium"
                  title="Turn separate lines into linked cards"
                >
                  <Split className="h-3.5 w-3.5 text-[#9D9A91]" />
                  Split lines into cards
                </button>
              )}
            </div>
          )}

          {/* Category */}
          <div className="space-y-2 border-t border-[var(--hairline)] pt-4">
            <p className="text-[12px] font-medium text-[#9D9A91]">Type</p>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Change thought type">
              {SIGNAL_KINDS.map((kind) => {
                const active = currentKind === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      if (!active) onRetagNode(node.id, kind);
                    }}
                    aria-pressed={active}
                    className={`flex min-h-[38px] sm:min-h-[32px] items-center justify-center gap-1.5 rounded-[9px] border px-2 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#F4F2EC]/30 bg-[#F4F2EC] text-[#0B0B0A]'
                        : 'border-[var(--hairline)] bg-[#141413] text-[#9D9A91] hover:border-[var(--hairline-strong)] hover:text-[#F4F2EC]'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: KIND_COLOR_MAP[kind] }}
                      aria-hidden="true"
                    />
                    <span>{KIND_LABEL_MAP[kind]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Priority & Time estimate */}
          <div className="grid grid-cols-2 gap-3 border-t border-[var(--hairline)] pt-4">
            <div>
              <p className="mb-1.5 text-[12px] font-medium text-[#9D9A91]">Priority</p>
              <div className="grid grid-cols-3 gap-1 rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-1">
                {PRIORITY_BUTTONS.map((btn) => {
                  const active = node.priority === btn.value;
                  return (
                    <button
                      key={btn.value}
                      type="button"
                      onClick={() => onSetPriority(node.id, btn.value)}
                      aria-pressed={active}
                      className={`min-h-[34px] sm:min-h-[28px] rounded-[7px] font-mono-signal text-[11.5px] font-medium transition-colors ${
                        active
                          ? btn.value === 1
                            ? 'bg-[#F26430] text-[#0B0B0A]'
                            : 'bg-[#F4F2EC] text-[#0B0B0A]'
                          : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                      }`}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[12px] font-medium text-[#9D9A91]">Time</p>
              <div className="grid grid-cols-4 gap-0.5 rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-1">
                {EFFORT_OPTIONS.map((opt) => {
                  const active = node.effort === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onSetEffort(node.id, active ? undefined : opt)}
                      aria-pressed={active}
                      className={`min-h-[34px] sm:min-h-[28px] rounded-[7px] font-mono-signal text-[10.5px] font-medium transition-colors ${
                        active
                          ? 'bg-[#F4F2EC] text-[#0B0B0A]'
                          : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sub-tasks */}
          <div className="space-y-2.5 border-t border-[var(--hairline)] pt-4">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-medium text-[#9D9A91]">Sub-tasks</p>
              {checklist.length > 0 && (
                <span
                  className={`font-mono-signal text-[11.5px] ${
                    subDoneCount === checklist.length ? 'text-[#5EA88A]' : 'text-[#9D9A91]'
                  }`}
                >
                  {subDoneCount}/{checklist.length}
                </span>
              )}
            </div>

            {checklist.length > 0 && (
              <div className="space-y-1.5">
                {checklist.map((item, idx) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDragSubIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragSubIdx !== null) {
                        handleReorderChecklist(dragSubIdx, idx);
                      }
                      setDragSubIdx(null);
                    }}
                    className="group flex items-center gap-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] px-2.5 py-2"
                  >
                    <GripVertical className="hidden sm:block h-3.5 w-3.5 shrink-0 cursor-grab text-[#9D9A91]/45" />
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
                      aria-label={item.done ? 'Mark sub-task incomplete' : 'Mark sub-task complete'}
                    >
                      {item.done && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                    </button>
                    <span
                      className={`flex-1 text-[13.5px] leading-snug ${
                        item.done ? 'text-[#9D9A91] line-through' : 'text-[#F4F2EC]'
                      }`}
                    >
                      {item.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPromoteChecklistItem(node.id, item.id)}
                      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#9D9A91] hover:bg-[#262622] hover:text-[#F26430]"
                      title="Turn into its own Action card"
                      aria-label="Promote sub-task"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateChecklist(
                          node.id,
                          checklist.filter((c) => c.id !== item.id)
                        )
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#9D9A91]/70 hover:text-[#D96B6B]"
                      aria-label="Delete sub-task"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[#141413]">
              <input
                type="text"
                value={newSubText}
                onChange={(e) => setNewSubText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddChecklist();
                  }
                }}
                placeholder="Add a sub-task…"
                className="flex-1 bg-transparent px-3 py-2.5 text-base sm:text-[13px] text-[#F4F2EC] placeholder-[#9D9A91]/55 outline-none"
                aria-label="Add sub-task"
              />
              <button
                type="button"
                onClick={handleAddChecklist}
                disabled={!newSubText.trim()}
                className="flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center border-l border-[var(--hairline)] text-[#9D9A91] hover:text-[#F4F2EC] disabled:opacity-35"
                aria-label="Add sub-task"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Connections / Links */}
          <div
            ref={linksSectionRef}
            className="space-y-3 border-t border-[var(--hairline)] pt-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-[#9D9A91]">
                Connections <span className="font-mono-signal">({outgoing.length + incoming.length})</span>
              </p>
              <button
                type="button"
                onClick={() => setLinkDirection((d) => (d === 'out' ? 'in' : 'out'))}
                className="min-h-[30px] rounded-[8px] border border-[var(--hairline)] bg-[#141413] px-2.5 text-[11.5px] font-medium text-[#F4F2EC] transition-colors hover:border-[#F26430]/55"
                title="Switch link direction"
              >
                {linkDirection === 'out' ? 'This → Other' : 'Other → This'}
              </button>
            </div>

            {/* Search box */}
            <div className="flex items-center rounded-[10px] border border-[var(--hairline)] bg-[#141413] px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#9D9A91]" />
              <input
                ref={linkSearchRef}
                type="text"
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                placeholder="Search a thought to connect…"
                className="flex-1 bg-transparent px-2.5 py-2.5 text-base sm:text-[13px] text-[#F4F2EC] placeholder-[#9D9A91]/55 outline-none"
                aria-label="Search thoughts to link"
              />
              {linkQuery && (
                <button
                  type="button"
                  onClick={() => setLinkQuery('')}
                  className="flex h-7 w-7 items-center justify-center text-[#9D9A91] hover:text-[#F4F2EC]"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {(linkQuery.trim().length > 0 || outgoing.length + incoming.length === 0) &&
              linkCandidates.length > 0 && (
                <div className="space-y-1 rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-1.5">
                  {linkCandidates.map((cand) => {
                    const ck = clusterById.get(cand.clusterId)?.kind ?? 'signal';
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          if (linkDirection === 'out') {
                            onAddEdge(node.id, cand.id);
                          } else {
                            onAddEdge(cand.id, node.id);
                          }
                          setLinkQuery('');
                        }}
                        className="flex min-h-[40px] sm:min-h-[34px] w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors hover:bg-[#1C1C1A]"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-[13px] text-[#F4F2EC]">
                          <span
                            className="h-1.5 w-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: KIND_COLOR_MAP[ck] }}
                            aria-hidden="true"
                          />
                          <span className="truncate">{cand.label}</span>
                        </span>
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-[#F26430]" />
                      </button>
                    );
                  })}
                </div>
              )}

            {/* Quick create linked sibling */}
            <div className="grid grid-cols-3 gap-1.5">
              {(['action', 'idea', 'routine'] as SignalKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() =>
                    onCreateLinkedNode(node.id, k, linkDirection, linkQuery.trim() || undefined)
                  }
                  className="warm-ghost-btn min-h-[36px] sm:min-h-[30px] rounded-[8px] text-[12px] font-medium"
                >
                  + {KIND_LABEL_MAP[k]}
                </button>
              ))}
            </div>

            {/* Outgoing */}
            {outgoing.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-[11.5px] font-medium text-[#9D9A91]">Leads to →</p>
                {outgoing.map(({ edge, target }) => (
                  <div
                    key={edge.id}
                    className="space-y-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectNode(target.id, true)}
                        className="min-w-0 flex-1 truncate text-left text-[13.5px] font-medium text-[#F4F2EC] hover:text-[#F26430]"
                      >
                        {target.label}
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateEdge(edge.id, { bidirectional: !edge.bidirectional })}
                          className={`flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[13px] transition-colors hover:bg-[#1C1C1A] ${
                            edge.bidirectional ? 'text-[#F26430]' : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                          }`}
                          title={edge.bidirectional ? 'Make one-way' : 'Make two-way'}
                          aria-label="Toggle two-way link"
                        >
                          ↔
                        </button>
                        <button
                          type="button"
                          onClick={() => onReverseEdge(edge.id)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#1C1C1A] hover:text-[#F4F2EC]"
                          title="Reverse direction"
                          aria-label="Reverse link direction"
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectNode(target.id, true)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#1C1C1A] hover:text-[#F26430]"
                          title="Jump to card"
                          aria-label="Jump to linked card"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveEdge(edge.id)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#D96B6B]/12 hover:text-[#D96B6B]"
                          title="Remove link"
                          aria-label="Remove link"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <select
                      value={
                        RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number])
                          ? edge.relation
                          : '__custom__'
                      }
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onUpdateEdge(edge.id, { relation: e.target.value });
                        }
                      }}
                      className="w-full rounded-[8px] border border-[var(--hairline)] bg-[#1C1C1A] px-2.5 py-2 sm:py-1.5 text-base sm:text-[12px] text-[#9D9A91] outline-none focus:border-[#F26430]"
                      aria-label="Edit connection label"
                    >
                      {RELATION_PRESETS.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                      {!RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) && (
                        <option value="__custom__">{edge.relation}</option>
                      )}
                    </select>
                  </div>
                ))}
              </div>
            )}

            {/* Incoming */}
            {incoming.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-[11.5px] font-medium text-[#9D9A91]">← Linked from</p>
                {incoming.map(({ edge, source }) => (
                  <div
                    key={edge.id}
                    className="space-y-2 rounded-[10px] border border-[var(--hairline)] bg-[#141413] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectNode(source.id, true)}
                        className="min-w-0 flex-1 truncate text-left text-[13.5px] font-medium text-[#F4F2EC] hover:text-[#F26430]"
                      >
                        {source.label}
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateEdge(edge.id, { bidirectional: !edge.bidirectional })}
                          className={`flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[13px] transition-colors hover:bg-[#1C1C1A] ${
                            edge.bidirectional ? 'text-[#F26430]' : 'text-[#9D9A91] hover:text-[#F4F2EC]'
                          }`}
                          title={edge.bidirectional ? 'Make one-way' : 'Make two-way'}
                          aria-label="Toggle two-way link"
                        >
                          ↔
                        </button>
                        <button
                          type="button"
                          onClick={() => onReverseEdge(edge.id)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#1C1C1A] hover:text-[#F4F2EC]"
                          title="Reverse direction"
                          aria-label="Reverse link direction"
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectNode(source.id, true)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#1C1C1A] hover:text-[#F26430]"
                          title="Jump to card"
                          aria-label="Jump to linked card"
                        >
                          <ArrowRight className="h-3.5 w-3.5 rotate-180" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveEdge(edge.id)}
                          className="flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:bg-[#D96B6B]/12 hover:text-[#D96B6B]"
                          title="Remove link"
                          aria-label="Remove link"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <select
                      value={
                        RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number])
                          ? edge.relation
                          : '__custom__'
                      }
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onUpdateEdge(edge.id, { relation: e.target.value });
                        }
                      }}
                      className="w-full rounded-[8px] border border-[var(--hairline)] bg-[#1C1C1A] px-2.5 py-2 sm:py-1.5 text-base sm:text-[12px] text-[#9D9A91] outline-none focus:border-[#F26430]"
                      aria-label="Edit incoming connection label"
                    >
                      {RELATION_PRESETS.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                      {!RELATION_PRESETS.includes(edge.relation as (typeof RELATION_PRESETS)[number]) && (
                        <option value="__custom__">{edge.relation}</option>
                      )}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
